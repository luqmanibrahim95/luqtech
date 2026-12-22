'use strict';
const {resolveBillingMode}=require('./billing_environment');
const GRACE_SECONDS=7*24*60*60;
const epoch=v=>Number.isFinite(Number(v))&&Number(v)>0?Number(v):null;
const flag=v=>v===true||Number(v)===1;
const nowSeconds=()=>Math.floor(Date.now()/1000);

// Explicit opt-in, with separate provider and deployment validation.
function accessEnabled(env=process.env){
  // Fail startup if the retired renewal-simulation configuration was left behind.
  if(String(env.LUQTECH_SANDBOX_TEST_CLOCK_ID||'').trim())
    throw new Error('Retired Sandbox Test Clock configuration. Complete Stage 3.2 cleanup before starting.');
  const mode=String(env.LUQTECH_ACCESS_MODE||'off').trim();
  if(mode==='off') return false;
  if(mode==='live'){
    if(resolveBillingMode(env)!=='live'||!/^(?:sk|rk)_live_[A-Za-z0-9_]+$/.test(String(env.STRIPE_LIVE_SECRET_KEY||'').trim()))
      throw new Error('Live access requires approved Stripe Live billing and Live credentials.');
    return true;
  }
  if(mode!=='sandbox'||resolveBillingMode(env)!=='sandbox'||env.NODE_ENV==='production'||!String(env.STRIPE_SECRET_KEY||'').startsWith('sk_test_')||
     !['localhost','127.0.0.1'].includes(env.DB_HOST)||
     env.DB_NAME!=='luqtech_testing-261211'||
     !/^http:\/\/(localhost|127\.0\.0\.1):3000\/?$/.test(env.APP_BASE_URL||'')) {
    throw new Error('Sandbox access enforcement requires the designated local Sandbox environment. Check LUQTECH_ACCESS_MODE.');
  }
  return true;
}

// Persist first overdue episode; refreshes, duplicated and replayed webhooks
// must not restart the seven-day grace clock. Backfill existing active rows in SQL.
function accessHistory(row,latest,now=nowSeconds()){
  const active=latest.status==='active'&&epoch(latest.period_start)&&epoch(latest.period_end);
  const ever=flag(row.access_ever_active)||Boolean(active);
  let since=epoch(row.access_past_due_since);
  if(active) since=null;
  else if(ever&&['past_due','unpaid'].includes(latest.status)&&!since) {
    const start=epoch(latest.period_start);
    // This plan auto-bills monthly. Anchor to the renewal period, not latest retry.
    since=start?Math.min(start,now):now-GRACE_SECONDS; // missing date: no invented grace
  }
  return {access_ever_active:ever?1:0,access_past_due_since:since};
}
function evaluate(row,now=nowSeconds()){
  const status=row?.status||'none';
  const end=epoch(row?.period_end);
  const start=epoch(row?.period_start);
  const ever=flag(row?.access_ever_active);
  const verified=Boolean(row?.stripe_subscription_id&&epoch(row?.synced_at));
  let mode='setup',reason='subscription_required',graceUntil=null;
  if(verified&&flag(row.cancel_at_period_end)&&end&&now>=end){
    mode=ever?'read_only':'setup';reason='subscription_ended';
  }else if(verified&&status==='active'&&start&&start<=now&&end&&now<end){
    mode='full';reason=flag(row.cancel_at_period_end)?'cancellation_scheduled':'active';
  }else if(verified&&ever&&['past_due','unpaid'].includes(status)){
    const since=epoch(row.access_past_due_since);
    graceUntil=since&&since<=now?since+GRACE_SECONDS:null;
    mode=graceUntil&&now<graceUntil?'grace':'read_only';
    reason=mode==='grace'?'payment_overdue':'grace_expired';
  }else if(ever){
    mode='read_only';
    reason=status==='active'?'verification_needed':status==='canceled'?'subscription_ended':'subscription_inactive';
  }
  return {enabled:true,mode,reason,status,grace_until:graceUntil?new Date(graceUntil*1000).toISOString():null};
}
function createAccessService({pool,enabled,providerMode='sandbox',clock=nowSeconds}){
  if(enabled&&!['sandbox','live'].includes(providerMode))throw new Error('Invalid access provider mode.');
  return async function getAccess(user){
    if(!enabled)return {enabled:false,mode:'full',reason:'enforcement_off',status:null,grace_until:null};
    if(!user?.company_id)return {enabled:true,mode:'setup',reason:'company_required',status:'none',grace_until:null};
    const [rows]=await pool.query(
      'SELECT status,stripe_subscription_id,synced_at,period_start,period_end,cancel_at_period_end,access_ever_active,access_past_due_since,provider_mode FROM luqtech_company_billing WHERE company_id=? LIMIT 1',
      [user.company_id]);
    // Only records classified for the selected provider can grant workspace access.
    return evaluate(rows[0]?.provider_mode===providerMode?rows[0]:null,clock());
  };
}
module.exports={GRACE_SECONDS,accessEnabled,accessHistory,evaluate,createAccessService};
