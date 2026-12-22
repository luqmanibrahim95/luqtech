'use strict';
const {appOrigin}=require('../utils/billing_environment');
const publicPaths=new Set(['/login','/signup','/logout','/resend-verification','/verify-email','/forgot-password','/reset-password']);
const pathOf=req=>req.path.toLowerCase().replace(/\/+$/,'')||'/';
function createRequestSecurity(env=process.env){
  const origin=appOrigin(env);
  function originGuard(req,res,next){
    res.set('Cache-Control','private, no-store');
    if(['GET','HEAD'].includes(req.method))return next();
    if(!['POST','PUT','PATCH','DELETE'].includes(req.method))return res.sendStatus(405);
    const fetchSite=req.get('Sec-Fetch-Site');
    const source=req.get('Origin');
    let valid=false;
    if(source!==undefined)valid=source===origin;
    else {
      try{valid=new URL(req.get('Referer')).origin===origin;}catch{}
    }
    if(!valid||(fetchSite&&!['same-origin','none'].includes(fetchSite)))
      return res.status(403).json({success:false,message:'Request origin not permitted.'});
    return next();
  }
  function sessionGuard(req,res,next){
    const path=pathOf(req);
    if(req.method==='POST'&&publicPaths.has(path))return next();
    if(!req.user?.id)return res.status(401).json({success:false,message:'Please sign in.'});
    if(req.method==='POST'&&['/register-company','/join-request'].includes(path)&&req.user.company_id)
      return res.status(409).json({success:false,message:'Leave your current company before registering or joining another.'});
    return next();
  }
  return {originGuard,sessionGuard};
}
function securityHeaders(_req,res,next){
  res.set({'X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','X-Frame-Options':'SAMEORIGIN'});
  next();
}
module.exports={createRequestSecurity,securityHeaders};
