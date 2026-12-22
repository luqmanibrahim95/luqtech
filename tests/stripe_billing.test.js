const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const {createBillingService,config,canonicalSubscription,checkoutParams} = require('../utils/stripe_billing_service');
const {createBillingRouter,createWebhookHandler} = require('../routes/stripe_billing');

const ENV={LUQTECH_BILLING_MODE:'sandbox',DB_HOST:'127.0.0.1',DB_NAME:'luqtech_testing-261211',APP_BASE_URL:'http://localhost:3000',STRIPE_SECRET_KEY:'sk_test_mock',STRIPE_STANDARD_PRICE_ID:'price_Standard',STRIPE_WEBHOOK_SECRET:'whsec_mock'};
const price={id:ENV.STRIPE_STANDARD_PRICE_ID,active:true,livemode:false,currency:'myr',unit_amount:42000,type:'recurring',billing_scheme:'per_unit',recurring:{interval:'month',interval_count:1,usage_type:'licensed'}};
const makeSub=(id='sub_Test',status='active',company='42',customer='cus_Test')=>({id,created:1,livemode:false,status,metadata:{company_id:company},customer,cancel_at_period_end:false,items:{has_more:false,data:[{price,quantity:1,current_period_start:1800000000,current_period_end:1802678400}]}});
const makeSession=(id='cs_test_First',sub=null,customer='cus_Test',company='42')=>({id,livemode:false,mode:'subscription',client_reference_id:company,metadata:{company_id:company},customer,subscription:sub,status:sub?'complete':'open',url:'https://checkout.stripe.com/c/pay/'+id});
function fixture({legacy=false,env=ENV}={}) {
  const companies=new Map([['42',{id:42,company_name:'Test Company'}],['43',{id:43,company_name:'Other Company'}]]);
  const records=new Map(), subs=new Map(), sessions=new Map();
  if(legacy){subs.set('sub_Test',makeSub());sessions.set('cs_test_First',makeSession('cs_test_First','sub_Test'));}
  let lock=Promise.resolve(), creates=0, customers=0, portalCustomer=null, currentPrice=price;
  const pool={getConnection:async()=>{
    let releaseLock, snapshot;
    return {
      async beginTransaction(){const prior=lock;lock=new Promise(resolve=>releaseLock=resolve);await prior;snapshot=structuredClone(records);},
      async query(sql,args){
        if(sql.startsWith('SELECT id, company_name')) return [[companies.get(String(args[0]))].filter(Boolean)];
        if(sql.startsWith('INSERT INTO luqtech_company_billing')) {if(!records.has(String(args[0]))) records.set(String(args[0]),{company_id:args[0],provider_mode:args[1],status:'none'});return [{}];}
        if(sql.startsWith('SELECT * FROM luqtech_company_billing')) return [[{...records.get(String(args[0]))}]];
        if(sql.startsWith('UPDATE luqtech_company_billing')) {const fields=sql.match(/SET (.*) WHERE/)[1].split(', ').map(p=>p.split(' = ')[0]); const r=records.get(String(args.at(-1)));fields.forEach((k,i)=>r[k]=args[i]);return [{}];}
        throw Error('Unexpected SQL');
      },
      async commit(){},async rollback(){records.clear();snapshot?.forEach((v,k)=>records.set(k,v));},release(){releaseLock?.();}
    };
  }};
  const stripe={
    prices:{retrieve:async()=>currentPrice},
    subscriptions:{
      retrieve:async id=>{if(!subs.has(id))throw Error('not found');return structuredClone(subs.get(id));},
      list:async({customer})=>({data:[...subs.values()].filter(s=>s.customer===customer),has_more:false}),
      search:async({query})=>({data:[...subs.values()].filter(s=>query.endsWith(':"'+s.metadata.company_id+'"')),has_more:false})
    },
    customers:{create:async()=>{customers++;return {id:'cus_Test',livemode:false};}},
    checkout:{sessions:{
      list:async({customer,status})=>({data:[...sessions.values()].filter(s=>s.customer===customer&&s.status===status),has_more:false}),
      retrieve:async id=>{if(!sessions.has(id))throw Error('not found');return structuredClone(sessions.get(id));},
      create:async(params)=>{assert.equal(params.customer,'cus_Test');assert.equal(params.client_reference_id,'42');assert.equal(params.line_items[0].price,ENV.STRIPE_STANDARD_PRICE_ID);const s=makeSession('cs_test_New'+ ++creates);sessions.set(s.id,s);return s;}
    }},
    billingPortal:{sessions:{create:async({customer})=>{portalCustomer=customer;return {livemode:false,url:'https://billing.stripe.com/p/session/test'};}}},
    webhooks:{constructEvent:(raw,sig)=>{if(sig!=='mock-valid')throw Error('signature');return JSON.parse(raw.toString());}}
  };
  const service=createBillingService({pool,env,createStripe:()=>stripe});
  return {service,records,subs,sessions,stats:()=>({creates,customers,portalCustomer}),setPrice:v=>currentPrice=v};
}
test('legacy Sandbox payment maps to company, active subscription blocks another Checkout',async()=>{
  const f=fixture({legacy:true});
  const status=await f.service.refresh(42);
  assert.equal(status.status,'active');assert.equal(status.can_subscribe,false);assert.equal(status.can_manage,true);
  assert.equal(f.records.get('42').stripe_subscription_id,'sub_Test');
  await assert.rejects(f.service.checkout(42),{status:409});assert.equal(f.stats().creates,0);
});
test('company checkout reuses the customer and open session, including concurrent requests',async()=>{
  const f=fixture();
  const [a,b]=await Promise.all([f.service.checkout(42),f.service.checkout(42)]);
  assert.equal(a.url,b.url);assert.equal(f.stats().customers,1);assert.equal(f.stats().creates,1);
  assert.equal((await f.service.refresh(42)).status,'pending_checkout');
});
test('trusted session confirmation imports subscription; wrong company rejected',async()=>{
  const f=fixture({legacy:true});
  await assert.rejects(f.service.confirm(43,'cs_test_First'),{status:403});
  assert.equal((await f.service.confirm(42,'cs_test_First')).status,'active');
  await assert.rejects(f.service.confirm(42,'cs_live_First'),{status:400});
});
test('wrong price rejected before create',async()=>{
  const f=fixture();f.setPrice({...price,unit_amount:4200});
  await assert.rejects(f.service.checkout(42),{status:503});assert.equal(f.stats().creates,0);
});
test('portal uses verified stored customer, not browser input',async()=>{
  const f=fixture({legacy:true});
  assert.match((await f.service.portal(42)).url,/billing.stripe.com/);
  assert.equal(f.stats().portalCustomer,'cus_Test');
  await assert.rejects(f.service.portal(43),{status:409});
});
test('webhook rejects bad signatures and live events, re-fetches current status on replay',async()=>{
  const f=fixture({legacy:true});
  const event={livemode:false,type:'customer.subscription.updated',data:{object:{id:'sub_Test',status:'active'}}};
  const raw=Buffer.from(JSON.stringify(event));
  await assert.rejects(f.service.webhook(raw,'bad'),{status:400});
  await assert.rejects(f.service.webhook(Buffer.from(JSON.stringify({...event,livemode:true})),'mock-valid'),{status:400});
  f.subs.get('sub_Test').status='past_due';
  await f.service.webhook(raw,'mock-valid');
  assert.equal((await f.service.status(42)).status,'past_due');
  f.subs.get('sub_Test').status='canceled';
  await f.service.webhook(raw,'mock-valid');
  assert.equal((await f.service.status(42)).status,'canceled');
});
test('normalizes classic and flexible period-end cancellation, but not arbitrary cancel dates',()=>{
  const sub=makeSub();
  const parse=s=>canonicalSubscription(s,42,ENV.STRIPE_STANDARD_PRICE_ID);
  const end=sub.items.data[0].current_period_end;
  assert.equal(parse({...sub,cancel_at_period_end:true}).cancel_at_period_end,1);
  assert.equal(parse({...sub,billing_mode:{type:'flexible'},cancel_at:end}).cancel_at_period_end,1);
  assert.equal(parse({...sub,cancel_at:null}).cancel_at_period_end,0);
  assert.equal(parse({...sub,cancel_at:end+86400}).cancel_at_period_end,0);
  assert.equal(parse({...sub,cancel_at:end-86400}).cancel_at_period_end,0);
  assert.equal(parse({...sub,cancel_at:null,items:{has_more:false,data:[{price,quantity:1}]}}).cancel_at_period_end,0);
});
test('flexible cancellation and reactivation sync through webhook without manual refresh',async()=>{
  const f=fixture({legacy:true});
  await f.service.refresh(42);
  const sub=f.subs.get('sub_Test');
  sub.billing_mode={type:'flexible'};
  sub.cancel_at_period_end=false;
  sub.cancel_at=1800500370;
  sub.items.data[0].current_period_end=1800500370;
  const event=Buffer.from(JSON.stringify({livemode:false,type:'customer.subscription.updated',data:{object:{id:sub.id}}}));
  await f.service.webhook(event,'mock-valid');
  assert.equal(f.records.get('42').status,'active');
  assert.equal(f.records.get('42').cancel_at_period_end,1);
  assert.equal((await f.service.status(42)).cancel_at_period_end,true);
  sub.cancel_at=null;
  await f.service.webhook(event,'mock-valid');
  assert.equal(f.records.get('42').cancel_at_period_end,0);
  assert.equal((await f.service.status(42)).cancel_at_period_end,false);
});
test('validates company metadata and price and checks Sandbox configuration',()=>{
  assert.throws(()=>config({...ENV,STRIPE_SECRET_KEY:'sk_live_mock'}),{status:503});
  assert.throws(()=>canonicalSubscription(makeSub(),43,ENV.STRIPE_STANDARD_PRICE_ID),{status:409});
  assert.throws(()=>canonicalSubscription(makeSub(),42,'price_Other'),{status:409});
  assert.equal(checkoutParams(config(ENV),42,'cus_Test').ui_mode,'hosted_page');
});
test('HTTP routes require verified company admin and same-origin JSON; webhook raw body stays intact',async()=>{
  const calls=[];
  const service={status:async id=>({success:true,id}),checkout:async id=>{calls.push(id);return {success:true,url:'https://checkout.stripe.com/mock'};},webhook:async raw=>{assert.ok(Buffer.isBuffer(raw));calls.push('raw');}};
  const app=express();
  app.post('/api/stripe/webhook',express.raw({type:'application/json'}),createWebhookHandler(service));
  app.use(express.json());
  app.use((req,_res,next)=>{req.user=req.get('x-case')==='guest'?null:{id:6,is_admin:req.get('x-case')==='member'?0:1,company_id:42};next();});
  app.use('/api',createBillingRouter({service,permissions:{canManage:async()=>true},env:ENV}));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const origin='http://127.0.0.1:'+server.address().port;
  async function post(path,headers={}) {return fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:ENV.APP_BASE_URL,...headers},body:'{"company_id":43}'});}
  try {
    assert.equal((await post('/api/create-checkout-session',{'x-case':'guest'})).status,401);
    assert.equal((await post('/api/create-checkout-session',{'x-case':'member'})).status,403);
    assert.equal((await post('/api/create-checkout-session',{Origin:'https://foreign.example'})).status,403);
    assert.equal((await post('/api/create-checkout-session')).status,200);
    assert.equal((await post('/api/stripe/webhook')).status,200);
    assert.deepEqual(calls,[42,'raw']);
  }finally{await new Promise(r=>server.close(r));}
});

test('Stage 3 persists renewal grace history inside verified subscription sync',async()=>{
  const env={...ENV,LUQTECH_ACCESS_MODE:'sandbox',DB_HOST:'127.0.0.1',DB_NAME:'luqtech_testing-261211'};
  const f=fixture({legacy:true,env});
  await f.service.refresh(42);
  assert.equal(f.records.get('42').access_ever_active,1);
  const sub=f.subs.get('sub_Test');
  sub.status='past_due';
  sub.items.data[0].current_period_start=Math.floor(Date.now()/1000)-100;
  const raw=Buffer.from(JSON.stringify({livemode:false,type:'customer.subscription.updated',data:{object:{id:'sub_Test'}}}));
  await f.service.webhook(raw,'mock-valid');
  const first=f.records.get('42').access_past_due_since;
  assert.equal(first,sub.items.data[0].current_period_start);
  sub.items.data[0].current_period_start+=10;
  await f.service.webhook(raw,'mock-valid');
  assert.equal(f.records.get('42').access_past_due_since,first);
  sub.status='active';
  await f.service.webhook(raw,'mock-valid');
  assert.equal(f.records.get('42').access_past_due_since,null);
  assert.equal(f.records.get('42').access_ever_active,1);
});

// The renewal simulation was manually verified and then retired. All subsequent
// access checks use the real system time; no virtual-clock adapter remains.
const sandboxEnv={...ENV,LUQTECH_ACCESS_MODE:'sandbox',DB_HOST:'127.0.0.1',DB_NAME:'luqtech_testing-261211'};
const {createAccessService,GRACE_SECONDS,evaluate}=require('../utils/subscription_access');
const subscriptionEvent=(id,extra={})=>Buffer.from(JSON.stringify({livemode:false,type:'customer.subscription.updated',data:{object:{id,...extra}}}));
test('retired Test Clock environment configuration fails startup instead of silently changing time',()=>{
  for(const env of [sandboxEnv,ENV]) {
    assert.throws(()=>fixture({env:{...env,LUQTECH_SANDBOX_TEST_CLOCK_ID:'clock_Retired'}}),/Retired Sandbox Test Clock/);
  }
});
test('ordinary billing rejects simulated subscriptions; verified late simulation events cannot mutate any company',async()=>{
  const f=fixture({legacy:true,env:sandboxEnv});
  await f.service.refresh(42);
  const baseline=structuredClone(f.records.get('42'));
  const sim={...makeSub('sub_Sim','active','42','cus_Sim'),test_clock:'clock_Retired'};
  assert.throws(()=>canonicalSubscription(sim,42,ENV.STRIPE_STANDARD_PRICE_ID),{status:409});
  f.subs.set(sim.id,sim);
  await f.service.webhook(subscriptionEvent(sim.id),'mock-valid');
  const invoice=Buffer.from(JSON.stringify({livemode:false,type:'invoice.paid',data:{object:{parent:{subscription_details:{subscription:sim.id}}}}}));
  await f.service.webhook(invoice,'mock-valid');
  await f.service.webhook(subscriptionEvent('sub_Deleted',{test_clock:'clock_Retired'}),'mock-valid');
  await assert.rejects(f.service.webhook(subscriptionEvent('sub_Deleted',{test_clock:'clock_Retired'}),'bad'),{status:400});
  assert.deepEqual(f.records.get('42'),baseline);
  const other={...makeSub('sub_OtherSim','active','43','cus_Other'),test_clock:'clock_Retired'};
  f.subs.set(other.id,other);
  await assert.rejects(f.service.refresh(43),{status:409});
  assert.equal(f.records.has('43'),false);
});
test('real-time access, failed renewal retries, grace boundary and recovery remain functional without clock adapter',async()=>{
  const f=fixture({legacy:true,env:sandboxEnv});
  const sub=f.subs.get('sub_Test');
  const t=Math.floor(Date.now()/1000);
  const item=sub.items.data[0];
  item.current_period_start=t-100;item.current_period_end=t+100;
  await f.service.refresh(42);
  const pool={query:async(_sql,args)=>[[f.records.get(String(args[0]))].filter(Boolean)]};
  assert.equal((await createAccessService({pool,enabled:true})({company_id:42})).mode,'full');
  assert.equal(f.service.accessClock,undefined);
  sub.status='past_due';
  await f.service.webhook(subscriptionEvent(sub.id),'mock-valid');
  const first=f.records.get('42').access_past_due_since;
  assert.equal(first,t-100);
  await f.service.webhook(subscriptionEvent(sub.id),'mock-valid');
  assert.equal(f.records.get('42').access_past_due_since,first);
  const readAt=clock=>createAccessService({pool,enabled:true,clock:()=>clock})({company_id:42});
  assert.equal((await readAt(first+GRACE_SECONDS-1)).mode,'grace');
  assert.equal((await readAt(first+GRACE_SECONDS)).mode,'read_only');
  sub.status='active';
  await f.service.webhook(subscriptionEvent(sub.id),'mock-valid');
  assert.equal(f.records.get('42').access_past_due_since,null);
  assert.equal((await createAccessService({pool,enabled:true})({company_id:42})).mode,'full');
  // A retired, canceled simulation row cannot become full even when wall time
  // eventually reaches its old fictional billing period.
  const retired={...f.records.get('42'),status:'canceled',period_start:t+86400,period_end:t+2678400};
  assert.equal(evaluate(retired,t+86401).mode,'read_only');
  assert.equal(f.records.has('43'),false);
});
