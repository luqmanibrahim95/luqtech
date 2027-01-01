'use strict';
const express=require('express'),multer=require('multer');
const {createSignatureStore,normalizeSignature,MAX_UPLOAD_BYTES,ownerKey}=require('../utils/user_signature');
function createUserSignatureRouter(directory){
 const router=express.Router(),store=createSignatureStore(directory);
 const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:MAX_UPLOAD_BYTES,files:1,fields:0,parts:1}}).single('signature');
 const endpoint='/profile/signature';
 // Only the active account, never a target user id or company admin role.
 // The marker prevents a stale tab from altering a newly signed-in account.
 function own(req,res,next){
  res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'});
  if(!req.user?.id||!req.authSession?.times?.sessionMarker)return res.status(401).json({success:false,message:'Please sign in again.'});
  if(req.get('X-Luqtech-Session')!==req.authSession.times.sessionMarker)return res.status(409).json({success:false,message:'Session changed. Refresh the profile and try again.'});
  try{req.signatureOwner=ownerKey(req.user.id);return next();}catch(error){return next(error);}
 }
 const output=signature=>signature?{mime:'image/png',data:signature.data.toString('base64'),updated_at:signature.updatedAt}:null;
 function handle(action){return async(req,res,next)=>{try{await action(req,res);}catch(error){
  if(error.status===400)return res.status(400).json({success:false,message:error.message});
  next(error);
 }};}
 router.get(endpoint,own,handle(async(req,res)=>res.json({success:true,signature:output(await store.read(req.signatureOwner))})));
 router.put(endpoint,own,(req,res,next)=>{
  if(!req.is('multipart/form-data'))return res.status(415).json({success:false,message:'Upload a PNG, JPG or WebP signature.'});
  upload(req,res,error=>{
   if(error)return res.status(400).json({success:false,message:error.code==='LIMIT_FILE_SIZE'?'Signature upload must be 3 MB or smaller.':'Choose exactly one signature image.'});
   next();
  });
 },handle(async(req,res)=>{
  const data=await normalizeSignature(req.file);
  res.json({success:true,signature:output(await store.save(req.signatureOwner,data))});
 }));
 router.delete(endpoint,own,handle(async(req,res)=>{
  await store.remove(req.signatureOwner);
  res.json({success:true,signature:null});
 }));
 return router;
}
module.exports={createUserSignatureRouter};
