'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const Stripe=require('stripe');
const {resolveBillingMode}=require('../utils/billing_environment');
const {accessEnabled,createAccessService}=require('../utils/subscription_access');
const {createBillingService,config}=require('../utils/stripe_billing_service');
const ENV={
  NODE_ENV:'production',RAILWAY_ENVIRONMENT_NAME:'production',RAILWAY_PROJECT_ID:'mock-project',RAILWAY_SERVICE_ID:'mock-service',
  DB_HOST:'mysql.railway.internal',DB_NAME:'railway',APP_BASE_URL:'https://luqtech.co',
  LUQTECH_BILLING_MODE:'live',LUQTECH_LIVE_BILLING_APPROVED:'yes',LUQTECH_ACCESS_MODE:'off',
  STRIPE_LIVE_SECRET_KEY:'sk_live_MockNeverUsed',STRIPE_LIVE_STANDARD_PRICE_ID:'price_LiveMock',
  STRIPE_LIVE_WEBHOOK_SECRET:'whsec_MockNeverUsed',STRIPE_LIVE_ACCOUNT_ID:'acct_Mock',
  STRIPE_LIVE_PORTAL_CONFIGURATION_ID:'bpc_Mock'
};
const meta=(id='42')=>({company_id:id,luqtech_instance:'luqtech-production-v1'});
const PRICE={id:ENV.STRIPE_LIVE_STANDARD_PRICE_ID,active:true,livemode:true,currency:'myr',unit_amount:42000,type:'recurring',
  billing_scheme:'per_unit',recurring:{interval:'month',interval_count:1,usage_type:'licensed'}};
const portalConfig={id:ENV.STRIPE_LIVE_PORTAL_CONFIGURATION_ID,livemode:true,active:true,login_page:{enabled:false},
  features:{invoice_history:{enabled:true},payment_method_update:{enabled:true},subscription_cancel:{enabled:true,mode:'at_period_end'},
    subscription_update:{enabled:false},subscription_pause:{enabled:false}}};
const sub=(id='sub_LiveMock',company='42',customer='cus_Live42')=>({id,metadata:meta(company),customer,livemode:true,status:'active',latest_invoice:'in_'+id.slice(4),
  collection_method:'charge_automatically',items:{has_more:false,data:[{price:structuredClone(PRICE),quantity:1,
    current_period_start:Math.floor(Date.now()/1000)-10,current_period_end:Math.floor(Date.now()/1000)+2592000}]},cancel_at_period_end:false});
function fixture({env=ENV}={}){
  const rows=new Map(),customers=new Map(),subscriptions=new Map(),sessions=new Map(),calls=[];
  const settings={account:{id:ENV.STRIPE_LIVE_ACCOUNT_ID,charges_enabled:true},price:structuredClone(PRICE),portal:structuredClone(portalConfig),invoiceStatus:'paid',invoicePaidAmount:42000};
  let lock=Promise.resolve(), created=0;
  const clone=structuredClone;
  const pool={getConnection:async()=>{
    let unlock,snapshot;
    return {
      async beginTransaction(){const prior=lock;lock=new Promise(r=>unlock=r);await prior;snapshot=clone(rows);},
      async query(sql,args){
        const id=String(args[0]);
        if(sql.startsWith('SELECT id, company_name'))return [[['42','43'].includes(id)?{id:Number(id),company_name:'Mock '+id}:null].filter(Boolean)];
        if(sql.startsWith('INSERT INTO luqtech_company_billing')){assert.ok(sql.includes('provider_mode'));if(!rows.has(id))rows.set(id,{company_id:Number(id),status:'none',provider_mode:args[1]});return [{}];}
        if(sql.startsWith('SELECT * FROM luqtech_company_billing'))return [[clone(rows.get(id))]];
        if(sql.startsWith('UPDATE luqtech_company_billing')){
          const keys=sql.match(/SET (.*) WHERE/)[1].split(', ').map(v=>v.split(' = ')[0]);
          assert.ok(!keys.includes('provider_mode'));keys.forEach((key,i)=>rows.get(String(args.at(-1)))[key]=args[i]);return [{}];
        }
        throw Error('Unexpected SQL: '+sql);
      },async commit(){},async rollback(){rows.clear();snapshot?.forEach((v,k)=>rows.set(k,v));},release(){unlock?.();}
    };
  }};
  // Use the actual installed SDK for signing/verification only, not networking.
  const localSignature=new Stripe('sk_test_mock');
  const stripe={
    accounts:{retrieve:async id=>{assert.equal(id,null);calls.push('account');return clone(settings.account);}},
    prices:{retrieve:async id=>{assert.equal(id,ENV.STRIPE_LIVE_STANDARD_PRICE_ID);calls.push('price');return clone(settings.price);}},
    customers:{
      create:async(params,opts)=>{calls.push('create_customer');assert.deepEqual(params.metadata,meta(params.metadata.company_id));
        assert.match(opts.idempotencyKey,/^luqtech-live-customer-v2-/);const id='cus_Live'+params.metadata.company_id;
        const c={id,livemode:true,metadata:params.metadata};customers.set(id,c);return clone(c);},
      retrieve:async id=>{calls.push('customer');assert.ok(customers.has(id));return clone(customers.get(id));}
    },
    subscriptions:{
      search:async()=>{throw Error('Live must never perform legacy metadata search');},
      retrieve:async id=>{calls.push('subscription');assert.ok(subscriptions.has(id));return clone(subscriptions.get(id));},
      list:async({customer})=>{calls.push('list_subscriptions');return {data:clone([...subscriptions.values()].filter(s=>s.customer===customer)),has_more:false};}
    },
    invoices:{retrieve:async id=>{
      const subscription=[...subscriptions.values()].find(s=>s.latest_invoice===id);
      assert.ok(subscription);calls.push('invoice');
      return {id,livemode:true,customer:subscription.customer,
        parent:{subscription_details:{subscription:subscription.id}},
        status:settings.invoiceStatus,currency:'myr',
        amount_paid:settings.invoicePaidAmount,amount_remaining:settings.invoiceStatus==='paid'?0:42000};
    }},
    checkout:{sessions:{
      list:async({customer,status})=>({data:clone([...sessions.values()].filter(s=>s.customer===customer&&s.status===status)),has_more:false}),
      retrieve:async id=>{calls.push('session');assert.ok(sessions.has(id));return clone(sessions.get(id));},
      create:async(params,opts)=>{
        calls.push('create_checkout');assert.equal(params.line_items[0].price,PRICE.id);assert.equal(params.line_items[0].quantity,1);
        assert.deepEqual(params.metadata,meta(params.client_reference_id));assert.deepEqual(params.subscription_data.metadata,params.metadata);
        assert.equal(params.success_url,'https://luqtech.co/dashboard.html?checkout=success&session_id={CHECKOUT_SESSION_ID}');
        assert.match(opts.idempotencyKey,/^luqtech-live-checkout-v2-/);
        const id='cs_live_Mock'+ ++created;
        const s={id,metadata:params.metadata,client_reference_id:params.client_reference_id,customer:params.customer,
          livemode:true,mode:'subscription',status:'open',url:'https://checkout.stripe.com/mock/'+id};
        sessions.set(id,s);return clone(s);
      }
    }},
    billingPortal:{
      configurations:{retrieve:async id=>{calls.push('portal_config');assert.equal(id,ENV.STRIPE_LIVE_PORTAL_CONFIGURATION_ID);return clone(settings.portal);}},
      sessions:{create:async params=>{calls.push('create_portal');assert.equal(params.configuration,ENV.STRIPE_LIVE_PORTAL_CONFIGURATION_ID);
        assert.equal(params.return_url,'https://luqtech.co/dashboard.html?page=billing');return {livemode:true,configuration:params.configuration,customer:params.customer,url:'https://billing.stripe.com/mock'};}}
    },
    webhooks:localSignature.webhooks
  };
  const service=createBillingService({pool,env,createStripe:key=>{assert.equal(key,env.STRIPE_LIVE_SECRET_KEY);return stripe;}});
  function event(id,overrides={}){
    const raw=Buffer.from(JSON.stringify({livemode:true,type:'customer.subscription.updated',data:{object:{id}},...overrides}));
    const sig=localSignature.webhooks.generateTestHeaderString({payload:raw.toString(),secret:ENV.STRIPE_LIVE_WEBHOOK_SECRET});
    return [raw,sig];
  }
  async function complete(){
    await service.checkout(42);
    const id=rows.get('42').stripe_checkout_session_id;
    const subscription=sub();subscriptions.set(subscription.id,subscription);
    Object.assign(sessions.get(id),{status:'complete',subscription:subscription.id});
    return id;
  }
  return {service,rows,customers,subscriptions,sessions,calls,settings,event,complete};
}

test('Live mode is opt-in, production-only, private DB, canonical origin, compatible access mode and separate credentials',()=>{
  assert.equal(resolveBillingMode(ENV),'live');assert.equal(accessEnabled(ENV),false);
  assert.equal(config(ENV).mode,'live');
  for(const override of [{LUQTECH_LIVE_BILLING_APPROVED:'no'},{NODE_ENV:'development'},{RAILWAY_ENVIRONMENT_NAME:'staging'},
    {RAILWAY_PROJECT_ID:''},{RAILWAY_SERVICE_ID:''},{DB_HOST:'127.0.0.1'},{DB_HOST:'public.proxy.rlwy.net'},
    {DB_NAME:'luqtech_testing-261211'},{APP_BASE_URL:'http://luqtech.co'},{APP_BASE_URL:'https://example.com'},{LUQTECH_ACCESS_MODE:'sandbox'}])
    assert.throws(()=>createBillingService({pool:{},env:{...ENV,...override}}));
  for(const override of [{STRIPE_LIVE_SECRET_KEY:'sk_test_mock'},{STRIPE_LIVE_STANDARD_PRICE_ID:''},
    {STRIPE_LIVE_WEBHOOK_SECRET:''},{STRIPE_LIVE_ACCOUNT_ID:''},{STRIPE_LIVE_PORTAL_CONFIGURATION_ID:''},
    {STRIPE_SECRET_KEY:'sk_test_stale'},{STRIPE_STANDARD_PRICE_ID:'price_Stale'},{STRIPE_WEBHOOK_SECRET:'whsec_stale'}])
    assert.throws(()=>createBillingService({pool:{},env:{...ENV,...override}}),{status:503});
  assert.equal(resolveBillingMode({...ENV,LUQTECH_BILLING_MODE:'off'}),'off');
});
test('Live restricted keys work with the same guards and mocked billing lifecycle; reject non-Live prefixes',async()=>{
  const env={...ENV,STRIPE_LIVE_SECRET_KEY:'rk_live_MockNeverUsed'};
  assert.equal(config(env).key,env.STRIPE_LIVE_SECRET_KEY);
  assert.doesNotThrow(()=>new Stripe(env.STRIPE_LIVE_SECRET_KEY));
  for(const key of ['rk_test_Mock','sk_test_Mock','pk_live_Mock','whsec_Mock','rk_live_','rk_live_invalid!','']){
    assert.throws(()=>config({...env,STRIPE_LIVE_SECRET_KEY:key}),{status:503});
  }
  assert.throws(()=>config({...env,LUQTECH_LIVE_BILLING_APPROVED:'no'}),{status:503});
  assert.throws(()=>config({...env,STRIPE_SECRET_KEY:'sk_test_stale'}),{status:503});
  const f=fixture({env});
  const id=await f.complete();
  assert.equal((await f.service.confirm(42,id)).status,'active');
  await f.service.webhook(...f.event('sub_LiveMock'));
  assert.match((await f.service.portal(42)).url,/billing.stripe.com/);
});
test('stored Sandbox and unclassified rows cannot be used or converted by Live billing',async()=>{
  for(const provider_mode of ['sandbox',null]){
    const f=fixture();const row={company_id:42,provider_mode,status:'active',stripe_customer_id:'cus_Test'};
    f.rows.set('42',structuredClone(row));
    for(const fn of ['status','refresh','checkout','portal'])await assert.rejects(f.service[fn](42),{status:409});
    assert.deepEqual(f.rows.get('42'),row);assert.deepEqual(f.calls,[]);
  }
});
test('Live account and plan must be validated before customer or Checkout creation',async()=>{
  const f=fixture();
  f.settings.account.id='acct_Wrong';await assert.rejects(f.service.checkout(42),{status:503});
  assert.deepEqual(f.calls,['account']);assert.equal(f.rows.size,0);
  f.settings.account.id=ENV.STRIPE_LIVE_ACCOUNT_ID;f.settings.price.livemode=false;
  await assert.rejects(f.service.checkout(42),{status:503});
  f.settings.price=structuredClone(PRICE);f.settings.price.unit_amount=4200;
  await assert.rejects(f.service.checkout(42),{status:503});
  assert.equal(f.customers.size,0);assert.equal(f.sessions.size,0);assert.equal(f.rows.size,0);
});
test('Live Checkout reuses company customer and open session; confirms only verified registered session',async()=>{
  const f=fixture();
  const [a,b]=await Promise.all([f.service.checkout(42),f.service.checkout(42)]);
  assert.equal(a.url,b.url);assert.equal(f.calls.filter(v=>v==='create_customer').length,1);
  assert.equal(f.calls.filter(v=>v==='create_checkout').length,1);
  const id=await f.complete();
  await assert.rejects(f.service.confirm(42,'cs_test_Mock'),{status:400});
  await assert.rejects(f.service.confirm(43,id),{status:403});
  await assert.rejects(f.service.confirm(42,'cs_live_Unregistered'),{status:403});
  const state=await f.service.confirm(42,id);
  assert.equal(state.billing_mode,'live');assert.equal(state.status,'active');assert.equal(state.can_subscribe,false);
  assert.equal(f.rows.get('42').provider_mode,'live');assert.equal(f.rows.get('42').access_ever_active,1);
  assert.equal(f.rows.has('43'),false);
  await assert.rejects(f.service.checkout(42),{status:409});
});
test('Live webhook validates real SDK signature, event mode and known customer, ignores unrelated subscriptions, converges on replay',async()=>{
  const f=fixture();await f.complete();
  const id='sub_LiveMock';
  const [raw,sig]=f.event(id);
  await assert.rejects(f.service.webhook(raw,'bad'),{status:400});
  await assert.rejects(f.service.webhook(...f.event(id,{livemode:false})),{status:400});
  await assert.rejects(f.service.webhook(...f.event(id,{account:'acct_Connected'})),{status:400});
  await f.service.webhook(raw,sig);assert.equal(f.rows.get('42').status,'active');
  const other=sub('sub_Other','43','cus_Unknown');f.subscriptions.set(other.id,other);
  await assert.rejects(f.service.webhook(...f.event(other.id)),{status:409});assert.equal(f.rows.has('43'),false);
  other.metadata={company_id:'43'};
  await f.service.webhook(...f.event(other.id));assert.equal(f.rows.has('43'),false);
  const s=f.subscriptions.get(id);s.status='past_due';await f.service.webhook(raw,sig);
  assert.equal(f.rows.get('42').status,'past_due');const since=f.rows.get('42').access_past_due_since;assert.ok(since);
  await f.service.webhook(raw,sig);assert.equal(f.rows.get('42').access_past_due_since,since);
  s.status='active';await f.service.webhook(raw,sig);assert.equal(f.rows.get('42').access_past_due_since,null);
  s.items.data[0].price.unit_amount=1;await assert.rejects(f.service.webhook(raw,sig),{status:409});
});
test('Live portal checks owned customer, approved configuration, and matching portal response',async()=>{
  const f=fixture();const id=await f.complete();await f.service.confirm(42,id);
  assert.match((await f.service.portal(42)).url,/billing.stripe.com/);
  f.settings.portal.login_page.enabled=true;await assert.rejects(f.service.portal(42),{status:503});
  f.settings.portal=structuredClone(portalConfig);f.settings.portal.features.subscription_update.enabled=true;
  await assert.rejects(f.service.portal(42),{status:503});
  f.settings.portal=structuredClone(portalConfig);f.customers.get('cus_Live42').metadata=meta('43');
  await assert.rejects(f.service.portal(42),{status:409});
  assert.equal(f.calls.filter(v=>v==='create_portal').length,1);
});
test('Sandbox access can never grant workspace based on Live or unclassified billing records',async()=>{
  const active={status:'active',stripe_subscription_id:'sub_Mock',synced_at:100,period_start:100,period_end:200,access_ever_active:1};
  for(const provider_mode of ['live',null,'sandbox']){
    const pool={query:async()=>[[{...active,provider_mode}]]};
    const state=await createAccessService({pool,enabled:true,clock:()=>150})({company_id:42});
    assert.equal(state.mode,provider_mode==='sandbox'?'full':'setup');
  }
});

test('Live HTTP Checkout cannot be triggered by an ordinary admin, guest, or foreign origin',async()=>{
  const express=require('express');
  const {createBillingRouter}=require('../routes/stripe_billing');
  const f=fixture();const app=express();
  app.use(express.json());
  app.use((req,_res,next)=>{const role=req.get('x-mock-role');req.user=role==='guest'?null:
    {id:role==='ordinary'?2:1,company_id:42,is_admin:1};next();});
  app.use('/api',createBillingRouter({service:f.service,permissions:{canManage:async u=>u.id===1},env:ENV}));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const endpoint='http://127.0.0.1:'+server.address().port+'/api/create-checkout-session';
  const post=(role,origin=ENV.APP_BASE_URL)=>fetch(endpoint,{method:'POST',headers:{
    'Content-Type':'application/json',Origin:origin,'x-mock-role':role},body:JSON.stringify({company_id:43,price:'price_Wrong'})});
  try{
    assert.equal((await post('guest')).status,401);
    assert.equal((await post('ordinary')).status,403);
    assert.equal((await post('selected','https://foreign.example')).status,403);
    assert.deepEqual(f.calls,[]);assert.equal(f.rows.size,0);
    assert.equal((await post('selected')).status,200);
    assert.ok(f.rows.has('42'));assert.equal(f.rows.has('43'),false);
    assert.equal(f.calls.filter(v=>v==='create_checkout').length,1);
  }finally{await new Promise(r=>server.close(r));}
});

test('Live enforcement is explicit and requires approved production billing',()=>{
  const env={...ENV,LUQTECH_ACCESS_MODE:'live',STRIPE_LIVE_SECRET_KEY:'rk_live_MockNeverUsed'};
  assert.equal(accessEnabled(env),true);
  assert.equal(resolveBillingMode(env),'live');
  assert.doesNotThrow(()=>createBillingService({pool:{},env}));
  for(const override of [{LUQTECH_BILLING_MODE:'off'},{LUQTECH_BILLING_MODE:'sandbox'},
    {LUQTECH_LIVE_BILLING_APPROVED:'no'},{STRIPE_LIVE_SECRET_KEY:'sk_test_mock'},
    {NODE_ENV:'development'},{DB_HOST:'127.0.0.1'},{RAILWAY_ENVIRONMENT_NAME:'staging'}])
    assert.throws(()=>accessEnabled({...env,...override}));
});
test('Live access admits paid Live company only, never a Sandbox or unknown row',async()=>{
  const active={status:'active',stripe_subscription_id:'sub_Mock',synced_at:100,period_start:100,period_end:200,access_ever_active:1};
  for(const provider_mode of ['live','sandbox',null]){
    const pool={query:async()=>[[{...active,provider_mode}]]};
    const state=await createAccessService({pool,enabled:true,providerMode:'live',clock:()=>150})({company_id:42});
    assert.equal(state.mode,provider_mode==='live'?'full':'setup');
  }
});
test('Live active provider status without a paid invoice cannot unlock initial workspace',async()=>{
  const f=fixture({env:{...ENV,LUQTECH_ACCESS_MODE:'live'}});
  const id=await f.complete();
  f.settings.invoiceStatus='open';
  f.settings.invoicePaidAmount=0;
  const getAccess=createAccessService({pool:{query:async(_sql,args)=>[[f.rows.get(String(args[0]))].filter(Boolean)]},enabled:true,providerMode:'live'});
  assert.equal((await f.service.confirm(42,id)).status,'incomplete');
  assert.equal(f.rows.get('42').access_ever_active,0);
  assert.equal((await getAccess({company_id:42})).mode,'setup');
  f.settings.invoiceStatus='paid';
  await f.service.webhook(...f.event('sub_LiveMock'));
  assert.equal((await getAccess({company_id:42})).mode,'setup'); // zero-value invoice
  f.settings.invoicePaidAmount=42000;
  await f.service.webhook(...f.event('sub_LiveMock',{type:'invoice.paid',data:{object:{parent:{subscription_details:{subscription:'sub_LiveMock'}}}}}));
  assert.equal((await getAccess({company_id:42})).mode,'full');
  assert.equal((await getAccess({company_id:43})).mode,'setup');
});
test('Live HTTP guard blocks unpaid users, including admins, before work and document handlers',async()=>{
  const express=require('express');
  const {createAccessMiddleware}=require('../middleware/subscription_access');
  const now=150;
  let row;
  let workCalls=0;
  const pool={query:async(_sql,args)=>[args[0]===42&&row?[row]:[]]};
  const access=createAccessMiddleware({pool,enabled:true,providerMode:'live',clock:()=>now});
  const app=express();
  app.use((req,res,next)=>{req.user={id:1,company_id:42,is_admin:req.get('x-role')==='member'?0:1};next();});
  app.use('/uploads/procedures',access.readDocument);
  app.use('/api',access.guard);
  app.get('/api/access/status',access.status);
  app.post('/api/create-checkout-session',(_req,res)=>res.sendStatus(200));
  app.use((_req,res)=>{workCalls++;res.sendStatus(200);});
  const server=app.listen(0,'127.0.0.1');
  await new Promise(r=>server.once('listening',r));
  const base='http://127.0.0.1:'+server.address().port;
  try{
    for(const role of ['admin','member']){
      for(const path of ['/api/planning-tasks','/api/forms/list','/api/procedures/list','/api/workspace/download/1','/uploads/procedures/a.pdf'])
        assert.equal((await fetch(base+path,{headers:{'x-role':role}})).status,402);
      assert.equal((await fetch(base+'/api/planning-tasks',{method:'POST',headers:{'x-role':role}})).status,402);
    }
    assert.equal((await fetch(base+'/api/create-checkout-session',{method:'POST'})).status,200);
    assert.equal(workCalls,0);
    row={provider_mode:'sandbox',status:'active',stripe_subscription_id:'sub_Test',synced_at:100,period_start:100,period_end:200,access_ever_active:1};
    assert.equal((await fetch(base+'/api/planning-tasks')).status,402);
    row.provider_mode='live';
    assert.equal((await fetch(base+'/api/planning-tasks')).status,200);
    row.status='canceled';
    assert.equal((await fetch(base+'/api/planning-tasks',{method:'POST'})).status,402);
    assert.equal((await fetch(base+'/api/planning-tasks')).status,200); // existing read-only recovery policy
  }finally{await new Promise(r=>server.close(r));}
});
