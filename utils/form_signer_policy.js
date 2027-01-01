'use strict';
// Signer assignment is narrower than Workspace Manage. The owner of a
// visible saved record can permit a named, active company member to sign
// just their field. This never grants edit, create, move or export rights.
const Smart=require('../public/js/document_smart'),F=require('./luqform'),roles=require('./company_roles');
const fail=(status,message)=>{throw roles.error(status,message);};
const idsFor=(document,visibleOnly=false)=>[...new Set(Smart.fields(document,visibleOnly).flatMap(f=>f.kind==='signature'&&f.signerIds?f.signerIds:[]))];
async function validateAssignments(db,document,menu,{visibleOnly=false}={}){
 const ids=idsFor(document,visibleOnly);
 if(!ids.length)return;
 if(menu.menu_scope!=='company'||!menu.company_id)fail(400,'Specific company members can only be assigned in Company Workspace.');
 const [members]=await db.query("SELECT id FROM users WHERE company_id=? AND status='active' AND email_verified=1 AND id IN (?) FOR UPDATE",[menu.company_id,ids]);
 const found=new Set(members.map(m=>String(m.id)));
 if(ids.some(id=>!found.has(id)))fail(400,'An assigned signer is no longer an active verified company member. Edit the signature settings before saving or publishing.');
}
function accessFor(form,field,actor,folder,{canManage=false,canWrite=true,canCreate=canManage,initialTemplate=false}={}){
 const denied=(reason,label,status=403)=>({allowed:false,reason,label,status});
 if(!roles.eligible(actor))return denied('Current account access required.','Not authorized');
 if(!canWrite)return denied('Workspace subscription is read-only.','Read-only',402);
 if(F.closedEvent(form))return denied('This record is '+F.closedEvent(form).action+'.',F.closedEvent(form).action==='rejected'?'Rejected':'Withdrawn',409);
 const correction=F.correctionOwner(form);
 if(correction&&!F.hasSignatures(form)&&(correction.field_id!==field.id||!roles.same(correction.user_id,actor.id)))
  return denied('Waiting for the original first signer to resubmit the corrected report.','Awaiting resubmission',403);
 if((F.outputSettings(form).mode==='copy'||initialTemplate)&&!canCreate)
  return denied('Open a saved record. Creating a record requires Fill permission.','Open saved record');
 if(field.signerIds){
  if(folder.menu_scope!=='company'||!roles.same(actor.company_id,folder.company_id)||!field.signerIds.includes(String(actor.id)))
   return denied('Only selected company members can sign this field.','Not authorized');
 }else if(!canManage)return denied('This field requires Workspace Manage permission.','Read-only');
 if(form.answers[field.id])return denied('This field is already signed.','Signed',409);
 if(F.signatureFields(form.document).some(other=>other.id!==field.id&&form.answers[other.id]?.user_id===String(actor.id)&&(other.differentSigner||field.differentSigner)))
  return denied('This field requires a different signer.','Different signer',409);
 if(field.requiresSignature&&!form.answers[field.requiresSignature]){
  const prior=F.signatureFields(form.document).find(f=>f.id===field.requiresSignature);
  return denied('Waiting for '+(prior?.name||'the earlier signature')+'.','Waiting for signature',409);
 }
 return {allowed:true,label:'Sign',reason:''};
}
function permissions(form,actor,folder,options){
 return Object.fromEntries(F.signatureFields(form.document).map(field=>{
  const {status,...result}=accessFor(form,field,actor,folder,options);return [field.id,result];
 }));
}
// Only an eligible named reviewer of an outstanding required field can
// reject. Only the original first signer can withdraw. Neither action
// is available for a generator, completed record, or closed record.
function workflow(form,actor,folder,options={}){
 const status=F.workflowStatus(form);
 if(status===null)return null;
 const first=F.submissionField(form),signed=first?form.answers[first]:null;
 const allowed=status==='pending'&&roles.eligible(actor)&&options.canWrite!==false;
 const canWithdraw=!!(allowed&&signed&&roles.same(signed.user_id,actor.id));
 const rejectFields=allowed?F.pendingFields(form).filter(f=>f.signerIds&&accessFor(form,f,actor,folder,options).allowed).map(f=>({id:f.id,name:f.name})):[];
 return {status,pending_fields:F.pendingFields(form).map(f=>({id:f.id,name:f.name})),
  submitted_by:signed?{name:signed.name,user_id:signed.user_id,at:signed.signed_at}:null,
  closed:F.closedEvent(form),can_withdraw:canWithdraw,reject_fields:rejectFields,
  can_reopen:reopenAccess(form,actor,options).allowed,reopen_hint:reopenAccess(form,actor,options).hint};
}
function closureAccess(form,actor,folder,action,fieldId,options={}){
 const state=workflow(form,actor,folder,options);
 if(!state||state.status!=='pending')fail(409,'Only a record awaiting required approval can be rejected or withdrawn.');
 if(action==='withdrawn'){
  if(!state.can_withdraw)fail(403,'Only the original first signer can withdraw this pending record.');
  return F.submissionField(form);
 }
 if(action==='rejected'){
  if(!state.reject_fields.some(f=>f.id===fieldId))fail(403,'Only an assigned reviewer whose required signature is due can reject this record.');
  return fieldId;
 }
 fail(400,'Invalid approval action.');
}
function reopenAccess(form,actor,{canManage=false,canWrite=true,canCorrect=canManage,configured=false}={}){
 const closed=F.closedEvent(form),first=F.submissionField(form),signer=first&&form.answers[first];
 if(!closed)return {allowed:false,status:409,hint:''};
 if(!roles.eligible(actor)||!signer||!roles.same(signer.user_id,actor.id))return {allowed:false,status:403,hint:!signer?'The original first signer cannot be determined. This record remains closed.':''};
 if(!canWrite)return {allowed:false,status:402,hint:'Workspace is read-only.'};
 if(!canCorrect)return {allowed:false,status:403,hint:configured?'Fill permission on your record is required to correct the report.':'Manage permission on this folder is required to correct the report.'};
 if(F.attemptNumber(form)>F.MAX_HISTORY)return {allowed:false,status:409,hint:'Correction history limit reached. This report remains closed.'};
 return {allowed:true,hint:''};
}
function canEditAnswers(form,actor,{canManage=false,canWrite=true,canFill=canManage}={}){
 if(!canFill||!canWrite||!roles.eligible(actor)||F.closedEvent(form))return false;
 const owner=F.correctionOwner(form);
 // Other managers keep their existing management/export rights once signed,
 // but cannot edit a correction draft or inject changes at first signature.
 return !owner||F.hasSignatures(form)||roles.same(owner.user_id,actor.id);
}
module.exports={idsFor,validateAssignments,accessFor,permissions,workflow,closureAccess,reopenAccess,canEditAnswers};
