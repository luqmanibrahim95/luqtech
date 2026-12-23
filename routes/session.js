'use strict';
const express=require('express');
const {touchSession,readSession,cookieOptions}=require('../utils/auth_sessions');
function createSessionRouter(pool,clock=Date.now){
  const router=express.Router();
  const unauthorized=res=>res.status(401).json({success:false,message:'Session ended. Please sign in.'});
  router.get('/session/status',(req,res)=>{
    if(!req.authSession || !req.user)return unauthorized(res);
    res.json({success:true,...req.authSession.times});
  });
  router.post('/session/activity',async(req,res,next)=>{
    if(!req.authSession || !req.user)return unauthorized(res);
    // Prevent a stale page in another tab from extending a different login.
    if(req.body?.sessionMarker!==req.authSession.times.sessionMarker)return res.status(409).json({success:false,message:'Session changed. Refresh required.'});
    try{
      await touchSession(pool,req.authSession,req.user.id,req.user.auth_version,clock());
      const fresh=await readSession(pool,req.authSessionToken,req.user.id,req.user.auth_version,clock);
      if(!fresh){res.clearCookie('user',cookieOptions());return unauthorized(res);}
      res.json({success:true,...fresh.times});
    }catch(error){next(error);}
  });
  return router;
}
module.exports={createSessionRouter};
