'use strict';
const {createAccessService}=require('../utils/subscription_access');
const publicAuth=new Set(['POST /login','POST /signup','POST /logout','POST /resend-verification','POST /verify-email','POST /forgot-password','POST /reset-password']);
const personal=new Set(['GET /check-user','GET /profile','POST /update-profile','POST /profile/avatar','POST /profile/change-password','GET /access/status','POST /leave-company','GET /company-roles','POST /company-roles/transfer/accept','POST /company-roles/transfer/cancel']);
const billing=new Set(['GET /billing/admins','POST /billing/admins','GET /billing/status','POST /billing/refresh','POST /billing/confirm','POST /create-checkout-session','POST /billing/portal']);
const onboarding=new Set(['GET /search-company','POST /register-company','POST /join-request']);
const setupReads=new Set(['GET /company-info','GET /company-members','GET /join-requests','GET /org-chart/get','GET /org-chart/company-members','GET /departments','GET /users/directory']);
const setupWrites=new Set(['POST /update-company','POST /add-company-info','POST /update-company-info','POST /delete-company-info','POST /approve-request','POST /remove-member','POST /demote-admin','POST /promote-admin','POST /org-chart/save-org-info','POST /org-chart/delete','POST /departments','PUT /company-roles/permissions','POST /company-roles/transfer']);
const setupWritePatterns=[/^PUT \/departments\/\d+$/,/^DELETE \/departments\/\d+$/];
const readPaths=[
  /^\/planning-(tasks|dependencies|columns|task-values)$/,
  /^\/planning-(projects|calendars)(\/\d+)?$/,
  /^\/procedures\/(list|\d+|detail\/\d+)$/,
  /^\/forms\/(list|detail\/\d+|records\/\d+|record\/\d+)$/,
  /^\/custom-fields\/(definitions|member\/(me|\d+))$/,
  /^\/org-chart(\/(get|company-members))?$/,
  /^\/sidebar(\/manage)?$/,
  /^\/flowcharts\/\d+$/,
  /^\/workspace\/(\d+|(note|preview|download)\/\d+)$/
];
function routeKey(req){
  const method=req.method==='HEAD'?'GET':req.method;
  const path=req.path.toLowerCase().replace(/\/+$/,'')||'/';
  return {method,path,key:method+' '+path};
}
function createAccessMiddleware({pool,enabled,providerMode,clock}){
  const getAccess=createAccessService({pool,enabled,providerMode,clock});
  const reject=(res,state)=>res.status(402).json({success:false,code:'SUBSCRIPTION_ACCESS_REQUIRED',message:state.mode==='read_only'?'Workspace is read-only. Ask your company administrator to restore billing.':'An active company subscription is required for this feature.',access:state});
  async function guard(req,res,next){
    if(!enabled)return next();
    const {method,path,key}=routeKey(req);
    if(publicAuth.has(key))return next();
    if(!req.user?.id)return res.status(401).json({success:false,message:'Please sign in.'});
    // Keep personal account and billing recovery independent of billing state.
    if(personal.has(key)||billing.has(key))return next();
    // Only users without a company can register or request membership.
    if(onboarding.has(key)){
      if(key==='GET /search-company'||!req.user.company_id)return next();
      return res.status(409).json({success:false,message:'Leave your current company before registering or joining another.'});
    }
    try{
      const state=await getAccess(req.user);req.subscriptionAccess=state;
      if(state.mode==='full'||state.mode==='grace')return next();
      if(req.user.company_id&&setupReads.has(key))return next();
      if(state.mode==='setup'&&req.user.company_id&&Number(req.user.is_admin)===1&&
        (setupWrites.has(key)||setupWritePatterns.some(p=>p.test(key))))return next();
      if(state.mode==='read_only'&&method==='GET'&&readPaths.some(p=>p.test(path)))return next();
      // This exact POST only reads visible Workspace entries and streams a ZIP.
      if(state.mode==='read_only'&&method==='POST'&&/^\/workspace\/\d+\/download-entries$/.test(path))return next();
      return reject(res,state);
    }catch(err){
      console.error('Subscription access check failed:',err.code||err.name||'Error');
      return res.status(503).json({success:false,code:'SUBSCRIPTION_ACCESS_UNAVAILABLE',message:'Unable to verify workspace access. Billing and personal account remain available.'});
    }
  }
  async function status(req,res){
    res.set('Cache-Control','no-store');
    if(!req.user?.id)return res.status(401).json({success:false,message:'Please sign in.'});
    try{return res.json({success:true,...await getAccess(req.user)});}
    catch(err){return res.status(503).json({success:false,message:'Unable to verify workspace access.'});}
  }
  // Mounted before static serving; actual PDF ownership must be checked separately.
  async function readDocument(req,res,next){
    if(!req.user?.id||!req.user.company_id)return res.sendStatus(401);
    try{
      const state=await getAccess(req.user);
      if(!['full','grace','read_only'].includes(state.mode))return reject(res,state);
      return next();
    }catch{return res.sendStatus(503);}
  }
  return {guard,status,readDocument,getAccess};
}
module.exports={createAccessMiddleware};
