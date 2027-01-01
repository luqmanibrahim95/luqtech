'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const D=require('../utils/document'),R=require('../public/js/document_rich'),N=require('../public/js/document_naming'),F=require('../utils/luqform');
const {renderFormPdf}=require('../utils/luqform_pdf'),{PDFDocument,PDFPage}=require('pdf-lib');
const {fixture,design,field}=require('./form_signer_fixture.cjs');
const clock=()=>new Date('2027-01-01T17:00:00Z');
const rule={version:1,components:[{type:'text',text:'APRSB-IIR-'},{type:'date',format:'YYMMDD'},{type:'text',text:'-'},{type:'member_custom',fieldId:'12',fieldType:'Number'},{type:'text',text:'-'},{type:'sequence',reset:'prefix',digits:3,start:1}]};
const number='APRSB-IIR-270102-009-001';
const sys=(id='docno',props={})=>field(id,'Doc. No.',{kind:'system',source:'document_number',required:false,...props});
const para=text=>({type:'paragraph',align:'left',runs:[{text}]});
function simple(){
 const d=R.convert(D.blankDocument());d.version=8;d.namingRule=structuredClone(rule);
 d.headerEnabled=true;d.footerEnabled=true;d.header=[sys('head')];d.footer=[sys('foot',{align:'right'})];
 const t=R.makeTable(1,2);t.columnWidths=[2000,8000];t.rows[0][0]=[para('Doc. No.:')];t.rows[0][1]=[sys()];
 d.body=[t,field('qty','Quantity',{kind:'number'})];return d;
}
function signedDesign(){
 const d=design(true);d.version=8;d.namingRule=structuredClone(rule);d.body.unshift(sys());return d;
}
const route=id=>'/workspace/forms/'+id;
async function setup(t,doc){const f=await fixture({restricted:true,numbering:true,clock});t.after(f.close);f.documents.set(10,{document_json:doc,revision:2});return f;}
async function publish(f,mode='copy',format='lqform',name='Test'){
 const p=await f.req('/workspace/forms/publish','POST',{source_id:10,folder_id:11,name,revision:2,output:{mode,format,folder_id:mode==='copy'?14:null}},1,'full','application/json');
 assert.equal(p.status,200,p.data.message);return p.data.id;
}
async function state(f,id,uid=1){const r=await f.req(route(id),'GET',undefined,uid);assert.equal(r.status,200,r.data.message);return r.data;}
const save=(f,id,revision,answers)=>f.req(route(id),'PUT',{revision,answers});
const act=(f,id,action,revision,body={},uid=1)=>f.req(route(id)+'/'+action,'POST',{revision,...body},uid);
async function pdfBytes(f,id){return fs.readFile(path.join(f.storage,f.items.get(id).storage_path));}
async function checkPdf(f,action,expected){
 // Verify actual renderer text operations even on Windows without Poppler.
 const drawn=[],draw=PDFPage.prototype.drawText;
 PDFPage.prototype.drawText=function(value,...rest){drawn.push(value);return draw.call(this,value,...rest);};
 let result;try{result=await action();}finally{PDFPage.prototype.drawText=draw;}
 assert.equal(result.status,200,result.data.message);
 assert.equal(result.data.created.name,expected+'.pdf');
 const bytes=await pdfBytes(f,result.data.created.id);
 assert.ok((await PDFDocument.load(bytes)).getPageCount()>=1);
 assert.ok(drawn.includes(expected),'Actual PDF text operation uses official name');
 assert.ok(!drawn.some(v=>v.includes('FORGED')));
 const extraction=spawnSync('pdftotext',['-layout','-','-'],{input:bytes,encoding:'utf8'});
 if(!extraction.error){assert.equal(extraction.status,0,extraction.stderr);assert.ok(extraction.stdout.includes(expected),extraction.stdout);assert.ok(!extraction.stdout.includes('FORGED'));}
 return result;
}
test('V8 field definitions, no circular naming/formula dependency, server ignores forged values',()=>{
 const doc=simple(),clean=D.validateDocument(doc);
 assert.equal(clean.version,8);assert.deepEqual(R.convert(clean),clean);
 assert.equal(R.Smart.systemFields(clean).length,3);assert.equal(R.Smart.systemValue(sys(),number),number);
 assert.throws(()=>D.validateDocument({...doc,version:7}),/latest Document Designer/);
 assert.throws(()=>R.fieldDefinition(sys('a',{source:'other'})),/Document Number/);
 assert.throws(()=>R.fieldDefinition(sys('a',{required:true})),/cannot be required/);
 assert.throws(()=>N.validateRule({version:1,components:[{type:'field',fieldId:'f_docno'}]},R.Smart.fields(doc)),/field/i);
 assert.throws(()=>R.Smart.compile('[Doc. No.]', [sys()]),/Number or Formula/);
 const noRule=structuredClone(doc);delete noRule.namingRule;
 assert.throws(()=>F.snapshot(noRule),/Naming Rules/);
 const form=F.updateAnswers(F.snapshot(doc),{f_qty:'7',f_docno:'FORGED',f_head:'FORGED',f_foot:'FORGED'});
 assert.deepEqual(form.answers,{f_qty:'7'});assert.deepEqual(F.readForm(F.serializeStored(form)).answers,form.answers);
 assert.equal(F.contentHash(doc,{f_qty:'7',f_docno:'FORGED'}),F.contentHash(doc,{f_qty:'7'}));
});
test('PDF renderer requires official context; cannot silently print blank or client-supplied system answers',async()=>{
 const form=F.updateAnswers(F.snapshot(simple()),{f_qty:'5'});
 form.answers.f_docno='FORGED';await assert.rejects(renderFormPdf(form),/official document number/);
 await assert.rejects(renderFormPdf(form,undefined,{documentNumber:'bad/name'}),/Invalid official document number/);
});
test('In-place allocation and later PDF export keep the same number and never persist injected system values',async t=>{
 const f=await setup(t,simple()),id=await publish(f,'update'),initial=await state(f,id);
 assert.equal(initial.document_number,null);assert.equal(f.numberRows.size,0);
 const first=await save(f,id,initial.revision,{f_qty:'1',f_docno:'FORGED'});
 assert.equal(first.status,200,first.data.message);assert.equal(first.data.name,number+'.lqform');
 assert.equal(first.data.document_number,number);
 f.customValues.set(1,'099');
 const changed=await save(f,id,first.data.revision,{f_qty:'2',f_head:'FORGED'});
 assert.equal(changed.status,200,changed.data.message);assert.equal(changed.data.document_number,number);
 const record=await state(f,id);assert.equal(record.name,number+'.lqform');assert.deepEqual(record.form.answers,{f_qty:'2'});
 const pdf=await checkPdf(f,()=>act(f,id,'export-pdf',record.revision),number);
 const again=await act(f,id,'export-pdf',record.revision);
 assert.equal(again.data.created.id,pdf.data.created.id);assert.equal(again.data.created.reused,true);assert.equal(f.numberRows.size,1);
});
test('Direct PDF output receives actual newly allocated number; blank generator stays unnumbered, no duplicate',async t=>{
 const f=await setup(t,simple()),id=await publish(f,'copy','pdf'),initial=await state(f,id);
 const first=await checkPdf(f,()=>save(f,id,initial.revision,{f_qty:'1',f_docno:'FORGED'}),number);
 const next=number.slice(0,-3)+'002';
 const second=await checkPdf(f,()=>save(f,id,initial.revision,{f_qty:'2'}),next);
 assert.notEqual(first.data.created.id,second.data.created.id);
 assert.equal((await state(f,id)).document_number,null);assert.equal(f.numberRows.size,2);
});
test('First direct sign, rejection, correction, archive and final approval keep one official PDF number',async t=>{
 const f=await setup(t,signedDesign()),gen=await publish(f),blank=await state(f,gen);
 const answers={f_qty:'20',f_disposition:'Accept',f_docno:'FORGED'};
 const s=await act(f,gen,'sign',blank.revision,{field_id:'f_checked',answers});
 assert.equal(s.status,200,s.data.message);const id=s.data.created.id;
 const first=await state(f,id);assert.equal(first.document_number,number);
 const rejected=await act(f,id,'reject',first.revision,{field_id:'f_confirmed',reason:'Please correct'},2);
 assert.equal(rejected.data.document_number,number);
 const reopened=await act(f,id,'reopen',rejected.data.revision);
 assert.equal(reopened.data.document_number,number);
 const archived=await f.req(route(id)+'?attempt=1');assert.equal(archived.status,200);assert.equal(archived.data.document_number,number);
 assert.equal(Object.hasOwn(archived.data.form.answers,'f_docno'),false);
 f.customValues.set(1,'777');
 const resubmitted=await act(f,id,'sign',reopened.data.revision,{field_id:'f_checked',answers:{...answers,f_qty:'21'}});
 assert.equal(resubmitted.status,200,resubmitted.data.message);
 const approved=await act(f,id,'sign',resubmitted.data.revision,{field_id:'f_confirmed'},2);
 assert.equal(approved.status,200,approved.data.message);assert.equal(approved.data.document_number,number);
 await checkPdf(f,()=>act(f,id,'export-pdf',approved.data.revision),number);
 assert.equal(f.numberRows.size,1);
});

test('Measured PDF layout draws official number using server-provided context, not forged form answers',async()=>{
 const d=simple();d.headerEnabled=false;d.footerEnabled=false;d.body=[sys()];
 const form=F.snapshot(d);form.answers.f_docno='FORGED';
 const pt=72/25.4,w=210*pt,h=297*pt,margin=25.4*pt;
 const plan={version:1,pageCount:1,regions:{header:null,footer:null,body:{bounds:[margin,h-margin],blocks:[[0,margin+3,margin+3,w-margin*2-6,17]]}}};
 const captured=[],draw=PDFPage.prototype.drawText;
 PDFPage.prototype.drawText=function(text,...rest){captured.push(text);return draw.call(this,text,...rest);};
 let bytes;
 try{bytes=await renderFormPdf(form,plan,{documentNumber:number});}finally{PDFPage.prototype.drawText=draw;}
 assert.equal((await PDFDocument.load(bytes)).getPageCount(),1);
 assert.deepEqual(captured,[number]);
 const result=spawnSync('pdftotext',['-layout','-','-'],{input:bytes,encoding:'utf8'});
 if(!result.error)assert.ok(result.stdout.includes(number),result.stdout);
});
test('System widget stays readonly through enabled/disabled states and is excluded from browser answers',()=>{
 const vm=require('node:vm'),fs=require('node:fs'),Smart=R.Smart;
 const element=()=>({value:'',style:{},dataset:{},classList:{add(){},toggle(){}},setAttribute(){},focus(){}});
 const window={LuqtechSmartFields:Smart,LuqtechPages:{textField:element}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/form_smart_field'),'utf8'),{window});
 const W=window.LuqtechSmartWidgets,widget=W.create(sys());
 assert.equal(widget.element.readOnly,true);assert.equal(widget.element.placeholder,'Assigned on save');
 assert.equal(widget.element.required,false);
 widget.setDisabled(false);assert.equal(widget.element.readOnly,true);
 widget.setValue(number);assert.equal(widget.element.value,number);
 widget.element.value='FORGED';assert.equal(widget.value,number);
 const result=W.calculate(new Map([['f_docno',widget]]),true);
 assert.equal(result.problem,null);assert.equal(Object.keys(result.answers).length,0);
 widget.setDisabled(true);assert.equal(widget.element.readOnly,true);
});
