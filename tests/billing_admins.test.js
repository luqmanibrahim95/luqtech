'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const {createBillingAdminService,removeGrantForDeparture,lockCompany}=require('../utils/billing_admins');
const {createBillingRouter,createWebhookHandler}=require('../routes/stripe_billing');
const {createAccessMiddleware}=require('../middleware/subscription_access');
const ENV={APP_BASE_URL:'http://localhost:3000',STRIPE_SECRET_KEY:'sk_test_mock',STRIPE_STANDARD_PRICE_ID:'price_Mock'};
const user=(id,company_id=1,is_admin=1,other={})=>({id:String(id),company_id,is_admin,email_verified:1,status:'active',first_name:'Admin',last_name:String(id),...other});
function fixture(){
 const users=[user(1),user(2),user(3),user(4,1,0),user(5,2),user(6,1,1,{email_verified:0}),user(7,1,1,{status:'inactive'})];
 let grants=new Set(['1:1','2:5']), lock=Promise.resolve();
 const query=async(sql,args)=>{
  if(sql.startsWith('SELECT 1 FROM luqtech_billing_admins')){const [c,id]=args;return [[...users.filter(u=>String(u.company_id)===String(c)&&u.id===String(id)&&u.email_verified===1&&u.is_admin===1&&u.status==='active'&&grants.has(c+':'+id)).map(()=>({ok:1}))]];}
  if(sql.startsWith('SELECT id FROM companies'))return [[1,2].includes(Number(args[0]))?[{id:args[0]}]:[]];
  if(sql.startsWith('SELECT CAST(id AS CHAR)'))return [users.filter(u=>String(u.company_id)===String(args[0]))];
  if(sql.startsWith('SELECT CAST(user_id AS CHAR)'))return [[...grants].filter(k=>k.startsWith(args[0]+':')).map(k=>({user_id:k.split(':')[1]}))];
  if(sql.startsWith('INSERT INTO luqtech_billing_admins')){assert.ok(!grants.has(args.join(':')));grants.add(args.join(':'));return [{}];}
  if(sql.startsWith('DELETE FROM luqtech_billing_admins')){grants.delete(args.join(':'));return [{}];}
  if(sql.startsWith('SELECT status,stripe_subscription_id'))return [[{status:'none'}]];
  throw Error('Unexpected SQL '+sql);
 };
 const pool={query,getConnection:async()=>{
   let unlock,snapshot;
   return {query,async beginTransaction(){const prior=lock;lock=new Promise(r=>unlock=r);await prior;snapshot=new Set(grants);},async commit(){},async rollback(){grants=new Set(snapshot);},release(){unlock();}};
 }};
 return {pool,users,service:createBillingAdminService(pool),grants:()=>[...grants].sort()};
}
test('billing grants are company-scoped, require active verified admin, and do not follow ordinary admin promotion',async()=>{
 const f=fixture();
 assert.equal(await f.service.canManage(user(1)),true);
 assert.equal(await f.service.canManage(user(2)),false);
 assert.equal(await f.service.canManage(user(1,2)),false);
 assert.equal(await f.service.canManage(user(1,1,0)),false);
 f.users[0].status='inactive';assert.equal(await f.service.canManage(user(1)),false);
 f.users[0].status='active';f.users[0].email_verified=0;assert.equal(await f.service.canManage(user(1)),false);
});
test('selected admin can grant two or more eligible admins; ordinary admins cannot grant themselves',async()=>{
 const f=fixture();
 assert.deepEqual((await f.service.list(user(1))).admins.map(a=>a.id),['1','2','3']);
 await assert.rejects(f.service.list(user(2)),{status:403});
 await assert.rejects(f.service.replace(user(2),['2'],['1']),{status:403});
 await f.service.replace(user(1),['1','2'],['1']);
 assert.equal(await f.service.canManage(user(2)),true);
 assert.deepEqual(f.grants(),['1:1','1:2','2:5']);
 await f.service.replace(user(2),['2','3'],['1','2']);
 assert.equal(await f.service.canManage(user(1)),false);
 assert.equal(await f.service.canManage(user(3)),true);
 assert.equal(await f.service.canManage(user(5,2)),true);
});
test('reject empty last-admin selection, cross-company, non-admin, inactive, unverified, duplicate and stale IDs without changes',async()=>{
 const f=fixture();
 for(const ids of [[],['1','5'],['1','4'],['1','6'],['1','7'],['1','1'],[1],['x']]){
   await assert.rejects(f.service.replace(user(1),ids,['1']),{status:400});
   assert.deepEqual(f.grants(),['1:1','2:5']);
 }
 await f.service.replace(user(1),['1','2'],['1']);
 await assert.rejects(f.service.replace(user(1),['1'],['1']),{status:409});
 assert.deepEqual(f.grants(),['1:1','1:2','2:5']);
});
test('offboarding revokes grant, denies ordinary admin interference, requires last-admin handover',async()=>{
 const f=fixture();
 async function depart(actor,target){const c=await f.pool.getConnection();try{await c.beginTransaction();await lockCompany(c,1);await removeGrantForDeparture(c,1,actor,target);await c.commit();}catch(e){await c.rollback();throw e;}finally{c.release();}}
 await assert.rejects(depart(1,1),{status:409});
 await assert.rejects(depart(2,1),{status:403});
 await f.service.replace(user(1),['1','2'],['1']);
 await assert.rejects(depart(3,2),{status:403});
 await depart(2,1);
 assert.equal(await f.service.canManage(user(1)),false);
 // Even if the user is re-promoted, the retired grant cannot return.
 assert.deepEqual(f.grants(),['1:2','2:5']);
 await assert.rejects(depart(2,2),{status:409});
});
test('HTTP direct payment, portal, invoice/status, confirm, refresh, list and permission updates require selected administrator; webhook and workspace access unaffected',async()=>{
 const f=fixture();const calls=[];
 const service={status:async id=>{calls.push(['status',id]);return {success:true};},refresh:async id=>{calls.push(['refresh',id]);return {success:true};},confirm:async id=>{calls.push(['confirm',id]);return {success:true};},checkout:async id=>{calls.push(['checkout',id]);return {success:true};},portal:async id=>{calls.push(['portal',id]);return {success:true};},webhook:async()=>calls.push(['webhook'])};
 const app=express();app.post('/api/stripe/webhook',express.raw({type:'application/json'}),createWebhookHandler(service));app.use(express.json());
 app.use((req,res,next)=>{req.user=f.users.find(u=>u.id===req.get('X-Test-User'));next();});
 const access=createAccessMiddleware({pool:f.pool,enabled:true});app.use('/api',access.guard);app.get('/api/access/status',access.status);
 app.use('/api',createBillingRouter({service,permissions:f.service,env:ENV}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/api';
 const req=(method,path,id,body={},origin=ENV.APP_BASE_URL)=>fetch(base+path,{method,headers:{'X-Test-User':String(id),'Content-Type':'application/json',Origin:origin},...(method==='GET'?{}:{body:JSON.stringify(body)})});
 try{
  for(const [method,path] of [['GET','/billing/status'],['POST','/billing/refresh'],['POST','/billing/confirm'],['POST','/create-checkout-session'],['POST','/billing/portal'],['GET','/billing/admins'],['POST','/billing/admins']]){
   for(const id of [2,4,6,7])assert.equal((await req(method,path,id,{company_id:2,selected_ids:['2'],previous_ids:['1']})).status,403,path);
  }
  assert.equal(calls.length,0);
  assert.equal((await req('GET','/billing/status',99)).status,401);
  assert.equal((await req('GET','/access/status',2)).status,200);
  assert.equal((await req('GET','/billing/admins',1)).status,200);
  assert.equal((await req('POST','/billing/admins',1,{selected_ids:['1','2'],previous_ids:['1']},'https://elsewhere.example')).status,403);
  assert.equal((await req('POST','/billing/admins',1,{selected_ids:['1','2'],previous_ids:['1']})).status,200);
  assert.equal((await req('POST','/billing/portal',2,{company_id:2})).status,200);
  assert.deepEqual(calls,[['portal',1]]);
  assert.equal((await req('POST','/billing/admins',1,{selected_ids:['1'],previous_ids:['1','2']})).status,200);
  assert.equal((await req('POST','/billing/portal',2)).status,403);
  assert.equal((await req('POST','/stripe/webhook',99)).status,200);
  assert.deepEqual(calls,[['portal',1],['webhook']]);
 }finally{await new Promise(r=>server.close(r));}
});
