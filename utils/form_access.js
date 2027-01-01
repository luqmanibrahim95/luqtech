'use strict';
const {createHash}=require('node:crypto');
const S=require('../public/js/document_form_access'),roles=require('./company_roles');
const F=require('./luqform');
const fail=(status,message)=>{throw roles.error(status,message);};
async function validateAssignments(db,document,menu){
 const p=document.formAccess;if(!p)return;
 for(const key of ['fill','export']){
  const rule=p[key];
  if(menu.menu_scope!=='company'&&!['all','manage'].includes(rule.mode))fail(400,'Company roles, members and departments require Company Workspace.');
  if(!rule.targets.length)continue;
  const members=rule.mode==='members';
  const [rows]=await db.query(members?"SELECT id FROM users WHERE company_id=? AND status='active' AND email_verified=1 AND id IN (?) FOR UPDATE":"SELECT id FROM departments WHERE company_id=? AND id IN (?) FOR UPDATE",[menu.company_id,rule.targets]);
  if(new Set(rows.map(r=>String(r.id))).size!==rule.targets.length)fail(400,'A selected member or department is unavailable. Update Form Permissions and save again.');
 }
}
function scope(folder){return [folder.menu_scope,String(folder.menu_scope==='company'?folder.company_id:folder.user_id)];}
function digest(form,folder){return createHash('sha256').update(JSON.stringify([scope(folder),form.document,F.outputSettings(form)])).digest('hex');}
function binding(form,folder,owner=null){
 if(!form.document.formAccess)return null;
 return {version:1,role:owner===null?'template':'record',owner_id:owner===null?null:String(owner),digest:digest(form,folder)};
}
async function bind(db,id,form,folder,owner=null){
 const value=binding(form,folder,owner);if(!value)return;
 const [result]=await db.query('UPDATE workspace_items SET form_access_json=? WHERE id=?',[JSON.stringify(value),id]);
 if(result.affectedRows!==1)fail(409,'Form access record changed. Reload.');
}
function readBinding(row,form,folder){
 if(row.form_access_json==null)return null; // old, uploaded and generic copied forms never gain delegated rights
 let value;
 try{value=typeof row.form_access_json==='string'||Buffer.isBuffer(row.form_access_json)?JSON.parse(String(row.form_access_json)):row.form_access_json;}catch{fail(409,'Invalid form access record. Ask a Workspace manager.');}
 if(!value||value.version!==1||!form.document.formAccess||!['template','record'].includes(value.role)||value.digest!==digest(form,folder)||
   (value.role==='template'?value.owner_id!==null:typeof value.owner_id!=='string'||!S.ID.test(value.owner_id)||F.outputSettings(form).mode!=='update'))
   fail(409,'Form access metadata no longer matches this form or Workspace scope. Ask a Workspace manager.');
 return value;
}
function permits(rule,actor,folder,manage){
 if(!roles.eligible(actor))return false;
 if(rule.mode==='all')return true;
 if(rule.mode==='manage')return manage;
 if(folder.menu_scope!=='company'||!roles.same(actor.company_id,folder.company_id))return false;
 if(rule.mode==='admin')return roles.admin(actor);
 if(rule.mode==='members')return rule.targets.includes(String(actor.id));
 return rule.mode==='departments'&&(actor.departments||[]).some(id=>rule.targets.includes(String(id)));
}
// Actual Workspace Manage remains distinct from delegated Fill. In particular,
// a fill grant never grants an unassigned signature or generic file management.
function capabilities(form,meta,actor,folder,destination,{manageable,visible,canWrite=true}){
 const available=!!destination&&destination.menu_scope===folder.menu_scope&&visible(destination);
 const canManage=available&&manageable(folder)&&manageable(destination);
 if(!meta)return {canManage,canWrite,canExport:canManage&&canWrite,canCreate:canManage,canFill:canManage,canCorrect:canManage,savedRecord:false,configured:false,canSaveOutput:canManage};
 const p=form.document.formAccess,open=meta.role==='template';
 const fill=available&&permits(p.fill,actor,folder,canManage)&&(open||canManage||roles.same(meta.owner_id,actor.id));
 const exportGrant=available&&permits(p.export,actor,folder,canManage);
 const directPdf=F.outputSettings(form).format==='pdf'&&!F.signatureFields(form.document).length;
 return {canManage,canWrite,canCreate:fill&&(!directPdf||exportGrant),canFill:fill,canCorrect:fill,
   canExport:canWrite&&exportGrant,canSaveOutput:fill&&(!directPdf||exportGrant),savedRecord:!open,configured:true,initialTemplate:open};
}
module.exports={validateAssignments,binding,bind,readBinding,capabilities,permits};
