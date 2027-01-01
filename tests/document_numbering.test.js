'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const N=require('../public/js/document_naming'),D=require('../utils/document'),R=require('../public/js/document_rich'),S=require('../utils/document_naming_sources'),E=require('../utils/document_numbering'),F=require('../utils/luqform');
const {fixture,design,field}=require('./form_signer_fixture.cjs');
const seq=(reset='prefix',digits=2,start=1)=>({type:'sequence',reset,digits,start});
const text=t=>({type:'text',text:t});
const numberRule={version:1,components:[text('APRSB-IIR-'),{type:'date',format:'YYMMDD'},text('-'),{type:'member_custom',fieldId:'12',fieldType:'Number'},text('-'),seq()]};
const answers={f_qty:'30',f_disposition:'Accept'};
const route=id=>'/workspace/forms/'+id;
const now=new Date('2027-01-01T17:00:00.000Z'); // 2 Jan MYT
function named(d=design(true),rule=numberRule){return {...d,version:rule.components.some(p=>p.valueFormat)?7:6,namingRule:rule};}
async function setup(t,doc=named(),clock=()=>now){
 const f=await fixture({restricted:true,numbering:true,clock});t.after(f.close);
 f.documents.set(10,{document_json:doc,revision:2});return f;
}
async function publish(f,name='Inspection',mode='copy',format='lqform',source_id=10){
 const r=await f.req('/workspace/forms/publish','POST',{source_id,folder_id:source_id===20?21:11,name,revision:source_id===20?0:2,output:{format,mode,folder_id:mode==='copy'?(source_id===20?21:14):null}},1,'full','application/json');
 assert.equal(r.status,200,r.data.message);return r.data.id;
}
const state=async(f,id,uid=1)=>{const r=await f.req(route(id),'GET',undefined,uid);assert.equal(r.status,200,r.data.message);return r.data;};
const save=(f,id,revision,data=answers,uid=1,mode='full')=>f.req(route(id),'PUT',{revision,answers:data},uid,mode);
const act=(f,id,endpoint,revision,extra={},uid=1)=>f.req(route(id)+'/'+endpoint,'POST',{revision,...extra},uid);
test('Original formatting and padding are exact strings; current MYT date and V7 round trip',()=>{
 const samples=['','2027-01-02','','009','',''];
 assert.equal(N.preview(numberRule,[],samples),'APRSB-IIR-270102-009-01');
 assert.equal(N.formatValue({valueFormat:'pad',minDigits:3},'9'),'009');
 assert.equal(N.formatValue({valueFormat:'pad',minDigits:3},'0009'),'0009');
 assert.equal(N.formatValue({valueFormat:'numeric'},'00000000000000000000001234567890123.0400'),'1234567890123.04');
 assert.equal(N.formatValue({valueFormat:'numeric'},'-000.00'),'0');
 assert.throws(()=>N.formatValue({valueFormat:'pad',minDigits:3},'9.1'));
 assert.equal(E.localDate(now),'2027-01-02');
 assert.equal(E.localDate(new Date('2027-01-01T15:59:59Z')),'2027-01-01');
 assert.equal(S.parseValue('"009"'),'009');assert.equal(S.parseValue('9'),'9');
 assert.equal(S.parseValue('["009"]'),null);assert.equal(S.parseValue('null'),null);
 const rule=structuredClone(numberRule);Object.assign(rule.components[3],{valueFormat:'pad',minDigits:3});
 const doc=named(design(),rule),clean=D.validateDocument(doc);
 assert.deepEqual(clean.namingRule,rule);assert.deepEqual(R.convert(clean).namingRule,rule);
 assert.deepEqual(F.readForm(F.serializeStored(F.snapshot(clean))).document.namingRule,rule);
 assert.throws(()=>D.validateDocument({...doc,version:6}),/latest Document Designer/);
 assert.throws(()=>N.validateRule({...rule,components:[{...rule.components[3],minDigits:31}]}));
 assert.throws(()=>N.validateRule({...rule,components:[{type:'member_custom',fieldId:'12',fieldType:'Date',format:'YYMMDD',valueFormat:'pad',minDigits:3}]}));
});
test('Reset buckets and per-prefix grouping use server date/actor; sequence digit/start changes do not reset',()=>{
 const ctx={custom:new Map(),member:{},company:null},actor={id:1},parts=[text('ABC-'),seq()];
 const prepared=(reset,date,id=1,prefix='ABC-',digits=2,start=1)=>E.prepare({version:1,components:[text(prefix),seq(reset,digits,start)]},[],{},ctx,date,{id});
 for(const [reset,a,b,same] of [
  ['never','2027-01-01','2028-02-01',true],['daily','2027-01-01','2027-01-02',false],['monthly','2027-01-01','2027-01-31',true],
  ['monthly','2027-01-31','2027-02-01',false],['yearly','2027-01-01','2027-12-31',true],['yearly','2027-12-31','2028-01-01',false]
 ])assert.equal(prepared(reset,a).key===prepared(reset,b).key,same,reset);
 assert.notEqual(prepared('member','2027-01-01',1).key,prepared('member','2027-01-01',2).key);
 assert.equal(prepared('never','2027-01-01',1,'ABC-',2,1).key,prepared('never','2027-01-01',1,'ABC-',3,100).key);
 const dynamic={version:1,components:[{type:'field',fieldId:'f_qty'},text('-'),seq()]};
 const fields=[field('qty','Qty',{kind:'number'})];
 assert.notEqual(E.prepare(dynamic,fields,{f_qty:'01'},ctx,'2027-01-01',actor).key,E.prepare(dynamic,fields,{f_qty:'02'},ctx,'2027-01-01',actor).key);
 assert.equal(E.numberKey('ABC-01'),E.numberKey('abc-01'));
});
test('Designer preview loads actual actor value; concurrent Save New Record requests allocate unique names and deletion does not recycle numbers',async t=>{
 let date=now;const f=await setup(t,named(),()=>date);
 const sources=await f.req('/documents/10/naming-sources');
 assert.equal(sources.status,200,sources.data.message);assert.equal(sources.data.memberCustomFields[0].example,'009');
 const gen=await publish(f),initial=await state(f,gen);assert.equal(initial.document_number,null);assert.equal(f.numberRows.size,0);
 const created=await Promise.all(Array.from({length:6},()=>save(f,gen,initial.revision)));
 for(const r of created)assert.equal(r.status,200,r.data.message);
 const names=created.map(r=>r.data.created.name).sort();
 assert.deepEqual(names,Array.from({length:6},(_,i)=>'APRSB-IIR-270102-009-0'+(i+1)+'.lqform'));
 assert.equal(f.numberRows.size,6);assert.equal((await state(f,gen)).name,'Inspection.lqform');
 const first=created[0].data.created.id;
 assert.equal((await state(f,first)).document_number,'APRSB-IIR-270102-009-01');
 assert.equal((await state(f,first)).form.document.namingRule.components[3].fieldId,'12');
 f.items.delete(first); // simulate authorized deletion; ledger retained
 const seventh=await save(f,gen,initial.revision);assert.equal(seventh.data.created.name,'APRSB-IIR-270102-009-07.lqform');
 const other=await save(f,gen,initial.revision,answers,3);assert.equal(other.data.created.name,'APRSB-IIR-270102-011-01.lqform');
 date=new Date('2027-01-02T16:00:00.000Z');const tomorrow=await save(f,gen,initial.revision);
 assert.equal(tomorrow.data.created.name,'APRSB-IIR-270103-009-01.lqform');
 assert.equal((await f.req(route(gen),'GET',undefined,4)).status,404);
});
test('In-place save allocates once, stale revision and read-only cannot allocate, changes in name-source values are not reflected after lock',async t=>{
 const rule=structuredClone(numberRule);rule.components.splice(4,0,text('-Q'),{type:'field',fieldId:'f_qty'});
 const f=await setup(t,named(design(true),rule)),id=await publish(f,'Editable','update'),before=await state(f,id);
 assert.equal((await save(f,id,before.revision,answers,1,'read_only')).status,402);
 assert.equal((await save(f,id,'stale')).status,409);assert.equal(f.numberRows.size,0);
 const first=await save(f,id,before.revision);assert.equal(first.status,200,first.data.message);
 assert.equal(first.data.name,'APRSB-IIR-270102-009-Q30-01.lqform');
 f.customValues.set(1,'099');
 const updated=await save(f,id,first.data.revision,{...answers,f_qty:'40'});assert.equal(updated.status,200,updated.data.message);
 const final=await state(f,id);assert.equal(final.document_number,'APRSB-IIR-270102-009-Q30-01');
 assert.equal(final.form.answers.f_qty,'40');assert.equal(f.numberRows.size,1);
});
test('First direct signature, rejection, reopen, resubmit and approved PDF retain the allocated number; repeated export reuses exact record',async t=>{
 const f=await setup(t),gen=await publish(f),blank=await state(f,gen);
 const signed=await act(f,gen,'sign',blank.revision,{field_id:'f_checked',answers});assert.equal(signed.status,200,signed.data.message);
 const id=signed.data.created.id,number='APRSB-IIR-270102-009-01';
 let record=await state(f,id);assert.equal(record.document_number,number);
 const reject=await act(f,id,'reject',record.revision,{field_id:'f_confirmed',reason:'Review qty'},2);assert.equal(reject.status,200,reject.data.message);
 const reopened=await act(f,id,'reopen',reject.data.revision);assert.equal(reopened.status,200,reopened.data.message);
 f.customValues.set(1,'999');
 const resubmit=await act(f,id,'sign',reopened.data.revision,{field_id:'f_checked',answers:{...answers,f_qty:'31'}});assert.equal(resubmit.status,200,resubmit.data.message);
 const approved=await act(f,id,'sign',resubmit.data.revision,{field_id:'f_confirmed'},2);assert.equal(approved.status,200,approved.data.message);
 record=await state(f,id);assert.equal(record.document_number,number);assert.equal(record.workflow.status,'approved');assert.equal(record.history.length,1);
 const pdf=await act(f,id,'export-pdf',record.revision);assert.equal(pdf.status,200,pdf.data.message);assert.equal(pdf.data.created.name,number+'.pdf');
 const repeated=await act(f,id,'export-pdf',record.revision);assert.equal(repeated.status,200,repeated.data.message);assert.equal(repeated.data.created.id,pdf.data.created.id);assert.equal(repeated.data.created.reused,true);
 assert.equal(f.numberRows.size,1);assert.equal(f.items.get(pdf.data.created.id).document_number_role,'pdf');
});
test('Static naming collision fails closed, reset collision skips an already issued number, and legacy files are not renamed',async t=>{
 let date=now;const rule={version:1,components:[text('LEGACY-'),seq('daily')]},f=await setup(t,named(design(true),rule),()=>date);
 const gen=await publish(f),blank=await state(f,gen);
 // An existing unnumbered PDF (even in a different company folder) blocks a candidate.
 f.items.set(900,{id:900,menu_id:11,company_id:5,user_id:null,item_type:'file',item_name:'legacy-01.pdf',mime_type:'application/pdf'});
 const a=await save(f,gen,blank.revision);assert.equal(a.data.created.name,'LEGACY-02.lqform');
 date=new Date('2027-01-02T16:00:00Z');
 const b=await save(f,gen,blank.revision);assert.equal(b.data.created.name,'LEGACY-03.lqform');
 const staticRule={version:1,components:[text('ONE-NUMBER')]};
 f.documents.set(10,{document_json:named(design(true),staticRule),revision:2});
 const staticId=await publish(f,'Fixed'),s=await state(f,staticId);
 assert.equal((await save(f,staticId,s.revision)).status,200);
 assert.equal((await save(f,staticId,s.revision)).status,409);
 const legacy=design(true);f.documents.set(10,{document_json:legacy,revision:2});
 const legacyId=await publish(f,'Legacy'),l=await state(f,legacyId);
 assert.equal((await save(f,legacyId,l.revision)).data.created.name,'Legacy - 001.lqform');
});
test('Missing/invalid actual values never allocate; PDF-only creates registered PDF and exact padded value',async t=>{
 const rule=structuredClone(numberRule);Object.assign(rule.components[3],{valueFormat:'pad',minDigits:3});
 const doc=R.convert(D.blankDocument());doc.version=7;doc.body=[field('qty','Quantity',{kind:'number'})];doc.namingRule=rule;
 const f=await setup(t,doc),gen=await publish(f,'Direct PDF','copy','pdf'),blank=await state(f,gen);
 f.customValues.delete(1);assert.equal((await save(f,gen,blank.revision,{f_qty:'5'})).status,400);
 f.customValues.set(1,'9.5');assert.equal((await save(f,gen,blank.revision,{f_qty:'5'})).status,400);assert.equal(f.numberRows.size,0);
 f.customValues.set(1,'9');
 const invalid=await f.req(route(gen),'PUT',{revision:blank.revision,answers:{f_qty:'5'},pdf_layout:{bad:true}});
 assert.equal(invalid.status,400,invalid.data.message);assert.equal(f.numberRows.size,0);assert.equal(f.sequenceRows.size,0);
 const saved=await save(f,gen,blank.revision,{f_qty:'5'});assert.equal(saved.status,200,saved.data.message);assert.equal(saved.data.created.name,'APRSB-IIR-270102-009-01.pdf');assert.equal(f.items.get(saved.data.created.id).document_number_role,'record');
 const bytes=await fs.readFile(path.join(f.storage,f.items.get(saved.data.created.id).storage_path));assert.equal(bytes.subarray(0,4).toString(),'%PDF');
});
test('Company and personal namespaces are distinct; a signed legacy snapshot with rules is not retroactively numbered',async t=>{
 const rule={version:1,components:[text('SCOPE-'),seq('never')]},f=await setup(t,named(design(true),rule));
 // Same exact name is permitted in the separate personal workspace only.
 f.documents.set(20,{document_json:named(design(),rule),revision:0});
 const company=await publish(f,'Company'),personal=await publish(f,'Personal','copy','lqform',20);
 const companyState=await state(f,company),personalState=await state(f,personal);
 const first=await save(f,company,companyState.revision),second=await save(f,personal,personalState.revision);
 assert.equal(first.status,200,first.data.message);assert.equal(second.status,200,second.data.message);
 assert.equal(first.data.created.name,'SCOPE-01.lqform');assert.equal(second.data.created.name,'SCOPE-01.lqform');
 assert.notEqual(f.items.get(first.data.created.id).document_number_id,f.items.get(second.data.created.id).document_number_id);
 assert.equal((await f.req(route(second.data.created.id),'GET',undefined,3)).status,404);
 const doc=named(design(true),rule);
 const {picture}=require('./document_image_fixture.cjs');
 const original=F.snapshot(doc,{format:'lqform',mode:'update',folder_id:null});
 const signed=F.trackSubmission(F.signForm(original,answers,'f_checked',{mime:'image/png',data:picture(60,20).data,user_id:'1',name:'Luq',position:'Engineer',signed_at:now.toISOString()}),original,'f_checked');
 assert.equal(E.mayAllocate(signed,null),false);
 assert.equal(E.mayAllocate(F.reopenRecord(F.closeRecord(signed,{action:'rejected',field_id:'f_confirmed',actor:f.users[1],reason:'Correction',at:now.toISOString()}),f.users[0],now.toISOString()),null),false);
});
