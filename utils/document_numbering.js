'use strict';
const {createHash}=require('node:crypto');
const N=require('../public/js/document_naming'),Smart=require('../public/js/document_smart'),Sources=require('./document_naming_sources');
const hash=v=>createHash('sha256').update(v).digest('hex');
const numberKey=v=>hash(v.normalize('NFC').toLowerCase());
const fail=(status,message)=>{throw Object.assign(Error(message),{status});};
const scopeOf=folder=>({type:folder.menu_scope,id:String(folder.menu_scope==='company'?folder.company_id:folder.user_id)});
function localDate(clock){
 const date=new Date(clock.getTime()+8*3600000);
 return date.toISOString().slice(0,10); // MYT, consistent with signature dates
}
function sequenceKey(rule,resolved,date,actor,index){
 const seq=rule.components[index];
 const {scope,reset}=N.sequenceSettings(seq);
 const encoded=N.encodeSequenceSettings(scope,reset);
 const prefix=resolved.slice(0,index).join('').normalize('NFC').toLowerCase();
 // The existing six counter identities are byte-for-byte compatible, even
 // if the new editor exposed them using two independent controls.
 const oldBucket={never:'all',daily:date,monthly:date.slice(0,7),yearly:date.slice(0,4),member:String(actor.id),prefix};
 // Changing start/digits does not reset an existing series. Same canonical
 // naming pattern in another template shares it in the same Workspace.
 const pattern=rule.components.map(p=>p.type==='sequence'?{type:p.type,...encoded}:p);
 if(encoded.sequenceScope===undefined)return hash(JSON.stringify([pattern,oldBucket[encoded.reset]]));
 // A new combined scope/period uses a separate keyed namespace. All
 // allocations still pass through the original company/personal ledger,
 // so starting a new series never recycles an issued full document number.
 const group=scope==='member'?String(actor.id):prefix;
 return hash(JSON.stringify(['sequence-scope-period-v1',pattern,group,oldBucket[reset]]));
}
function prepare(rule,fields,answers,context,date,actor){
 const canonical=N.validateRule(rule,fields);
 const index=canonical.components.findIndex(p=>p.type==='sequence');
 const parts=canonical.components.map(p=>{
  if(p.type==='text')return p.text;
  if(p.type==='sequence')return '';
  let value,label;
  if(p.type==='date'){value=date;label='Document date';}
  if(p.type==='company'){value=context.company?.[p.source];label=N.COMPANY[p.source];}
  if(p.type==='member'){value=context.member?.[p.source];label=N.MEMBER[p.source];}
  if(p.type==='member_custom'){value=context.custom.get(p.fieldId);label='Company member custom field';}
  if(p.type==='field'){value=answers[p.fieldId];label=fields.find(f=>f.id===p.fieldId)?.name||'Form field';}
  try{return N.formatValue(p,value);}catch(e){fail(400,label+': '+e.message);}
 });
 const sequence=index<0?null:canonical.components[index];
 const make=value=>{
  const out=parts.slice();if(sequence)out[index]=String(value).padStart(sequence.digits,'0');
  try{return N.validateName(out.join(''));}catch(e){fail(400,'Generated document number is invalid or too long. Check Naming Rules and field values.');}
 };
 return {sequence,key:sequence?sequenceKey(canonical,parts,date,actor,index):null,make};
}
async function nameTaken(c,scope,name,excludeId){
 // Existing unnumbered workspace files also reserve their display filenames.
 const col=scope.type==='company'?'company_id':'user_id';
 const [rows]=await c.query('SELECT id FROM workspace_items WHERE '+col+'=? AND LOWER(item_name) IN (LOWER(?),LOWER(?)) AND id<>? LIMIT 1',[scope.id,name+'.lqform',name+'.pdf',excludeId||0]);
 return rows.length>0;
}
async function allocate(c,{form,actor,folder,now,excludeId=null}){
 if(!form.document.namingRule)return null;
 const scope=scopeOf(folder);
 if(!['company','personal'].includes(scope.type)||!/^\d+$/.test(scope.id))fail(403,'Invalid numbering workspace.');
 let p;
 try{
  const context=await Sources.resolve(c,actor,folder,form.document.namingRule);
  p=prepare(form.document.namingRule,Smart.fields(form.document),form.answers,context,localDate(now),actor);
 }catch(e){if(e.code||e.status)throw e;fail(400,e.message);}
 let current=null;
 if(p.sequence){
  // Called under the existing company/account + menu locks and transaction.
  // The primary key and row lock are an additional guard across workers.
  await c.query('INSERT INTO luqtech_document_number_sequences (scope_type,scope_id,series_key,last_number) VALUES (?,?,?,0) ON DUPLICATE KEY UPDATE series_key=series_key',[scope.type,scope.id,p.key]);
  const [[row]]=await c.query('SELECT last_number FROM luqtech_document_number_sequences WHERE scope_type=? AND scope_id=? AND series_key=? FOR UPDATE',[scope.type,scope.id,p.key]);
  current=Math.max(Number(row.last_number)+1,p.sequence.start);
 }
 for(let tries=0;tries<10000;tries++){
  if(current!==null&&current>999999999)fail(409,'Document numbering series is exhausted.');
  const name=p.make(current),key=numberKey(name);
  const [registered]=await c.query('SELECT id FROM luqtech_document_numbers WHERE scope_type=? AND scope_id=? AND number_key=? LIMIT 1',[scope.type,scope.id,key]);
  if(registered.length||await nameTaken(c,scope,name,excludeId)){
   if(!p.sequence)fail(409,'This document number already exists. Use a unique field value or add Auto increment.');
   current++;continue;
  }
  let result;
  try{
   [result]=await c.query('INSERT INTO luqtech_document_numbers (scope_type,scope_id,number_key,document_number,sequence_value,issued_by,issued_at) VALUES (?,?,?,?,?,?,?)',[scope.type,scope.id,key,name,current,String(actor.id),now.toISOString().slice(0,23).replace('T',' ')]);
  }catch(e){if(e.code!=='ER_DUP_ENTRY')throw e;if(!p.sequence)fail(409,'This document number already exists.');current++;continue;}
  if(p.sequence)await c.query('UPDATE luqtech_document_number_sequences SET last_number=? WHERE scope_type=? AND scope_id=? AND series_key=?',[current,scope.type,scope.id,p.key]);
  return {id:String(result.insertId),number:name,scope,sequence:current};
 }
 fail(409,'Too many existing document numbers match this rule. Adjust the naming rule or starting number.');
}
async function lookup(c,row,folder){
 if(row.document_number_id==null)return null;
 if(row.document_number_role!=='record')fail(409,'Invalid numbered form link.');
 const scope=scopeOf(folder);
 const [[record]]=await c.query('SELECT CAST(id AS CHAR) AS id,document_number,pdf_source_revision FROM luqtech_document_numbers WHERE id=? AND scope_type=? AND scope_id=?',[String(row.document_number_id),scope.type,scope.id]);
 if(!record)fail(409,'Document number record is missing. Contact your administrator.');
 try{N.validateName(record.document_number);}catch{fail(409,'Document number record is invalid.');}
 if(row.item_name!==record.document_number+'.lqform')fail(409,'Numbered record filename differs from its registered name.');
 return {id:String(record.id),number:record.document_number,scope,pdfRevision:record.pdf_source_revision};
}
async function bind(c,itemId,allocation,role='record'){
 if(!allocation)return;
 const [r]=await c.query('UPDATE workspace_items SET document_number_id=?,document_number_role=? WHERE id=? AND document_number_id IS NULL',[allocation.id,role,itemId]);
 if(r.affectedRows!==1)fail(409,'Unable to link the allocated document number.');
}
async function priorPdf(c,allocation){
 const [[item]]=await c.query("SELECT id,menu_id,item_name,mime_type,company_id,user_id,storage_path FROM workspace_items WHERE document_number_id=? AND document_number_role='pdf' FOR UPDATE",[allocation.id]);
 return item||null;
}
async function markPdf(c,allocation,revision){
 await c.query('UPDATE luqtech_document_numbers SET pdf_source_revision=? WHERE id=?',[revision,allocation.id]);
}
function mayAllocate(form,number){return !!form.document.namingRule&&!number&&!Smart.fields(form.document).some(f=>f.kind==='signature'&&form.answers[f.id])&&!form.history?.length;}
module.exports={allocate,lookup,bind,priorPdf,markPdf,prepare,sequenceKey,localDate,numberKey,mayAllocate,nameTaken,scopeOf};
