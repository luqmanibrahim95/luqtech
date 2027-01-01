'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const F=require('../utils/luqform'),P=require('../utils/form_signer_policy');
const {fixture,design}=require('./form_signer_fixture.cjs'),{correctionDesign,originalAnswers,route,publish,submit}=require('./form_correction_fixture.cjs');
const {picture}=require('./document_image_fixture.cjs'),{PDFDocument}=require('pdf-lib');
const at='2027-01-01T04:00:00.000Z',actor=(id)=>({id,first_name:'User '+id,last_name:'Fixture',position:'Engineer',status:'active',email_verified:1,company_id:5});
const identity=(id)=>({mime:'image/png',data:picture(60,20).data,user_id:String(id),name:'User '+id,position:'Engineer',signed_at:at});
const parse=form=>F.readForm(F.serializeStored(form));
const reject=(form)=>F.closeRecord(form,{action:'rejected',field_id:'f_confirmed',actor:actor(2),reason:'Select disposition',at});
const action=(f,id,endpoint,revision,uid,other={},mode='full',marker='session-'+uid,mime=F.MIME)=>f.req(route(id)+'/'+endpoint,'POST',{revision,...other},uid,mode,mime,marker);
test('Reopen copies all ordinary fields, re-evaluates formulas, clears every signature/detail and archives exact closed snapshot',()=>{
 const original=originalAnswers(),blank=F.snapshot(correctionDesign());
 const first=F.trackSubmission(F.signForm(blank,original,'f_checked',identity(1)),blank,'f_checked');
 const closed=reject(first);
 const draft=F.reopenRecord(closed,actor(1),at);
 assert.equal(draft.version,4);assert.equal(F.workflowStatus(draft),'draft');assert.equal(F.attemptNumber(draft),2);
 assert.deepEqual(draft.document,closed.document);assert.equal(draft.answers.f_checked,'');assert.equal(draft.answers.f_confirmed,'');assert.equal(draft.answers.f_signer,'');assert.equal(draft.answers.f_total,'3');
 for(const [key,value]of Object.entries(original))assert.deepEqual(draft.answers[key],value,key);
 assert.deepEqual(draft.history[0].answers,closed.answers);assert.deepEqual(draft.history[0].workflow,closed.workflow);
 assert.equal(draft.history[0].reopened.user_id,'1');assert.deepEqual(parse(draft),draft);
 assert.equal(F.currentView(draft).history,undefined);assert.equal(F.historySummaries(draft)[0].closed.reason,'Select disposition');
 assert.deepEqual(F.archivedView(draft,draft.history[0]),closed);
 assert.throws(()=>F.reopenRecord(closed,actor(2),at),/original first signer/);
 assert.throws(()=>F.reopenRecord(draft,actor(1),at),/Only a rejected/);
 assert.throws(()=>F.signForm(draft,{...original,f_checked:identity(1)},'f_checked',identity(1)),/not accepted/);
 assert.throws(()=>F.signForm(draft,original,'f_confirmed',identity(2)),/original first signer/);
 const changed=F.updateAnswers(draft,{...original,f_qty:'50',f_disposition:'Accept'},{allowUnsigned:true});
 const resubmitted=F.trackSubmission(F.signForm(changed,{...original,f_qty:'50',f_disposition:'Accept'},'f_checked',identity(1)),changed,'f_checked');
 assert.equal(resubmitted.version,4);assert.equal(resubmitted.answers.f_total,'5');assert.equal(resubmitted.answers.f_signer,'User 1');
 assert.notEqual(resubmitted.answers.f_checked.content_hash,closed.answers.f_checked.content_hash);
 assert.deepEqual(resubmitted.history,draft.history);assert.deepEqual(parse(resubmitted),resubmitted);
 const approved=F.trackSubmission(F.signForm(resubmitted,undefined,'f_confirmed',identity(2)),resubmitted,'f_confirmed');
 assert.equal(F.workflowStatus(approved),'approved');assert.deepEqual(approved.history,draft.history);assert.deepEqual(parse(approved),approved);
 assert.throws(()=>F.reopenRecord(approved,actor(1),at),/Only a rejected/);
 for(const change of [
  f=>f.history[0].answers.f_qty='99',
  f=>f.history[0].workflow.closed=null,
  f=>f.history[0].reopened.user_id='3',
  f=>f.history[0].workflow.submitted_field_id=null,
  f=>f.history=[],
  f=>f.version=3,
  f=>f.history[0].answers.f_checked.data='fake'
 ]){
  const corrupted=structuredClone(draft);change(corrupted);
  assert.throws(()=>F.readForm(Buffer.from(JSON.stringify(corrupted))));
 }
});
test('Bounded multi-attempt history grows safely beyond a single-record limit, with no dropped attempts',()=>{
 const original=originalAnswers();let form=F.snapshot(correctionDesign());
 for(let i=0;i<F.MAX_HISTORY;i++){
  const signed=F.trackSubmission(F.signForm(form,{...original,f_qty:String(30+i)},'f_checked',identity(1)),form,'f_checked');
  form=F.reopenRecord(reject(signed),actor(1),at);
 }
 const signed=F.trackSubmission(F.signForm(form,original,'f_checked',identity(1)),form,'f_checked'),closed=reject(signed);
 const bytes=F.serializeStored(closed);assert.ok(bytes.length>F.MAX_BYTES);
 const read=F.readForm(bytes);assert.equal(read.history.length,F.MAX_HISTORY);
 assert.equal(F.attemptNumber(read),F.MAX_HISTORY+1);
 for(let i=0;i<F.MAX_HISTORY;i++){assert.equal(read.history[i].answers.f_qty,String(30+i));assert.deepEqual(read.history[i].answers.f_sketch,original.f_sketch);}
 assert.throws(()=>F.reopenRecord(read,actor(1),at),/limit reached/);
 assert.equal(P.reopenAccess(read,actor(1),{canManage:true}).allowed,false);
});
test('Actual HTTP correction from old Phase 5.4.2 rejection: same ID/name, ordered signatures, immutable audit and history-view access',async t=>{
 const f=await fixture({restricted:true});t.after(f.close);f.documents.get(10).document_json=correctionDesign();
 const gen=await publish(f);const g=(await f.req(route(gen))).data;
 assert.equal((await action(f,gen,'reopen',g.revision,1)).status,409);
 const id=await submit(f,gen),pending=(await f.req(route(id))).data;
 assert.equal((await action(f,id,'reopen',pending.revision,1)).status,409);
 const rejected=await action(f,id,'reject',pending.revision,2,{field_id:'f_confirmed',reason:'Disposition missing'});
 assert.equal(rejected.status,200,rejected.data.message);assert.equal(rejected.data.form.version,3);
 const original=rejected.data.form,rev=rejected.data.revision,itemCount=f.items.size,name=f.items.get(id).item_name,oldPath=f.items.get(id).storage_path;
 const get=async(uid=1,query='',mode='full')=>(await f.req(route(id)+query,'GET',undefined,uid,mode));
 assert.equal((await get()).data.workflow.can_reopen,true);
 assert.equal((await get(2)).data.workflow.can_reopen,false);
 assert.equal((await get(3)).data.workflow.can_reopen,false);
 assert.equal((await get(1,'','read_only')).data.workflow.can_reopen,false);
 for(const [uid,expected]of [[2,403],[3,403],[4,404],[5,403],[6,403]])assert.equal((await action(f,id,'reopen',rev,uid)).status,expected);
 assert.equal((await action(f,id,'reopen',pending.revision,1)).status,409);
 assert.equal((await action(f,id,'reopen',rev,1,{},'full','stale')).status,409);
 assert.equal((await action(f,id,'reopen',rev,1,{},'read_only')).status,402);
 assert.equal((await action(f,id,'reopen',rev,1,{},'full','session-1','application/json')).status,415);
 for(const other of [{answers:{f_qty:'999'}},{history:[]},{user_id:'2'}])assert.equal((await action(f,id,'reopen',rev,1,other)).status,400);
 const reopened=await action(f,id,'reopen',rev,1);assert.equal(reopened.status,200,reopened.data.message);
 const current=reopened.data;assert.equal(current.workflow.status,'draft');assert.equal(current.can_edit,true);assert.equal(current.attempt_number,2);assert.equal(current.form.history,undefined);assert.equal(current.history.length,1);
 assert.equal(f.items.size,itemCount);assert.equal(f.items.get(id).item_name,name);assert.notEqual(f.items.get(id).storage_path,oldPath);
 await assert.rejects(fs.stat(path.join(f.storage,oldPath)),e=>e.code==='ENOENT');
 const stored=async()=>F.readForm(await fs.readFile(path.join(f.storage,f.items.get(id).storage_path)));
 const fullDraft=await stored();assert.deepEqual(F.archivedView(fullDraft,fullDraft.history[0]),original);
 for(const [key,value]of Object.entries(originalAnswers()))assert.deepEqual(current.form.answers[key],value,key);
 assert.equal(current.form.answers.f_signer,'');assert.equal(current.form.answers.f_checked,'');assert.equal(current.form.answers.f_confirmed,'');
 const archive=(await get(2,'?attempt=1')).data;assert.equal(archive.viewing_attempt,1);assert.equal(archive.can_edit,false);assert.equal(archive.revision,null);assert.equal(archive.workflow.can_reopen,false);assert.deepEqual(archive.form,original);
 assert.equal((await get(4,'?attempt=1')).status,404);
 assert.equal((await get(1,'?attempt=2')).status,404);assert.equal((await get(1,'?attempt=abc')).status,400);
 assert.equal((await f.req(route(id)+'/reopen?attempt=1','POST',{revision:current.revision})).status,409);
 assert.equal((await f.req(route(id)+'/export-pdf?attempt=1','POST',{revision:current.revision})).status,409);
 assert.equal((await action(f,id,'reopen',rev,1)).status,409);
 assert.equal((await action(f,id,'reopen',current.revision,1)).status,409);
 assert.equal((await f.req(route(id),'PUT',{revision:current.revision,answers:{...originalAnswers(),f_qty:'99'}},3)).status,403);
 assert.equal((await action(f,id,'sign',current.revision,2,{field_id:'f_confirmed'})).status,403);
 assert.equal((await action(f,id,'sign',current.revision,3,{field_id:'f_checked',answers:originalAnswers()})).status,403);
 const changed={...originalAnswers(),f_qty:'50',f_disposition:'Accept'};
 const saved=await f.req(route(id),'PUT',{revision:current.revision,answers:changed});assert.equal(saved.status,200,saved.data.message);
 const afterSave=(await get()).data;assert.equal(afterSave.form.answers.f_total,'5');assert.equal(afterSave.form.answers.f_disposition,'Accept');assert.deepEqual(afterSave.history,current.history);
 const signed=await action(f,id,'sign',afterSave.revision,1,{field_id:'f_checked',answers:changed});assert.equal(signed.status,200,signed.data.message);
 assert.equal(signed.data.workflow.status,'pending');assert.equal(signed.data.attempt_number,2);assert.equal(signed.data.form.answers.f_signer,'Luq Fixture');
 const withdrawn=await action(f,id,'withdraw',signed.data.revision,1,{reason:'Further correction'});assert.equal(withdrawn.status,200,withdrawn.data.message);
 const opened3=await action(f,id,'reopen',withdrawn.data.revision,1);assert.equal(opened3.status,200,opened3.data.message);assert.equal(opened3.data.attempt_number,3);
 assert.deepEqual(opened3.data.history[0],current.history[0]);assert.equal(opened3.data.history[1].closed.action,'withdrawn');
 const third=await action(f,id,'sign',opened3.data.revision,1,{field_id:'f_checked',answers:{...changed,f_qty:'60'}});
 assert.equal(third.status,200,third.data.message);
 const approved=await action(f,id,'sign',third.data.revision,2,{field_id:'f_confirmed'});assert.equal(approved.status,200,approved.data.message);
 assert.equal(approved.data.workflow.status,'approved');assert.equal(approved.data.form.answers.f_qty,'60');assert.equal(approved.data.form.answers.f_total,'6');
 assert.equal((await action(f,id,'reopen',approved.data.revision,1)).status,409);
 assert.deepEqual((await get(1,'?attempt=1')).data.form,original);assert.equal((await get(1,'?attempt=2')).data.form.answers.f_qty,'50');
 const full=await stored();assert.equal(full.history.length,2);assert.deepEqual(full.history[0],fullDraft.history[0]);
 const exported=await action(f,id,'export-pdf',approved.data.revision,1);
 assert.equal(exported.status,200,exported.data.message);
 const pdf=await PDFDocument.load(await fs.readFile(path.join(f.storage,f.items.get(exported.data.created.id).storage_path)));
 assert.ok(pdf.getPageCount()>=9&&pdf.getPageCount()<=11,'Expected approximately ten pages: '+pdf.getPageCount());
});
test('View-only original signer may withdraw but cannot reopen until granted Manage; no admin bypass',async t=>{
 const f=await fixture({restricted:true});t.after(f.close);
 const d=design(true);d.body[1].rows[1][0].find(v=>v.id==='f_checked').signerIds=['2'];d.body[1].rows[1][1].find(v=>v.id==='f_confirmed').signerIds=['1'];f.documents.get(10).document_json=d;
 const gen=await publish(f),g=(await f.req(route(gen))).data;
 const draft=await f.req(route(gen),'PUT',{revision:g.revision,answers:{f_qty:'30',f_disposition:'Accept'}});
 const id=draft.data.created.id,initial=(await f.req(route(id),'GET',undefined,2)).data;
 const sign=await action(f,id,'sign',initial.revision,2,{field_id:'f_checked'});assert.equal(sign.status,200,sign.data.message);
 const w=await action(f,id,'withdraw',sign.data.revision,2,{reason:'Incorrect answer'});assert.equal(w.status,200,w.data.message);
 assert.equal(w.data.workflow.can_reopen,false);assert.match(w.data.workflow.reopen_hint,/Manage permission/);
 assert.equal((await action(f,id,'reopen',w.data.revision,2)).status,403);
 assert.equal((await action(f,id,'reopen',w.data.revision,1)).status,403);
});
