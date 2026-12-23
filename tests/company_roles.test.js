'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const bcrypt=require('bcrypt');
const roles=require('../utils/company_roles');
const {createModuleGuard,classify}=require('../middleware/module_permissions');
const {createCompanyRolesRouter}=require('../routes/company_roles');
const data=(id,company,is_admin)=>({id,company_id:company,is_admin,status:'active',email_verified:1,first_name:'User',last_name:String(id)});
const members=[data(1,1,1),data(2,1,1),data(3,1,0),data(4,2,1)];
test('primary role cannot be granted or removed by another admin',()=>{
  const [primary,admin,user,other]=members;
  assert.equal(roles.canChangeRole(admin,user,1,false),false);
  assert.equal(roles.canChangeRole(admin,primary,1,true),false);
  assert.equal(roles.canChangeRole(primary,admin,1,true),true);
  assert.equal(roles.canChangeRole(primary,user,1,false),true);
  assert.equal(roles.canChangeRole(primary,other,1,true),false);
  assert.equal(roles.canAssign(admin,user,1),true);
  assert.equal(roles.canAssign(admin,primary,1),false);
  assert.equal(roles.canAssign(admin,admin,1),false);
  assert.equal(roles.canAssign(primary,admin,1),true);
  assert.equal(roles.canAssign(primary,other,1),false);
});
async function withServer(t,app){
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  t.after(()=>{server.closeAllConnections();return new Promise(r=>server.close(r));});
  return (id,path,method='GET',body)=>fetch('http://127.0.0.1:'+server.address().port+path,{method,headers:{'x-id':String(id),'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
}
test('HTTP authorization: no access, view, delegated manage, admin restricted; PDF protected',async t=>{
  const db={query:async(sql,args)=>{
    if(sql.includes('luqtech_company_primary'))return [[{user_id:1}]];
    if(sql.includes('luqtech_module_permissions')){
      const id=Number(args[1]);return [[{module_key:'planning',access_level:id===3?'manage':'view'},{module_key:'procedure',access_level:'none'},{module_key:'forms',access_level:'view'}]];
    }
    throw Error(sql);
  }};
  const app=express();app.use((req,res,next)=>{req.user=members.find(m=>m.id===Number(req.get('x-id')));next()});
  const g=createModuleGuard(db);app.use('/pdf',g.procedure,(_req,res)=>res.sendStatus(200));app.use('/api',g.api);app.use('/api',(_req,res)=>res.sendStatus(200));
  const req=await withServer(t,app);
  for(const path of ['/api/planning-tasks','/api/planning-projects','/api/planning-calendars/5','/api/planning-dependencies','/api/planning-columns','/api/planning-task-values/9']){
    assert.equal((await req(2,path)).status,200);assert.equal((await req(2,path,'POST')).status,403);assert.equal((await req(3,path,'POST')).status,200);
  }
  assert.equal((await req(3,'/api/forms/detail/1')).status,200);
  assert.equal((await req(3,'/api/forms/submit','POST')).status,403);
  assert.equal((await req(2,'/api/procedures/list')).status,403);
  assert.equal((await req(3,'/pdf/doc.pdf')).status,403);
  assert.equal((await req(1,'/pdf/doc.pdf')).status,200);
  assert.equal((await req(99,'/api/planning-tasks')).status,403);
  assert.equal(classify('/BILLING/status'),null);
});
test('transfer requires current primary, correct password, target acceptance, same tenant; no billing writes',async t=>{
  const users=members.map(m=>({...m}));
  const hash=await bcrypt.hash('test-pass',4);
  const primary=new Map([[1,1],[2,4]]),grants=new Map(),audits=[],transfers=new Map();
  const queries=[];
  const db={async getConnection(){return this},async beginTransaction(){},async commit(){},async rollback(){},release(){},async query(sql,args){
    queries.push(sql);
    if(sql.startsWith('SELECT id FROM companies'))return [[{id:args[0]}]];
    if(sql.startsWith('SELECT id,company_id,is_admin,status,email_verified,first_name,last_name'))return [users.filter(u=>String(u.company_id)===String(args[0]))];
    if(sql.startsWith('SELECT p.user_id'))return [[{user_id:primary.get(Number(args[0]))}]];
    if(sql.startsWith('SELECT password'))return [[{password:hash}]];
    if(sql.startsWith('SELECT from_user_id'))return [[...(transfers.has(args[0])?[transfers.get(args[0])]:[])]];
    if(sql.startsWith('INSERT INTO luqtech_primary_transfers')){transfers.set(args[0],{from_user_id:args[1],to_user_id:args[2],expires_ms:args[3]});return [{}]}
    if(sql.startsWith("UPDATE users SET is_admin='1'")){users.find(u=>u.id===args[0]).is_admin=1;return [{}]}
    if(sql.startsWith('UPDATE luqtech_company_primary')){primary.set(args[1],args[0]);return [{}]}
    if(sql.startsWith('DELETE FROM luqtech_primary_transfers')){transfers.delete(args[0]);return [{}]}
    if(sql.startsWith('INSERT INTO luqtech_role_audit')){audits.push(args);return [{}]}
    if(sql.startsWith('SELECT module_key'))return [Object.entries(grants.get(Number(args[1]))||{}).map(([module_key,access_level])=>({module_key,access_level}))];
    if(sql.startsWith('INSERT INTO luqtech_module_permissions')){const v=grants.get(args[1])||{};v[args[2]]=args[3];grants.set(args[1],v);return [{}]}
    throw Error(sql);
  }};
  const app=express();app.use(express.json(),(req,res,next)=>{req.user=users.find(u=>u.id===Number(req.get('x-id')));next()});app.use('/api',createCompanyRolesRouter(db));const req=await withServer(t,app);
  const path='/api/company-roles/transfer';
  assert.equal((await req(2,path,'POST',{user_id:3,password:'test-pass'})).status,403);
  assert.equal((await req(1,path,'POST',{user_id:4,password:'test-pass'})).status,400);
  assert.equal((await req(1,path,'POST',{user_id:3,password:'bad'})).status,403);
  assert.equal((await req(1,path,'POST',{user_id:3,password:'test-pass'})).status,200);
  assert.equal(primary.get(1),1);
  assert.equal((await req(2,path+'/accept','POST',{password:'test-pass'})).status,409);
  assert.equal((await req(3,path+'/accept','POST',{password:'test-pass'})).status,200);
  assert.equal(primary.get(1),3);assert.equal(users[0].is_admin,1);assert.equal(users[2].is_admin,1);
  assert.equal((await req(1,path,'POST',{user_id:2,password:'test-pass'})).status,403);
  const permissions={planning:'none',procedure:'view',forms:'manage'};
  assert.equal((await req(1,'/api/company-roles/permissions','PUT',{user_id:3,permissions})).status,403);
  assert.equal((await req(3,'/api/company-roles/permissions','PUT',{user_id:1,permissions})).status,200);
  assert.deepEqual(grants.get(1),permissions);
  assert.equal(audits.length,3);
  assert.equal(queries.some(s=>/stripe|billing_admins|company_billing/i.test(s)),false);
});

test('real company membership endpoints block admin-on-admin removal and protect the primary from leaving',async t=>{
  const {createCompanyRouter}=require('../routes/company');
  const users=members.map(m=>({...m}));
  const events=[];
  const db={async getConnection(){return this},async beginTransaction(){},async commit(){},async rollback(){},release(){},async query(sql,args){
    if(sql.startsWith('SELECT id FROM companies'))return [[{id:args[0]}]];
    if(sql.startsWith('SELECT p.user_id'))return [[{user_id:1}]];
    if(sql.startsWith('SELECT id, company_id, is_admin, status, email_verified FROM users')||sql.startsWith('SELECT id,company_id,is_admin,status,email_verified FROM users'))return [users.filter(u=>u.company_id===args[0])];
    if(sql.startsWith('SELECT company_id FROM users'))return [[{company_id:users.find(u=>u.id===args[0]).company_id}]];
    if(sql.startsWith('SELECT * FROM sidebar_menus'))return [[]];
    if(sql.startsWith('SELECT CAST(id AS CHAR) AS id'))return [users.filter(u=>u.company_id===args[0])];
    if(sql.startsWith('SELECT CAST(user_id AS CHAR)'))return [[]];
    if(sql.startsWith('SELECT module_key'))return [[]];
    if(sql.startsWith('INSERT INTO luqtech_module_permissions'))return [{}];
    if(sql.startsWith('UPDATE users SET is_admin=NULL')){users.find(u=>String(u.id)===String(args[0])).is_admin=0;return [{}]}
    if(sql.startsWith("UPDATE users SET is_admin='1'")){users.find(u=>String(u.id)===String(args[0])).is_admin=1;return [{}]}
    if(sql.startsWith('INSERT INTO luqtech_role_audit')){events.push(args[3]);return [{}]}
    throw Error(sql);
  }};
  const app=express();app.use(express.json(),(req,res,next)=>{req.user=users.find(u=>u.id===Number(req.get('x-id')));next()});app.use('/api',createCompanyRouter(db));const req=await withServer(t,app);
  assert.equal((await req(2,'/api/demote-admin','POST',{user_id:1})).status,403);
  assert.equal((await req(2,'/api/remove-member','POST',{user_id:1})).status,403);
  assert.equal((await req(2,'/api/promote-admin','POST',{user_id:3})).status,403);
  assert.equal((await req(1,'/api/leave-company','POST',{})).status,409);
  assert.equal((await req(1,'/api/demote-admin','POST',{user_id:2})).status,200);
  assert.equal(users[1].is_admin,0);
  assert.equal((await req(1,'/api/promote-admin','POST',{user_id:3})).status,200);
  assert.equal(users[2].is_admin,1);
  assert.deepEqual(events,['administrator_demoted','administrator_promoted']);
});
