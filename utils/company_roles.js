'use strict';
const MODULES=Object.freeze(['planning','procedure','forms']);
const LEVELS=new Set(['none','view','manage']);
const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
const admin=u=>Number(u?.is_admin)===1;
const eligible=u=>u?.status==='active'&&Number(u.email_verified)===1;
const isPrimary=(user,primary)=>admin(user)&&same(user?.id,primary);
const error=(status,message)=>Object.assign(Error(message),{status});
async function primaryId(db,companyId){
  if(!companyId)return null;
  const [rows]=await db.query("SELECT p.user_id FROM luqtech_company_primary p JOIN users u ON u.id=p.user_id AND u.company_id=p.company_id WHERE p.company_id=? AND u.is_admin='1' AND u.status='active' AND u.email_verified=1",[companyId]);
  return rows[0]?.user_id??null;
}
async function permissions(db,user,knownPrimary){
  if(!user?.company_id)return Object.fromEntries(MODULES.map(k=>[k,'none']));
  const primary=knownPrimary===undefined?await primaryId(db,user.company_id):knownPrimary;
  const level=admin(user)?'manage':'view';
  const result=Object.fromEntries(MODULES.map(k=>[k,level]));
  if(isPrimary(user,primary))return result;
  const [rows]=await db.query('SELECT module_key,access_level FROM luqtech_module_permissions WHERE company_id=? AND user_id=?',[user.company_id,user.id]);
  for(const row of rows)if(MODULES.includes(row.module_key)&&LEVELS.has(row.access_level))result[row.module_key]=row.access_level;
  return result;
}
function canAssign(actor,target,primary){
  return admin(actor)&&same(actor.company_id,target.company_id)&&!same(actor.id,target.id)&&!isPrimary(target,primary)&&(!admin(target)||isPrimary(actor,primary));
}
function canChangeRole(actor,target,primary,demote){
  return isPrimary(actor,primary)&&!same(actor.id,target.id)&&same(actor.company_id,target.company_id)&&admin(target)===demote;
}
async function audit(db,companyId,actorId,targetId,event,details=null){
  await db.query('INSERT INTO luqtech_role_audit(company_id,actor_user_id,target_user_id,event_type,details) VALUES (?,?,?,?,?)',[companyId,actorId,targetId,event,details==null?null:JSON.stringify(details)]);
}
module.exports={MODULES,LEVELS,same,admin,eligible,isPrimary,error,primaryId,permissions,canAssign,canChangeRole,audit};
