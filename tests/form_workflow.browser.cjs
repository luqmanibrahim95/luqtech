'use strict';
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),assert=require('node:assert/strict'),path=require('node:path');
const {fixture}=require('./form_signer_fixture.cjs'),F=require('../utils/luqform');
(async()=>{
 const f=await fixture({restricted:true});let browser;
 try{
  const pub=await f.req('/workspace/forms/publish','POST',{source_id:10,folder_id:11,name:'Incoming inspection',revision:2,output:{format:'lqform',mode:'copy',folder_id:14}},1,'full','application/json');
  assert.equal(pub.status,200,pub.data.message);const gen=pub.data.id;
  browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const contexts=await Promise.all([1,2,3].map(id=>browser.newContext({viewport:{width:1440,height:1000},extraHTTPHeaders:{'x-user':String(id)}})));
  const [luq,boss,admin]=await Promise.all(contexts.map(c=>c.newPage())),errors=[];
  for(const page of [luq,boss,admin]){page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());}
  async function open(page,id){await page.goto(f.origin+'/luqform.html?id='+id);await page.locator('#doc-app[aria-busy=false]').waitFor();await page.evaluate(()=>document.fonts.ready);assert.equal(await page.locator('#doc-error').isHidden(),true,await page.locator('#doc-error').textContent());}
  const button=(page,name)=>page.getByRole('button',{name,exact:true});
  const checked=page=>button(page,'Sign Checked by'),confirmed=page=>button(page,'Sign Confirmed by');
  const state=page=>page.locator('#workflow-badge').textContent();
  const reject=page=>page.locator('#doc-reject'),withdraw=page=>page.locator('#doc-withdraw');
  const signedCount=page=>page.locator('.doc-signature-widget.signed').count();
  async function newPending(){
   await open(luq,gen);assert.equal(await luq.locator('#doc-workflow').isHidden(),true);assert.equal(await withdraw(luq).isHidden(),true);
   await luq.getByRole('textbox',{name:'Batch Qty'}).fill('30');await luq.getByRole('radio',{name:'Accept',exact:true}).check();
   await checked(luq).click();await luq.waitForURL(url=>Number(url.searchParams.get('id'))!==gen);await luq.locator('#doc-app[aria-busy=false]').waitFor();
   assert.equal(await state(luq),'Awaiting approval');assert.equal(await signedCount(luq),1);assert.equal(await withdraw(luq).isEnabled(),true);
   return Number(new URL(luq.url()).searchParams.get('id'));
  }
  const first=await newPending();
  await open(boss,first);assert.equal(await state(boss),'Awaiting approval');assert.equal(await reject(boss).isEnabled(),true);assert.equal(await withdraw(boss).isHidden(),true);assert.equal(await confirmed(boss).isEnabled(),true);
  assert.equal(await boss.getByRole('textbox',{name:'Batch Qty'}).isEditable(),false);
  await open(admin,first);assert.equal(await reject(admin).isHidden(),true);assert.equal(await withdraw(admin).isHidden(),true);
  await reject(boss).click();await boss.locator('#workflow-dialog[open]').waitFor();
  assert.equal(await boss.locator('#workflow-review-field').inputValue(),'f_confirmed');
  assert.equal(await boss.locator('#workflow-confirm').textContent(),'Reject report');
  await boss.locator('#workflow-action-reason').fill('   ');await boss.locator('#workflow-confirm').click();
  assert.match(await boss.locator('#workflow-dialog-error').textContent(),/Enter a reason/);
  await boss.locator('#workflow-cancel').click();assert.equal(await boss.locator('#workflow-dialog').isHidden(),true);assert.equal(await state(boss),'Awaiting approval');
  await reject(boss).click();await boss.locator('#workflow-action-reason').fill('Please verify dimensions before resubmission.');
  if(process.env.LAYOUT_ARTIFACT_DIR)await boss.screenshot({path:path.join(process.env.LAYOUT_ARTIFACT_DIR,'workflow-reject-dialog.png')});
  await boss.locator('#workflow-confirm').click();await boss.waitForFunction(()=>document.querySelector('#workflow-badge').textContent==='Rejected');
  assert.equal(await signedCount(boss),1);assert.equal(await confirmed(boss).isDisabled(),true);
  assert.match(await boss.locator('#workflow-actor').textContent(),/Boss Fixture.*Confirmed by/);
  assert.match(await boss.locator('#workflow-reason').textContent(),/verify dimensions/);assert.equal(await reject(boss).isHidden(),true);
  await open(luq,first);assert.equal(await state(luq),'Rejected');assert.equal(await signedCount(luq),1);assert.equal(await luq.locator('#doc-export-pdf').isDisabled(),true);assert.equal(await withdraw(luq).isHidden(),true);
  if(process.env.LAYOUT_ARTIFACT_DIR)await luq.screenshot({path:path.join(process.env.LAYOUT_ARTIFACT_DIR,'workflow-rejected.png')});
  const second=await newPending();
  await withdraw(luq).click();await luq.locator('#workflow-action-reason').fill('Incorrect batch quantity.');
  await luq.locator('#workflow-confirm').click();await luq.waitForFunction(()=>document.querySelector('#workflow-badge').textContent==='Withdrawn');
  await open(boss,second);assert.equal(await state(boss),'Withdrawn');assert.equal(await signedCount(boss),1);assert.equal(await confirmed(boss).isDisabled(),true);assert.equal(await reject(boss).isHidden(),true);
  assert.match(await boss.locator('#workflow-actor').textContent(),/Luq Fixture/);
  const third=await newPending();await open(boss,third);await confirmed(boss).click();
  await boss.waitForFunction(()=>document.querySelector('#workflow-badge').textContent==='Approved');
  assert.equal(await signedCount(boss),2);assert.equal(await reject(boss).isHidden(),true);
  await open(luq,third);assert.equal(await state(luq),'Approved');assert.equal(await withdraw(luq).isHidden(),true);
  await luq.locator('#doc-export-pdf').click();await luq.locator('#form-output-result:not([hidden])').waitFor();assert.match(await luq.locator('#form-output-message').textContent(),/\.pdf saved successfully/);
  // A narrow viewport preserves the reason and action controls.
  await boss.setViewportSize({width:390,height:844});await open(boss,first);
  assert.equal(await state(boss),'Rejected');assert.equal(await boss.locator('#workflow-closure').isVisible(),true);
  assert.equal(await boss.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(process.env.LAYOUT_ARTIFACT_DIR)await boss.screenshot({path:path.join(process.env.LAYOUT_ARTIFACT_DIR,'workflow-mobile.png')});
  assert.deepEqual(errors,[]);
  console.log('Workflow browser passed: generator, pending, named-only reject, reason validation and cancel, preserved signature, terminal status after reload, first signer withdraw, approved PDF, mobile.');
 }finally{await browser?.close();await f.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
