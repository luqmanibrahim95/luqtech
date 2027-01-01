'use strict';
// Local browser fixture: no production or live accounts.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const express=require('express'),path=require('node:path'),assert=require('node:assert/strict'),sharp=require('sharp'),fs=require('node:fs');
const {PDFDocument}=require('pdf-lib'),R=require('../public/js/document_rich'),D=require('../utils/document'),F=require('../utils/luqform');
const {renderFormPdf}=require('../utils/luqform_pdf'),{fixture,answers}=require('./document_layout_fixture.cjs');
let d=R.convert(D.blankDocument());d.version=4;d.body=[R.makeTable(2,2)];
let uid=1,form,record,revision=1,canEdit=true,bytes,exportCount=0;
const session={sessionMarker:'test',serverNow:Date.now(),idleExpiresAt:Date.now()+3600000,absoluteExpiresAt:Date.now()+7200000,warningMs:60000};
const field=(id,name,props={})=>({type:'field',id:'f_'+id,name,placeholder:'',required:true,...props});
const sig=(id,name,props={})=>field(id,name,{kind:'signature',widthMm:40,heightMm:9,showName:true,showDate:true,differentSigner:false,...props});
const identity=async()=>({mime:'image/png',data:(await sharp({create:{width:150,height:36,channels:4,background:uid===1?'#153d75':'#852b19'}}).png().toBuffer()).toString('base64'),name:'Staff '+uid,user_id:String(uid),position:'Engineer',signed_at:'2026-12-31T19:30:00.000Z'});
const app=express();app.use(express.static(path.resolve(__dirname,'../public')));
app.use(express.json({type:['application/vnd.luqtech.document+json',F.MIME],limit:'2mb'}));
app.get('/api/check-user',(_req,res)=>res.json({user:{id:uid,company_id:5},session}));
app.get('/api/session/status',(_req,res)=>res.json(session));app.post('/api/session/activity',(_req,res)=>res.json(session));
app.get('/api/documents/10',(_req,res)=>res.json({success:true,name:'Signature field test',parent_folder_id:11,document:d,revision,can_edit:true}));
app.put('/api/documents/10',(req,res)=>{try{d=D.validateDocument(req.body.document);res.json({success:true,revision:++revision});}catch(e){res.status(e.status||400).json({success:false,message:e.message});}});
app.get('/api/workspace/forms/:id',(req,res)=>{const f=req.params.id==='21'?form:record;res.json({success:true,name:'Test.lqform',folder_id:11,form:f,output:F.outputSettings(f),output_folder_name:'Outputs',revision:'fixture',can_edit:canEdit});});
app.post('/api/workspace/forms/:id/sign',async(req,res)=>{
 try{
  assert.equal(req.get('X-Luqtech-Session'),'test');const source=req.params.id==='21'?form:record;
  const updated=F.signForm(source,req.body.answers,req.body.field_id,await identity());
  if(F.outputSettings(source).mode==='copy'){
   record={...updated,version:2,output:{format:'lqform',mode:'update',folder_id:null}};
   res.json({success:true,revision:'fixture',created:{id:22,folder_id:14,name:'Test - 001.lqform',format:'lqform'}});
  }else{record=updated;res.json({success:true,revision:'fixture2',form:updated});}
 }catch(e){res.status(e.status||400).json({success:false,message:e.message});}
});
app.post('/api/workspace/forms/22/export-pdf',async(req,res)=>{
 try{assert.equal(req.get('X-Luqtech-Session'),'test');assert.ok(req.body.pdf_layout);bytes=await renderFormPdf(F.completeRecord(record),req.body.pdf_layout);exportCount++;res.json({success:true,revision:'fixture2',created:{id:23,folder_id:14,name:'Test - 001.pdf',format:'pdf'}});}
 catch(e){console.error(e.message);res.status(e.status||400).json({success:false,message:e.message});}
});
(async()=>{
 const server=app.listen(0,'127.0.0.1');let browser;
 try{
  await new Promise(resolve=>server.once('listening',resolve));browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(10000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',dialog=>dialog.accept());
  const origin='http://127.0.0.1:'+server.address().port;
  async function open(url){await page.goto(origin+'/'+url);await page.locator('#doc-app[aria-busy=false]').waitFor();await page.evaluate(()=>document.fonts.ready);assert.equal(await page.locator('#doc-error').isHidden(),true,await page.locator('#doc-error').textContent());}
  async function insert(index,kind,name,configure){
   const cell=page.locator('#body-text td').nth(index);await cell.click();
   await cell.evaluate(el=>{const r=document.createRange();r.selectNodeContents(el);r.collapse(true);getSelection().removeAllRanges();getSelection().addRange(r);el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));});
   await page.locator('[data-tab=fields]').click();await page.locator('[data-smart-insert='+kind+']').click();
   await page.locator('#field-name').fill(name);await configure();await page.locator('#field-required').check();await page.locator('#field-settings > button:last-child').click();await page.locator('#field-dialog').waitFor({state:'hidden'});await cell.locator('.doc-field').waitFor();
  }
  await open('document.html?id=10');
  await insert(0,'signature','Checked by',async()=>{await page.locator('#signature-height').fill('9');});
  await insert(1,'signature','Confirmed by',async()=>{await page.locator('#signature-distinct').check();await page.locator('#signature-name').uncheck();});
  await insert(2,'user','Checker name',async()=>{await page.locator('#signature-reference').selectOption({label:'Checked by'});});
  await page.locator('#doc-quick-save').click();await page.waitForFunction(()=>document.querySelector('#doc-state').textContent==='Saved');
  const f=F.fields(d);assert.equal(f.find(f=>f.name==='Confirmed by').differentSigner,true);assert.equal(f.find(f=>f.name==='Checker name').signatureId,f.find(f=>f.name==='Checked by').id);
  await open('document.html?id=10');await page.locator('[data-tab=fields]').click();await page.locator('#preview-form').click();
  assert.equal(await page.locator('#preview-page').getByRole('button',{name:'Sign Checked by'}).isDisabled(),true);
  assert.equal(await page.locator('#preview-page').getByRole('textbox',{name:'Checker name'}).evaluate(el=>el.readOnly),true);
  await page.locator('#close-preview').click();
  // Realistic inspection fixture: signed image and metadata in the merged cells.
  d=fixture(27);d.body[5].rows[1][0]=[sig('checked','Checked by')];d.body[5].rows[1][1]=[sig('confirmed','Confirmed by',{differentSigner:true})];
  d.body[4].rows[1][0].push(field('checker','Checker name',{kind:'user',signatureId:'f_checked',property:'name'}));
  form=F.snapshot(d,{format:'pdf',mode:'copy',folder_id:14});
  await open('luqform.html?id=21');assert.equal(await page.locator('#doc-save').textContent(),'Save new record');
  assert.equal(await page.locator('#page-count').textContent(),'Page 1 of 1');
  const name=page.getByRole('textbox',{name:'Checker name'});assert.equal(await name.evaluate(el=>el.readOnly),true);
  for(const f of F.fields(d).filter(f=>f.id in answers))await page.getByRole('textbox',{name:f.name,exact:true}).fill(answers[f.id]);
  await page.getByRole('button',{name:'Sign Checked by'}).click();await page.waitForURL('**/luqform.html?id=22');await page.locator('#doc-app[aria-busy=false]').waitFor();
  assert.equal(await name.inputValue(),'Staff 1');assert.equal(await page.getByRole('textbox',{name:'Part No.:'}).evaluate(el=>el.readOnly),true);assert.ok(await page.locator('#doc-save').isDisabled());
  assert.match(await page.locator('.doc-signature-widget.signed').textContent(),/Staff 1.*01\/01\/2027 03:30/s);
  await page.locator('#doc-export-pdf').click();assert.match(await page.locator('#doc-error').textContent(),/Signature required/);
  await page.getByRole('button',{name:'Sign Confirmed by'}).click();await page.waitForFunction(()=>document.querySelector('#doc-error').textContent.includes('different signer'));
  uid=2;await open('luqform.html?id=22');await page.getByRole('button',{name:'Sign Confirmed by'}).click();await page.waitForFunction(()=>document.querySelectorAll('.doc-signature-widget.signed').length===2);
  assert.equal(record.answers.f_confirmed.user_id,'2');assert.equal(record.answers.f_checked.user_id,'1');
  for(const zoom of [25,100,200]){
   await page.locator('#zoom-slider').evaluate((el,n)=>{el.value=n;el.dispatchEvent(new Event('input',{bubbles:true}));},String(zoom));
   assert.equal(await page.locator('#page-count').textContent(),'Page 1 of 1');
   const count=exportCount;await page.locator('#doc-export-pdf').click();await page.waitForFunction(()=>!document.querySelector('#form-output-result').hidden||!document.querySelector('#doc-error').hidden);
   assert.equal(await page.locator('#doc-error').isHidden(),true,await page.locator('#doc-error').textContent());assert.equal(exportCount,count+1);
   assert.equal((await PDFDocument.load(bytes)).getPageCount(),1);
  }
  if(process.env.LAYOUT_ARTIFACT_DIR)fs.writeFileSync(path.join(process.env.LAYOUT_ARTIFACT_DIR,'signature-inspection.pdf'),bytes);
  canEdit=false;await open('luqform.html?id=22');assert.equal(await page.locator('#doc-export-pdf').isDisabled(),true);assert.equal(await page.locator('.doc-signature-widget.signed').count(),2);
  assert.deepEqual(errors,[]);console.log('Signature browser passed: Designer, signer details, preview, record copy, locked inputs, two distinct signers, one-page PDF at 25/100/200% zoom, read-only.');
 }finally{if(browser)await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
