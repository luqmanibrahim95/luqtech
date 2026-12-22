'use strict';
class BillingPermissionError extends Error {
  constructor(status,message){super(message);this.status=status;}
}
const reject=(status,message)=>{throw new BillingPermissionError(status,message);};
const validId=x=>typeof x==='string'&&/^[1-9]\d{0,19}$/.test(x)&&BigInt(x)<=18446744073709551615n;
const admin=u=>Boolean(u?.id&&u.company_id&&Number(u.is_admin)===1);
const eligible=u=>Number(u.is_admin)===1&&Number(u.email_verified)===1&&u.status==='active';
async function lockCompany(conn,companyId){
  const [rows]=await conn.query('SELECT id FROM companies WHERE id=? FOR UPDATE',[companyId]);
  if(!rows.length) reject(404,'Company not found.');
}
async function eligibleAdmins(conn,companyId){
  const [rows]=await conn.query("SELECT CAST(id AS CHAR) AS id,first_name,last_name,is_admin,email_verified,status FROM users WHERE company_id=? ORDER BY id FOR UPDATE",[companyId]);
  return rows.filter(eligible);
}
async function grants(conn,companyId){
  const [rows]=await conn.query('SELECT CAST(user_id AS CHAR) AS user_id FROM luqtech_billing_admins WHERE company_id=? ORDER BY user_id FOR UPDATE',[companyId]);
  return rows.map(r=>String(r.user_id));
}
async function hasPermission(pool,user){
  if(!admin(user)) return false;
  const [rows]=await pool.query("SELECT 1 FROM luqtech_billing_admins g JOIN users u ON u.id=g.user_id AND u.company_id=g.company_id WHERE g.company_id=? AND g.user_id=? AND u.is_admin='1' AND u.email_verified=1 AND u.status='active' LIMIT 1",[user.company_id,String(user.id)]);
  return rows.length===1;
}
function validSelection(ids){
  if(!Array.isArray(ids)||ids.length<1||ids.length>500||ids.some(x=>!validId(x))||new Set(ids).size!==ids.length)
    reject(400,'Choose at least one valid billing administrator.');
  return ids;
}
const sameIds=(a,b)=>{const ids=new Set(b);return a.length===b.length&&a.every(id=>ids.has(id));};
// The company lock serializes selection and membership changes. Only an existing,
// currently eligible grant can edit the list. Client IDs never choose the tenant.
function createBillingAdminService(pool){
  async function withSelection(user,fn){
    if(!admin(user)) reject(403,'Only selected billing administrators can manage billing.');
    const c=await pool.getConnection();
    try{
      await c.beginTransaction();await lockCompany(c,user.company_id);
      const candidates=await eligibleAdmins(c,user.company_id);
      const ids=await grants(c,user.company_id);
      if(!candidates.some(a=>String(a.id)===String(user.id))||!ids.includes(String(user.id)))
        reject(403,'Only selected billing administrators can manage billing.');
      const selected=ids.filter(id=>candidates.some(a=>String(a.id)===id));
      const result=await fn(c,candidates,selected,ids);
      await c.commit();return result;
    }catch(e){await c.rollback().catch(()=>{});throw e;}finally{c.release();}
  }
  return {
    canManage:user=>hasPermission(pool,user),
    list:user=>withSelection(user,async(_c,candidates,selected)=>({success:true,admins:candidates.map(a=>({id:String(a.id),fullname:[a.first_name,a.last_name].filter(Boolean).join(' ')})),selected_ids:selected})),
    replace:(user,ids,previous)=>withSelection(user,async(c,candidates,selected,old)=>{
      validSelection(ids);validSelection(previous);
      if(!sameIds(previous,selected))reject(409,'Billing administrator selection changed. Reopen the list and retry.');
      if(ids.some(id=>!candidates.some(a=>String(a.id)===id)))reject(400,'Select only active, verified administrators of this company.');
      for(const id of old.filter(id=>!ids.includes(id)))await c.query('DELETE FROM luqtech_billing_admins WHERE company_id=? AND user_id=?',[user.company_id,id]);
      for(const id of ids.filter(id=>!old.includes(id)))await c.query('INSERT INTO luqtech_billing_admins(company_id,user_id) VALUES (?,?)',[user.company_id,id]);
      return {success:true,selected_ids:ids,can_manage_billing:ids.includes(String(user.id))};
    })
  };
}
// Called inside membership transactions, after acquiring the same company lock.
// A regular admin cannot remove/demote a selected billing admin to interfere with
// billing. A voluntary departure or selected-admin offboarding requires handover.
async function removeGrantForDeparture(conn,companyId,actorId,targetId){
  const candidates=await eligibleAdmins(conn,companyId);
  const ids=await grants(conn,companyId);
  const target=String(targetId),actor=String(actorId);
  if(!ids.includes(target))return;
  const selected=ids.filter(id=>candidates.some(u=>String(u.id)===id));
  if(actor!==target&&!selected.includes(actor))reject(403,'Only a selected billing administrator can offboard a billing administrator.');
  if(!selected.some(id=>id!==target))reject(409,'Assign another active billing administrator before leaving or changing this administrator.');
  await conn.query('DELETE FROM luqtech_billing_admins WHERE company_id=? AND user_id=?',[companyId,target]);
}
module.exports={BillingPermissionError,createBillingAdminService,hasPermission,lockCompany,removeGrantForDeparture};
