'use strict';
// Local fixture only: no production, live accounts, database, or Stripe.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const express=require('express'),path=require('node:path'),assert=require('node:assert/strict'),fs=require('node:fs');
const {PDFDocument}=require('pdf-lib'),R=require('../public/js/document_rich'),D=require('../utils/document'),F=require('../utils/luqform');
const {renderFormPdf}=require('../utils/luqform_pdf'),{fixture,answers}=require('./document_layout_fixture.cjs');
const field=(id,name,props={})=>({type:'field',id:'f_'+id,name,placeholder:'',required:false,...props});
const paragraph=text=>({type:'paragraph',align:'left',runs:[{text}]});
const pdfOutput={format:'pdf',mode:'copy',folder_id:14};
let d=R.convert(D.blankDocument());d.version=4;d.body=[R.makeTable(2,2)];
let form,revision=1,canEdit=true,saved,completed,bytes;
const session={sessionMarker:'test',serverNow:Date.now(),idleExpiresAt:Date.now()+3600000,absoluteExpiresAt:Date.now()+7200000,warningMs:60000};
const app=express();app.use(express.static(path.resolve(__dirname,'../public')));
app.use(express.json({type:['application/vnd.luqtech.document+json',F.MIME],limit:'2mb'}));
app.get('/api/check-user',(_req,res)=>res.json({user:{id:1,company_id:5},session}));
app.get('/api/session/status',(_req,res)=>res.json(session));app.post('/api/session/activity',(_req,res)=>res.json(session));
app.get('/api/documents/10',(_req,res)=>res.json({success:true,name:'Choice field test',parent_folder_id:11,document:d,revision,can_edit:true}));
app.put('/api/documents/10',(req,res)=>{try{d=D.validateDocument(req.body.document);res.json({success:true,revision:++revision});}catch(e){res.status(e.status||400).json({success:false,message:e.message});}});
app.get('/api/workspace/forms/21',(_req,res)=>res.json({success:true,name:'Test.lqform',folder_id:11,form,output:F.outputSettings(form),output_folder_name:'Outputs',revision:'fixture',can_edit:canEdit}));
app.put('/api/workspace/forms/21',async(req,res)=>{
 try{
  saved=req.body;completed=F.updateAnswers(form,saved.answers);
  if(F.outputSettings(form).format==='pdf'){
   assert.ok(saved.pdf_layout);bytes=await renderFormPdf(completed,saved.pdf_layout);
   res.json({success:true,revision:'fixture',created:{id:22,folder_id:14,name:'Test - 001.pdf',format:'pdf'}});
  }else{form=completed;res.json({success:true,revision:'fixture'});}
 }catch(e){console.error(e.message);res.status(e.status||400).json({success:false,message:e.message});}
});
(async()=>{
 const server=app.listen(0,'127.0.0.1');let browser;
 try{
  await new Promise(resolve=>server.once('listening',resolve));browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(10000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const origin='http://127.0.0.1:'+server.address().port;
  async function open(view){await page.goto(origin+'/'+(view==='designer'?'document.html?id=10':'luqform.html?id=21'));await page.locator('#doc-app[aria-busy=false]').waitFor();await page.evaluate(()=>document.fonts.ready);assert.equal(await page.locator('#doc-error').isHidden(),true,await page.locator('#doc-error').textContent());}
  async function apply(){await page.locator('#field-settings > button:last-child').click();await page.locator('#field-dialog').waitFor({state:'hidden'});}
  async function insert(index,kind,name,configure){
   const cell=page.locator('#body-text td').nth(index);await cell.click();
   await cell.evaluate(el=>{const r=document.createRange();r.selectNodeContents(el);r.collapse(true);getSelection().removeAllRanges();getSelection().addRange(r);});
   await page.locator('[data-tab=fields]').click();await page.locator('[data-smart-insert='+kind+']').click();
   await page.locator('#field-name').fill(name);await configure();await apply();await cell.locator('.doc-field').waitFor();
  }
  await open('designer');
  await insert(0,'radio','Disposition',async()=>{
   await page.locator('#field-options').fill('Accept\nAccept');
   await page.locator('#field-settings > button:last-child').click();
   assert.match(await page.locator('#field-error').textContent(),/unique/);
   await page.locator('#field-options').fill('Accept\nReject');await page.locator('#field-required').check();
  });
  await insert(1,'checkbox','No rust',async()=>await page.locator('#field-checkbox-label').check());
  await insert(2,'checkbox','Legacy check',async()=>{});
  await insert(3,'radio','Result',async()=>await page.locator('#field-options').fill('G\nNG'));
  await page.locator('#body-text td').nth(0).locator('.doc-field').click();
  assert.equal(await page.locator('#field-options').inputValue(),'Accept\nReject');await page.locator('#cancel-field').click();
  await page.locator('#doc-quick-save').click();await page.waitForFunction(()=>document.querySelector('#doc-state').textContent==='Saved');
  const ids=Object.fromEntries(F.fields(d).map(f=>[f.name,f.id]));
  await open('designer');await page.locator('[data-tab=fields]').click();await page.locator('#preview-form').click();
  const preview=page.locator('#preview-page');
  const group=preview.getByRole('radiogroup',{name:'Disposition'});
  assert.equal(await group.getByRole('radio',{name:'Accept'}).isChecked(),false);
  await group.getByRole('radio',{name:'Accept'}).check();await group.getByRole('radio',{name:'Reject'}).check();
  assert.equal(await group.getByRole('radio',{name:'Accept'}).isChecked(),false);assert.match(await group.textContent(),/☑ Reject/);
  await preview.getByRole('checkbox',{name:'No rust'}).check();await preview.getByRole('checkbox',{name:'Legacy check'}).check();
  assert.equal(await preview.locator('[data-smart-picker=checkbox] textarea').first().inputValue(),'☑ No rust');
  await page.locator('#close-preview').click();
  form=F.snapshot(d,{format:'lqform',mode:'update',folder_id:null});await open('viewer');
  const disposition=page.getByRole('radiogroup',{name:'Disposition'}),result=page.getByRole('radiogroup',{name:'Result'});
  assert.equal(await disposition.getByRole('radio',{name:'Accept'}).evaluate(el=>el.checkValidity()),false);
  await disposition.getByRole('radio',{name:'Accept'}).check();
  await disposition.getByRole('radio',{name:'Reject'}).check();
  assert.equal(await disposition.getByRole('radio',{name:'Accept'}).isChecked(),false);
  await result.getByRole('radio',{name:'G',exact:true}).check();
  await result.getByRole('radio',{name:'G',exact:true}).click();
  assert.equal(await result.getByRole('radio',{name:'G',exact:true}).isChecked(),false);
  await result.getByRole('radio',{name:'NG'}).check();
  await page.getByRole('checkbox',{name:'No rust'}).check();await page.getByRole('checkbox',{name:'Legacy check'}).check();
  await page.locator('#doc-save').click();await page.waitForFunction(()=>document.querySelector('#doc-state').textContent==='Answers saved');
  assert.deepEqual(form.answers,{[ids.Disposition]:'Reject',[ids['No rust']]:'true',[ids['Legacy check']]:'true',[ids.Result]:'NG'});
  await open('viewer');assert.ok(await disposition.getByRole('radio',{name:'Reject'}).isChecked());
  canEdit=false;await open('viewer');assert.ok(await disposition.getByRole('radio',{name:'Reject'}).isDisabled());assert.ok(await page.getByRole('checkbox',{name:'No rust'}).isDisabled());
  canEdit=true;
  // Dense A4: merge the original disposition cells to place the new group.
  d=fixture(40);const end=d.body[5];end.rows[1][2]=[];end.rows[2][2]=[];
  d.body[5]=R.mergeCells(end,{row:1,col:2,rowSpan:2,colSpan:1});
  const radio=field('disposition','Disposition',{kind:'radio',required:true,options:['Accept','Reject']});
  d.body[5].rows[1][2]=[radio];form=F.updateAnswers(F.snapshot(d,pdfOutput),{...answers,f_disposition:'Reject'});
  async function pdfAt(zoom){
   await page.locator('#zoom-slider').evaluate((el,n)=>{el.value=n;el.dispatchEvent(new Event('input',{bubbles:true}));},String(zoom));
   await page.locator('#doc-save').click();await page.waitForFunction(()=>!document.querySelector('#form-output-result').hidden||!document.querySelector('#doc-error').hidden);
   assert.equal(await page.locator('#doc-error').isHidden(),true,await page.locator('#doc-error').textContent());
   return (await PDFDocument.load(bytes)).getPageCount();
  }
  for(const zoom of [25,100,200]){
   await open('viewer');assert.equal(await page.locator('#page-count').textContent(),'Page 1 of 1');
   assert.equal(await pdfAt(zoom),1);assert.equal(completed.answers.f_disposition,'Reject');
  }
  if(process.env.LAYOUT_ARTIFACT_DIR)fs.writeFileSync(path.join(process.env.LAYOUT_ARTIFACT_DIR,'choice-inspection.pdf'),bytes);
  // Repeated header controls must not unselect the actual header radio
  // when a long body causes repeated-page DOM clones.
  d=R.convert(D.blankDocument());d.version=4;d.header=[{...radio,id:'f_header'}];
  d.body=Array.from({length:90},(_,i)=>paragraph('Inspection note '+i));
  form=F.updateAnswers(F.snapshot(d,pdfOutput),{f_header:'Accept'});
  await open('viewer');assert.match(await page.locator('#page-count').textContent(),/Pages: [2-9]/);
  assert.ok(await page.locator('#header-text input[value=Accept]').isChecked());
  await page.locator('#header-text input[value=Reject]').check();
  assert.ok(await page.locator('#header-text input[value=Reject]').isChecked());
  assert.ok(await page.locator('[data-page-repeat] input[value=Reject]').first().isChecked());
  assert.deepEqual(errors,[]);
  console.log('Choice fields passed: Designer insert/edit and preview, exclusive radio values, optional clear, labeled and legacy checkbox, save/reopen, read-only, one-page PDF at three zooms and repeated header radio.');
 }finally{if(browser)await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
