const express = require('express');
const pool = require('../db/db');
const router = express.Router();
const json = x => typeof x === 'string' ? JSON.parse(x) : x;
const fail = (status,message) => Object.assign(new Error(message),{status});
const types = ['Text','Long text','Number','Currency','Date','Dropdown','Multiple selection','Yes / No','Email','URL'];
const id = x => String(x);
const admin = u => Number(u.is_admin) === 1;
const canManage = (u,f) => admin(u) && (f.visibility !== 'private' || id(f.creator_id) === id(u.id));
const applies = (f,m) => f.scope === 'all' || f.config.targets.includes(id(f.scope === 'selected' ? m.id : m.department_id));
const wrap = fn => async (req,res) => {
 let c;
 try {
  c = await pool.getConnection(); await c.beginTransaction();
  const [[u]] = await c.query('SELECT id,company_id,is_admin FROM users WHERE id=? AND company_id IS NOT NULL FOR UPDATE',[req.user?.id || 0]);
  if (!u) throw fail(403,'Company membership required');
  const result = await fn(req,c,u); await c.commit(); res.set('Cache-Control','no-store').json(result);
 } catch(e) { if(c) await c.rollback(); if(!e.status) console.error('Custom fields:',e.code); res.status(e.status || (e.code==='ER_DUP_ENTRY'?409:500)).json({message:e.status?e.message:e.code==='ER_DUP_ENTRY'?'Field name already exists':'Custom fields unavailable'}); }
 finally {if(c)c.release();}
};
async function fields(c,u){const [rows]=await c.query('SELECT * FROM company_custom_fields WHERE company_id=? ORDER BY id',[u.company_id]); return rows.map(f=>({...f,config:json(f.config)}));}
async function member(c,u,target){const [[m]]=await c.query('SELECT u.id,o.department_id FROM users u LEFT JOIN org_chart o ON o.user_id=u.id AND o.company_id=u.company_id WHERE u.company_id=? AND u.id=?',[u.company_id,target]); if(!m)throw fail(404,'Member not found');return m;}
async function field(c,u,target){const [[f]]=await c.query('SELECT * FROM company_custom_fields WHERE company_id=? AND id=? FOR UPDATE',[u.company_id,target]);if(!f)throw fail(404,'Field not found');f.config=json(f.config);return f;}
async function config(c,u,b){
 const name=String(b.name||'').trim(); if(!name||name.length>120||!types.includes(b.field_type)||!['all','selected','department'].includes(b.scope)||!['own','company','private'].includes(b.visibility))throw fail(400,'Invalid field configuration');
 const targets=[...new Set((Array.isArray(b.targets)?b.targets:[]).map(id))]; if(targets.length>1000||targets.some(x=>!/^\d+$/.test(x)))throw fail(400,'Invalid targets');
 if(b.scope!=='all'){if(!targets.length)throw fail(400,'Select at least one target');const table=b.scope==='selected'?'users':'departments';const [rows]=await c.query(`SELECT id FROM ${table} WHERE company_id=? AND id IN (?)`,[u.company_id,targets]);if(rows.length!==targets.length)throw fail(400,'Invalid company targets');}
 const options=[...new Set((Array.isArray(b.options)?b.options:[]).map(x=>String(x).trim()).filter(Boolean))];if(options.length>100||options.some(x=>x.length>120)||(['Dropdown','Multiple selection'].includes(b.field_type)&&!options.length))throw fail(400,'Invalid options');
 return [name,b.field_type,b.scope,b.visibility,JSON.stringify({targets:b.scope==='all'?[]:targets,options,required:!!b.required,editable:false})];
}
function validate(f,v){if(v===null||v===''||(Array.isArray(v)&&!v.length)){if(f.config.required)throw fail(400,'Required field');return null;}
 if(f.field_type==='Multiple selection'){if(!Array.isArray(v)||v.some(x=>!f.config.options.includes(x)))throw fail(400,'Invalid selection');return [...new Set(v)];}
 if(typeof v!=='string'||v.length>4000)throw fail(400,'Invalid value');
 if(['Number','Currency'].includes(f.field_type)&&(!/^-?\d+(\.\d+)?$/.test(v)||!Number.isFinite(Number(v))))throw fail(400,'Invalid number');
 if(f.field_type==='Date'&&(!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v))throw fail(400,'Invalid date');
 if(f.field_type==='Dropdown'&&!f.config.options.includes(v))throw fail(400,'Invalid selection');
 if(f.field_type==='Yes / No'&&!['Yes','No'].includes(v))throw fail(400,'Invalid choice');
 if(f.field_type==='Email'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))throw fail(400,'Invalid email');
 if(f.field_type==='URL'&&!/^https?:\/\/[^\s]+$/i.test(v))throw fail(400,'Invalid URL');return v;
}
router.get('/definitions',wrap(async(req,c,u)=>{if(!admin(u))throw fail(403,'Administrator required');return {fields:(await fields(c,u)).filter(f=>canManage(u,f))};}));
router.post('/definitions',wrap(async(req,c,u)=>{if(!admin(u))throw fail(403,'Administrator required');await c.query('INSERT INTO company_custom_fields(company_id,creator_id,name,field_type,scope,visibility,config) VALUES (?,?,?,?,?,?,?)',[u.company_id,u.id,...await config(c,u,req.body)]);return {success:true};}));
// Validate all stored values, including currently out-of-scope members.
async function assess(c,u,f,cfg){
 const next={...f,field_type:cfg[1],scope:cfg[2],visibility:cfg[3],config:json(cfg[4])};
 const [rows]=await c.query('SELECT user_id, CAST(value AS CHAR) AS value FROM company_custom_field_values WHERE field_id=? FOR UPDATE',[f.id]);
 const incompatible=[]; const updates=[];
 for(const row of rows){const old=JSON.parse(row.value);let v=old;
 try{
 if(next.field_type==='Multiple selection' && typeof v==='string')v=[v];
 else if(Array.isArray(v)&&next.field_type!=='Multiple selection'){if(v.length!==1)throw Error('Multiple values');v=v[0];}
 if(['Number','Currency'].includes(next.field_type)&&typeof v==='string'&&(!['Number','Currency'].includes(f.field_type))&&String(Number(v))!==v)throw Error('Numeric conversion may change format or precision');
 v=validate({...next,config:{...next.config,required:false}},v);
 if(v===null&&old!==null)throw Error('Value would be lost');
 if(JSON.stringify(v)!==JSON.stringify(old))updates.push([JSON.stringify(v),f.id,row.user_id]);
 }catch(e){incompatible.push(id(row.user_id));}}
 const warnings=[];
 if(f.field_type!==next.field_type)warnings.push('Field type changes may affect formatting and system behaviour.');
 if(f.visibility!==next.visibility)warnings.push('Visibility changes who can access existing information. Private fields are managed only by their original creator.');
 if(f.scope!==next.scope||JSON.stringify(f.config.targets)!==JSON.stringify(next.config.targets))warnings.push('Assignment changes may hide existing values; stored values are retained.');
 if(JSON.stringify(f.config.options)!==JSON.stringify(next.config.options))warnings.push('Selection changes may invalidate existing answers.');
 if(f.config.required!==next.config.required)warnings.push('Required setting affects future saves.');
 if(f.config.editable!==next.config.editable)warnings.push('Member editing permission will change.');
 return {total:rows.length,incompatible,updates,warnings};
}
const review=async(req,c,u)=>{const f=await field(c,u,req.params.id);if(!canManage(u,f))throw fail(403,'Not authorized');const cfg=await config(c,u,req.body);const impact=await assess(c,u,f,cfg);return {f,cfg,impact};};
router.post('/definitions/:id/preview',wrap(async(req,c,u)=>{const {impact}=await review(req,c,u);return {total:impact.total,incompatible:impact.incompatible,warnings:impact.warnings,converted:impact.updates.length};}));
router.put('/definitions/:id',wrap(async(req,c,u)=>{const {f,cfg,impact}=await review(req,c,u);if(impact.incompatible.length)throw fail(409,'Incompatible records: '+impact.incompatible.map(x=>'LQT-'+x.padStart(6,'0')).join(', '));if(impact.warnings.length&&req.body.confirmed!==true)throw fail(409,'Review and confirm the changes first');for(const args of impact.updates)await c.query('UPDATE company_custom_field_values SET value=? WHERE field_id=? AND user_id=?',args);await c.query('UPDATE company_custom_fields SET name=?,field_type=?,scope=?,visibility=?,config=? WHERE id=?',[...cfg,f.id]);return {success:true};}));
router.delete('/definitions/:id',wrap(async(req,c,u)=>{const f=await field(c,u,req.params.id);if(!canManage(u,f))throw fail(403,'Not authorized');await c.query('DELETE FROM company_custom_fields WHERE id=?',[f.id]);return {success:true};}));
router.get('/member/:id',wrap(async(req,c,u)=>{const m=await member(c,u,req.params.id==='me'?u.id:req.params.id);const self=id(m.id)===id(u.id);const [values]=await c.query('SELECT v.field_id,CAST(v.value AS CHAR) AS value FROM company_custom_field_values v JOIN company_custom_fields f ON f.id=v.field_id WHERE f.company_id=? AND v.user_id=?',[u.company_id,m.id]);return {fields:(await fields(c,u)).filter(f=>applies(f,m)&&(canManage(u,f)||f.visibility==='company'||(self&&f.visibility==='own'))&&(!self||req.params.id!=='me'||f.visibility!=='private')).map(f=>({id:f.id,name:f.name,field_type:f.field_type,options:f.config.options,required:f.config.required,editable:req.params.id!=='me'&&canManage(u,f),value:JSON.parse(values.find(v=>id(v.field_id)===id(f.id))?.value??'null')}))};}));
router.put('/member/:id/:field',wrap(async(req,c,u)=>{if(req.params.id==='me')throw fail(403,'Manage values through Company Members');const m=await member(c,u,req.params.id==='me'?u.id:req.params.id);const f=await field(c,u,req.params.field);if(!applies(f,m)||!canManage(u,f))throw fail(403,'Not authorized');const v=validate(f,req.body.value);if(v===null)await c.query('DELETE FROM company_custom_field_values WHERE field_id=? AND user_id=?',[f.id,m.id]);else await c.query('INSERT INTO company_custom_field_values(field_id,user_id,value) VALUES (?,?,?) ON DUPLICATE KEY UPDATE value=VALUES(value)',[f.id,m.id,JSON.stringify(v)]);return {success:true};}));
router.put('/member/:id',wrap(async(req,c,u)=>{
 if(req.params.id==='me')throw fail(403,'Manage values through Company Members');
 const m=await member(c,u,req.params.id==='me'?u.id:req.params.id);
 const entries=req.body.values;if(!Array.isArray(entries)||entries.length>1000)throw fail(400,'Invalid values');
 const seen=new Set();for(const entry of entries){if(!entry||!/^\d+$/.test(id(entry.field_id))||seen.has(id(entry.field_id)))throw fail(400,'Invalid field');seen.add(id(entry.field_id));
 const f=await field(c,u,entry.field_id);if(!applies(f,m)||!canManage(u,f))throw fail(403,'Not authorized');
 const v=validate(f,entry.value);if(v===null)await c.query('DELETE FROM company_custom_field_values WHERE field_id=? AND user_id=?',[f.id,m.id]);else await c.query('INSERT INTO company_custom_field_values(field_id,user_id,value) VALUES (?,?,?) ON DUPLICATE KEY UPDATE value=VALUES(value)',[f.id,m.id,JSON.stringify(v)]);
 }return {success:true};
}));
module.exports=router;
