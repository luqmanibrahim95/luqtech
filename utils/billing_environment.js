'use strict';

const railwayPresent=env=>Object.keys(env).some(k=>k.startsWith('RAILWAY_')&&Boolean(env[k]));
// Stage 4.2B: explicit stage gate, independent of workspace enforcement.
// Never infer live from keys, request parameters, or hostname alone.
function resolveBillingMode(env=process.env){
  const mode=String(env.LUQTECH_BILLING_MODE||'').trim()||
    (String(env.LUQTECH_ACCESS_MODE||'').trim()==='sandbox'?'sandbox':'off');
  if(mode==='off')return 'off';
  if(mode==='sandbox'){
    if(railwayPresent(env)||env.NODE_ENV==='production'||
      !['localhost','127.0.0.1'].includes(env.DB_HOST)||
      env.DB_NAME!=='luqtech_testing-261211'||
      !/^http:\/\/(localhost|127\.0\.0\.1):3000\/?$/.test(env.APP_BASE_URL||'')){
      throw new Error('Sandbox billing requires the designated local testing database and local app URL, never Railway.');
    }
    return mode;
  }
  if(mode==='live'){
    // Exact canonical origin and private database target. Changing deployment
    // topology requires another readiness review, not relaxing these checks.
    if(env.LUQTECH_LIVE_BILLING_APPROVED!=='yes'||
      env.NODE_ENV!=='production'||env.RAILWAY_ENVIRONMENT_NAME!=='production'||
      !env.RAILWAY_PROJECT_ID||!env.RAILWAY_SERVICE_ID||
      env.DB_NAME!=='railway'||!/^[-a-z0-9]+\.railway\.internal$/i.test(env.DB_HOST||'')||
      !/^https:\/\/luqtech\.co\/?$/.test(env.APP_BASE_URL||'')||
      !['off','live'].includes(String(env.LUQTECH_ACCESS_MODE||'off').trim())){
      throw new Error('Live billing requires an explicitly approved Railway production deployment, private database, canonical HTTPS origin and a compatible access mode.');
    }
    return mode;
  }
  throw new Error('Unknown LUQTECH_BILLING_MODE.');
}
function appOrigin(env=process.env){
  const base=new URL(env.APP_BASE_URL||'');
  if(!['http:','https:'].includes(base.protocol)||base.username||base.password||
    base.pathname!=='/'||base.search||base.hash||
    ((env.NODE_ENV==='production'||railwayPresent(env))&&base.protocol!=='https:')){
    throw new Error('Invalid APP_BASE_URL');
  }
  return base.origin;
}
module.exports={resolveBillingMode,appOrigin};
