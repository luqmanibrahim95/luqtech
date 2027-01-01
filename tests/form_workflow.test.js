'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const F=require('../utils/luqform'),P=require('../utils/form_signer_policy');
const {fixture,design,sig}=require('./form_signer_fixture.cjs'),{picture}=require('./document_image_fixture.cjs'),{PDFDocument}=require('pdf-lib');
const route=id=>'/workspace/forms/'+id,valid={f_qty:'30',f_disposition:'Accept'};
const at='2027-01-01T03:00:00.000Z';
const actor=(id,name='User '+id)=>({id,first_name:name,last_name:'Fixture',position:'Engineer',status:'active',email_verified:1,company_id:5});
const identity=id=>({mime:'image/png',data:picture(60,20).data,user_id:String(id),name:'User '+id,position:'Engineer',signed_at:at});
const parse=form=>F.readForm(Buffer.from(JSON.stringify(form)));
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const folder={menu_scope:'company',company_id:5};
function assertTerminal(form,status,original){
 assert.equal(F.workflowStatus(form),status);assert.deepEqual(form.answers,original.answers);assert.deepEqual(form.document,original.document);
 assert.throws(()=>F.updateAnswers(form,valid),/cannot be edited/);
 assert.throws(()=>F.signForm(form,undefined,'f_confirmed',identity(2)),/cannot be edited/);
 assert.throws(()=>F.completeRecord(form),/cannot be edited/);
 assert.deepEqual(parse(form),form);
}
test('Workflow terminal state is versioned, does not clear signed answers, and rejects forged closure events',async()=>{
 const blank=F.snapshot(design(true));
 assert.equal(F.workflowStatus(blank),'draft');
 const signed=F.signForm(blank,valid,'f_checked',identity(1));
 const tracked=F.trackSubmission(signed,blank,'f_checked');
 assert.equal(tracked.version,3);assert.equal(tracked.workflow.submitted_field_id,'f_checked');assert.deepEqual(parse(tracked),tracked);
 const approved=F.trackSubmission(F.signForm(tracked,undefined,'f_confirmed',identity(2)),tracked,'f_confirmed');
 assert.equal(approved.workflow.submitted_field_id,'f_checked');assert.equal(F.workflowStatus(approved),'approved');assert.deepEqual(parse(approved),approved);
 assert.equal(F.workflowStatus(signed),'pending');
 const rejected=F.closeRecord(signed,{action:'rejected',field_id:'f_confirmed',actor:actor(2),reason:'\r\n  Check batch quantity.  \r\n',at});
 assertTerminal(rejected,'rejected',signed);assert.equal(rejected.workflow.closed.reason,'Check batch quantity.');
 assert.equal(rejected.workflow.closed.user_id,'2');assert.equal(rejected.workflow.closed.name,'User 2 Fixture');
 const withdrawn=F.closeRecord(tracked,{action:'withdrawn',field_id:'f_checked',actor:actor(1),reason:'Wrong number',at});
 assertTerminal(withdrawn,'withdrawn',tracked);
 const edits=[w=>{w.closed.user_id='3';},w=>{w.closed.field_id='f_checked';},w=>{w.closed.reason='  ';},w=>{w.closed.at='today';},w=>{w.submitted_field_id='nonexistent';},w=>{w.closed.extra='x';}];
 for(const edit of edits){const copy=structuredClone(rejected);edit(copy.workflow);assert.throws(()=>parse(copy));}
 assert.throws(()=>parse({...rejected,version:2}),/Unsupported workflow/);
 assert.throws(()=>F.closeRecord(approved,{action:'withdrawn',field_id:'f_checked',actor:actor(1),reason:'Late',at}),/awaiting required approval/);
 assert.throws(()=>F.closeRecord(blank,{action:'withdrawn',field_id:'f_checked',actor:actor(1),reason:'Early',at}),/awaiting required approval/);
 await assert.rejects(require('../utils/luqform_pdf').renderFormPdf(rejected),/cannot be edited/);
});
test('Legacy ambiguous first signer fails closed; explicit submission tracking and prerequisite ordering disambiguate',()=>{
 const d=design(true);
 // The second field is nested; mutate the actual field block (Smart.fields normalizes copies).
 const table=d.body[1];delete table.rows[1][1].find(b=>b.id==='f_confirmed').requiresSignature;
 d.body.push(sig('final','Final',{signerIds:['3']}));
 const blank=F.snapshot(d);
 const first=F.signForm(blank,valid,'f_checked',identity(1)),twice=F.signForm(first,undefined,'f_confirmed',identity(2));
 assert.equal(F.submissionField(twice),null);
 assert.equal(P.workflow(twice,actor(1),folder,{canManage:true}).can_withdraw,false);
 const tracked=F.trackSubmission(first,blank,'f_checked');
 const trackedTwo=F.trackSubmission(F.signForm(tracked,undefined,'f_confirmed',identity(2)),tracked,'f_confirmed');
 assert.equal(F.submissionField(trackedTwo),'f_checked');
 assert.equal(P.workflow(trackedTwo,actor(1),folder,{canManage:true}).can_withdraw,true);
 assert.equal(P.workflow(trackedTwo,actor(2),folder,{canManage:true}).can_withdraw,false);
 const ordered=design(true);ordered.body.push(sig('final','Final',{signerIds:['3']}));
 const checked=F.signForm(F.snapshot(ordered),valid,'f_checked',identity(1));
 const orderedTwo=F.signForm(checked,undefined,'f_confirmed',identity(2));
 assert.equal(F.submissionField(orderedTwo),'f_checked');
});
async function publish(f,name='Inspection',mode='copy'){
 const r=await f.req('/workspace/forms/publish','POST',{source_id:10,folder_id:11,name,revision:2,output:{format:'lqform',mode,folder_id:mode==='copy'?14:null}},1,'full','application/json');
 assert.equal(r.status,200,r.data.message);return r.data.id;
}
async function submit(f,generator,uid=1){
 const rev=(await f.req(route(generator))).data.revision;
 const r=await f.req(route(generator)+'/sign','POST',{revision:rev,field_id:'f_checked',answers:valid},uid);
 assert.equal(r.status,200,r.data.message);return r.data.created?.id??generator;
}
const action=(f,id,endpoint,revision,uid,fields={},mode='full',marker='session-'+uid,mime=F.MIME)=>f.req(route(id)+'/'+endpoint,'POST',{revision,...fields},uid,mode,mime,marker);
test('Actual routes: selected view-only Boss rejects at his turn, terminal event remains immutable and export is blocked',async t=>{
 const f=await fixture({restricted:true});t.after(f.close);
 const gen=await publish(f);const g=(await f.req(route(gen))).data;
 assert.equal(g.workflow,null);
 assert.equal((await action(f,gen,'reject',g.revision,2,{field_id:'f_confirmed',reason:'Early'})).status,409);
 const draft=await f.req(route(gen),'PUT',{revision:g.revision,answers:valid});const id=draft.data.created.id;
 const initial=(await f.req(route(id),'GET',undefined,2)).data;assert.equal(initial.workflow.status,'draft');
 assert.equal((await action(f,id,'reject',initial.revision,2,{field_id:'f_confirmed',reason:'Early'})).status,409);
 const signed=await f.req(route(id)+'/sign','POST',{revision:initial.revision,field_id:'f_checked',answers:valid});
 assert.equal(signed.status,200,signed.data.message);
 const state=(await f.req(route(id),'GET',undefined,2)).data,rev=state.revision,original=state.form;
 assert.equal(state.can_edit,false);assert.equal(state.workflow.status,'pending');assert.deepEqual(state.workflow.reject_fields,[{id:'f_confirmed',name:'Confirmed by'}]);
 assert.equal(state.workflow.can_withdraw,false);
 const rejection={field_id:'f_confirmed',reason:'Dimension measurement must be checked again.'};
 for(const [uid,expected] of [[1,403],[3,403],[4,404],[5,403],[6,403]])assert.equal((await action(f,id,'reject',rev,uid,rejection)).status,expected);
 assert.equal((await action(f,id,'withdraw',rev,2,{reason:'Not mine'})).status,403);
 assert.equal((await action(f,id,'reject',rev,2,{...rejection,field_id:'f_checked'})).status,403);
 assert.equal((await action(f,id,'reject',initial.revision,2,rejection)).status,409);
 assert.equal((await action(f,id,'reject',rev,2,rejection,'full','stale-session')).status,409);
 assert.equal((await action(f,id,'reject',rev,2,rejection,'read_only')).status,402);
 assert.equal((await action(f,id,'reject',rev,2,rejection,'full','session-2','application/json')).status,415);
 for(const reason of [undefined,'','   ','x'.repeat(501),'a\u0000b'])assert.equal((await action(f,id,'reject',rev,2,{field_id:'f_confirmed',reason})).status,400);
 assert.equal((await action(f,id,'reject',rev,2,{...rejection,actor:{id:3}})).status,400);
 assert.equal((await action(f,id,'reject',rev,2,{...rejection,answers:{f_qty:'999'}})).status,400);
 const recordFolder=f.rows.find(m=>m.id===14);recordFolder.access_visibility='admin';
 assert.equal((await action(f,id,'reject',rev,2,rejection)).status,404);recordFolder.access_visibility='all';
 const pathBefore=f.items.get(id).storage_path;
 const r=await action(f,id,'reject',rev,2,rejection);assert.equal(r.status,200,r.data.message);
 assert.equal(r.data.workflow.status,'rejected');assert.equal(r.data.form.workflow.closed.name,'Boss Fixture');assert.equal(r.data.can_edit,false);assertTerminal(r.data.form,'rejected',original);
 const newPath=f.items.get(id).storage_path;assert.notEqual(newPath,pathBefore);
 await assert.rejects(fs.stat(path.join(f.storage,pathBefore)),e=>e.code==='ENOENT');
 const disk=await fs.readFile(path.join(f.storage,newPath));assert.equal(hash(disk),r.data.revision);
 const reopened=(await f.req(route(id))).data;assert.deepEqual(reopened.form,r.data.form);assert.deepEqual(reopened.workflow.closed,r.data.workflow.closed);
 assert.equal(reopened.can_edit,false);assert.equal(reopened.workflow.can_withdraw,false);assert.deepEqual(reopened.workflow.reject_fields,[]);
 assert.ok(Object.values(reopened.signing_permissions).every(p=>!p.allowed));
 for(const endpoint of ['reject','withdraw','export-pdf','sign']){
  const fields=endpoint==='reject'?rejection:endpoint==='withdraw'?{reason:'Late'}:endpoint==='sign'?{field_id:'f_confirmed'}:{};
  assert.equal((await action(f,id,endpoint,reopened.revision,endpoint==='reject'||endpoint==='sign'?2:1,fields)).status,409);
 }
 assert.equal((await f.req(route(id),'PUT',{revision:reopened.revision,answers:valid})).status,409);
 assert.equal(f.items.get(id).storage_path,newPath);assert.deepEqual(await fs.readFile(path.join(f.storage,newPath)),disk);
 assert.equal((await f.req(route(gen))).data.form.answers.f_checked,'');
});
test('Actual routes: first signer alone withdraws pending legacy and new records, no stale sign/withdraw after approval',async t=>{
 const f=await fixture({restricted:true});t.after(f.close);
 const gen=await publish(f);const id=await submit(f,gen);const s=(await f.req(route(id))).data;
 assert.equal(s.workflow.can_withdraw,true);assert.deepEqual(s.workflow.reject_fields,[]);
 assert.equal(s.form.workflow.submitted_field_id,'f_checked');
 assert.equal((await action(f,id,'withdraw',s.revision,3,{reason:'Admin cannot withdraw'})).status,403);
 assert.equal((await action(f,id,'withdraw',s.revision,1,{reason:' ' })).status,400);
 // Simulate a persisted Phase 5.4.1 signed file (no workflow metadata).
 const legacy={...s.form,version:2};delete legacy.workflow;
 const stored=Buffer.from(JSON.stringify(legacy));await fs.writeFile(path.join(f.storage,f.items.get(id).storage_path),stored);
 f.items.get(id).file_size=stored.length;
 const legacyState=(await f.req(route(id))).data;assert.equal(legacyState.workflow.can_withdraw,true);
 const withdrawn=await action(f,id,'withdraw',legacyState.revision,1,{reason:'Wrong batch number'});
 assert.equal(withdrawn.status,200,withdrawn.data.message);assertTerminal(withdrawn.data.form,'withdrawn',legacy);
 assert.equal(withdrawn.data.workflow.closed.user_id,'1');
 assert.equal((await action(f,id,'sign',legacyState.revision,2,{field_id:'f_confirmed'})).status,409);
 const second=await submit(f,gen);const before=(await f.req(route(second))).data;
 const signed=await action(f,second,'sign',before.revision,2,{field_id:'f_confirmed'});
 assert.equal(signed.status,200,signed.data.message);assert.equal(signed.data.workflow.status,'approved');
 assert.equal((await action(f,second,'withdraw',signed.data.revision,1,{reason:'Late'})).status,409);
 assert.equal((await action(f,second,'reject',before.revision,2,{field_id:'f_confirmed',reason:'Stale'})).status,409);
 const exported=await action(f,second,'export-pdf',signed.data.revision,1);
 assert.equal(exported.status,200,exported.data.message);
 assert.equal((await PDFDocument.load(await fs.readFile(path.join(f.storage,f.items.get(exported.data.created.id).storage_path)))).getPageCount(),1);
});
test('A view-only original signer can withdraw, and unrestricted legacy reviewers cannot reject',async t=>{
 const f=await fixture({restricted:true});t.after(f.close);
 const d=design(true);d.body[1].rows[1][0].find(v=>v.id==='f_checked').signerIds=['2'];d.body[1].rows[1][1].find(v=>v.id==='f_confirmed').signerIds=['1'];
 f.documents.get(10).document_json=d;
 const gen=await publish(f,'View only');const g=(await f.req(route(gen))).data;
 const draft=await f.req(route(gen),'PUT',{revision:g.revision,answers:valid});const id=draft.data.created.id;
 const first=(await f.req(route(id),'GET',undefined,2)).data;
 const sign=await action(f,id,'sign',first.revision,2,{field_id:'f_checked'});
 assert.equal(sign.status,200,sign.data.message);assert.equal(sign.data.workflow.can_withdraw,true);
 const readonly=(await f.req(route(id),'GET',undefined,2,'read_only')).data;assert.equal(readonly.workflow.can_withdraw,false);
 assert.equal((await action(f,id,'withdraw',sign.data.revision,2,{reason:'Wrong input'},'read_only')).status,402);
 const withdrawn=await action(f,id,'withdraw',sign.data.revision,2,{reason:'Wrong input'});
 assert.equal(withdrawn.status,200,withdrawn.data.message);assertTerminal(withdrawn.data.form,'withdrawn',sign.data.form);
 f.documents.get(10).document_json=design(false);
 const legacy=await publish(f,'Legacy');const old=await submit(f,legacy),state=(await f.req(route(old))).data;
 assert.equal(state.workflow.status,'pending');assert.deepEqual((await f.req(route(old),'GET',undefined,3)).data.workflow.reject_fields,[]);
 assert.equal((await action(f,old,'reject',state.revision,3,{reason:'Not assigned',field_id:'f_confirmed'})).status,403);
});

test('Multi-step approval grants reject only to the reviewer whose required turn has arrived; no profile image needed',async t=>{
 const f=await fixture({restricted:true});t.after(f.close);
 const d=design(true);d.body.push(sig('final','Final approval',{signerIds:['7'],requiresSignature:'f_confirmed',differentSigner:true}));f.documents.get(10).document_json=d;
 const gen=await publish(f,'Three steps'),id=await submit(f,gen),before=(await f.req(route(id),'GET',undefined,7)).data;
 assert.equal(before.workflow.status,'pending');assert.deepEqual(before.workflow.reject_fields,[]);
 assert.equal((await action(f,id,'reject',before.revision,7,{field_id:'f_final',reason:'Not my turn'})).status,403);
 const checked=await action(f,id,'sign',before.revision,2,{field_id:'f_confirmed'});assert.equal(checked.status,200,checked.data.message);
 const final=(await f.req(route(id),'GET',undefined,7)).data;
 assert.deepEqual(final.workflow.reject_fields,[{id:'f_final',name:'Final approval'}]);
 // User 7 has no My Signature image; rejecting records an authenticated
 // reason and identity, not a forged or empty approval signature.
 const closed=await action(f,id,'reject',final.revision,7,{field_id:'f_final',reason:'Review failed'});
 assert.equal(closed.status,200,closed.data.message);
 assert.equal(closed.data.form.workflow.closed.user_id,'7');
 assertTerminal(closed.data.form,'rejected',checked.data.form);
 const optional=design(true);for(const cell of optional.body[1].rows[1])cell.find(b=>b.kind==='signature').required=false;
 const onlyOptional=F.signForm(F.snapshot(optional),valid,'f_checked',identity(1));
 assert.equal(F.workflowStatus(onlyOptional),null);
});
