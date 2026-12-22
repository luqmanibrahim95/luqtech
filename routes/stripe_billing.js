'use strict';
const express = require('express');
const {appOrigin}=require('../utils/billing_environment');
const { BillingError, safeLog } = require('../utils/stripe_billing_service');
const {BillingPermissionError}=require('../utils/billing_admins');

function createBillingRouter({ service, permissions, env=process.env }) {
  if(!permissions)throw Error('Billing administrator permission service required.');
  const router=express.Router();
  async function guard(req,res,next) {
    res.set('Cache-Control','no-store');
    if(!req.user?.id) return res.status(401).json({success:false,message:'Please sign in.'});
    if(Number(req.user.is_admin)!==1||!req.user.company_id)
      return res.status(403).json({success:false,message:'Only selected billing administrators can manage billing.'});
    if(req.method==='POST') {
      try {
        if(!req.is('application/json')||req.get('origin')!==appOrigin(env))
          return res.status(403).json({success:false,message:'Invalid billing request origin.'});
      } catch(error) { return sendError(res,new BillingError(503,'Billing application URL is not configured.')); }
    }
    try {
      if(!await permissions.canManage(req.user))return res.status(403).json({success:false,message:'Only selected billing administrators can manage billing.'});
    }catch(error){return sendError(res,error);}
    next();
  }
  const run=fn=>async(req,res)=>{
    try {
      const result=await fn(req.user.company_id,req.body);
      return res.status(result?.success===false?409:200).json(result);
    } catch(error) { return sendError(res,error); }
  };
  router.get('/billing/admins',guard,async(req,res)=>{try{res.json(await permissions.list(req.user));}catch(error){sendError(res,error);}});
  router.post('/billing/admins',guard,async(req,res)=>{try{res.json(await permissions.replace(req.user,req.body?.selected_ids,req.body?.previous_ids));}catch(error){sendError(res,error);}});
  router.get('/billing/status',guard,run(id=>service.status(id)));
  router.post('/billing/refresh',guard,run(id=>service.refresh(id)));
  router.post('/billing/confirm',guard,run((id,body)=>service.confirm(id,body?.session_id)));
  router.post('/create-checkout-session',guard,run(id=>service.checkout(id)));
  router.post('/billing/portal',guard,run(id=>service.portal(id)));
  return router;
}

function sendError(res,error) {
  if(error instanceof BillingError || error instanceof BillingPermissionError) return res.status(error.status).json({success:false,message:error.message});
  safeLog(error);
  if(['ER_NO_SUCH_TABLE','ER_BAD_FIELD_ERROR'].includes(error?.code)) return res.status(503).json({success:false,message:'Billing database migration is not installed.'});
  return res.status(502).json({success:false,message:'Billing service unavailable. Check server configuration and logs.'});
}

function createWebhookHandler(service) {
  return async(req,res)=>{
    try {
      if(!Buffer.isBuffer(req.body)) return res.status(400).send('Webhook requires raw body.');
      await service.webhook(req.body, req.get('stripe-signature'));
      res.json({received:true});
    } catch(error) {
      if(!(error instanceof BillingError)) safeLog(error);
      // Do not disclose provider details to webhook callers.
      res.status(error instanceof BillingError && error.status===400 ? 400 : 503).send('Webhook not processed.');
    }
  };
}
module.exports={createBillingRouter,createWebhookHandler};
