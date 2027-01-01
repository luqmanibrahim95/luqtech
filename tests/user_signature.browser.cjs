'use strict';
// Local real Chromium + real signature router/storage, mocked identity
// and profile APIs only. No real account data or Stripe requests.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const express=require('express'),path=require('node:path'),fs=require('node:fs/promises'),os=require('node:os'),assert=require('node:assert/strict'),sharp=require('sharp');
const {createUserSignatureRouter}=require('../routes/user_signature');
const {createRequestSecurity}=require('../middleware/request_security');
(async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'luq-profile-browser-'));
 const app=express();let guard,marker='session-1',actor=1;
 const session=()=>({sessionMarker:marker,serverNow:Date.now(),idleExpiresAt:Date.now()+3600000,absoluteExpiresAt:Date.now()+7200000,warningMs:60000});
 app.get('/test-profile',(_req,res)=>res.type('html').send('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/css/system.css"><link rel="stylesheet" href="/css/dashboard_style.css"><link rel="stylesheet" href="/css/dashboard_v2.css"><link rel="stylesheet" href="/css/profile.css"></head><body><main class="center-panel"></main><script src="/js/profile_signature.js"></script><script src="/js/edit_profile.js"></script><script>window.openProfile()</script></body></html>'));
 app.use('/api',(req,res,next)=>guard.originGuard(req,res,next));app.use(express.json());
 app.use((req,res,next)=>{req.user={id:actor,company_id:7,is_admin:actor===2?1:0};req.authSession={times:session()};next();});
 app.use('/api',(req,res,next)=>guard.sessionGuard(req,res,next));
 const profile=()=>({id:actor,fullname:actor===1?'Test Engineer':'Test Administrator',first_name:'Test',last_name:'Engineer',email:'test@example.test',company_id:7,company_name:'Engineering Company',status:'active',email_verified:1});
 app.get('/api/profile',(_req,res)=>res.json({success:true,profile:profile()}));app.get('/api/check-user',(_req,res)=>res.json({user:profile(),session:session()}));
 app.use('/api',createUserSignatureRouter(dir));app.use(express.static(path.resolve(__dirname,'../public')));
 app.use((err,req,res,next)=>{console.error(err.message);res.status(500).json({success:false,message:'Server error.'});});
 const server=app.listen(0,'127.0.0.1');let browser;
 try{
  await new Promise(resolve=>server.once('listening',resolve));
  const origin='http://127.0.0.1:'+server.address().port;guard=createRequestSecurity({APP_BASE_URL:origin});
  browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:1380,height:900}});page.setDefaultTimeout(10000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',dialog=>dialog.accept());
  let signatureCalls=0;page.on('request',req=>{if(req.url().endsWith('/api/profile/signature'))signatureCalls++;});
  async function open(){
   const previous=signatureCalls;await page.goto(origin+'/test-profile');await page.locator('.profile-page').waitFor();
   assert.equal(await page.locator('[data-profile-panel=details]').isVisible(),true);
   assert.equal(signatureCalls,previous);
   await page.getByRole('button',{name:'My Signature',exact:true}).click();
   await page.waitForFunction(()=>['Not set','Saved'].includes(document.getElementById('signatureState').textContent));
  }
  await open();assert.equal(await page.locator('#signatureState').textContent(),'Not set');assert.equal(await page.locator('#signatureSave').isDisabled(),true);
  const canvas=page.locator('#signatureCanvas');
  async function draw(offset=0){
   const b=await canvas.boundingBox();assert.ok(b.width>0);
   await page.mouse.move(b.x+b.width*.18,b.y+b.height*.68+offset);await page.mouse.down();
   for(const [x,y] of [[.25,.25],[.33,.68],[.45,.35],[.53,.7],[.72,.4]])await page.mouse.move(b.x+b.width*x,b.y+b.height*y+offset,{steps:7});
   await page.mouse.up();
  }
  await draw();assert.ok(await page.locator('#signatureSave').isEnabled());
  await page.locator('#signatureUndo').click();assert.ok(await page.locator('#signatureSave').isDisabled());
  await draw();await page.locator('#signatureClear').click();assert.ok(await page.locator('#signatureSave').isDisabled());
  await draw();
  await page.locator('#signatureSave').click();
  await page.waitForFunction(()=>document.getElementById('signatureMessage').textContent.includes('saved successfully'));
  assert.equal(await page.locator('#signatureState').textContent(),'Saved');assert.ok(await page.locator('#signatureSavedImage').isVisible());
  const first=await fs.readFile(path.join(dir,'user-1.png'));
  await open();assert.equal(await page.locator('#signatureState').textContent(),'Saved');
  await page.locator('#signatureUploadMode').click();
  const blank=await sharp({create:{width:300,height:120,channels:3,background:'white'}}).png().toBuffer();
  await page.locator('#signatureFile').setInputFiles({name:'blank.png',mimeType:'image/png',buffer:blank});
  await page.locator('#signatureUploadPreview').waitFor();await page.locator('#signatureSave').click();
  await page.waitForFunction(()=>document.getElementById('signatureMessage').textContent.includes('blank'));
  assert.deepEqual(await fs.readFile(path.join(dir,'user-1.png')),first);
  const picture=await sharp({create:{width:600,height:220,channels:3,background:'white'}}).composite([{input:Buffer.from('<svg width="600" height="220"><path d="M60 140 Q155 2 170 120 T360 94 L500 80" fill="none" stroke="#6b224e" stroke-width="6"/></svg>')}]).jpeg({quality:98}).toBuffer();
  await page.locator('#signatureFile').setInputFiles({name:'signature.jpg',mimeType:'image/jpeg',buffer:picture});
  await page.locator('#signatureUploadPreview').waitFor();assert.ok(await page.locator('#signatureSave').isEnabled());
  await page.locator('#signatureSave').click();await page.waitForFunction(()=>document.getElementById('signatureMessage').textContent.includes('saved successfully'));
  const replacement=await fs.readFile(path.join(dir,'user-1.png'));assert.notDeepEqual(replacement,first);
  if(process.env.SIGNATURE_ARTIFACT_DIR)await page.screenshot({path:path.join(process.env.SIGNATURE_ARTIFACT_DIR,'signature-profile.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await open();assert.ok(await page.locator('#signatureSavedImage').isVisible());
  assert.ok(await page.locator('.signature-card').evaluate(el=>el.scrollWidth<=el.clientWidth+2),'Mobile signature card must not overflow horizontally');
  if(process.env.SIGNATURE_ARTIFACT_DIR)await page.screenshot({path:path.join(process.env.SIGNATURE_ARTIFACT_DIR,'signature-mobile.png'),fullPage:true});
  // Stale profile tab must not mutate the new account.
  marker='session-2';actor=2;
  await page.locator('#signatureRemove').click();await page.waitForFunction(()=>document.getElementById('signatureMessage').textContent.includes('Session changed'));
  assert.deepEqual(await fs.readFile(path.join(dir,'user-1.png')),replacement);
  assert.equal(await page.locator('#signatureSavedImage').isHidden(),true);
  assert.equal(await page.locator('#signatureSave').isDisabled(),true);
  await open();assert.equal(await page.locator('#signatureState').textContent(),'Not set');
  marker='session-1-new';actor=1;
  await open();assert.equal(await page.locator('#signatureState').textContent(),'Saved');
  await page.locator('#signatureRemove').click();await page.waitForFunction(()=>document.getElementById('signatureMessage').textContent.includes('Signature removed'));
  await assert.rejects(fs.stat(path.join(dir,'user-1.png')),e=>e.code==='ENOENT');
  await open();assert.equal(await page.locator('#signatureState').textContent(),'Not set');
  assert.deepEqual(errors,[]);
  console.log('My Signature browser passed: lazy private load, draw/undo/clear, save, reopen, invalid upload preserves original, JPEG replacement, mobile layout, stale session, admin isolation and removal.');
 }finally{if(browser)await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
