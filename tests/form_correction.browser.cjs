'use strict';
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {PDFDocument}=require('pdf-lib'),{fixture}=require('./form_signer_fixture.cjs'),{correctionDesign,originalAnswers,route,publish,submit}=require('./form_correction_fixture.cjs');
(async()=>{
 const f=await fixture({restricted:true});let browser;
 try{
  f.documents.get(10).document_json=correctionDesign();const gen=await publish(f),id=await submit(f,gen),initial=f.items.size;
  const href=f.origin+'/luqform.html?id='+id;
  browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const contexts=await Promise.all([1,2,3].map(user=>browser.newContext({viewport:{width:1440,height:1000},extraHTTPHeaders:{'x-user':String(user)}})));
  const [luq,boss,admin]=await Promise.all(contexts.map(c=>c.newPage())),errors=[];
  for(const p of [luq,boss,admin]){p.setDefaultTimeout(15000);p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());}
  async function ready(p){await p.locator('#doc-app[aria-busy=false]').waitFor();await p.evaluate(()=>document.fonts.ready);assert.equal(await p.locator('#doc-error').isHidden(),true,await p.locator('#doc-error').textContent());}
  async function open(p,query=''){await p.goto(href+query);await ready(p);}
  async function waitState(p,status){await p.waitForFunction(s=>document.querySelector('#workflow-badge').textContent===s,status);}
  const input=(p,name)=>p.getByRole('textbox',{name,exact:true});
  const button=(p,name)=>p.getByRole('button',{name,exact:true});
  const checked=p=>button(p,'Sign Checked by'),confirmed=p=>button(p,'Sign Confirmed by');
  const signedCount=p=>p.locator('.doc-signature-widget.signed').count();
  const reopen=p=>p.locator('#doc-reopen');
  async function closeAction(p,buttonId,reason,status){
   await p.locator(buttonId).click();await p.locator('#workflow-action-reason').fill(reason);await p.locator('#workflow-confirm').click();await waitState(p,status);
  }
  await open(boss);assert.equal(await signedCount(boss),1);assert.match(await boss.locator('#page-count').textContent(),/10/);
  await closeAction(boss,'#doc-reject','Please select disposition','Rejected');
  assert.equal(await reopen(boss).isHidden(),true);
  await open(admin);assert.equal(await reopen(admin).isHidden(),true);
  await open(luq);assert.equal(await reopen(luq).isEnabled(),true);assert.equal(await signedCount(luq),1);
  // Same URL and workspace item, not a duplicate. Readiness is the
  // server-confirmed Draft status rather than a local optimistic change.
  await reopen(luq).click();await waitState(luq,'Draft');
  assert.equal(luq.url(),href);assert.equal(f.items.size,initial);assert.equal(await signedCount(luq),0);
  assert.equal(await luq.locator('#workflow-attempt').textContent(),'Attempt 2 · Current');
  assert.match(await luq.locator('#workflow-previous').textContent(),/Please select disposition/);
  assert.equal(await input(luq,'Batch Qty').inputValue(),'30');
  assert.equal(await input(luq,'Sampling quantity').inputValue(),'3');
  assert.equal(await input(luq,'Checker name').inputValue(),'');
  assert.equal(await input(luq,'Remarks').inputValue(),'First inspection\nKeep this note');
  assert.equal(await luq.locator('input[type=date]').inputValue(),'2027-01-01');
  assert.equal(await luq.getByRole('combobox',{name:'Category'}).inputValue(),'Routine');
  assert.equal(await luq.getByRole('checkbox',{name:'Visual inspection'}).isChecked(),true);
  assert.equal(await luq.getByRole('checkbox',{name:'Optional check'}).isChecked(),false);
  assert.equal(await luq.locator('.image-answer.has-image').count(),1);
  const img=luq.locator('.image-answer img');assert.equal(await img.getAttribute('src'),'data:image/png;base64,'+originalAnswers().f_sketch.data);
  for(let i=7;i<=10;i++)assert.equal(await input(luq,'Page '+i+' entry').inputValue(),'Original content on page '+i);
  assert.equal(await luq.locator('#page-count').textContent(),'Pages: 10');
  assert.equal(await input(luq,'Batch Qty').isEditable(),true);
  assert.equal(await confirmed(luq).isDisabled(),true);
  assert.equal(await luq.locator('#doc-export-pdf').isDisabled(),true);
  if(process.env.LAYOUT_ARTIFACT_DIR)await luq.screenshot({path:path.join(process.env.LAYOUT_ARTIFACT_DIR,'correction-draft.png')});
  await open(boss);assert.equal(await confirmed(boss).isDisabled(),true);assert.equal(await input(boss,'Batch Qty').isEditable(),false);
  await open(admin);assert.equal(await input(admin,'Batch Qty').isEditable(),false);assert.equal(await checked(admin).isDisabled(),true);
  await input(luq,'Batch Qty').fill('50');await luq.getByRole('radio',{name:'Accept',exact:true}).check();await input(luq,'Page 10 entry').fill('Corrected page 10');
  assert.equal(await input(luq,'Sampling quantity').inputValue(),'5');await luq.locator('#doc-save').click();
  await luq.waitForFunction(()=>document.querySelector('#doc-state').textContent==='Answers saved');
  await open(luq);assert.equal(await input(luq,'Page 10 entry').inputValue(),'Corrected page 10');assert.equal(await input(luq,'Page 9 entry').inputValue(),'Original content on page 9');
  await luq.locator('#doc-history').click();await luq.locator('#history-dialog[open]').waitFor();
  assert.match(await luq.locator('#history-list').textContent(),/Please select disposition/);
  if(process.env.LAYOUT_ARTIFACT_DIR)await luq.screenshot({path:path.join(process.env.LAYOUT_ARTIFACT_DIR,'correction-history.png')});
  await luq.getByRole('link',{name:'View attempt',exact:true}).click();await luq.waitForURL('**&attempt=1');await ready(luq);
  assert.equal(await luq.locator('#workflow-attempt').textContent(),'Attempt 1 · Archived');assert.equal(await signedCount(luq),1);
  assert.equal(await input(luq,'Batch Qty').inputValue(),'30');assert.equal(await input(luq,'Page 10 entry').inputValue(),'Original content on page 10');
  assert.equal(await input(luq,'Batch Qty').isEditable(),false);assert.equal(await reopen(luq).isHidden(),true);assert.equal(await luq.locator('#doc-export-pdf').isDisabled(),true);
  await luq.locator('#doc-current-attempt').click();await luq.waitForURL(href);await ready(luq);
  assert.equal(await input(luq,'Batch Qty').inputValue(),'50');await checked(luq).click();await waitState(luq,'Awaiting approval');
  assert.equal(await signedCount(luq),1);assert.equal(await input(luq,'Checker name').inputValue(),'Luq Fixture');
  await closeAction(luq,'#doc-withdraw','Additional correction','Withdrawn');
  await reopen(luq).click();await waitState(luq,'Draft');
  assert.equal(await luq.locator('#workflow-attempt').textContent(),'Attempt 3 · Current');assert.equal(await signedCount(luq),0);assert.equal(await input(luq,'Batch Qty').inputValue(),'50');
  await luq.locator('#doc-history').click();assert.equal(await luq.locator('.history-attempt').count(),2);await luq.locator('#history-close').click();
  await input(luq,'Batch Qty').fill('60');await checked(luq).click();await waitState(luq,'Awaiting approval');
  await open(boss);assert.equal(await confirmed(boss).isEnabled(),true);await confirmed(boss).click();await waitState(boss,'Approved');
  await open(luq);assert.equal(await signedCount(luq),2);assert.equal(await reopen(luq).isHidden(),true);
  await luq.locator('#doc-export-pdf').click();await luq.locator('#form-output-result:not([hidden])').waitFor();
  const pdfItem=[...f.items.values()].find(v=>v.mime_type==='application/pdf');
  assert.ok(pdfItem);const pdf=await PDFDocument.load(await fs.readFile(path.join(f.storage,pdfItem.storage_path)));assert.equal(pdf.getPageCount(),10);
  await luq.setViewportSize({width:390,height:844});await open(luq,'&attempt=2');
  assert.equal(await luq.locator('#workflow-attempt').textContent(),'Attempt 2 · Archived');
  assert.equal(await luq.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(errors,[]);console.log('Correction browser passed: ten pages, prior rejection & withdrawal, same ID, all input types retained, formulas updated, read-only history, permission isolation, new approval signatures, 10-page PDF, mobile.');
 }finally{await browser?.close();await f.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
