'use strict';
const express=require('express');
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const access=require('./workspace_access');
const roles=require('../utils/company_roles');
const {lockCompany}=require('../utils/billing_admins');
const {permission,readStoredDocument}=require('../utils/document');
const naming=require('../utils/document_naming_sources');
const numbering=require('../utils/document_numbering');
const F=require('../utils/luqform');
const policy=require('../utils/form_signer_policy');
const formAccess=require('../utils/form_access');
const AccessSchema=require('../public/js/document_form_access');
const fail=(status,message)=>{throw roles.error(status,message);};
const validId=id=>Number.isSafeInteger(id)&&id>0;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function formName(value){
  const name=typeof value==='string'?value.trim().replace(/\.lqform$/i,''):'';
  if(!name||name.length>170||/[\\/:*?"<>|\x00-\x1f\x7f]/.test(name)||/[. ]$/.test(name)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name))fail(400,'Enter a valid form filename.');
  return name+'.lqform';
}
function nextOutputName(name,extension,existing){
  const stem=String(name).replace(/\.lqform$/i,'').replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g,'_').replace(/[. ]+$/,'')||'Form';
  const used=new Set(existing.map(value=>String(value).toLowerCase()));
  for(let i=1;i<=999999;i++){
    const suffix=' - '+String(i).padStart(3,'0')+extension;
    const candidate=stem.slice(0,180-suffix.length).trimEnd()+suffix;
    if(!used.has(candidate.toLowerCase()))return candidate;
  }
  fail(409,'No available output filename.');
}
function createFormRouter(pool,storageDir,{signatureStore=require('../utils/user_signature').createSignatureStore(path.join(path.dirname(storageDir),'user-signatures')),clock=()=>new Date()}={}){
  const router=express.Router();
  // Like Workspace mutations, lock company, actor and owned menus before items.
  async function run(req,res,write,perform){
    let c,createdPath,oldPath,commitAttempted=false;
    res.set('Cache-Control','private, no-store');
    try{
      if(!req.user?.id)fail(401,'Please sign in.');
      if(write&&['read_only','setup'].includes(req.subscriptionAccess?.mode))fail(402,'Workspace is read-only.');
      if(write&&req.query.attempt!==undefined)fail(409,'Archived attempts are read-only. Open the current report.');
      c=await pool.getConnection();await c.beginTransaction();
      if(req.user.company_id)await lockCompany(c,req.user.company_id);
      const [[actor]]=await c.query('SELECT id,company_id,is_admin,status,email_verified,first_name,last_name,position FROM users WHERE id=? FOR UPDATE',[req.user.id]);
      if(!roles.eligible(actor)||String(actor.company_id??'')!==String(req.user.company_id??''))fail(403,'Current account access required.');
      const [rows]=await c.query("SELECT * FROM sidebar_menus WHERE (menu_scope='company' AND company_id=?) OR (menu_scope='personal' AND user_id=?) ORDER BY id FOR UPDATE",[actor.company_id,actor.id]);
      const map=new Map(rows.map(m=>[String(m.id),m])),ctx=await access.context(c,actor);
      const manageable=m=>m?.menu_type==='folder'&&access.treeContentManage(ctx,m,map);
      const source=id=>{
        const m=map.get(String(id));
        if(!validId(id)||permission(ctx,m,map)!=='manage')fail(403,'Document manage permission required.');
        return m;
      };
      const writeOutput=async(bytes,extension)=>{
        const filename=randomUUID()+extension;
        const target=path.join(storageDir,filename);
        const handle=await fs.open(target,'wx',0o600);
        createdPath=target;
        try{await handle.writeFile(bytes);await handle.sync();}
        finally{await handle.close();}
        return {filename,bytes};
      };
      const writeFile=async form=>{
        return writeOutput(F.serializeStored(form),'.lqform');
      };
      const insertFile=async(folder,name,mime,{filename,bytes})=>{
        const [result]=await c.query("INSERT INTO workspace_items (menu_id,company_id,user_id,item_type,item_name,file_name,mime_type,file_size,storage_path) VALUES (?,?,?,'file',?,?,?,?,?)",[folder.id,folder.menu_scope==='company'?folder.company_id:null,folder.menu_scope==='personal'?folder.user_id:null,name,name,mime,bytes.length,filename]);
        return {id:Number(result.insertId),folder_id:Number(folder.id),name};
      };
      const item=async id=>{
        if(!validId(id))fail(400,'Invalid form ID.');
        const [[row]]=await c.query('SELECT * FROM workspace_items WHERE id=? FOR UPDATE',[id]);
        const folder=map.get(String(row?.menu_id));
        if(!row||row.item_type!=='file'||row.mime_type!==F.MIME||folder?.menu_type!=='folder'||!access.treeVisible(ctx,folder,map))fail(404,'Form not found.');
        const ownerOk=folder.menu_scope==='company'?roles.same(row.company_id,folder.company_id)&&row.user_id==null:roles.same(row.user_id,folder.user_id)&&row.company_id==null;
        if(!ownerOk||typeof row.storage_path!=='string'||!/^[-a-zA-Z0-9_]+\.lqform$/i.test(row.storage_path))fail(409,'Invalid form storage.');
        const file=path.join(storageDir,row.storage_path);
        const stat=await fs.lstat(file);
        if(!stat.isFile()||stat.size>F.MAX_STORED_BYTES)fail(409,'Invalid form file.');
        const bytes=await fs.readFile(file);
        const form=F.readForm(bytes),meta=formAccess.readBinding(row,form,folder);
        return {row,folder,file,bytes,form,meta,number:await numbering.lookup(c,row,folder)};
      };
      const capabilities=(entry,override={})=>{
        const {form,meta,folder}=entry,output=F.outputSettings(form);
        const destination=output.mode==='copy'?map.get(String(output.folder_id)):folder;
        return formAccess.capabilities(form,meta,ctx,folder,destination,{manageable,
          visible:m=>m?.menu_type==='folder'&&access.treeVisible(ctx,m,map),
          canWrite:!['read_only','setup'].includes(req.subscriptionAccess?.mode),...override});
      };
      const result=await perform({c,actor,map,rows,ctx,source,manageable,item,capabilities,writeFile,writeOutput,insertFile,setOld:file=>{oldPath=file;}});
      commitAttempted=true;await c.commit();
      // Never remove the old file until the new metadata is committed.
      if(oldPath){
        try{
          const [refs]=await c.query('SELECT id FROM workspace_items WHERE storage_path=? LIMIT 1',[path.basename(oldPath)]);
          if(!refs.length)await fs.unlink(oldPath);
        }catch(e){console.error('Form storage cleanup:',e.code||e.name);}
      }
      return res.json({success:true,...result});
    }catch(e){
      if(c)await c.rollback().catch(()=>{});
      // If commit is uncertain preserve the new file to avoid data loss.
      if(createdPath&&!commitAttempted)await fs.unlink(createdPath).catch(()=>{});
      if(!e.status)console.error('Luqtech form:',e.code||e.name);
      if(['ER_NO_SUCH_TABLE','ER_BAD_FIELD_ERROR'].includes(e.code)&&/luqtech_document_number|document_number_id|document_number_role/i.test(String(e.sql||'')+' '+String(e.sqlMessage||'')+' '+String(e.message||'')))return res.status(503).json({success:false,message:'Document numbering database setup is incomplete. Ask your administrator to apply migration 009.'});
      if(e.code==='ER_BAD_FIELD_ERROR'&&/form_access_json/i.test(String(e.sql||'')+' '+String(e.message||'')))return res.status(503).json({success:false,message:'Apply database migration 010 to publish or save forms with access permissions.'});
      return res.status(e.status||500).json({success:false,message:e.status?e.message:'Unable to confirm form operation. Refresh Workspace before retrying.'});
    }finally{if(c)c.release();}
  }
  router.get('/destinations/:id',(req,res)=>run(req,res,false,async({rows,map,source,manageable})=>{
    const master=source(Number(req.params.id));
    const folders=rows.filter(m=>m.menu_scope===master.menu_scope&&manageable(m)).map(m=>{
      const names=[];let node=m;
      while(node){names.unshift(node.menu_name);node=map.get(String(node.parent_id));}
      return {id:Number(m.id),name:names.join(' / ')};
    });
    return {folders,parent_folder_id:Number(master.parent_id)||null};
  }));
  router.post('/publish',(req,res)=>run(req,res,true,async({c,actor,map,source,manageable,writeFile,insertFile})=>{
    const master=source(Number(req.body?.source_id)),folder=map.get(String(req.body?.folder_id));
    if(!manageable(folder)||folder.menu_scope!==master.menu_scope)fail(403,'Select a writable folder in the same Workspace scope.');
    const name=formName(req.body?.name);
    const [[row]]=await c.query('SELECT document_json,revision FROM workspace_documents WHERE menu_id=? FOR UPDATE',[master.id]);
    if(!row||Number(row.revision)!==req.body?.revision)fail(409,'Document changed. Reload before publishing.');
    let document=readStoredDocument(row.document_json);
    // New Designer explicitly requests the all-eligible-viewers default.
    // Old API clients and previously published files retain legacy Manage rules.
    if(!document.formAccess&&req.body?.form_access_default===true)document={...document,version:10,formAccess:AccessSchema.defaults()};
    const form=F.snapshot(document,req.body?.output);
    await policy.validateAssignments(c,form.document,master,{visibleOnly:true});
    await naming.validateAssignments(c,actor,master,form.document);
    await formAccess.validateAssignments(c,form.document,master);
    const output=F.outputSettings(form);
    if(output.mode==='copy'){
      const destination=map.get(String(output.folder_id));
      if(!manageable(destination)||destination.menu_scope!==folder.menu_scope)fail(403,'Select a writable output folder in the same Workspace scope.');
    }
    const [existing]=await c.query('SELECT id FROM workspace_items WHERE menu_id=? AND item_name=? LIMIT 1',[folder.id,name]);
    if(existing.length)fail(409,'A file with this name already exists. Choose another name.');
    const created=await insertFile(folder,name,F.MIME,await writeFile(form));
    await formAccess.bind(c,created.id,form,folder);
    return created;
  }));
  function reportState(form,actor,folder,{revision,attempt=null,...grants}={}){
    const viewing=attempt!==null,display=viewing?F.archivedView(form,form.history[attempt-1]):form;
    const options={...grants,canWrite:!viewing&&grants.canWrite!==false};
    const workflow=policy.workflow(display,actor,folder,options);
    if(viewing&&workflow){workflow.can_reopen=false;workflow.reopen_hint='';}
    return {form:F.currentView(display),revision:viewing?null:revision,
      can_edit:policy.canEditAnswers(display,actor,options),can_export_pdf:!viewing&&!!grants.canExport,can_save_output:!viewing&&grants.canWrite!==false&&!!grants.canSaveOutput,saved_record:!!grants.savedRecord,configured_access:!!grants.configured,signing_permissions:policy.permissions(display,actor,folder,options),workflow,
      attempt_number:F.attemptNumber(form),viewing_attempt:attempt,history:F.historySummaries(form)};
  }
  router.get('/:id',(req,res)=>run(req,res,false,async({actor,item,capabilities,map})=>{
    const entry=await item(Number(req.params.id)),{row,folder,bytes,form,number}=entry;
    const output=F.outputSettings(form),destination=output.mode==='copy'?map.get(String(output.folder_id)):folder;
    const grants=capabilities(entry);
    let attempt=null;
    if(req.query.attempt!==undefined){
      const value=req.query.attempt;
      if(typeof value!=='string'||! /^[1-9]\d{0,2}$/.test(value))fail(400,'Invalid attempt number.');
      attempt=Number(value);if(attempt>(form.history?.length||0))fail(404,'Archived attempt not found.');
    }
    return {name:row.item_name,document_number:number?.number||null,folder_id:Number(folder.id),output,
      output_folder_name:grants.canSaveOutput?destination?.menu_name||null:null,
      ...reportState(form,actor,folder,{...grants,revision:hash(bytes),attempt})};
  }));
  async function issue(c,form,actor,folder,number,updated,excludeId=null){
    return numbering.mayAllocate(form,number)?numbering.allocate(c,{form:updated,actor,folder,now:clock(),excludeId}):null;
  }
  async function replaceRecord(c,row,folder,next,allocation){
    if(!allocation){
      const [r]=await c.query('UPDATE workspace_items SET storage_path=?,file_size=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND menu_id=?',[next.filename,next.bytes.length,row.id,folder.id]);
      if(r.affectedRows!==1)fail(409,'Form changed. Reload.');
      return;
    }
    const name=allocation.number+'.lqform';
    const [r]=await c.query("UPDATE workspace_items SET storage_path=?,file_size=?,item_name=?,file_name=?,document_number_id=?,document_number_role='record',updated_at=CURRENT_TIMESTAMP WHERE id=? AND menu_id=? AND document_number_id IS NULL",[next.filename,next.bytes.length,name,name,allocation.id,row.id,folder.id]);
    if(r.affectedRows!==1)fail(409,'Form changed. Reload before numbering.');
  }
  async function outputName(c,row,destination,extension,allocation){
    if(allocation)return allocation.number+extension;
    const [existing]=await c.query('SELECT item_name FROM workspace_items WHERE menu_id=?',[destination.id]);
    return nextOutputName(row.item_name,extension,existing.map(r=>r.item_name));
  }
  router.put('/:id',express.json({type:F.MIME,limit:'1000kb'}),(req,res)=>run(req,res,true,async({c,actor,item,capabilities,map,writeFile,writeOutput,insertFile,setOld})=>{
    const entry=await item(Number(req.params.id)),{row,folder,file,bytes,form,number,meta}=entry;
    const grants=capabilities(entry);
    if(!grants.canFill)fail(403,'Fill and Save permission required on this form and output folder.');
    if(hash(bytes)!==req.body?.revision)fail(409,'Form changed. Reload before saving.');
    F.assertOpen(form);
    if(!policy.canEditAnswers(form,actor,grants))fail(403,'Only the authorized original first signer can edit this correction.');
    const signatureTemplate=F.signatureFields(form.document).length>0;
    const updated=F.updateAnswers(form,req.body?.answers,{allowUnsigned:signatureTemplate});
    const output=F.outputSettings(form);
    if(output.mode==='copy'){
      const destination=map.get(String(output.folder_id));
      if(!grants.canSaveOutput)fail(403,'Saving this output requires Fill and Export permission and access to the output folder.');
      const extension=output.format==='pdf'&&!signatureTemplate?'.pdf':'.lqform';
      const allocation=await issue(c,form,actor,destination,number,updated);
      const name=await outputName(c,row,destination,extension,allocation);
      let stored,mime;
      if(extension==='.pdf'){
        const {renderFormPdf}=require('../utils/luqform_pdf');
        stored=await writeOutput(await renderFormPdf(updated,req.body?.pdf_layout,{documentNumber:allocation?.number||null}),extension);mime='application/pdf';
      }else{
        // A completed form is editable in place. The generator stays blank.
        const completed={...updated,version:2,output:{format:'lqform',mode:'update',folder_id:null}};
        stored=await writeFile(completed);mime=F.MIME;
      }
      const created=await insertFile(destination,name,mime,stored);
      await numbering.bind(c,created.id,allocation);
      if(meta&&extension==='.lqform')await formAccess.bind(c,created.id,{...updated,version:2,output:{format:'lqform',mode:'update',folder_id:null}},destination,actor.id);
      return {revision:hash(bytes),created:{...created,format:extension==='.pdf'?'pdf':'lqform',...(allocation?{document_number:allocation.number}:{})}};
    }
    const allocation=await issue(c,form,actor,folder,number,updated,row.id);
    const next=await writeFile(updated);
    await replaceRecord(c,row,folder,next,allocation);
    if(meta?.role==='template')await formAccess.bind(c,row.id,updated,folder,actor.id);
    const after=capabilities({...entry,form:updated,meta:meta?.role==='template'?formAccess.binding(updated,folder,actor.id):meta});
    setOld(file);return {...reportState(updated,actor,folder,{...after,revision:hash(next.bytes)}),...(allocation?{name:allocation.number+'.lqform',document_number:allocation.number}:number?{document_number:number.number}:{})};
  }));
  // Signing never accepts identity or signature bytes from the browser.
  const json=express.json({type:F.MIME,limit:'1000kb'});
  function session(req,res,next){
    if(!req.user?.id||!req.authSession?.times?.sessionMarker)return res.status(401).json({success:false,message:'Please sign in again.'});
    if(req.get('X-Luqtech-Session')!==req.authSession.times.sessionMarker)return res.status(409).json({success:false,message:'Session changed. Reload the form.'});
    if(!req.is(F.MIME))return res.status(415).json({success:false,message:'Invalid form request.'});
    next();
  }
  function payload(req,keys){
    if(!req.body||Array.isArray(req.body)||Object.keys(req.body).some(k=>!keys.includes(k)))fail(400,'Invalid form request.');
  }
  router.post('/:id/sign',session,json,(req,res)=>run(req,res,true,async({c,actor,item,capabilities,map,writeFile,insertFile,setOld})=>{
    payload(req,['revision','field_id','answers']);
    const entry=await item(Number(req.params.id)),{row,folder,file,bytes,form,number,meta}=entry;
    const output=F.outputSettings(form),destination=output.mode==='copy'?map.get(String(output.folder_id)):folder;
    const grants=capabilities(entry);
    const field=F.signatureFields(form.document).find(f=>f.id===req.body.field_id);
    if(!field)fail(400,'Select a visible signature field.');
    // This authorization is independent of is_admin and is recomputed
    // under the same lock as the signed record, never from client flags.
    const grant=policy.accessFor(form,field,actor,folder,grants);
    if(!grant.allowed)fail(grant.status,grant.reason);
    if(hash(bytes)!==req.body.revision)fail(409,'Form changed. Reload before signing.');
    const canEdit=policy.canEditAnswers(form,actor,grants);
    if(!canEdit&&Object.hasOwn(req.body,'answers'))fail(403,'Assigned signers cannot edit saved answers.');
    const identity=await require('../utils/form_signature').createSnapshot(signatureStore,actor,clock);
    // A view-only assigned signer signs the saved answer snapshot, not
    // any browser input. The first signature still validates required fields.
    const answers=!canEdit&&!F.hasSignatures(form)?form.answers:req.body.answers;
    const updated=F.signForm(form,answers,field.id,identity);
    if(output.mode==='copy'){
      const allocation=await issue(c,form,actor,destination,number,updated);
      const name=await outputName(c,row,destination,'.lqform',allocation);
      const completed=F.trackSubmission({...updated,version:2,output:{format:'lqform',mode:'update',folder_id:null}},form,field.id);
      const created=await insertFile(destination,name,F.MIME,await writeFile(completed));
      await numbering.bind(c,created.id,allocation);
      if(meta)await formAccess.bind(c,created.id,completed,destination,actor.id);
      return {revision:hash(bytes),created:{...created,format:'lqform',...(allocation?{document_number:allocation.number}:{})}};
    }
    const signed=F.trackSubmission(updated,form,field.id);
    const allocation=await issue(c,form,actor,folder,number,signed,row.id);
    const next=await writeFile(signed);
    await replaceRecord(c,row,folder,next,allocation);
    if(meta?.role==='template')await formAccess.bind(c,row.id,signed,folder,actor.id);
    const after=capabilities({...entry,form:signed,meta:meta?.role==='template'?formAccess.binding(signed,folder,actor.id):meta});
    setOld(file);return {...reportState(signed,actor,folder,{...after,revision:hash(next.bytes)}),...(allocation?{name:allocation.number+'.lqform',document_number:allocation.number}:number?{document_number:number.number}:{})};
  }));
  // Reject/withdraw use the same session, revision, subscription, visibility
  // and transaction guards as signing. The original answers and signatures
  // are preserved, and the terminal action is stored in the same atomic file.
  for(const [endpoint,action] of [['reject','rejected'],['withdraw','withdrawn']]){
    router.post('/:id/'+endpoint,session,json,(req,res)=>run(req,res,true,async({c,actor,item,capabilities,writeFile,setOld})=>{
      payload(req,action==='rejected'?['revision','field_id','reason']:['revision','reason']);
      const entry=await item(Number(req.params.id)),{row,folder,file,bytes,form,number}=entry;
      if(hash(bytes)!==req.body.revision)fail(409,'Form changed. Reload before taking action.');
      const grants=capabilities(entry);
      const field_id=policy.closureAccess(form,actor,folder,action,req.body.field_id,grants);
      const updated=F.closeRecord(form,{action,field_id,actor,reason:req.body.reason,at:clock().toISOString()});
      const next=await writeFile(updated);
      const [result]=await c.query('UPDATE workspace_items SET storage_path=?,file_size=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND menu_id=?',[next.filename,next.bytes.length,row.id,folder.id]);
      if(result.affectedRows!==1)fail(409,'Form changed. Reload.');
      setOld(file);
      return {...reportState(updated,actor,folder,{...grants,revision:hash(next.bytes)}),document_number:number?.number||null};
    }));
  }
  // Archive + correction are one replacement of the same workspace item.
  // No client-supplied answers, signer IDs, history or approval flags.
  router.post('/:id/reopen',session,json,(req,res)=>run(req,res,true,async({c,actor,item,capabilities,writeFile,setOld})=>{
    payload(req,['revision']);
    const entry=await item(Number(req.params.id)),{row,folder,file,bytes,form,number}=entry;
    if(hash(bytes)!==req.body.revision)fail(409,'Form changed. Reload before reopening.');
    const grants=capabilities(entry);
    const grant=policy.reopenAccess(form,actor,grants);
    if(!grant.allowed)fail(grant.status,grant.hint||'Only the original first signer with Manage permission can reopen a rejected or withdrawn report.');
    const draft=F.reopenRecord(form,actor,clock().toISOString());
    const next=await writeFile(draft);
    const [result]=await c.query('UPDATE workspace_items SET storage_path=?,file_size=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND menu_id=?',[next.filename,next.bytes.length,row.id,folder.id]);
    if(result.affectedRows!==1)fail(409,'Form changed. Reload.');
    setOld(file);return {...reportState(draft,actor,folder,{...grants,revision:hash(next.bytes)}),document_number:number?.number||null};
  }));
  router.post('/:id/export-pdf',session,json,(req,res)=>run(req,res,true,async({c,item,capabilities,writeOutput,insertFile})=>{
    payload(req,['revision','pdf_layout']);
    const entry=await item(Number(req.params.id)),{row,folder,bytes,form,number}=entry;
    const grants=capabilities(entry);
    if(!grants.canExport)fail(403,'Export PDF permission required.');
    if(hash(bytes)!==req.body.revision)fail(409,'Form changed. Reload before exporting.');
    if((grants.configured?!grants.savedRecord:!F.signatureFields(form.document).length&&!number)||F.outputSettings(form).mode!=='update')fail(400,'Save a form record before exporting.');
    const completed=F.completeRecord(form);
    const {renderFormPdf}=require('../utils/luqform_pdf');
    if(number){
      const previous=await numbering.priorPdf(c,number),name=number.number+'.pdf',revision=hash(bytes);
      if(previous){
        if(number.pdfRevision!==revision)fail(409,'A PDF exists for an earlier record revision. Retain it separately and remove the existing PDF before exporting the updated record.');
        if(!roles.same(previous.menu_id,folder.id)||previous.item_name!==name||previous.mime_type!=='application/pdf'||
           (folder.menu_scope==='company'?!roles.same(previous.company_id,folder.company_id)||previous.user_id!=null:!roles.same(previous.user_id,folder.user_id)||previous.company_id!=null))
          fail(409,'The numbered PDF already exists outside this record folder or has changed. Check Workspace.');
        if(!/^[a-zA-Z0-9_-]+\.pdf$/.test(previous.storage_path||'')||!(await fs.lstat(path.join(storageDir,previous.storage_path)).catch(()=>null))?.isFile())
          fail(409,'The linked PDF is missing from storage. Check Workspace.');
        return {revision,created:{id:Number(previous.id),folder_id:Number(folder.id),name,format:'pdf',document_number:number.number,reused:true}};
      }
      if(await numbering.nameTaken(c,number.scope,number.number,row.id))fail(409,'A file with this document number already exists. Check Workspace before exporting.');
      const created=await insertFile(folder,name,'application/pdf',await writeOutput(await renderFormPdf(completed,req.body.pdf_layout,{documentNumber:number.number}),'.pdf'));
      await numbering.bind(c,created.id,number,'pdf');await numbering.markPdf(c,number,revision);
      return {revision,created:{...created,format:'pdf',document_number:number.number}};
    }
    const name=await outputName(c,row,folder,'.pdf',null);
    const created=await insertFile(folder,name,'application/pdf',await writeOutput(await renderFormPdf(completed,req.body.pdf_layout),'.pdf'));
    return {revision:hash(bytes),created:{...created,format:'pdf'}};
  }));
  return router;
}
module.exports={createFormRouter,formName,nextOutputName};
