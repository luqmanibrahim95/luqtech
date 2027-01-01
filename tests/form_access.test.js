'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {fixture,design,field}=require('./form_signer_fixture.cjs');
const D=require('../utils/document'),R=require('../public/js/document_rich'),S=require('../public/js/document_form_access'),F=require('../utils/luqform'),A=require('../utils/form_access');
const {PDFDocument}=require('pdf-lib');
const all={mode:'all',targets:[]},members=(...targets)=>({mode:'members',targets}),departments=(...targets)=>({mode:'departments',targets}),admin={mode:'admin',targets:[]},manage={mode:'manage',targets:[]};
const rule=(fill=all,exp=all)=>({version:1,fill,export:exp});
const plain=(p=rule())=>({...R.convert(D.blankDocument()),version:10,headerEnabled:false,footerEnabled:false,body:[field('qty','Qty',{kind:'number'})],formAccess:p});
const route=id=>'/workspace/forms/'+id;
const clock=()=>new Date('2027-01-02T04:00:00Z');
const namingRule={version:1,components:[{type:'text',text:'TEST-'},{type:'date',format:'YYMMDD'},{type:'text',text:'-'},{type:'member_custom',fieldId:'12',fieldType:'Number'},{type:'text',text:'-'},{type:'sequence',reset:'daily',sequenceScope:'member',digits:3,start:1}]};
async function setup(t,doc=plain()){
 const f=await fixture({numbering:true,clock});t.after(f.close);f.documents.set(10,{document_json:doc,revision:2});return f;
}
async function publish(f,{name='Inspection',mode='copy',format='lqform',folder=14,defaults=false,uid=1}={}){
 const r=await f.req('/workspace/forms/publish','POST',{source_id:10,folder_id:11,name,revision:f.documents.get(10).revision,form_access_default:defaults,output:{format,mode,folder_id:mode==='copy'?folder:null}},uid,'full','application/json');
 return r;
}
async function gen(f,opts){const r=await publish(f,opts);assert.equal(r.status,200,r.data.message);return r.data.id;}
const get=(f,id,uid=1,mode='full')=>f.req(route(id),'GET',undefined,uid,mode);
async function state(f,id,uid=1,mode='full'){const r=await get(f,id,uid,mode);assert.equal(r.status,200,r.data.message);return r.data;}
const save=(f,id,rev,uid=2,answers={f_qty:'10'},mode='full')=>f.req(route(id),'PUT',{revision:rev,answers},uid,mode);
const act=(f,id,endpoint,rev,uid=2,extra={},mode='full')=>f.req(route(id)+'/'+endpoint,'POST',{revision:rev,...extra},uid,mode);
test('Version 10 and access policy survive canonical serialization; strict schema and legacy unchanged',()=>{
 const d=plain(rule(members('2','1'),departments('31'))),clean=D.validateDocument(d);
 assert.deepEqual(clean.formAccess,rule(members('1','2'),departments('31')));
 assert.deepEqual(R.convert(clean).formAccess,clean.formAccess);
 assert.deepEqual(F.readForm(F.serializeStored(F.snapshot(clean))).document.formAccess,clean.formAccess);
 assert.throws(()=>D.validateDocument({...d,version:9}),/latest Document Designer/);
 assert.throws(()=>S.validate(rule(members(),all)));
 assert.throws(()=>S.validate(rule(members('01'),all)));
 assert.throws(()=>S.validate(rule({mode:'all',targets:['2']},all)));
 assert.throws(()=>S.validate(rule({mode:'anything',targets:[]},all)));
 assert.equal(D.validateDocument(design()).formAccess,undefined);
});
test('Designer directory and policy target validation are current-company, Manage-only and reject invalid selections',async t=>{
 const f=await setup(t);
 const dir=await f.req('/documents/10/form-access-sources');assert.equal(dir.status,200,dir.data.message);
 assert.deepEqual(dir.data.members.map(u=>u.id),['1','2','3','7']);
 assert.deepEqual(dir.data.departments.map(u=>u.id),['31','32']);
 assert.equal((await f.req('/documents/10/form-access-sources','GET',undefined,2)).status,403);
 assert.equal((await f.req('/documents/10/form-access-sources','GET',undefined,4)).status,404);
 for(const p of [rule(members('4')),rule(members('5')),rule(members('6')),rule(departments('33')),rule(members('999'))]){
  assert.equal((await f.req('/documents/10','PUT',{revision:2,document:plain(p)},1,'full',D.DOCUMENT_CONTENT_TYPE)).status,400);
 }
 assert.equal((await f.req('/documents/10','PUT',{revision:2,document:plain(rule(members('2'),departments('31')))},2,'full',D.DOCUMENT_CONTENT_TYPE)).status,403);
 assert.equal((await f.req('/documents/20','PUT',{revision:0,document:plain(rule(admin,all))},1,'full',D.DOCUMENT_CONTENT_TYPE)).status,400);
 const saved=await f.req('/documents/10','PUT',{revision:2,document:plain(rule(members('2'),departments('31')))},1,'full',D.DOCUMENT_CONTENT_TYPE);
 assert.equal(saved.status,200,saved.data.message);
 const id=await gen(f);assert.equal((await state(f,id,2)).can_edit,true);assert.equal((await state(f,id,1)).can_edit,false);
});
test('New Designer default grants ordinary users fill/export; a legacy publication stays Manage-only',async t=>{
 const doc=plain();delete doc.formAccess;doc.version=4;
 const f=await setup(t,doc);
 const old=await gen(f,{name:'Old'}),id=await gen(f,{name:'New',defaults:true});
 assert.equal(f.items.get(old).form_access_json,undefined);
 assert.equal((await state(f,old,2)).can_edit,false);
 const b=await state(f,id,2);assert.equal(b.can_edit,true);assert.equal(b.can_export_pdf,true);assert.equal(b.output_folder_name,'Records');
 assert.equal((await save(f,old,(await state(f,old,2)).revision)).status,403);
 const r=await save(f,id,b.revision);assert.equal(r.status,200,r.data.message);
 const rec=r.data.created.id,owner=await state(f,rec,2),other=await state(f,rec,7);
 assert.equal(owner.can_edit,true);assert.equal(owner.saved_record,true);assert.equal(other.can_edit,false);assert.equal(other.can_export_pdf,true);
 assert.equal((await save(f,rec,other.revision,7)).status,403);
 assert.equal((await save(f,rec,owner.revision,2,{f_qty:'12'})).status,200);
 const latest=await state(f,rec,7);
 const pdf=await act(f,rec,'export-pdf',latest.revision,7);assert.equal(pdf.status,200,pdf.data.message);
 const bytes=await fs.readFile(path.join(f.storage,f.items.get(pdf.data.created.id).storage_path));assert.equal((await PDFDocument.load(bytes)).getPageCount(),1);
 assert.equal((await state(f,id,2)).form.answers.f_qty,''); // generator unchanged
});
test('Independent selected-member, admin and department rules are enforced on actual API and evaluated dynamically',async t=>{
 const f=await setup(t,plain(rule(departments('31'),members('7'))));
 const id=await gen(f),b=await state(f,id,2);assert.equal(b.can_edit,true);assert.equal(b.can_export_pdf,false);
 assert.equal((await state(f,id,7)).can_edit,false);assert.equal((await state(f,id,7)).can_export_pdf,true);
 assert.equal((await state(f,id,3)).can_edit,false); // admin is not automatically included
 const r=await save(f,id,b.revision);assert.equal(r.status,200,r.data.message);
 const rec=r.data.created.id,s=await state(f,rec,2);
 assert.equal((await act(f,rec,'export-pdf',s.revision,2)).status,403);
 assert.equal((await act(f,rec,'export-pdf',s.revision,7)).status,200);
 f.memberDepartments.set(2,[32]);assert.equal((await state(f,rec,2)).can_edit,false);assert.equal((await save(f,rec,s.revision,2)).status,403);
 f.documents.get(10).document_json=plain(rule(admin,manage));
 const another=await gen(f,{name:'Admin only'});assert.equal((await state(f,another,3)).can_edit,true);assert.equal((await state(f,another,2)).can_edit,false);
 // Changing the master only affects future publications.
 const persisted=await state(f,id,7);assert.equal(persisted.can_export_pdf,true);assert.equal(persisted.can_edit,false);
});
test('Direct PDF requires both permissions; source/destination visibility, active account and subscription guards cannot be bypassed',async t=>{
 const f=await setup(t,plain(rule(all,admin)));
 const id=await gen(f,{format:'pdf'}),b=await state(f,id,2);
 assert.equal(b.can_edit,true);assert.equal(b.can_save_output,false);
 assert.equal((await save(f,id,b.revision)).status,403);
 assert.equal(f.items.size,1);
 assert.equal((await save(f,id,b.revision,1)).status,200);
 f.documents.get(10).document_json=plain(rule());
 const genId=await gen(f,{name:'Visible policy'}),s=await state(f,genId,2);
 f.rows.find(m=>m.id===14).access_visibility='admin';
 assert.equal((await state(f,genId,2)).can_edit,false);assert.equal((await save(f,genId,s.revision)).status,403);
 f.rows.find(m=>m.id===14).access_visibility='all';
 assert.equal((await get(f,genId,4)).status,404);
 assert.equal((await get(f,genId,5)).status,403);
 assert.equal((await get(f,genId,6)).status,403);
 assert.equal((await state(f,genId,2,'read_only')).can_edit,false);
 assert.equal((await save(f,genId,s.revision,2,{f_qty:'10'},'read_only')).status,402);
 f.rows.find(m=>m.id===11).access_visibility='admin';assert.equal((await get(f,genId,2)).status,404);
});
test('Update mode claims one owner once; conflict blocks competing first saves, export requires a saved report',async t=>{
 const f=await setup(t),id=await gen(f,{mode:'update'}),b=await state(f,id,2);
 assert.equal(b.saved_record,false);assert.equal((await act(f,id,'export-pdf',b.revision,2)).status,400);
 const results=await Promise.all([save(f,id,b.revision,2),save(f,id,b.revision,7,{f_qty:'11'})]);
 assert.equal(results.filter(r=>r.status===200).length,1);assert.equal(results.filter(r=>[403,409].includes(r.status)).length,1);
 const owner=JSON.parse(f.items.get(id).form_access_json).owner_id,other=owner==='2'?7:2;
 const record=await state(f,id,Number(owner));assert.equal(record.saved_record,true);
 assert.equal((await state(f,id,other)).can_edit,false);assert.equal((await save(f,id,record.revision,other)).status,403);
 assert.equal((await act(f,id,'export-pdf',record.revision,other)).status,200);
});
test('Delegated permissions are not taken from untrusted upload bytes; metadata integrity fails closed',async t=>{
 const f=await setup(t),id=await gen(f),b=await state(f,id,2);
 const source=f.items.get(id);f.items.set(800,{...source,id:800,form_access_json:null});
 assert.equal((await state(f,800,2)).can_edit,false);assert.equal((await save(f,800,b.revision)).status,403);
 const tampered=JSON.parse(await fs.readFile(path.join(f.storage,source.storage_path),'utf8'));
 tampered.document.formAccess=rule(admin,admin);
 await fs.writeFile(path.join(f.storage,source.storage_path),F.serializeStored(tampered));
 assert.equal((await get(f,id,2)).status,409);
});
test('Staff creates numbered report with assigned signature, reviewer cannot edit, reject/reopen/resubmit and PDF retain number',async t=>{
 const doc=design(true);doc.version=10;doc.formAccess=rule(members('2'),members('7'));
 const sig=R.Smart.fields(doc).filter(f=>f.kind==='signature');sig[0].signerIds=['2'];sig[1].signerIds=['1'];
 doc.namingRule=namingRule;
 const f=await setup(t,doc),id=await gen(f),b=await state(f,id,2),answers={f_qty:'30',f_disposition:'Accept'};
 assert.equal(b.signing_permissions.f_checked.allowed,true);assert.equal((await state(f,id,1)).signing_permissions.f_confirmed.allowed,false);
 const signed=await act(f,id,'sign',b.revision,2,{field_id:'f_checked',answers});assert.equal(signed.status,200,signed.data.message);
 const rid=signed.data.created.id,num=signed.data.created.document_number;assert.equal(num,'TEST-270102-015-001');
 const pending=await state(f,rid,1);assert.equal(pending.can_edit,false);assert.equal(pending.signing_permissions.f_confirmed.allowed,true);
 assert.equal((await act(f,rid,'export-pdf',pending.revision,7)).status,400);
 assert.equal((await act(f,rid,'sign',pending.revision,1,{field_id:'f_confirmed',answers})).status,403);
 const reject=await act(f,rid,'reject',pending.revision,1,{field_id:'f_confirmed',reason:'Check quantity'});assert.equal(reject.status,200,reject.data.message);
 const reopen=await act(f,rid,'reopen',reject.data.revision,2);assert.equal(reopen.status,200,reopen.data.message);assert.equal(reopen.data.can_edit,true);
 f.customValues.set(2,'999');
 const resub=await act(f,rid,'sign',reopen.data.revision,2,{field_id:'f_checked',answers:{...answers,f_qty:'31'}});assert.equal(resub.status,200,resub.data.message);
 const approved=await act(f,rid,'sign',resub.data.revision,1,{field_id:'f_confirmed'});assert.equal(approved.status,200,approved.data.message);
 const final=await state(f,rid,7);assert.equal(final.document_number,num);assert.equal(final.workflow.status,'approved');assert.equal(final.can_edit,false);assert.equal(final.can_export_pdf,true);
 assert.equal((await act(f,rid,'export-pdf',final.revision,2)).status,403);
 const pdf=await act(f,rid,'export-pdf',final.revision,7);assert.equal(pdf.status,200,pdf.data.message);assert.equal(pdf.data.created.name,num+'.pdf');
 const reuse=await act(f,rid,'export-pdf',final.revision,7);assert.equal(reuse.data.created.id,pdf.data.created.id);assert.equal(f.numberRows.size,1);
 const archived=await f.req(route(rid)+'?attempt=1','GET',undefined,7);assert.equal(archived.data.can_export_pdf,false);
});
test('Fill grant does not grant unassigned signatures or create rights to assigned reviewers excluded from fill',async t=>{
 const doc=design();doc.version=10;doc.formAccess=rule(members('2'),all);
 const sig=R.Smart.fields(doc).filter(f=>f.kind==='signature');sig[1].signerIds=['1'];
 const f=await setup(t,doc),id=await gen(f),b=await state(f,id,2),adminState=await state(f,id,1);
 assert.equal(b.can_edit,true);assert.equal(b.signing_permissions.f_checked.allowed,false);
 assert.equal(adminState.can_edit,false);assert.equal(adminState.signing_permissions.f_confirmed.allowed,false);
 assert.equal((await act(f,id,'sign',b.revision,2,{field_id:'f_checked',answers:{f_qty:'1',f_disposition:'Accept'}})).status,403);
});
test('Three-digit numbering grows past 999 for an ordinary staff member; duplicate protection remains active',async t=>{
 const doc=plain();doc.namingRule=structuredClone(namingRule);doc.namingRule.components.at(-1).start=999;
 const f=await setup(t,doc),id=await gen(f),s=await state(f,id,2);
 const results=await Promise.all([save(f,id,s.revision),save(f,id,s.revision)]);
 assert.ok(results.every(r=>r.status===200),JSON.stringify(results));
 assert.deepEqual(results.map(r=>r.data.created.document_number).sort(),['TEST-270102-015-1000','TEST-270102-015-999']);
 assert.equal(f.numberRows.size,2);
});
