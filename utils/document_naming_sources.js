'use strict';
const Naming=require('../public/js/document_naming');
const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
function ownScope(f,actor,departments){
 if(f.scope==='all')return true;
 let config;try{config=typeof f.config==='string'?JSON.parse(f.config):f.config;}catch{return false;}
 if(!Array.isArray(config?.targets))return false;
 const targets=config.targets.map(String);
 return f.scope==='selected'?targets.includes(String(actor.id)):f.scope==='department'&&departments.some(d=>targets.includes(String(d)));
}
function parseValue(value){
 if(value===null||value===undefined)return null;
 // CAST(... AS CHAR) returns the JSON serialization. Parse exactly once;
 // JSON strings such as "009" must never be coerced with Number().
 if(typeof value==='string'&&/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value))return value;
 let raw;try{raw=typeof value==='string'?JSON.parse(value):value;}catch{return null;}
 return typeof raw==='string'?raw:typeof raw==='number'&&Number.isSafeInteger(raw)?String(raw):null;
}
function memberData(actor){return {id:'LQT-'+String(actor.id).padStart(6,'0'),name:[actor.first_name,actor.last_name].filter(Boolean).join(' ').trim(),position:actor.position||''};}
async function readDefinitions(c,actor,menu){
 if(menu.menu_scope!=='company'||!same(actor.company_id,menu.company_id))return {company:null,definitions:[],departments:[]};
 const [[company]]=await c.query('SELECT company_code,company_name FROM companies WHERE id=?',[actor.company_id]);
 const [org]=await c.query('SELECT department_id FROM org_chart WHERE company_id=? AND user_id=?',[actor.company_id,actor.id]);
 const [rows]=await c.query("SELECT CAST(id AS CHAR) AS id,name,field_type,scope,visibility,config FROM company_custom_fields WHERE company_id=? AND visibility IN ('company','own') ORDER BY id",[actor.company_id]);
 return {company:company?{code:company.company_code||'',name:company.company_name||''}:null,definitions:rows.filter(f=>['company','own'].includes(f.visibility)&&Naming.CUSTOM_TYPES.includes(f.field_type)),departments:org.map(r=>r.department_id).filter(v=>v!=null)};
}
async function ownValues(c,actor,definitions,departments){
 const ids=definitions.filter(f=>ownScope(f,actor,departments)).map(f=>String(f.id));
 const values=new Map();if(!ids.length)return values;
 // Only the authenticated actor, applicable non-private definitions and current company.
 const [rows]=await c.query("SELECT CAST(f.id AS CHAR) AS id, CAST(v.value AS CHAR) AS stored_value FROM company_custom_fields f JOIN company_custom_field_values v ON v.field_id=f.id WHERE f.company_id=? AND v.user_id=? AND f.visibility IN ('company','own') AND f.id IN (?)",[actor.company_id,actor.id,ids]);
 for(const row of rows)if(ids.includes(String(row.id)))values.set(String(row.id),parseValue(row.stored_value));
 return values;
}
async function sources(c,actor,menu,{examples=false}={}){
 const {company,definitions,departments}=await readDefinitions(c,actor,menu);
 const fields=definitions.filter(f=>Number(actor.is_admin)===1||ownScope(f,actor,departments));
 const values=examples?await ownValues(c,actor,fields,departments):new Map();
 return {company,memberCustomFields:fields.map(f=>({id:String(f.id),name:f.name,field_type:f.field_type,...(examples&&values.has(String(f.id))?{example:values.get(String(f.id))}:{})})),...(examples&&company?{member:memberData(actor)}:{})};
}
async function validateAssignments(c,actor,menu,document){
 const rule=document.namingRule;if(!rule)return;
 try{
  Naming.validateScope(rule,menu.menu_scope);
  if(rule.components.some(p=>p.type==='member_custom')){
   const available=await sources(c,actor,menu);
   Naming.validateScope(rule,menu.menu_scope,available.memberCustomFields);
  }
 }catch(e){if(e.code)throw e;throw Object.assign(e,{status:400});}
}
async function resolve(c,actor,menu,rule){
 const needsCustom=rule.components.some(p=>p.type==='member_custom'),needsCompany=rule.components.some(p=>p.type==='company');
 Naming.validateScope(rule,menu.menu_scope);
 if(menu.menu_scope==='company'&&!same(actor.company_id,menu.company_id))throw Error('Company membership changed.');
 let company=null,custom=new Map();
 if(needsCustom){
  const {company:info,definitions,departments}=await readDefinitions(c,actor,menu);
  company=info;
  const applicable=definitions.filter(f=>ownScope(f,actor,departments));
  Naming.validateScope(rule,menu.menu_scope,applicable);
  const requested=new Set(rule.components.filter(p=>p.type==='member_custom').map(p=>p.fieldId));
  custom=await ownValues(c,actor,applicable.filter(f=>requested.has(String(f.id))),departments);
 }else if(needsCompany){
  const [[row]]=await c.query('SELECT company_code,company_name FROM companies WHERE id=?',[actor.company_id]);company=row?{code:row.company_code||'',name:row.company_name||''}:null;
 }
 return {company,member:memberData(actor),custom};
}
module.exports={sources,validateAssignments,resolve,parseValue,ownScope};
