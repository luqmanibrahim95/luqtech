'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const {resolveBillingMode,appOrigin}=require('../utils/billing_environment');
const {accessEnabled,createAccessService}=require('../utils/subscription_access');
const {createBillingService}=require('../utils/stripe_billing_service');
const {createBillingRouter,createWebhookHandler}=require('../routes/stripe_billing');
const local={LUQTECH_BILLING_MODE:'sandbox',LUQTECH_ACCESS_MODE:'sandbox',
  DB_HOST:'127.0.0.1',DB_NAME:'luqtech_testing-261211',APP_BASE_URL:'http://localhost:3000',
  STRIPE_SECRET_KEY:'sk_test_mock',STRIPE_STANDARD_PRICE_ID:'price_Mock',STRIPE_WEBHOOK_SECRET:'whsec_mock'};
const prod={NODE_ENV:'production',RAILWAY_ENVIRONMENT_NAME:'production',DB_HOST:'mysql.railway.internal',DB_NAME:'railway',
  APP_BASE_URL:'https://app.example.com',STRIPE_SECRET_KEY:'sk_test_stale',STRIPE_STANDARD_PRICE_ID:'price_Mock',
  STRIPE_WEBHOOK_SECRET:'whsec_mock'};

test('billing mode defaults off, local Sandbox is explicit with legacy Stage 3 compatibility',()=>{
  assert.equal(resolveBillingMode({}),'off');
  assert.equal(resolveBillingMode(prod),'off');
  assert.equal(resolveBillingMode({...prod,STRIPE_SECRET_KEY:'sk_live_mock'}),'off');
  assert.equal(resolveBillingMode(local),'sandbox');
  assert.equal(resolveBillingMode({...local,LUQTECH_BILLING_MODE:undefined}),'sandbox');
  assert.equal(resolveBillingMode({...local,LUQTECH_BILLING_MODE:'off',LUQTECH_ACCESS_MODE:'off'}),'off');
  assert.equal(accessEnabled({...local,LUQTECH_ACCESS_MODE:'off'}),false);
  assert.equal(accessEnabled(local),true);
  assert.throws(()=>accessEnabled({...local,LUQTECH_BILLING_MODE:'off'}));
});
test('reject live or unknown mode and reject Sandbox on any non-local production target',()=>{
  for(const override of [{NODE_ENV:'production'},{RAILWAY_ENVIRONMENT_NAME:'production'},
    {DB_NAME:'railway'},{DB_HOST:'mysql.railway.internal'},{APP_BASE_URL:'https://app.example.com'},
    {LUQTECH_BILLING_MODE:'live'},{LUQTECH_BILLING_MODE:'typo'}]){
    assert.throws(()=>createBillingService({pool:{},env:{...local,...override}}));
  }
  assert.throws(()=>createBillingService({pool:{},env:{...prod,LUQTECH_BILLING_MODE:'live'}}));
  assert.throws(()=>createBillingService({pool:{},env:{...prod,LUQTECH_ACCESS_MODE:'sandbox'}}));
  assert.throws(()=>createBillingService({pool:{},env:{...prod,LUQTECH_ACCESS_MODE:'live'}}));
});
test('billing off never opens a billing DB transaction or initializes a Stripe client, even with stale keys',async()=>{
  let calls=0;
  const forbidden=()=>{calls++;throw Error('Must not run');};
  for(const env of [prod,{...prod,STRIPE_SECRET_KEY:'sk_live_mock'}, {...local,LUQTECH_BILLING_MODE:'off',LUQTECH_ACCESS_MODE:'off'}]){
    const service=createBillingService({pool:{getConnection:forbidden},env,createStripe:forbidden});
    for(const state of [await service.status(1),await service.refresh(1)]){
      assert.equal(state.billing_mode,'off');assert.equal(state.status,'disabled');
      assert.equal(state.can_subscribe,false);assert.equal(state.can_manage,false);
    }
    await assert.rejects(service.checkout(1),{status:503});
    await assert.rejects(service.confirm(1,'cs_test_Mock'),{status:503});
    await assert.rejects(service.portal(1),{status:503});
    await assert.rejects(service.webhook(Buffer.from('{}'),'fake'),{status:503});
    const access=await createAccessService({pool:{query:forbidden},enabled:accessEnabled(env)})({company_id:1});
    assert.equal(access.enabled,false);assert.equal(access.mode,'full');
  }
  assert.equal(calls,0);
});
test('off mode HTTP blocks direct payment and webhook requests, preserves selected-admin controls and origin validation',async()=>{
  const forbidden=()=>{throw Error('Unexpected provider or DB call');};
  const service=createBillingService({pool:{getConnection:forbidden},env:prod,createStripe:forbidden});
  let updates=0;
  const permissions={canManage:async u=>u.id===1,list:async()=>({selected_ids:['1','2']}),
    replace:async()=>{updates++;return {success:true};}};
  const app=express();
  app.post('/api/stripe/webhook',express.raw({type:'application/json'}),createWebhookHandler(service));
  app.use(express.json());
  app.use((req,_res,next)=>{req.user=req.get('x-test-user')==='guest'?null:{id:req.get('x-test-user')==='ordinary'?2:1,is_admin:1,company_id:1};next();});
  app.use('/api',createBillingRouter({service,permissions,env:prod}));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const base='http://127.0.0.1:'+server.address().port+'/api';
  const req=(method,path,headers={})=>fetch(base+path,{method,headers:{Origin:prod.APP_BASE_URL,'Content-Type':'application/json',...headers},
    ...(method==='GET'?{}:{body:'{}'})});
  try{
    assert.equal((await (await req('GET','/billing/status')).json()).status,'disabled');
    assert.equal((await (await req('POST','/billing/refresh')).json()).status,'disabled');
    for(const path of ['/create-checkout-session','/billing/confirm','/billing/portal','/stripe/webhook'])
      assert.equal((await req('POST',path)).status,503);
    assert.equal((await req('GET','/billing/status',{'x-test-user':'ordinary'})).status,403);
    assert.equal((await req('GET','/billing/status',{'x-test-user':'guest'})).status,401);
    assert.equal((await req('GET','/billing/admins')).status,200);
    assert.equal((await req('POST','/billing/admins',{Origin:'https://foreign.example'})).status,403);
    assert.equal((await req('POST','/billing/admins',{'x-test-user':'ordinary'})).status,403);
    assert.equal((await req('POST','/billing/admins')).status,200);
    assert.equal(updates,1);
    assert.throws(()=>appOrigin({...prod,APP_BASE_URL:'http://app.example.com'}));
  }finally{await new Promise(r=>server.close(r));}
});
