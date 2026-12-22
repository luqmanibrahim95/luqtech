'use strict';
const Stripe = require('stripe');
const crypto = require('crypto');
const {resolveBillingMode,appOrigin}=require('./billing_environment');
const {accessEnabled,accessHistory} = require('./subscription_access');

class BillingError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const TERMINAL = new Set(['canceled', 'incomplete_expired']);
const KNOWN = new Set(['active','trialing','incomplete','incomplete_expired','past_due','unpaid','paused','canceled']);
const idOf = (object) => typeof object === 'string' ? object : object?.id;
const timestamp = (value) => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null;
const asDate = value => timestamp(value) ? new Date(Number(value) * 1000).toISOString() : null;
const now = () => Math.floor(Date.now() / 1000);
const bool = value => Number(value) === 1 || value === true;
const validCompany = id => /^[1-9]\d{0,9}$/.test(String(id)) && Number(id) <= 2147483647;
const fail = (status, message) => { throw new BillingError(status, message); };
const safeLog = error => console.error('Stripe billing:', error?.type || error?.code || error?.name || 'Error');

const LIVE_MARKER = 'luqtech-production-v1';
const metadataFor = (companyId,mode) => ({company_id:String(companyId),...(mode==='live'?{luqtech_instance:LIVE_MARKER}:{})});
const metadataMatches = (object,companyId,mode) => object?.metadata?.company_id===String(companyId) &&
  (mode!=='live'||object?.metadata?.luqtech_instance===LIVE_MARKER);
const expectedLive = mode => mode==='live';
const validSessionId = (id,mode) => typeof id==='string' && id.length<=150 &&
  (mode==='live'?/^cs_live_[A-Za-z0-9]+$/:/^cs_test_[A-Za-z0-9]+$/).test(id);
const clean = value => String(value||'').trim();

function config(env = process.env) {
  let origin,mode;
  try {
    mode=resolveBillingMode(env);
    if(mode==='off') throw Error('Billing disabled');
    origin=appOrigin(env);
  } catch { fail(503,'Stripe billing is disabled or the billing environment is invalid.'); }
  if(mode==='live'){
    const key=clean(env.STRIPE_LIVE_SECRET_KEY),price=clean(env.STRIPE_LIVE_STANDARD_PRICE_ID),
      secret=clean(env.STRIPE_LIVE_WEBHOOK_SECRET),account=clean(env.STRIPE_LIVE_ACCOUNT_ID),
      portalConfig=clean(env.STRIPE_LIVE_PORTAL_CONFIGURATION_ID);
    // Live accepts both standard and least-privilege restricted Stripe server keys.
    if(!/^(?:sk|rk)_live_[A-Za-z0-9_]+$/.test(key)||!/^price_[A-Za-z0-9]+$/.test(price)||
      !/^whsec_[A-Za-z0-9_]+$/.test(secret)||!/^acct_[A-Za-z0-9]+$/.test(account)||
      !/^bpc_[A-Za-z0-9]+$/.test(portalConfig)||
      [env.STRIPE_SECRET_KEY,env.STRIPE_STANDARD_PRICE_ID,env.STRIPE_WEBHOOK_SECRET].some(value=>clean(value))){
      fail(503,'Stripe Live configuration is incomplete or contains legacy Sandbox variables.');
    }
    return {origin,mode,key,price,secret,account,portalConfig};
  }
  const key=clean(env.STRIPE_SECRET_KEY),price=clean(env.STRIPE_STANDARD_PRICE_ID);
  if(!key.startsWith('sk_test_')||!/^price_[A-Za-z0-9]+$/.test(price)){
    fail(503,'Stripe Sandbox configuration is missing.');
  }
  return {origin,mode,key,price,secret:clean(env.STRIPE_WEBHOOK_SECRET)};
}

function validPrice(price, expected, mode='sandbox', requireActive=true) {
  return price?.id === expected && price.livemode === expectedLive(mode) && (!requireActive||price.active === true) &&
    price.currency === 'myr' && price.unit_amount === 42000 && price.type === 'recurring' &&
    price.billing_scheme === 'per_unit' && price.recurring?.interval === 'month' &&
    price.recurring?.interval_count === 1 && price.recurring?.usage_type === 'licensed' &&
    !price.transform_quantity && !price.custom_unit_amount && !price.tiers_mode;
}

function canonicalSubscription(subscription, companyId, priceId, mode='sandbox') {
  // Ordinary billing cannot adopt a virtual-time subscription.
  if (subscription?.test_clock) fail(409, 'Simulated subscription is retired. Use a separate ordinary Sandbox company for billing.');
  const item = subscription?.items?.data?.[0];
  if (!subscription || subscription.livemode !== expectedLive(mode) || !metadataMatches(subscription,companyId,mode) ||
      !subscription.id?.startsWith('sub_') || !idOf(subscription.customer)?.startsWith('cus_') ||
      subscription.items?.has_more || subscription.items?.data?.length !== 1 ||
      idOf(item?.price) !== priceId || (mode==='live'&&(!validPrice(item?.price,priceId,mode,false)||subscription.collection_method!=='charge_automatically')) || item.quantity !== 1 || !KNOWN.has(subscription.status)) {
    fail(409, 'Stripe subscription does not match this company or Standard Plan. Review in Stripe before proceeding.');
  }
  const periodEnd = timestamp(item.current_period_end ?? subscription.current_period_end);
  const cancelAt = timestamp(subscription.cancel_at);
  // Flexible Billing can schedule a period-end cancellation via cancel_at
  // while cancel_at_period_end is false. Do not mistake other dates for period end.
  const endsAtPeriodEnd = subscription.cancel_at_period_end === true ||
    (cancelAt !== null && periodEnd !== null && cancelAt === periodEnd);
  return {
    stripe_customer_id: idOf(subscription.customer), stripe_subscription_id: subscription.id,
    status: subscription.status, period_start: timestamp(item.current_period_start ?? subscription.current_period_start),
    period_end: periodEnd,
    cancel_at_period_end: endsAtPeriodEnd ? 1 : 0, synced_at: now()
  };
}

function sessionMatches(session, companyId, customerId = null, mode='sandbox') {
  return session?.livemode === expectedLive(mode) && validSessionId(session.id,mode) && session.mode === 'subscription' && metadataMatches(session,companyId,mode) &&
    session.client_reference_id === String(companyId) && (!customerId || idOf(session.customer) === customerId);
}

function checkoutParams(cfg, companyId, customerId) {
  return { ui_mode:'hosted_page', mode:'subscription', customer:customerId,
    customer_update: { address: 'auto', name: 'auto' },
    billing_address_collection:'required', phone_number_collection:{enabled:false},
    automatic_tax:{enabled:false}, allow_promotion_codes:false, payment_method_collection:'always',
    submit_type:'auto', name_collection:{business:{enabled:true}}, integration_identifier:'hosted_web_0001',
    origin_context:'web', adaptive_pricing:{enabled:false},
    success_url:cfg.origin+'/dashboard.html?checkout=success&session_id={CHECKOUT_SESSION_ID}',
    cancel_url:cfg.origin+'/dashboard.html?checkout=cancelled',
    line_items:[{price:cfg.price,quantity:1}],client_reference_id:String(companyId),
    metadata:metadataFor(companyId,cfg.mode),subscription_data:{metadata:metadataFor(companyId,cfg.mode)} };
}

function publicState(company, row) {
  const status = row.status || 'none';
  return {success:true, billing_mode:row.provider_mode, company_name:company.company_name, status,
    subscription:Boolean(row.stripe_subscription_id), can_subscribe:status==='none'||status==='pending_checkout'||TERMINAL.has(status),
    can_manage:Boolean(row.stripe_customer_id && row.stripe_subscription_id),
    period_start:asDate(row.period_start), period_end:asDate(row.period_end),
    cancel_at_period_end:bool(row.cancel_at_period_end), synced_at:asDate(row.synced_at)};
}

function createBillingService({pool, env=process.env, createStripe=key=>new Stripe(key,{timeout:12000,maxNetworkRetries:1})}) {
  const mode=resolveBillingMode(env);
  accessEnabled(env); // Validate enforcement even when this service is constructed alone.
  if(mode==='live')config(env); // Fail startup on incomplete live configuration without a network call.
  const columns = new Set(['stripe_customer_id','stripe_subscription_id','stripe_checkout_session_id','status','period_start','period_end','cancel_at_period_end','synced_at','access_ever_active','access_past_due_since']);
  const context = () => {
    if(mode==='off')fail(503,'Stripe billing is disabled.');
    const cfg=config(env);
    if(cfg.mode!==mode)fail(503,'Billing mode changed; restart and review configuration.');
    return {cfg,stripe:createStripe(cfg.key)};
  };
  async function verifyAccount(c){
    if(mode!=='live')return;
    const account=await c.stripe.accounts.retrieve(null);
    if(account?.id!==c.cfg.account||account.charges_enabled!==true)
      fail(503,'Stripe Live account identity or payment capability does not match configuration.');
  }
  async function verifyCustomer(c,ctx){
    if(mode!=='live'||!ctx.row.stripe_customer_id)return;
    const customer=await c.stripe.customers.retrieve(ctx.row.stripe_customer_id);
    if(customer?.id!==ctx.row.stripe_customer_id||customer.deleted||customer.livemode!==true||
      !metadataMatches(customer,ctx.company.id,mode)||customer.test_clock)
      fail(409,'Stripe Live customer does not match the stored company identity.');
  }
  async function verifyPortal(c){
    if(mode!=='live')return;
    const portal=await c.stripe.billingPortal.configurations.retrieve(c.cfg.portalConfig);
    const features=portal?.features;
    if(portal?.id!==c.cfg.portalConfig||portal.livemode!==true||portal.active!==true||
      portal.login_page?.enabled!==false||features?.invoice_history?.enabled!==true||
      features?.payment_method_update?.enabled!==true||features?.subscription_cancel?.enabled!==true||
      features?.subscription_cancel?.mode!=='at_period_end'||features?.subscription_update?.enabled!==false||
      features?.subscription_pause?.enabled!==false)
      fail(503,'Review the approved Live Customer Portal configuration before proceeding.');
  }

  async function withCompany(id, fn) {
    if (!validCompany(id)) fail(400,'Invalid company.');
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [companies] = await conn.query('SELECT id, company_name FROM companies WHERE id = ? FOR UPDATE',[id]);
      if (!companies.length) fail(404,'Company does not exist.');
      await conn.query('INSERT INTO luqtech_company_billing (company_id,provider_mode) VALUES (?,?) ON DUPLICATE KEY UPDATE company_id=company_id',[id,mode]);
      const [rows] = await conn.query('SELECT * FROM luqtech_company_billing WHERE company_id = ? FOR UPDATE',[id]);
      const row = rows[0];
      if(!row||row.provider_mode!==mode)fail(409,'Billing record belongs to another environment or is unclassified. No automatic conversion is allowed.');
      const save = async fields => {
        const entries=Object.entries(fields);
        if (!entries.length || entries.some(([key])=>!columns.has(key))) throw Error('Invalid billing columns');
        await conn.query('UPDATE luqtech_company_billing SET '+entries.map(([key])=>key+' = ?').join(', ')+' WHERE company_id = ?',
          [...entries.map(([,value])=>value),id]);
        Object.assign(row, fields);
      };
      const value=await fn({company:companies[0],row,save});
      await conn.commit();
      return value;
    } catch (error) { await conn.rollback().catch(()=>{}); throw error; }
    finally { conn.release(); }
  }

  async function adopt({stripe,cfg}, ctx, sub) {
    const values=canonicalSubscription(sub,ctx.company.id,cfg.price,mode);
    if(mode==='live'&&!ctx.row.stripe_customer_id)fail(409,'No previously registered Live customer identity for this company.');
    if (ctx.row.stripe_customer_id && ctx.row.stripe_customer_id!==values.stripe_customer_id)
      fail(409,'Stripe customer conflicts with the existing company billing record.');
    if (ctx.row.stripe_subscription_id && ctx.row.stripe_subscription_id!==sub.id) {
      if (TERMINAL.has(sub.status)) return; // older terminal event cannot replace current subscription
      const current=await stripe.subscriptions.retrieve(ctx.row.stripe_subscription_id);
      canonicalSubscription(current,ctx.company.id,cfg.price,mode);
      if (!TERMINAL.has(current.status)) fail(409,'Multiple subscriptions found for this company. Review in Stripe.');
    }
    // A delayed payment method may report an active subscription before its
    // initial invoice is paid. Never grant Live access on that alone.
    if(mode==='live'&&values.status==='active'){
      const invoiceId=idOf(sub.latest_invoice);
      const invoice=invoiceId?.startsWith('in_') ? await stripe.invoices.retrieve(invoiceId) : null;
      if(invoice && (invoice.id!==invoiceId||invoice.livemode!==true||
        idOf(invoice.customer)!==values.stripe_customer_id||
        idOf(invoice.parent?.subscription_details?.subscription??invoice.subscription)!==sub.id)){
        fail(409,'Stripe invoice does not match this Live subscription.');
      }
      const paid=invoice?.status==='paid'&&invoice.currency==='myr'&&
        Number(invoice.amount_paid)>0&&invoice.amount_remaining===0;
      if(!paid)values.status=bool(ctx.row.access_ever_active)?'past_due':'incomplete';
    }
    await ctx.save({...values,...accessHistory(ctx.row,values)});
  }

  async function reconcile(context, ctx) {
    const {stripe,cfg}=context;
    await verifyCustomer(context,ctx);
    if (ctx.row.stripe_subscription_id) {
      const sub=await stripe.subscriptions.retrieve(ctx.row.stripe_subscription_id);
      await adopt(context,ctx,sub);
    }
    if (ctx.row.stripe_customer_id) {
      // Customer list is used for the current billing identity; search is legacy recovery only.
      const list=await stripe.subscriptions.list({customer:ctx.row.stripe_customer_id,status:'all',limit:100});
      if (list.has_more) fail(409,'Too many subscription records. Review in Stripe.');
      const current=list.data.filter(s=>!TERMINAL.has(s.status));
      if (current.length>1) fail(409,'Multiple active or pending subscriptions found. Review in Stripe.');
      if (current.length) await adopt(context,ctx,await stripe.subscriptions.retrieve(current[0].id));
    } else if(mode==='sandbox') {
      // Recover the Stage 1 test subscription using verified metadata; search may be delayed.
      const result=await stripe.subscriptions.search({query:'metadata["company_id"]:"'+String(ctx.company.id)+'"',limit:100});
      if (result.has_more) fail(409,'Too many matching Stripe records. Review in Stripe.');
      const matches=result.data.filter(s=>s.metadata?.company_id===String(ctx.company.id)&&s.livemode===false);
      const current=matches.filter(s=>!TERMINAL.has(s.status));
      if(current.length>1) fail(409,'Multiple matching Stripe subscriptions. Review before continuing.');
      const selected=current[0] || matches.sort((a,b)=>b.created-a.created)[0];
      if(selected) await adopt(context,ctx,await stripe.subscriptions.retrieve(selected.id));
    }
    if (ctx.row.stripe_checkout_session_id && (!ctx.row.stripe_subscription_id || TERMINAL.has(ctx.row.status) || ctx.row.status==='pending_checkout')) {
      const session=await stripe.checkout.sessions.retrieve(ctx.row.stripe_checkout_session_id);
      if (!sessionMatches(session,ctx.company.id,ctx.row.stripe_customer_id,mode)) fail(409,'Checkout record mismatch.');
      if (session.status==='complete' && session.subscription)
        await adopt(context,ctx,await stripe.subscriptions.retrieve(idOf(session.subscription)));
      else if (session.status==='open') await ctx.save({status:'pending_checkout',synced_at:now()});
      else if (!ctx.row.stripe_subscription_id) await ctx.save({status:'none',synced_at:now()});
    }
    await ctx.save({synced_at:now()});
    return publicState(ctx.company,ctx.row);
  }

  async function ensureCustomer(context,ctx) {
    const {stripe}=context;
    if(ctx.row.stripe_customer_id) return ctx.row.stripe_customer_id;
    const companyId=String(ctx.company.id);
    const customer=await stripe.customers.create({name:ctx.company.company_name,metadata:metadataFor(companyId,mode)},
      {idempotencyKey:'luqtech-'+mode+'-customer-v2-'+companyId});
    if(customer.livemode!==expectedLive(mode)||!customer.id?.startsWith('cus_')||(mode==='live'&&!metadataMatches(customer,companyId,mode))) fail(502,'Invalid Stripe customer.');
    await ctx.save({stripe_customer_id:customer.id});
    return customer.id;
  }

  function disabledState(companyId){
    if(!validCompany(companyId)) fail(400,'Invalid company.');
    return {success:true,billing_mode:'off',status:'disabled',subscription:false,
      can_subscribe:false,can_manage:false,period_start:null,period_end:null,
      cancel_at_period_end:false,synced_at:null};
  }
  async function status(companyId) {
    if(mode==='off')return disabledState(companyId);
    if(config(env).mode!==mode)fail(503,'Billing mode changed; restart and review configuration.');
    return withCompany(companyId,ctx=>publicState(ctx.company,ctx.row));
  }
  async function refresh(companyId) {
    if(mode==='off')return disabledState(companyId);
    const c=context();
    return withCompany(companyId,async ctx=>{await verifyAccount(c);return reconcile(c,ctx);});
  }
  async function confirm(companyId,sessionId) {
    const c=context();
    if(!validSessionId(sessionId,mode)) fail(400,'Invalid Checkout session ID for this billing environment.');
    return withCompany(companyId,async ctx=>{
      if(mode==='live'&&(!ctx.row.stripe_customer_id||ctx.row.stripe_checkout_session_id!==sessionId))fail(403,'Checkout session is not registered to this company.');
      await verifyAccount(c);
      await verifyCustomer(c,ctx);
      const session=await c.stripe.checkout.sessions.retrieve(sessionId);
      if(session.id!==sessionId||!sessionMatches(session,companyId,ctx.row.stripe_customer_id,mode)) fail(403,'Checkout session does not belong to this company.');
      if(session.status!=='complete'||!session.subscription) fail(409,'Checkout is not completed yet.');
      await adopt(c,ctx,await c.stripe.subscriptions.retrieve(idOf(session.subscription)));
      await ctx.save({stripe_checkout_session_id:session.id});
      return publicState(ctx.company,ctx.row);
    });
  }

  async function checkout(companyId) {
    const c=context();
    // Commit the identity before creating Checkout so a retry can reuse its customer.
    const identity=await withCompany(companyId,async ctx=>{
      await verifyAccount(c);
      if(mode==='live'&&!validPrice(await c.stripe.prices.retrieve(c.cfg.price),c.cfg.price,mode))fail(503,'Stripe Live Standard Plan price is invalid.');
      await reconcile(c,ctx);
      if(!publicState(ctx.company,ctx.row).can_subscribe) return null;
      return ensureCustomer(c,ctx);
    });
    if(!identity) fail(409,'This company already has a subscription. Refresh billing status or use Manage billing.');
    return withCompany(companyId,async ctx=>{
      await reconcile(c,ctx);
      if(!publicState(ctx.company,ctx.row).can_subscribe) fail(409,'Subscription already exists. Refresh billing status.');
      const customer=ctx.row.stripe_customer_id;
      const open=await c.stripe.checkout.sessions.list({customer,status:'open',limit:100});
      if(open.has_more) fail(409,'Multiple checkout sessions. Review in Stripe.');
      if(open.data.length>1) fail(409,'Multiple open sessions. Review in Stripe.');
      if(open.data.length===1) {
        const session=open.data[0];
        if(!sessionMatches(session,companyId,customer,mode)||!session.url) fail(409,'An unrelated Checkout Session is open.');
        await ctx.save({stripe_checkout_session_id:session.id,status:'pending_checkout',synced_at:now()});
        return {success:true,url:session.url};
      }
      // Re-read the last recorded session before starting another after expiry.
      if(ctx.row.stripe_checkout_session_id) {
        const last=await c.stripe.checkout.sessions.retrieve(ctx.row.stripe_checkout_session_id);
        if(!sessionMatches(last,companyId,customer,mode)) fail(409,'Checkout record mismatch.');
        if(last.status==='complete'&&last.subscription) {
          await adopt(c,ctx,await c.stripe.subscriptions.retrieve(idOf(last.subscription)));
          if(!TERMINAL.has(ctx.row.status)) return {success:false,message:'Subscription already exists; refresh status.'};
        } else if(last.status==='open'&&last.url) return {success:true,url:last.url};
      }
      const price=await c.stripe.prices.retrieve(c.cfg.price);
      if(!validPrice(price,c.cfg.price,mode)) fail(503,'Stripe Standard Plan must be an active MYR420 monthly Price for this environment.');
      const attempt=crypto.createHash('sha256').update([companyId,customer,ctx.row.stripe_checkout_session_id||'first',c.cfg.price].join(':')).digest('hex');
      const session=await c.stripe.checkout.sessions.create(checkoutParams(c.cfg,companyId,customer),
        {idempotencyKey:'luqtech-'+mode+'-checkout-v2-'+attempt});
      if(!sessionMatches(session,companyId,customer,mode)||!session.url) fail(502,'Invalid Stripe Checkout Session.');
      await ctx.save({stripe_checkout_session_id:session.id,status:'pending_checkout',synced_at:now()});
      return {success:true,url:session.url};
    });
  }

  async function portal(companyId) {
    const c=context();
    return withCompany(companyId,async ctx=>{
      await verifyAccount(c);
      await verifyPortal(c);
      await reconcile(c,ctx);
      if(!ctx.row.stripe_customer_id||!ctx.row.stripe_subscription_id) fail(409,'No verified subscription exists.');
      const portal=await c.stripe.billingPortal.sessions.create({customer:ctx.row.stripe_customer_id,
        return_url:c.cfg.origin+'/dashboard.html?page=billing',...(mode==='live'?{configuration:c.cfg.portalConfig}:{})});
      if(portal.livemode!==expectedLive(mode)||!portal.url||(mode==='live'&&(idOf(portal.configuration)!==c.cfg.portalConfig||portal.customer!==ctx.row.stripe_customer_id))) fail(502,'Stripe portal URL unavailable.');
      return {success:true,url:portal.url};
    });
  }

  async function webhook(raw,signature) {
    const c=context();
    const secret=c.cfg.secret;
    if(!secret.startsWith('whsec_')) fail(503,'Webhook signing secret not configured.');
    let event;
    try { event=c.stripe.webhooks.constructEvent(raw,signature,secret); }
    catch { fail(400,'Invalid Stripe webhook signature.'); }
    if(event.livemode!==expectedLive(mode)||event.account||event.context) fail(400,'Stripe event does not belong to this billing environment.');
    const object=event.data?.object;
    // A signed simulation subscription event is irrelevant to the normal clock.
    // Ignore it even when its provider object has since been deleted.
    if(event.type?.startsWith('customer.subscription.') && object?.test_clock) return;
    let subscriptionId;
    if(['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed'].includes(event.type)) {
      if(object?.mode!=='subscription') return;
      subscriptionId=idOf(object.subscription);
    } else if(event.type?.startsWith('customer.subscription.')) subscriptionId=object?.id;
    else if(['invoice.paid','invoice.payment_failed'].includes(event.type))
      subscriptionId=idOf(object?.parent?.subscription_details?.subscription ?? object?.subscription);
    if(!subscriptionId?.startsWith('sub_')) return;
    await verifyAccount(c);
    const lookup=await c.stripe.subscriptions.retrieve(subscriptionId);
    // Verified simulated subscriptions must not update normal billing history.
    if(lookup.test_clock) return;
    if(lookup.livemode!==expectedLive(mode))fail(400,'Stripe subscription environment mismatch.');
    if(mode==='live'&&lookup.metadata?.luqtech_instance!==LIVE_MARKER)return;
    const companyId=lookup.metadata?.company_id;
    if(!validCompany(companyId)) return; // unrelated Stripe subscription
    await withCompany(companyId,async ctx=>{
      // Fetch current provider status inside the company lock. Replayed and out-of-order
      // events converge to current state rather than applying old event payloads.
      if(mode==='live'&&ctx.row.stripe_customer_id!==idOf(lookup.customer))fail(409,'Unregistered Live customer for webhook.');
      await verifyCustomer(c,ctx);
      const latest=await c.stripe.subscriptions.retrieve(subscriptionId);
      await adopt(c,ctx,latest);
    });
  }
  return {status,refresh,confirm,checkout,portal,webhook};
}
module.exports={createBillingService,BillingError,config,canonicalSubscription,sessionMatches,checkoutParams,publicState,validPrice,safeLog};
