'use strict';
const roles=require('../utils/company_roles');
function classify(path){
  const p=path.toLowerCase().replace(/\/+$/,'');
  if(/^\/planning-(tasks|projects|calendars|dependencies|columns|task-values)(\/|$)/.test(p))return 'planning';
  if(/^\/procedures(\/|$)/.test(p))return 'procedure';
  if(/^\/forms(\/|$)/.test(p))return 'forms';
  return null;
}
function createModuleGuard(pool){
  function guardFor(key){
    return async (req,res,next)=>{
      res.set('Cache-Control','private, no-store');
      if(!req.user?.id||!req.user.company_id)return res.status(403).json({success:false,message:'Company access required.'});
      try{
        const permissions=await roles.permissions(pool,req.user);
        const level=permissions[key];
        const read=['GET','HEAD'].includes(req.method);
        if(level==='none'||(!read&&level!=='manage'))return res.status(403).json({success:false,message:'Module permission denied.'});
        req.moduleAccess=level;req.modulePermissions=permissions;
        return next();
      }catch(e){return res.status(503).json({success:false,message:'Unable to verify module permissions.'});}
    };
  }
  const guards=Object.fromEntries(roles.MODULES.map(k=>[k,guardFor(k)]));
  return {api(req,res,next){const key=classify(req.path);return key?guards[key](req,res,next):next();},procedure:guards.procedure};
}
module.exports={classify,createModuleGuard};
