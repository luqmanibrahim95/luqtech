'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const R=require('../public/js/document_rich'),D=require('../utils/document'),F=require('../utils/luqform');
const S=R.Smart;
const radio={type:'field',id:'f_disposition',name:'Disposition',placeholder:'',required:true,kind:'radio',options:['Accept','Reject']};
const checkbox={type:'field',id:'f_check',name:'No sharp edges',placeholder:'',required:false,kind:'checkbox'};
const doc=(...fields)=>{const d=R.convert(D.blankDocument());d.version=4;d.body=fields;return d;};
test('Choice definitions preserve legacy fields and round-trip printed checkbox labels',()=>{
 assert.deepEqual(R.fieldDefinition(checkbox),checkbox);
 assert.deepEqual(R.fieldDefinition({...checkbox,showLabel:false}),checkbox);
 assert.deepEqual(R.fieldDefinition({...checkbox,showLabel:true}),{...checkbox,showLabel:true});
 assert.throws(()=>R.fieldDefinition({...checkbox,showLabel:'true'}),/label setting/);
 assert.deepEqual(D.validateDocument(doc(radio,checkbox,{...checkbox,id:'f_other',showLabel:true})).body,[radio,checkbox,{...checkbox,id:'f_other',showLabel:true}]);
 assert.equal(S.display(checkbox,''),'☐');
 assert.equal(S.display({...checkbox,showLabel:true},'true'),'☑ No sharp edges');
});
test('Radio groups reject malformed options and arbitrary or multiple answers on the server',()=>{
 for(const options of [[],['Only'],['Accept',' Accept '],['A',''],['A','B\nC'],['A',123],Array(31).fill('A')])assert.throws(()=>D.validateDocument(doc({...radio,options})),e=>e.status===400);
 assert.deepEqual(R.fieldDefinition({...radio,options:[' Accept ','Reject']}),radio);
 const initial=F.snapshot(doc(radio,checkbox));
 assert.deepEqual(initial.answers,{f_disposition:'',f_check:''});
 for(const value of [['Accept','Reject'],'Accept,Reject','Accept\nReject','Unknown',true,' '])assert.throws(()=>F.updateAnswers(initial,{f_disposition:value}),e=>e.status===400);
 assert.throws(()=>F.updateAnswers(initial,{f_disposition:''}),/required/i);
 const completed=F.updateAnswers(initial,{f_disposition:'Reject',f_check:'true'});
 assert.deepEqual(F.readForm(Buffer.from(JSON.stringify(completed))),completed);
 assert.equal(S.display(radio,completed.answers.f_disposition),'☐ Accept\n☑ Reject');
 assert.equal(S.display(radio,'Accept'),'☑ Accept\n☐ Reject');
 assert.equal(S.display(radio,''),'☐ Accept\n☐ Reject');
 assert.equal(F.updateAnswers(F.snapshot(doc({...radio,required:false})),{}).answers.f_disposition,'');
});
test('Multiple independent checkboxes and multiple radio groups retain separate values',()=>{
 const other={...radio,id:'f_result',name:'Result',options:['G','NG']},second={...checkbox,id:'f_rust',showLabel:true,name:'No rust'};
 const form=F.snapshot(doc(radio,other,checkbox,second));
 const completed=F.updateAnswers(form,{f_disposition:'Accept',f_result:'NG',f_check:'true',f_rust:'true'});
 assert.deepEqual(completed.answers,{f_disposition:'Accept',f_result:'NG',f_check:'true',f_rust:'true'});
 assert.throws(()=>F.updateAnswers(form,{...completed.answers,f_check:'false'}),/checkbox answer/);
 assert.throws(()=>F.updateAnswers(F.snapshot(doc({...checkbox,required:true})),{}),/required/i);
});
test('Choice fields render a complete dense A4 PDF without mutating the stored form',async()=>{
 const {fixture,answers}=require('./document_layout_fixture.cjs'),{renderFormPdf}=require('../utils/luqform_pdf'),{PDFDocument,PDFName,PDFDict}=require('pdf-lib');
 const d=fixture(40),end=d.body[5];end.rows[1][2]=[];end.rows[2][2]=[];
 d.body[5]=R.mergeCells(end,{row:1,col:2,rowSpan:2,colSpan:1});d.body[5].rows[1][2]=[radio];
 const completed=F.updateAnswers(F.snapshot(d),{...answers,f_disposition:'Reject'}),before=JSON.stringify(completed);
 const pdf=await PDFDocument.load(await renderFormPdf(completed));
 assert.equal(pdf.getPageCount(),1);
 assert.equal(JSON.stringify(completed),before);
 assert.ok(pdf.getPage(0).node.Resources().lookup(PDFName.of('Font'),PDFDict).keys().length>=3);
});
