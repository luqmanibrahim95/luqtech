'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const {GRACE_SECONDS,accessEnabled,accessHistory,evaluate,createAccessService}=require('../utils/subscription_access');
const {createAccessMiddleware}=require('../middleware/subscription_access');
const {createDocumentAccess}=require('../middleware/company_document_access');
const NOW=1797827462;
const active={provider_mode:'sandbox',status:'active',stripe_subscription_id:'sub_mock',period_start:NOW-100,period_end:NOW+100,synced_at:NOW,access_ever_active:1,cancel_at_period_end:0};
const sandbox={LUQTECH_ACCESS_MODE:'sandbox',NODE_ENV:'development',STRIPE_SECRET_KEY:'sk_test_mock',DB_HOST:'127.0.0.1',DB_NAME:'luqtech_testing-261211',APP_BASE_URL:'http://localhost:3000'};
test('only explicitly selected local Sandbox can enable enforcement; default off',()=>{
  assert.equal(accessEnabled({}),false);
  assert.equal(accessEnabled(sandbox),true);
  for(const override of [{NODE_ENV:'production'},{STRIPE_SECRET_KEY:'sk_live_mock'},{DB_NAME:'production'},{DB_HOST:'remote'},{APP_BASE_URL:'https://example.com'},{LUQTECH_ACCESS_MODE:'live'}]){
    assert.throws(()=>accessEnabled({...sandbox,...override}));
  }
});
test('unsubscribed company, incomplete payment and trial without previous paid access stay setup-only',()=>{
  for(const row of [undefined,{status:'none'},{...active,status:'trialing',access_ever_active:0},{...active,status:'incomplete',access_ever_active:0},{...active,status:'past_due',access_ever_active:0}]){
    assert.equal(evaluate(row,NOW).mode,'setup');
  }
});
test('active and scheduled cancellation have full access through but not past period end',()=>{
  assert.equal(evaluate(active,NOW).mode,'full');
  assert.equal(evaluate({...active,cancel_at_period_end:1},NOW).reason,'cancellation_scheduled');
  assert.equal(evaluate(active,active.period_end).mode,'read_only');
  assert.equal(evaluate({...active,status:'past_due',cancel_at_period_end:1,access_past_due_since:NOW},active.period_end).mode,'read_only');
  assert.equal(evaluate({...active,status:'canceled'},NOW).mode,'read_only');
  assert.equal(evaluate({...active,period_end:null},NOW).mode,'read_only');
  assert.equal(evaluate({...active,stripe_subscription_id:null},NOW).mode,'read_only');
});
test('paid company grace clock is sticky across events, retries and later periods',()=>{
  const failure={...active,status:'past_due',period_start:NOW};
  const history=accessHistory(active,failure,NOW);
  assert.equal(history.access_past_due_since,NOW);
  let overdue={...failure,...history};
  assert.equal(evaluate(overdue,NOW+GRACE_SECONDS-1).mode,'grace');
  assert.equal(evaluate(overdue,NOW+GRACE_SECONDS).mode,'read_only');
  const repeated=accessHistory(overdue,{...overdue,period_start:NOW+86400},NOW+86400);
  assert.equal(repeated.access_past_due_since,NOW);
  assert.equal(evaluate({...overdue,status:'unpaid'},NOW+10).mode,'grace');
  const restored=accessHistory(overdue,active,NOW+20);
  assert.equal(restored.access_past_due_since,null);
  assert.equal(evaluate({...active,...restored},NOW+20).mode,'full');
});
test('delayed detection does not grant a fresh grace; missing date is conservative',()=>{
  const failure={...active,status:'past_due',period_start:NOW-GRACE_SECONDS-1};
  const overdue={...failure,...accessHistory(active,failure,NOW)};
  assert.equal(evaluate(overdue,NOW).mode,'read_only');
  const undated={...failure,period_start:null};
  assert.equal(evaluate({...undated,...accessHistory(active,undated,NOW)},NOW).mode,'read_only');
});
test('access lookups take the verified company and do not cross tenants',async()=>{
  const seen=[];
  const getAccess=createAccessService({pool:{query:async(_sql,args)=>{seen.push(args[0]);return [[...(args[0]===1?[active]:[])]];}},enabled:true,clock:()=>NOW});
  assert.equal((await getAccess({company_id:1})).mode,'full');
  assert.equal((await getAccess({company_id:2})).mode,'setup');
  assert.equal((await getAccess({company_id:null})).reason,'company_required');
  assert.deepEqual(seen,[1,2]);
});
test('HTTP access checks hold for direct API requests, admin and member, billing recovery and DB failure',async()=>{
  const calls=[];let current=active,fail=false;
  const pool={query:async(_sql,args)=>{if(fail)throw Error('DB failure');return [args[0]===1&&current?[current]:[]];}};
  const {guard,status}=createAccessMiddleware({pool,enabled:true,clock:()=>NOW});
  const app=express();
  app.use(express.json());
  app.use((req,res,next)=>{const user=req.get('x-test-user');req.user=user==='guest'?null:{id:4,company_id:user==='unassigned'?null:user==='other'?2:1,is_admin:user==='admin'?1:0};next();});
  app.use('/api',guard);
  app.get('/api/access/status',status);
  app.use('/api',(req,res)=>{calls.push(req.method+' '+req.path);res.json({ok:true});});
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const base='http://127.0.0.1:'+server.address().port+'/api';
  const request=(method,path,user='admin')=>fetch(base+path,{method,headers:{'x-test-user':user,'Content-Type':'application/json'},...(method==='GET'||method==='HEAD'?{}:{body:JSON.stringify({company_id:1})})});
  try{
    assert.equal((await request('POST','/login','guest')).status,200);
    assert.equal((await request('GET','/forms/detail/1','guest')).status,401);
    assert.equal((await request('GET','/planning-tasks','admin')).status,200);
    assert.equal((await request('POST','/planning-tasks','member')).status,200);
    assert.equal((await request('POST','/planning-tasks','other')).status,402);
    assert.equal((await request('GET','/workspace/download/1','unassigned')).status,402);
    assert.equal((await request('POST','/workspace/1/download-entries','guest')).status,401);
    assert.equal((await request('POST','/workspace/1/download-entries','member')).status,200);
    assert.equal((await request('POST','/register-company','unassigned')).status,200);
    assert.equal((await request('POST','/register-company','admin')).status,409);
    current={status:'none'};
    assert.equal((await request('POST','/update-company','admin')).status,200);
    assert.equal((await request('POST','/update-company','member')).status,402);
    assert.equal((await request('GET','/procedures/list','admin')).status,402);
    assert.equal((await request('POST','/workspace/1/download-entries','admin')).status,402);
    assert.equal((await request('POST','/billing/refresh','admin')).status,200);
    assert.equal((await request('GET','/profile','member')).status,200);
    assert.equal((await (await request('GET','/access/status','member')).json()).mode,'setup');
    current={...active,status:'past_due',access_past_due_since:NOW-60};
    assert.equal((await request('POST','/workspace/1/upload','member')).status,200);
    current={...active,status:'past_due',access_past_due_since:NOW-GRACE_SECONDS};
    assert.equal((await request('GET','/workspace/download/1','member')).status,200);
    assert.equal((await request('HEAD','/workspace/download/1','member')).status,200);
    assert.equal((await request('POST','/workspace/1/download-entries','member')).status,200);
    assert.equal((await request('POST','/workspace/1/download-entries/extra','member')).status,402);
    assert.equal((await request('POST','/workspace/1/copy-entries','member')).status,402);
    for(const [method,path] of [['POST','/workspace/1/upload'],['DELETE','/workspace/items/1'],['PATCH','/planning-tasks/1'],['PUT','/forms/update/1'],['POST','/approve-request'],['POST','/org-chart/save-org-info'],['GET','/unknown-new-api']]){
      assert.equal((await request(method,path,'admin')).status,402,path);
    }
    assert.equal((await request('POST','/billing/portal','admin')).status,200);
    assert.equal((await request('POST','/profile/change-password','member')).status,200);
    assert.equal((await request('GET','/access/status','member')).status,200);
    fail=true;
    assert.equal((await request('POST','/planning-tasks','admin')).status,503);
    assert.equal((await request('POST','/billing/refresh','admin')).status,200);
    assert.equal(calls.includes('DELETE /workspace/items/1'),false);
  }finally{await new Promise(r=>server.close(r));}
});
test('document route guard checks company and form field ownership before handlers',async()=>{
  const pool={query:async(sql,args)=>{
    if(sql.includes('id IN'))return [args[1].length===1&&args[1][0]==='10'?[{id:10}]:[]];
    if(sql.includes('pdf_file'))return [args[0]==='/uploads/procedures/100.pdf'?[{company_id:1,pdf_file:args[0]}]:[]];
    return [String(args[0])==='1'&&args[1]===1?[{id:1}]:[]];
  }};
  const docs=createDocumentAccess(pool);
  const app=express();app.use(express.json());app.use((req,res,next)=>{req.user={id:1,company_id:1};next();});
  app.use('/procedures',docs.procedure);app.use('/forms',docs.forms);app.use('/uploads/procedures',docs.pdf);
  app.use((req,res)=>res.json({ok:true}));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const base='http://127.0.0.1:'+server.address().port;
  const request=(method,path,body)=>fetch(base+path,{method,headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  try{
    assert.equal((await request('GET','/procedures/1')).status,200);
    assert.equal((await request('GET','/procedures/2')).status,404);
    assert.equal((await request('POST','/procedures/upload-pdf/2',{})).status,404);
    assert.equal((await request('GET','/forms/record/2')).status,404);
    assert.equal((await request('POST','/forms/create',{linked_procedure_id:2})).status,404);
    assert.equal((await request('POST','/forms/submit',{form_id:1,values:[{field_id:11}]})).status,404);
    assert.equal((await request('POST','/forms/submit',{form_id:1,values:[{field_id:10}]})).status,200);
    assert.equal((await request('GET','/uploads/procedures/100.pdf')).status,200);
    assert.equal((await request('GET','/uploads/procedures/200.pdf')).status,404);
  }finally{await new Promise(r=>server.close(r));}
});
