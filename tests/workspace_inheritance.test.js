'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const a=require('../routes/workspace_access');
const admin={id:1,company_id:5,is_admin:1,departments:[]};
const staff={id:2,company_id:5,is_admin:0,departments:['7']};
const other={id:3,company_id:5,is_admin:0,departments:[]};
const manager2={id:4,company_id:5,is_admin:1,departments:[]};
const root={id:10,parent_id:null,menu_scope:'company',company_id:5,menu_type:'folder',is_active:1,permission_mode:'custom',access_visibility:'members',access_targets:'[]',manage_mode:'selected',manage_targets:'[1,2]'};
const sub={...root,id:11,parent_id:10,permission_mode:'inherit',access_visibility:'all',manage_mode:'all',manage_targets:'[]'};
const grand={...sub,id:12,parent_id:11};
const mapOf=(...rows)=>new Map(rows.map(m=>[String(m.id),m]));
test('inherited child uses current ancestor policy, not dormant custom fields',()=>{
 const map=mapOf(root,sub,grand);
 for(const m of [root,sub,grand]){
   assert.equal(a.treeVisible(staff,m,map),true);
   assert.equal(a.treeContentManage(staff,m,map),true);
   assert.equal(a.treeManage(staff,m,map),false);
   assert.equal(a.treeVisible(other,m,map),false);
   assert.equal(a.treeManage(admin,m,map),true);
 }
 map.set('10',{...root,access_visibility:'all',manage_targets:'[1]'});
 assert.equal(a.treeVisible(staff,grand,map),true);
 assert.equal(a.treeContentManage(staff,grand,map),false);
 map.set('10',{...root,access_visibility:'hidden'});
 assert.equal(a.treeVisible(staff,grand,map),false);
 assert.equal(a.treeContentManage(admin,grand,map),false);
 assert.equal(a.treeManage(admin,grand,map),true); // configuration to restore hidden folder remains possible
});
test('custom child cannot bypass parent; custom visibility and manager levels remain independent',()=>{
 const custom={...sub,permission_mode:'custom',access_visibility:'all',manage_mode:'selected',manage_targets:'[1]'};
 const map=mapOf(root,custom);
 assert.equal(a.treeVisible(staff,custom,map),true);
 assert.equal(a.treeContentManage(staff,custom,map),false);
 assert.equal(a.treeVisible(other,custom,map),false);
 assert.equal(a.treeManage(manager2,custom,map),false);
});
test('inheritance rejects missing, foreign, personal, inactive, non-folder and cyclic parent',()=>{
 for(const parent of [null,{...root,company_id:6},{...root,menu_scope:'personal',user_id:2},{...root,is_active:0},{...root,menu_type:'link'},{...root,parent_id:11,permission_mode:'inherit'}]){
   const map=mapOf(sub,...(parent?[parent]:[]));
   assert.equal(a.treeVisible(staff,sub,map),false);
   assert.equal(a.treeContentManage(staff,sub,map),false);
   assert.equal(a.treeManage(admin,sub,map),false);
 }
});
test('existing rows default to custom; only nested company menus can inherit',()=>{
 assert.equal(a.permissionMode('company',null,{}),'custom');
 assert.equal(a.permissionMode('company',10,{permission_mode:'inherit'}),'inherit');
 assert.throws(()=>a.permissionMode('company',null,{permission_mode:'inherit'}));
 assert.throws(()=>a.permissionMode('personal',10,{permission_mode:'inherit'}));
 assert.throws(()=>a.permissionMode('company',10,{permission_mode:'unknown'}));
 const legacy={...sub};delete legacy.permission_mode;
 assert.equal(a.treeContentManage(staff,legacy,mapOf({...root,access_visibility:'all'},legacy)),false);
});
test('policy validation protects descendant folder administrators when parent changes',async()=>{
 const db={query:async(sql)=>sql.includes('FROM users')?[[admin,manager2]]:[[root,sub,{...grand,permission_mode:'custom',manage_mode:'selected',manage_targets:'[4]'}]]};
 await assert.rejects(a.validateManagers(db,admin,root),/parent folders/);
 const goodDb={query:async(sql)=>sql.includes('FROM users')?[[admin,manager2]]:[[root,sub,grand]]};
 await a.validateManagers(goodDb,admin,root);
});
test('HTTP folder report checks actual same-company configuration permission; updates share inherited policy',async t=>{
 const express=require('express');
 const users=[admin,staff,other,manager2,{...admin,id:8,company_id:6}].map(u=>({...u,status:'active',email_verified:1,first_name:'User',last_name:String(u.id)}));
 const rows=[root,sub,grand].map(m=>({...m,menu_name:'Folder '+m.id,menu_icon:'folder',target_url:null}));
 const audits=[];
 const db={async getConnection(){return this},async beginTransaction(){},async commit(){},async rollback(){},release(){},async query(sql,args){
   if(sql.includes('FROM companies'))return [[{id:args[0]}]];
   if(sql.includes('FROM users')&&sql.includes('WHERE id = ?'))return [users.filter(u=>String(u.id)===String(args[0]))];
   if(sql.includes('FROM users')&&sql.includes('WHERE id=? AND company_id=?'))return [users.filter(u=>u.id===args[0]&&u.company_id===args[1])];
   if(sql.includes('FROM users')&&sql.includes("is_admin='1'"))return [users.filter(u=>u.company_id===args[0]&&u.is_admin===1)];
   if(sql.includes('FROM users')&&sql.includes('IN (?)'))return [users.filter(u=>u.company_id===args[0]&&args[1].includes(String(u.id)))];
   if(sql.includes('FROM users')&&sql.includes('WHERE company_id=?'))return [users.filter(u=>u.company_id===args[0])];
   if(sql.includes('FROM org_chart'))return [[]];
   if(sql.includes('FROM sidebar_menus')&&sql.includes('WHERE id'))return [rows.filter(m=>String(m.id)===String(args[0]))];
   if(sql.includes('FROM sidebar_menus'))return [rows.filter(m=>m.company_id===args[0])];
   if(sql.startsWith('UPDATE sidebar_menus SET menu_name=')){
     const keys=['menu_name','menu_icon','target_url','menu_scope','company_id','user_id','access_visibility','access_targets','manage_mode','manage_targets','permission_mode'];
     const row=rows.find(m=>String(m.id)===String(args[11]));assert.ok(row);keys.forEach((k,i)=>row[k]=args[i]);return [{}];
   }
   if(sql.startsWith('INSERT INTO luqtech_role_audit')){audits.push(args);return [{}];}
   throw Error(sql);
 }};
 const key=require.resolve('../db/db');require.cache[key]={id:key,filename:key,loaded:true,exports:db};
 const router=require('../routes/sidebar');
 const app=express();app.use(express.json(),(req,res,next)=>{req.user=users.find(u=>String(u.id)===req.get('x-test-user'));next()});app.use('/api/sidebar',router);
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>{server.closeAllConnections();return new Promise(r=>server.close(r));});
 const req=(id,path,method='GET',body)=>fetch('http://127.0.0.1:'+server.address().port+'/api/sidebar'+path,{method,headers:{'x-test-user':String(id),'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 for(const id of [2,3,4,8])assert.equal((await req(id,'/permissions/11')).status,403);
 let res=await req(1,'/permissions/11');assert.equal(res.status,200);
 let data=await res.json();assert.equal(data.members.find(m=>m.id===2).level,'manage');assert.equal(data.members.find(m=>m.id===3).level,'none');assert.equal(data.members.find(m=>m.id===2).can_configure,false);
 res=await req(1,'/update/11','PUT',{menu_name:'Folder 11',menu_scope:'company',permission_mode:'custom',access_visibility:'all',manage_mode:'selected',manage_targets:['1']});
 assert.equal(res.status,200,await res.clone().text());assert.equal(rows[1].permission_mode,'custom');
 data=await (await req(1,'/permissions/12')).json();assert.equal(data.members.find(m=>m.id===2).level,'view');
 res=await req(1,'/update/11','PUT',{menu_name:'Folder 11',menu_scope:'company',permission_mode:'inherit'});
 assert.equal(res.status,200,await res.clone().text());assert.equal(rows[1].permission_mode,'inherit');
 data=await (await req(1,'/permissions/12')).json();assert.equal(data.members.find(m=>m.id===2).level,'manage');
 assert.equal(audits.length,2);
 assert.equal((await req(2,'/update/11','PUT',{menu_name:'Unauthorised',permission_mode:'custom'})).status,403);
 assert.equal((await req(1,'/update/10','PUT',{menu_name:'Folder 10',permission_mode:'inherit'})).status,400);
});
