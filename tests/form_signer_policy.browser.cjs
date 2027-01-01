'use strict';
// Run the real routes against synthetic data and actual Designer/Viewer UI.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {PDFDocument}=require('pdf-lib'),{fixture}=require('./form_signer_fixture.cjs');
const R=require('../public/js/document_rich');
(async()=>{
 const f=await fixture();let browser;
 try{
  browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const contexts=await Promise.all([1,2,3].map(id=>browser.newContext({viewport:{width:1440,height:1000},extraHTTPHeaders:{'x-user':String(id)}})));
  const [luq,boss,other]=await Promise.all(contexts.map(c=>c.newPage()));const errors=[];
  for(const page of [luq,boss,other]){page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());}
  async function ready(page){await page.locator('#doc-app[aria-busy=false]').waitFor();await page.evaluate(()=>document.fonts.ready);assert.equal(await page.locator('#doc-error').isHidden(),true,await page.locator('#doc-error').textContent());}
  async function open(page,url){await page.goto(f.origin+'/'+url);await ready(page);}
  const chip=(page,name)=>page.locator('#body-text .doc-field').filter({hasText:name});
  const sign=(page,name)=>page.getByRole('button',{name:'Sign '+name,exact:true});
  async function apply(){await luq.locator('#field-settings > button:last-child').click();await luq.locator('#field-dialog').waitFor({state:'hidden'});}
  await open(luq,'document.html?id=10');
  // Configure both approval fields in the Designer, including a real search.
  await chip(luq,'Checked by').click();await luq.locator('#signature-mode').selectOption('members');
  await luq.getByRole('button',{name:'Add Luq Fixture',exact:true}).click();
  await apply();
  await chip(luq,'Confirmed by').click();await luq.locator('#signature-mode').selectOption('members');
  await luq.locator('#signature-member-search').fill('Boss');await luq.locator('#signature-member-find').click();
  await luq.getByRole('button',{name:'Add Boss Fixture',exact:true}).click();
  await luq.locator('#signature-prerequisite').selectOption({label:'Checked by'});await luq.locator('#signature-distinct').check();
  await apply();
  await luq.locator('#doc-quick-save').click();await luq.waitForFunction(()=>document.querySelector('#doc-state').textContent==='Saved');
  const design=f.documents.get(10).document_json;
  assert.equal(design.version,5);
  assert.deepEqual(R.Smart.fields(design).find(f=>f.id==='f_confirmed').signerIds,['2']);
  assert.equal(R.Smart.fields(design).find(f=>f.id==='f_confirmed').requiresSignature,'f_checked');
  await open(luq,'document.html?id=10');await chip(luq,'Confirmed by').click();
  assert.equal(await luq.locator('#signature-mode').inputValue(),'members');
  await luq.getByRole('button',{name:'Remove Boss Fixture',exact:true}).waitFor();
  assert.equal(await luq.locator('#signature-prerequisite').inputValue(),'f_checked');
  if(process.env.LAYOUT_ARTIFACT_DIR)await luq.locator('#field-dialog').screenshot({path:path.join(process.env.LAYOUT_ARTIFACT_DIR,'signer-policy-settings.png')});
  await luq.locator('#cancel-field').click();
  await luq.locator('[data-tab=file]').click();await luq.locator('#publish-form').click();
  assert.equal(await luq.locator('#publish-mode').inputValue(),'copy');
  await luq.locator('#publish-confirm:enabled').click();await luq.waitForURL('**/luqform.html?id=101');await ready(luq);
  assert.equal(await sign(luq,'Checked by').isEnabled(),true);assert.equal(await sign(luq,'Confirmed by').isDisabled(),true);
  await luq.getByRole('textbox',{name:'Batch Qty'}).fill('30');
  await sign(luq,'Checked by').click();assert.match(await luq.locator('#doc-error').textContent(),/Disposition/);
  assert.equal(f.items.size,1,'No record if required decision is missing.');
  await luq.getByRole('radio',{name:'Accept',exact:true}).check();
  await luq.locator('#doc-save').click();await luq.locator('#form-output-result:not([hidden])').waitFor();
  await luq.locator('#form-output-open').click();await luq.waitForURL('**/luqform.html?id=102');await ready(luq);
  const saved='luqform.html?id=102';
  await open(boss,saved);assert.equal(await sign(boss,'Confirmed by').isDisabled(),true);assert.match(await sign(boss,'Confirmed by').getAttribute('title'),/Waiting for Checked by/);
  assert.equal(await boss.getByRole('textbox',{name:'Batch Qty'}).isEditable(),false);
  assert.equal(await boss.locator('#doc-save').isDisabled(),true);
  await open(other,saved);assert.equal(await sign(other,'Checked by').isDisabled(),true);assert.equal(await sign(other,'Confirmed by').isDisabled(),true);
  assert.match(await sign(other,'Confirmed by').textContent(),/Not authorized/);
  await sign(luq,'Checked by').click();await luq.waitForFunction(()=>document.querySelectorAll('.doc-signature-widget.signed').length===1);
  assert.equal(await luq.getByRole('textbox',{name:'Batch Qty'}).isEditable(),false);
  await open(boss,saved);assert.equal(await sign(boss,'Confirmed by').isEnabled(),true);
  assert.equal(await boss.getByRole('textbox',{name:'Batch Qty'}).isEditable(),false);
  assert.equal(await boss.getByRole('radio',{name:'Accept',exact:true}).isDisabled(),true);
  assert.equal(await boss.locator('#doc-export-pdf').isDisabled(),true);
  if(process.env.LAYOUT_ARTIFACT_DIR)await boss.screenshot({path:path.join(process.env.LAYOUT_ARTIFACT_DIR,'signer-policy-viewer.png')});
  await sign(boss,'Confirmed by').click();await boss.waitForFunction(()=>document.querySelectorAll('.doc-signature-widget.signed').length===2);
  assert.match(await boss.locator('.doc-signature-widget.signed').nth(1).getAttribute('title'),/Boss Fixture/);
  await open(luq,saved);assert.equal(await luq.locator('.doc-signature-widget.signed').count(),2);
  await luq.locator('#doc-export-pdf').click();await luq.locator('#form-output-result:not([hidden])').waitFor();
  const pdf=f.items.get(103);assert.equal(pdf.mime_type,'application/pdf');
  const bytes=await fs.readFile(path.join(f.storage,pdf.storage_path));assert.equal((await PDFDocument.load(bytes)).getPageCount(),1);
  if(process.env.LAYOUT_ARTIFACT_DIR)await fs.writeFile(path.join(process.env.LAYOUT_ARTIFACT_DIR,'signer-policy.pdf'),bytes);
  assert.deepEqual(errors,[]);
  console.log('Approval permission browser passed: real Designer search/selection/save/reopen, required disposition, actual publish and draft, admin denied, view-only boss waits and signs, two distinct signatures, PDF by manager.');
 }finally{if(browser)await browser.close();await f.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
