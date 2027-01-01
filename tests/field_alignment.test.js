'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const R=require('../public/js/document_rich'),S=R.Smart,D=require('../utils/document'),F=require('../utils/luqform');
const {PDFDocument}=require('pdf-lib'),z=require('node:zlib'),{picture}=require('./document_image_fixture.cjs');
const {renderFormPdf}=require('../utils/luqform_pdf');
const field=(id,name,props={})=>({type:'field',id:'f_'+id,name,placeholder:'',required:false,...props});
const signature=(props={})=>field('sign','Checked by',{kind:'signature',widthMm:40,heightMm:12,showName:true,showDate:true,differentSigner:false,...props});
function doc(body){const d=R.convert(D.blankDocument());d.version=4;d.body=body;return d;}
const identity={mime:'image/png',data:picture(30,12).data,user_id:'1',name:'Staff 1',position:'Engineer',signed_at:'2026-12-31T19:30:00.000Z'};
async function operators(form){
 const pdf=await PDFDocument.load(await renderFormPdf(form));
 assert.equal(pdf.getPageCount(),1);
 return pdf.getPage(0).node.Contents().asArray().map(ref=>z.inflateSync(pdf.context.lookup(ref).getContents()).toString()).join('\n');
}
function textPositions(ops){
 return [...ops.matchAll(/1 0 0 1 ([-\d.]+) ([-\d.]+) Tm/g)].map(m=>[Number(m[1]),Number(m[2])]);
}
function near(a,b,tolerance=.01){assert.ok(Math.abs(a-b)<tolerance,`${a} vs ${b}`);}
test('Field alignment is validated and round-trips for every supported field kind; default remains absent',()=>{
 const list=[
  field('text','Text'),field('long','Remarks',{kind:'longtext',lines:3}),field('num','Batch',{kind:'number'}),
  field('date','Date',{kind:'date'}),field('select','Status',{kind:'dropdown',options:['Pass','Fail']}),
  field('check','Checked',{kind:'checkbox',showLabel:true}),field('radio','Choice',{kind:'radio',options:['Pass','Fail']}),
  field('image','Sketch',{kind:'image',widthMm:40,heightMm:20}),signature(),
  field('user','Signer',{kind:'user',signatureId:'f_sign',property:'name'}),
  field('calc','Total',{kind:'formula',expression:'[f_num]*2',rounding:'none',decimals:0})
 ];
 for(const f of list){
  const old=R.fieldDefinition(f);assert.equal(S.align(old),'left');assert.equal(Object.hasOwn(old,'align'),false);
  assert.deepEqual(R.fieldDefinition({...f,align:'left'}),old);
  for(const a of ['center','right'])assert.equal(R.fieldDefinition({...f,align:a}).align,a);
  if(S.fixedBox(f))assert.throws(()=>R.fieldDefinition({...f,align:'justify'}),/alignment/i);
  else assert.equal(R.fieldDefinition({...f,align:'justify'}).align,'justify');
  for(const a of ['end','CENTER','center; color:red',null,5,{},['center']])assert.throws(()=>R.fieldDefinition({...f,align:a}),/alignment/i);
 }
 const d=doc(list.map((f,i)=>({...f,align:i%2?'right':'center'})));
 const clean=D.validateDocument(d),form=F.snapshot(clean);
 assert.deepEqual(F.readForm(Buffer.from(JSON.stringify(form))),form);
 assert.deepEqual(F.fields(form.document).map(f=>f.align),list.map((_,i)=>i%2?'right':'center'));
});
test('Old Phase 5.3 signed content hash stays identical and signed records remain immutable',()=>{
 const legacy=doc([field('title','Title',{required:true}),signature({required:true})]);
 const blank=F.snapshot(legacy),answers={f_title:'Inspection 123'};
 // This expected digest was produced by the installed, unmodified Phase 5.3.
 const hash='7759c5684866f65e3594abb93a01c6459ea96b9b4cedb92b35fee074c0c9d62f';
 assert.equal(F.contentHash(blank.document,answers),hash);
 const old=F.signForm(blank,answers,'f_sign',identity);
 assert.equal(old.answers.f_sign.content_hash,hash);
 assert.deepEqual(F.readForm(Buffer.from(JSON.stringify(old))),old);
 assert.throws(()=>F.updateAnswers(old,{f_title:'Changed'}),/locked/);
 const revised=doc([field('title','Title',{required:true,align:'center'}),signature({required:true,align:'center'})]);
 const signed=F.signForm(F.snapshot(revised),answers,'f_sign',identity);
 assert.notEqual(signed.answers.f_sign.content_hash,hash);
 assert.deepEqual(F.readForm(Buffer.from(JSON.stringify(signed))),signed);
 const tampered=structuredClone(signed);tampered.document.body[0].align='right';
 assert.throws(()=>F.readForm(Buffer.from(JSON.stringify(tampered))),/does not match/);
});
test('Fallback PDF centers and right-aligns text by the same available width; single-line justify stays left',async()=>{
 const x={};for(const align of S.ALIGNMENTS){
  const form=F.updateAnswers(F.snapshot(doc([field('value','Value',{align})])),{f_value:'SAMPLE'});
  x[align]=textPositions(await operators(form))[0][0];
 }
 assert.ok(x.center>x.left&&x.right>x.center);
 near(x.center-x.left,x.right-x.center);
 near(x.left,x.justify);
});
test('Justified multiline PDF expands only soft-wrapped text, never a hard break or last line',async()=>{
 const value='Short line\n'+('Alpha beta gamma delta epsilon zeta eta theta iota kappa ').repeat(3)+'\nFinal line';
 const form=F.updateAnswers(F.snapshot(doc([field('value','Value',{kind:'longtext',lines:3,align:'justify'})])),{f_value:value});
 const positions=textPositions(await operators(form));
 const lines=new Map();for(const point of positions){if(!lines.has(point[1]))lines.set(point[1],[]);lines.get(point[1]).push(point);}const groups=[...lines.values()];
 assert.ok(groups.length>=4);
 // The first and final short lines have ordinary spacing. The soft-wrapped
 // first line of the long paragraph ends near the right edge instead.
 near(groups[0].at(-1)[0]-groups[0][0][0],groups.at(-1).at(-1)[0]-groups.at(-1)[0][0],8);
 assert.ok(groups[1].at(-1)[0]-groups[1][0][0]>360);
 assert.ok(groups[0].at(-1)[0]-groups[0][0][0]<70);
 assert.ok(groups.at(-1).at(-1)[0]-groups.at(-1)[0][0]<70);
});
test('Fallback PDF moves the fixed image and signature box without scaling the stored image',async()=>{
 const positions={};for(const align of ['left','center','right']){
  const f=signature({align}),im=field('image','Sketch',{kind:'image',widthMm:40,heightMm:12,align});
  const blank=F.snapshot(doc([im,f]));
  const form=F.signForm(blank,{f_image:{mime:identity.mime,data:identity.data}},'f_sign',identity);
  const ops=await operators(form);
  // PDF image transforms: translation followed by scale (same ink size).
  const images=[...ops.matchAll(/1 0 0 1 ([-\d.]+) ([-\d.]+) cm\n1 0 0 1 0 0 cm\n([-\d.]+) 0 0 ([-\d.]+) 0 0 cm/g)];
  positions[align]=images.map(m=>m.slice(1).map(Number));
  assert.equal(images.length,2,ops);
 }
 for(let i=0;i<2;i++){
  assert.ok(positions.center[i][0]>positions.left[i][0]&&positions.right[i][0]>positions.center[i][0]);
  near(positions.center[i][0]-positions.left[i][0],positions.right[i][0]-positions.center[i][0]);
  near(positions.left[i][2],positions.right[i][2]);near(positions.left[i][3],positions.right[i][3]);
 }
});
