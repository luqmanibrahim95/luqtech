'use strict';
const express=require('express');
const bcrypt=require('bcrypt');
const roles=require('../utils/company_roles');
const {lockCompany}=require('../utils/billing_admins');
const TTL=24*60*60*1000;
const validId=x=>/^[1-9]\d{0,15}$/.test(String(x??''))&&Number.isSafeInteger(Number(x));
function createCompanyRolesRouter(pool,clock=Date.now){
  const router=express.Router();
  const failures=new Map();
  const sendError=(res,e)=>res.status(e.status||500).json({success:false,message:e.status?e.message:'Access management unavailable.'});
  async function transaction(req,fn){
    if(!req.user?.company_id)throw roles.error(403,'Company access required.');
    const c=await pool.getConnection(),company=req.user.company_id;
    try{
      await c.beginTransaction();await lockCompany(c,company);
      const [members]=await c.query("SELECT id,company_id,is_admin,status,email_verified,first_name,last_name FROM users WHERE company_id=? ORDER BY id FOR UPDATE",[company]);
      const actor=members.find(u=>roles.same(u.id,req.user.id));
      if(!roles.eligible(actor))throw roles.error(403,'Active verified company membership required.');
      const primary=await roles.primaryId(c,company);
      const result=await fn({c,company,members,actor,primary});
      await c.commit();return result;
    }catch(e){await c.rollback().catch(()=>{});throw e;}finally{c.release();}
  }
  const endpoint=fn=>async(req,res)=>{try{res.json(await transaction(req,ctx=>fn(ctx,req)));}catch(e){sendError(res,e);}};
  const requirePrimary=({actor,primary})=>{if(!roles.isPrimary(actor,primary))throw roles.error(403,'Only the Primary Administrator can perform this action.');};
  async function verifyPassword(c,actor,password){
    if(typeof password!=='string'||!password||Buffer.byteLength(password)>1024)throw roles.error(400,'Enter your current password.');
    const key=String(actor.id), now=clock();
    for(const [id,entry] of failures)if(entry.until<=now)failures.delete(id);
    const entry=failures.get(key)||{count:0,until:now+15*60*1000};
    if(entry.count>=5)throw roles.error(429,'Too many failed password attempts. Try again in 15 minutes.');
    const [[row]]=await c.query('SELECT password FROM users WHERE id=?',[actor.id]);
    if(!row||!await bcrypt.compare(password,row.password)){entry.count++;failures.set(key,entry);throw roles.error(403,'Password verification failed.');}
    failures.delete(key);
  }
  async function pending(c,company){
    const [[row]]=await c.query('SELECT from_user_id,to_user_id,expires_ms FROM luqtech_primary_transfers WHERE company_id=?',[company]);
    return row&&Number(row.expires_ms)>clock()?row:null;
  }
  router.get('/company-roles',endpoint(async({c,company,members,actor,primary})=>{
    const transfer=await pending(c,company);
    const showTransfer=transfer&&(roles.same(transfer.from_user_id,actor.id)||roles.same(transfer.to_user_id,actor.id));
    const result={success:true,self_permissions:await roles.permissions(c,actor,primary),primary_id:primary,transfer:showTransfer?{...transfer,from_name:members.find(u=>roles.same(u.id,transfer.from_user_id))?.first_name+' '+(members.find(u=>roles.same(u.id,transfer.from_user_id))?.last_name||''),to_name:members.find(u=>roles.same(u.id,transfer.to_user_id))?.first_name+' '+(members.find(u=>roles.same(u.id,transfer.to_user_id))?.last_name||'')}:null,is_primary:roles.isPrimary(actor,primary)};
    if(!roles.admin(actor))return result;
    const [grants]=await c.query('SELECT user_id,module_key,access_level FROM luqtech_module_permissions WHERE company_id=?',[company]);
    result.members=members.map(u=>{
      const permissions=Object.fromEntries(roles.MODULES.map(k=>[k,roles.admin(u)?'manage':'view']));
      if(!roles.isPrimary(u,primary))for(const g of grants)if(roles.same(g.user_id,u.id)&&roles.MODULES.includes(g.module_key))permissions[g.module_key]=g.access_level;
      return {id:String(u.id),fullname:[u.first_name,u.last_name].filter(Boolean).join(' '),is_admin:roles.admin(u),eligible:roles.eligible(u),is_primary:roles.isPrimary(u,primary),permissions,can_assign:roles.canAssign(actor,u,primary)&&roles.eligible(u)};
    });
    const [audit]=await c.query('SELECT id,actor_user_id,target_user_id,event_type,details,created_at FROM luqtech_role_audit WHERE company_id=? ORDER BY id DESC LIMIT 100',[company]);
    result.audit=audit;return result;
  }));
  router.put('/company-roles/permissions',endpoint(async({c,company,members,actor,primary},req)=>{
    const {user_id,permissions}=req.body||{};
    const target=members.find(u=>roles.same(u.id,user_id));
    if(!target||!roles.eligible(target)||!roles.canAssign(actor,target,primary))throw roles.error(403,'You cannot change permissions for this account.');
    if(!permissions||Object.keys(permissions).length!==roles.MODULES.length||roles.MODULES.some(k=>!roles.LEVELS.has(permissions[k])))throw roles.error(400,'Choose a valid access level for every module.');
    const previous=await roles.permissions(c,target,primary);
    for(const key of roles.MODULES)await c.query('INSERT INTO luqtech_module_permissions(company_id,user_id,module_key,access_level) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE access_level=VALUES(access_level)',[company,target.id,key,permissions[key]]);
    await roles.audit(c,company,actor.id,target.id,'module_permissions',{previous,next:permissions});
    return {success:true};
  }));
  router.post('/company-roles/transfer',endpoint(async(ctx,req)=>{
    requirePrimary(ctx);
    const {c,company,members,actor}=ctx;
    const target=members.find(u=>roles.same(u.id,req.body?.user_id));
    if(!validId(req.body?.user_id)||!roles.eligible(target)||roles.same(target.id,actor.id))throw roles.error(400,'Choose another active verified company user.');
    await verifyPassword(c,actor,req.body.password);
    await c.query('INSERT INTO luqtech_primary_transfers(company_id,from_user_id,to_user_id,expires_ms) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE from_user_id=VALUES(from_user_id),to_user_id=VALUES(to_user_id),expires_ms=VALUES(expires_ms)',[company,actor.id,target.id,clock()+TTL]);
    await roles.audit(c,company,actor.id,target.id,'primary_transfer_requested');
    return {success:true};
  }));
  router.post('/company-roles/transfer/accept',endpoint(async({c,company,members,actor,primary},req)=>{
    const transfer=await pending(c,company);
    const sender=members.find(u=>roles.same(u.id,transfer?.from_user_id));
    if(!transfer||!roles.same(transfer.to_user_id,actor.id)||!roles.isPrimary(sender,primary)||!roles.eligible(sender))throw roles.error(409,'No valid transfer request.');
    await verifyPassword(c,actor,req.body?.password);
    // Keep previous primary an admin; membership and billing grants are unchanged.
    await c.query("UPDATE users SET is_admin='1' WHERE id=? AND company_id=?",[actor.id,company]);
    await c.query('UPDATE luqtech_company_primary SET user_id=? WHERE company_id=?',[actor.id,company]);
    await c.query('DELETE FROM luqtech_primary_transfers WHERE company_id=?',[company]);
    await roles.audit(c,company,actor.id,sender.id,'primary_transfer_accepted',{from:sender.id,to:actor.id});
    return {success:true};
  }));
  router.post('/company-roles/transfer/cancel',endpoint(async({c,company,actor,primary})=>{
    const t=await pending(c,company);
    if(!t||(!roles.isPrimary(actor,primary)&&!roles.same(t.to_user_id,actor.id)))throw roles.error(403,'No transfer to cancel.');
    await c.query('DELETE FROM luqtech_primary_transfers WHERE company_id=?',[company]);
    await roles.audit(c,company,actor.id,t.to_user_id,'primary_transfer_cancelled');
    return {success:true};
  }));
  return router;
}
module.exports={createCompanyRolesRouter};
