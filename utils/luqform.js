'use strict';
const {validateDocument,validateImage}=require('./document');
const Smart=require('../public/js/document_smart');
const {createHash}=require('node:crypto');
const MIME='application/vnd.luqtech.form+json';
const MAX_BYTES=2100000,MAX_ANSWER_BYTES=590000,MAX_HISTORY=20;
const MAX_STORED_BYTES=MAX_BYTES+MAX_HISTORY*(MAX_ANSWER_BYTES+8192);
function invalid(message){throw Object.assign(Error(message),{status:400});}
const fields=document=>Smart.fields(document);
const signatureFields=document=>fields(document).filter(f=>f.kind==='signature');
const hasSignatures=form=>signatureFields(form.document).some(f=>!!form.answers[f.id]);
const conflict=message=>{throw Object.assign(Error(message),{status:409});};
function contentHash(document,answers){
  const data=Object.fromEntries(fields(document).filter(f=>!['signature','user','system'].includes(f.kind)).map(f=>[f.id,answers[f.id]??'']));
  return createHash('sha256').update(JSON.stringify({document,answers:data})).digest('hex');
}
function signatureValue(field,value){
  if(value==='')return '';
  if(!value||typeof value!=='object'||Array.isArray(value)||value.mime!=='image/png'||
     typeof value.user_id!=='string'||! /^[1-9]\d{0,19}$/.test(value.user_id)||
     typeof value.name!=='string'||!value.name.trim()||value.name.length>200||/[\u0000-\u001f]/.test(value.name)||
     typeof value.position!=='string'||value.position.length>120||/[\u0000-\u001f]/.test(value.position)||
     typeof value.signed_at!=='string'||!Number.isFinite(Date.parse(value.signed_at))||new Date(value.signed_at).toISOString()!==value.signed_at||
     typeof value.content_hash!=='string'||! /^[a-f0-9]{64}$/.test(value.content_hash))invalid('Invalid signature record.');
  const image=validateImage({type:'image',mime:value.mime,data:value.data,widthMm:field.widthMm});
  if(Buffer.byteLength(image.data,'base64')>45*1024)invalid('Signature image exceeds its record size limit.');
  return {mime:image.mime,data:image.data,user_id:value.user_id,name:value.name,position:value.position,signed_at:value.signed_at,content_hash:value.content_hash};
}
function validateOutput(value){
  if(!value||!['lqform','pdf'].includes(value.format)||!['update','copy'].includes(value.mode))invalid('Invalid output settings.');
  if(value.format==='pdf'&&value.mode!=='copy')invalid('PDF output must create a new file.');
  if(value.mode==='copy'&&(!Number.isSafeInteger(value.folder_id)||value.folder_id<=0))invalid('Select an output folder.');
  return {format:value.format,mode:value.mode,folder_id:value.mode==='copy'?value.folder_id:null};
}
function outputSettings(form){
  return form.version>=2?validateOutput(form.output):{format:'lqform',mode:'update',folder_id:null};
}
function snapshot(document,output){
  const clean=validateDocument(document);
  if(clean.version<4||!fields(clean).length)invalid('Add at least one visible field before publishing.');
  if(Smart.systemFields(clean).length&&!clean.namingRule)invalid('Configure custom Naming Rules before publishing a Document Number system field.');
  const form={format:'luqtech-form',version:1,document:clean,answers:Object.fromEntries(fields(clean).map(f=>[f.id,'']))};
  form.answers=validateAnswers(clean,form.answers);
  if(output!==undefined){form.version=2;form.output=validateOutput(output);}
  return form;
}
function validateAnswers(document,answers,requireComplete=false,{trustedSignatures=false,allowUnsigned=false}={}){
  if(!answers||typeof answers!=='object'||Array.isArray(answers))invalid('Invalid form answers.');
  const list=fields(document),ids=new Set(list.map(f=>f.id));
  if(Object.keys(answers).some(key=>!ids.has(key)))invalid('Unknown form field.');
  const clean={};
  for(const field of list){
    const value=Object.hasOwn(answers,field.id)?answers[field.id]:'';
    if(field.kind==='formula'||field.kind==='user'||field.kind==='system')continue; // Never trust client-computed or system answers.
    if(field.kind==='signature'){
      if(value!==''&&!trustedSignatures)invalid('Use Sign with My Signature. Uploaded or client-supplied signatures are not accepted.');
      if(requireComplete&&!allowUnsigned&&field.required&&value==='')invalid(field.name+': Signature required.');
      clean[field.id]=signatureValue(field,value);continue;
    }
    if(field.kind==='image'){
      if(value===''){if(requireComplete&&field.required)invalid('Complete all required fields.');clean[field.id]='';continue;}
      if(!value||typeof value!=='object'||Array.isArray(value))invalid('Invalid image answer.');
      const image=validateImage({type:'image',mime:value.mime,data:value.data,widthMm:field.widthMm});
      clean[field.id]={mime:image.mime,data:image.data};
    }else{
      try{clean[field.id]=Smart.checkValue(field,value,requireComplete);}catch(e){invalid(field.name+': '+e.message);}
    }
  }
  let computed;try{computed=Smart.evaluate(list,clean);}catch(e){invalid(e.message);}
  for(const field of list.filter(f=>f.kind==='formula')){
    if(computed.errors[field.id])invalid(field.name+': '+computed.errors[field.id]);
    const value=computed.values[field.id];
    if(requireComplete&&field.required&&value==='')invalid(field.name+': Complete the numeric fields used by this formula.');
    clean[field.id]=value;
  }
  for(const field of list.filter(f=>f.kind==='user')){
    const value=Smart.userValue(field,clean[field.signatureId]);
    if(requireComplete&&!allowUnsigned&&field.required&&!value)invalid(field.name+': Signer details required.');
    clean[field.id]=value;
  }
  const digest=contentHash(document,clean);
  for(const field of signatureFields(document)){
    const signed=clean[field.id];
    if(signed&&field.signerIds&&!field.signerIds.includes(signed.user_id))conflict('Stored signature is not from an authorized member.');
    if(signed&&field.requiresSignature&&!clean[field.requiresSignature])conflict('A prerequisite signature is missing.');
    if(signed&&signed.content_hash!==digest)conflict('Signed record content does not match the saved signature.');
    if(signed&&signatureFields(document).some(other=>other.id!==field.id&&clean[other.id]?.user_id===signed.user_id&&(other.differentSigner||field.differentSigner)))conflict('Signature fields require different signers.');
  }
  if(Buffer.byteLength(JSON.stringify(Object.fromEntries(Object.entries(clean).filter(([,v])=>typeof v==='string'))))>90000)invalid('Text answers exceed the 90 KB limit.');
  if(Buffer.byteLength(JSON.stringify(clean))>MAX_ANSWER_BYTES)invalid('Combined answers exceed the 590 KB limit. Reduce image sizes.');
  return clean;
}
function readForm(raw){
  if(raw.length>MAX_STORED_BYTES)invalid('Invalid form size.');
  let data;
  try{data=JSON.parse(raw.toString('utf8'));}catch{invalid('Invalid form file.');}
  if(data?.format!=='luqtech-form'||![1,2,3,4].includes(data.version))invalid('Unsupported form file.');
  if(data.version!==4&&raw.length>MAX_BYTES)invalid('Invalid form size.');
  const form=snapshot(data.document,data.version>=2?validateOutput(data.output):undefined);
  form.answers=validateAnswers(form.document,data.answers,false,{trustedSignatures:true});
  if(data.version>=3){
    form.version=data.version;
    form.workflow=validateWorkflow(form,data.workflow);
    if(data.version===4){
      form.history=validateHistory(form,data.history);
      checkStoredSize(form);
    }
  }else if(Object.hasOwn(data,'workflow'))invalid('Unsupported workflow record.');
  if(data.version!==4&&Object.hasOwn(data,'history'))invalid('Unsupported attempt history.');
  return form;
}
function updateAnswers(form,answers,{allowUnsigned=false}={}){
  assertOpen(form);
  if(hasSignatures(form))conflict('Signed record answers are locked. Only empty signature fields can be signed.');
  return {...form,answers:validateAnswers(form.document,answers,true,{allowUnsigned})};
}
// Only the server calls this with its own authenticated account snapshot.
// An existing signature freezes all non-signature content, including formulas.
function signForm(form,answers,fieldId,identity){
  assertOpen(form);
  const field=signatureFields(form.document).find(f=>f.id===fieldId);
  if(!field)invalid('Select a visible signature field.');
  if(form.answers[field.id])conflict('This signature field is already signed.');
  const owner=correctionOwner(form);
  if(owner&&!hasSignatures(form)&&(field.id!==owner.field_id||identity.user_id!==owner.user_id))throw Object.assign(Error('The original first signer must resubmit this correction.'),{status:403});
  if(field.signerIds&&!field.signerIds.includes(identity.user_id))throw Object.assign(Error('You are not an authorized signer for this field.'),{status:403});
  if(field.requiresSignature&&!form.answers[field.requiresSignature])conflict('Required earlier signature is missing.');
  let clean;
  if(hasSignatures(form)){
    if(answers!==undefined)conflict('Signed record answers are locked.');
    clean={...form.answers};
  }else clean=validateAnswers(form.document,answers,true,{allowUnsigned:true});
  if(signatureFields(form.document).some(other=>clean[other.id]?.user_id===identity.user_id&&(other.differentSigner||field.differentSigner)))conflict('This field requires a different signer.');
  clean[field.id]={...identity,content_hash:contentHash(form.document,clean)};
  return {...form,answers:validateAnswers(form.document,clean,true,{trustedSignatures:true,allowUnsigned:true})};
}
function completeRecord(form){
  assertOpen(form);
  return {...form,answers:validateAnswers(form.document,form.answers,true,{trustedSignatures:true})};
}
// Approval closure is a separate, persistent event. Signed content and
// signer snapshots are never cleared or rewritten on rejection/withdrawal.
const closedEvent=form=>form.workflow?.closed||null;
const pendingFields=form=>signatureFields(form.document).filter(f=>f.required&&!form.answers[f.id]);
function workflowStatus(form){
  if(!signatureFields(form.document).some(f=>f.required)||outputSettings(form).mode!=='update')return null;
  if(closedEvent(form))return closedEvent(form).action;
  if(!hasSignatures(form))return 'draft';
  return pendingFields(form).length?'pending':'approved';
}
function assertOpen(form){
  const event=closedEvent(form);
  if(event)conflict('This record is '+event.action+'. It cannot be edited, signed or exported.');
}
// For older files the first signer is inferred from the immutable timestamps.
// If tied across different users, only a demonstrable prerequisite chain can
// resolve the ordering. Ambiguous legacy records must not grant withdrawal.
function submissionField(form){
  if(form.workflow)return form.workflow.submitted_field_id;
  const signed=signatureFields(form.document).filter(f=>form.answers[f.id]);
  if(!signed.length)return null;
  const oldest=signed.map(f=>form.answers[f.id].signed_at).sort()[0];
  const earliest=signed.filter(f=>form.answers[f.id].signed_at===oldest);
  if(earliest.length===1||new Set(earliest.map(f=>form.answers[f.id].user_id)).size===1)return earliest[0].id;
  const byId=new Map(signed.map(f=>[f.id,f]));
  const descends=(candidate,root)=>{
    let next=candidate.requiresSignature;
    while(next){if(next===root.id)return true;next=byId.get(next)?.requiresSignature;}
    return false;
  };
  const roots=earliest.filter(f=>earliest.every(other=>other===f||descends(other,f)));
  return roots.length===1?roots[0].id:null;
}
function exactKeys(value,keys){
  return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
}
function actionReason(value){
  if(typeof value!=='string')invalid('Enter a reason (1–500 characters).');
  const clean=value.replace(/\r\n?/g,'\n').trim();
  if(!clean||clean.length>500||/[\u0000-\u0009\u000b-\u001f\u007f]/.test(clean))invalid('Enter a reason (1–500 characters).');
  return clean;
}
function validateWorkflow(form,workflow){
  if(outputSettings(form).mode!=='update'||!exactKeys(workflow,['submitted_field_id','closed']))invalid('Invalid approval workflow record.');
  if(!hasSignatures(form)){
    if(form.version===4&&workflow.submitted_field_id===null&&workflow.closed===null&&signatureFields(form.document).some(f=>f.required))return {submitted_field_id:null,closed:null};
    invalid('Invalid approval workflow record.');
  }
  const id=workflow.submitted_field_id;
  const fields=signatureFields(form.document);
  if(id!==null&&(typeof id!=='string'||!fields.some(f=>f.id===id&&form.answers[id])))invalid('Invalid submission signature.');
  const event=workflow.closed;
  if(event===null)return {submitted_field_id:id,closed:null};
  if(!pendingFields(form).length||!exactKeys(event,['action','field_id','user_id','name','position','at','reason'])||
     !['rejected','withdrawn'].includes(event.action)||typeof event.user_id!=='string'||! /^[1-9]\d{0,19}$/.test(event.user_id)||
     typeof event.name!=='string'||!event.name.trim()||event.name.length>200||/[\u0000-\u001f\u007f]/.test(event.name)||
     typeof event.position!=='string'||event.position.length>120||/[\u0000-\u001f\u007f]/.test(event.position)||
     typeof event.at!=='string'||!Number.isFinite(Date.parse(event.at))||new Date(event.at).toISOString()!==event.at)invalid('Invalid approval closure event.');
  const field=fields.find(f=>f.id===event.field_id);
  if(!field)invalid('Invalid approval closure field.');
  if(event.action==='withdrawn'){
    if(!id||id!==field.id||form.answers[id]?.user_id!==event.user_id)invalid('Invalid withdrawal identity.');
  }else{
    if(!field.required||form.answers[field.id]||!field.signerIds?.includes(event.user_id)||
       (field.requiresSignature&&!form.answers[field.requiresSignature])||
       fields.some(other=>other.id!==field.id&&form.answers[other.id]?.user_id===event.user_id&&(other.differentSigner||field.differentSigner)))invalid('Invalid rejection identity or approval step.');
  }
  return {submitted_field_id:id,closed:{action:event.action,field_id:field.id,user_id:event.user_id,name:event.name,position:event.position,at:event.at,reason:actionReason(event.reason)}};
}
// The real signing route records the first field explicitly from now on;
// the older v1/v2 formats still load without rewriting their signed hashes.
function trackSubmission(updated,previous,fieldId){
  const workflow={submitted_field_id:hasSignatures(previous)?submissionField(previous):fieldId,closed:null};
  const record={...updated,version:updated.version===4?4:3,output:outputSettings(updated)};
  return {...record,workflow:validateWorkflow(record,workflow)};
}
function closeRecord(form,{action,field_id,actor,reason,at}){
  assertOpen(form);
  if(workflowStatus(form)!=='pending')conflict('Only a record awaiting required approval can be rejected or withdrawn.');
  const text=(value,max)=>String(value??'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max);
  const event={action,field_id,user_id:String(actor.id),name:text([actor.first_name,actor.last_name].filter(Boolean).join(' '),200),position:text(actor.position,120),at,reason:actionReason(reason)};
  const record={...form,version:form.version===4?4:3,output:outputSettings(form)};
  return {...record,workflow:validateWorkflow(record,{submitted_field_id:submissionField(form),closed:event})};
}
// The current form and its prior closed attempts share the same immutable
// document. Store only answers + workflow + reopen audit, not duplicate
// template images. History is written atomically with the current record.
const attemptNumber=form=>(form.history?.length||0)+1;
function currentView(form){
  if(form.version!==4)return form;
  const {history,...current}=form;
  return current;
}
function archivedView(form,entry){
  return {format:form.format,version:3,document:form.document,output:outputSettings(form),answers:entry.answers,workflow:entry.workflow};
}
function correctionOwner(form){
  const prior=form.history?.at(-1);
  if(!prior)return null;
  const field_id=prior.workflow.submitted_field_id;
  return {field_id,user_id:prior.answers[field_id].user_id};
}
function auditIdentity(actor,at){
  const text=(value,max)=>String(value??'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max);
  return {user_id:String(actor.id),name:text([actor.first_name,actor.last_name].filter(Boolean).join(' '),200),position:text(actor.position,120),at};
}
function validateReopened(value,signer){
  if(!exactKeys(value,['user_id','name','position','at'])||
     typeof value.user_id!=='string'||value.user_id!==signer.user_id||
     typeof value.name!=='string'||!value.name.trim()||value.name.length>200||/[\u0000-\u001f\u007f]/.test(value.name)||
     typeof value.position!=='string'||value.position.length>120||/[\u0000-\u001f\u007f]/.test(value.position)||
     typeof value.at!=='string'||!Number.isFinite(Date.parse(value.at))||new Date(value.at).toISOString()!==value.at)invalid('Invalid correction audit record.');
  return {user_id:value.user_id,name:value.name,position:value.position,at:value.at};
}
function validateHistory(form,history){
  if(!Array.isArray(history)||!history.length||history.length>MAX_HISTORY||outputSettings(form).mode!=='update')invalid('Invalid correction history.');
  const clean=[];let original;
  for(const entry of history){
    if(!exactKeys(entry,['answers','workflow','reopened']))invalid('Invalid archived attempt.');
    const archive=archivedView(form,entry);
    archive.answers=validateAnswers(form.document,entry.answers,true,{trustedSignatures:true,allowUnsigned:true});
    archive.workflow=validateWorkflow(archive,entry.workflow);
    if(!archive.workflow.closed||!archive.workflow.submitted_field_id)invalid('Only a closed attempt with a known first signer can be archived.');
    const first=archive.workflow.submitted_field_id,signer=archive.answers[first];
    if(original&&(original.field_id!==first||original.user_id!==signer.user_id))invalid('Correction submitter does not match the original first signer.');
    original={field_id:first,user_id:signer.user_id};
    clean.push({answers:archive.answers,workflow:archive.workflow,reopened:validateReopened(entry.reopened,signer)});
  }
  if(hasSignatures(form)&&(form.workflow.submitted_field_id!==original.field_id||form.answers[original.field_id]?.user_id!==original.user_id))invalid('Correction submission does not match the original first signer.');
  return clean;
}
function historySummaries(form){
  return (form.history||[]).map((entry,i)=>({attempt:i+1,closed:entry.workflow.closed,reopened:entry.reopened}));
}
function checkStoredSize(form){
  if(Buffer.byteLength(JSON.stringify(currentView(form)))>MAX_BYTES)invalid('Form exceeds its size limit.');
  if(form.version===4&&(!Array.isArray(form.history)||form.history.length>MAX_HISTORY))invalid('Invalid correction history.');
}
function serializeStored(form){
  checkStoredSize(form);
  const bytes=Buffer.from(JSON.stringify(form));
  if(bytes.length>(form.version===4?MAX_STORED_BYTES:MAX_BYTES))invalid('Form history exceeds its storage limit.');
  return bytes;
}
function reopenRecord(form,actor,at){
  const event=closedEvent(form);
  if(!event||outputSettings(form).mode!=='update')conflict('Only a rejected or withdrawn record can be reopened.');
  if(attemptNumber(form)>MAX_HISTORY)conflict('Correction history limit reached. The closed report is retained.');
  const first=submissionField(form),signer=first?form.answers[first]:null;
  if(!signer||signer.user_id!==String(actor.id))throw Object.assign(Error('Only the original first signer can reopen this record.'),{status:403});
  const archived={answers:form.answers,workflow:form.workflow,reopened:validateReopened(auditIdentity(actor,at),signer)};
  const ordinary=Object.fromEntries(fields(form.document).filter(f=>!['signature','user','formula','system'].includes(f.kind)).map(f=>[f.id,form.answers[f.id]]));
  const draft={...form,version:4,answers:validateAnswers(form.document,ordinary,false),workflow:{submitted_field_id:null,closed:null},history:[...(form.history||[]),archived]};
  draft.history=validateHistory(draft,draft.history);
  serializeStored(draft); // Never open a correction if its audit cannot be retained.
  return draft;
}
module.exports={MIME,MAX_BYTES,MAX_ANSWER_BYTES,MAX_HISTORY,MAX_STORED_BYTES,fields,snapshot,readForm,updateAnswers,validateOutput,outputSettings,signatureFields,hasSignatures,signForm,completeRecord,contentHash,closedEvent,pendingFields,workflowStatus,submissionField,trackSubmission,closeRecord,actionReason,assertOpen,attemptNumber,currentView,archivedView,correctionOwner,historySummaries,serializeStored,reopenRecord};
