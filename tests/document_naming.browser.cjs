// Isolated browser fixture; no real DB, Stripe, or production calls.
'use strict';
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {createServer}=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const D=require('../utils/document'),R=require('../public/js/document_rich'),F=require('../utils/luqform');
const root=path.resolve(__dirname,'../public'),field={type:'field',id:'f_inspectiondate',kind:'date',name:'Inspection date',placeholder:'',required:false};
let doc=R.convert(D.blankDocument());doc.version=4;doc.body=[field];let revision=0,form=null,writes=0,mode='full';
const user={id:9,fullname:'Sample Engineer',company_id:55,company_name:'Anzeco',is_admin:1};
const session={sessionMarker:'test',serverNow:Date.now(),idleExpiresAt:Date.now()+3600000,absoluteExpiresAt:Date.now()+7200000,warningMs:60000};
const server=createServer((req,res)=>{
 const u=new URL(req.url,'http://localhost'),json=(x,status=200)=>{res.statusCode=status;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(x));};
 const read=fn=>{let b='';req.on('data',c=>b+=c);req.on('end',()=>{try{fn(JSON.parse(b));}catch(e){json({message:e.message},e.status||400);}});};
 if(u.pathname==='/api/check-user')return json({user,session});
 if(u.pathname==='/api/session/status'||u.pathname==='/api/session/activity')return json(session);
 if(u.pathname==='/api/documents/1/naming-sources')return json({success:true,company:{code:'APRSB',name:'Anzeco'},memberCustomFields:[{id:'12',name:'Staff Number',field_type:'Text'}]});
 if(u.pathname==='/api/documents/1'){
  if(req.method==='GET')return json({success:true,name:'Incoming Inspection',parent_folder_id:3,document_scope:'company',document:doc,revision,can_edit:mode==='full'});
  return read(data=>{assert.equal(data.revision,revision);doc=D.validateDocument(data.document);revision++;writes++;json({success:true,revision});});
 }
 if(u.pathname==='/api/workspace/forms/destinations/1')return json({success:true,folders:[{id:3,name:'Quality'}],parent_folder_id:3});
 if(u.pathname==='/api/workspace/forms/publish')return read(data=>{assert.equal(data.revision,revision);assert.equal(data.name,'Incoming Inspection');form=F.snapshot(doc,data.output);json({success:true,id:2});});
 if(u.pathname==='/api/workspace/forms/2')return json({success:true,name:'Incoming Inspection.lqform',form,revision:'mock',can_edit:mode==='full',output:F.outputSettings(form),parent_folder_id:3});
 if(u.pathname.startsWith('/api/'))return json({success:true});
 const file=path.join(root,u.pathname);if(!fs.existsSync(file)||!fs.statSync(file).isFile()){res.statusCode=404;return res.end();}
 res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':'application/octet-stream');res.end(fs.readFileSync(file));
});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:900}});page.setDefaultTimeout(10000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('https://**',r=>r.abort());
  const url='http://127.0.0.1:'+server.address().port;
  await page.goto(url+'/document.html?id=1');await page.locator('#doc-app[aria-busy=false]').waitFor();
  await page.locator('[data-tab=file]').click();await page.locator('#naming-rule').click();
  await page.locator('#naming-source-status').filter({hasText:'Company custom fields available'}).waitFor();
  assert.equal(await page.locator('#naming-enabled').isChecked(),false);
  await page.locator('#naming-enabled').check();
  const rows=page.locator('.naming-component');
  await rows.nth(0).getByLabel('Text',{exact:true}).fill('APRSB-IIR-');
  await rows.nth(1).getByLabel('Minimum digits').fill('2');
  await rows.nth(1).getByLabel('Sequence scope').selectOption('prefix');
  const add=async type=>{await page.locator('#naming-add-type').selectOption(type);await page.locator('#naming-add').click();};
  // Add date from the actual named Smart Field; select by stable ID.
  await add('field');await rows.nth(2).getByLabel('Field name').selectOption(field.id);
  await rows.nth(2).getByLabel('Example value (not saved)').fill('2027-01-01');
  await page.getByRole('button',{name:'Move component 3 up'}).click();
  await add('text');await page.getByRole('button',{name:'Move component 4 up'}).click();
  await add('member_custom');await rows.nth(4).getByLabel('Custom field').selectOption('12');
  await rows.nth(4).getByLabel('Example value (not saved)').fill('009');
  await page.getByRole('button',{name:'Move component 5 up'}).click();
  await add('text');await page.getByRole('button',{name:'Move component 6 up'}).click();
  assert.equal(await page.locator('#naming-preview').textContent(),'APRSB-IIR-270101-009-01');
  assert.equal(await page.locator('#naming-apply').isEnabled(),true);
  if(process.env.NAMING_SCREENSHOT)await page.screenshot({path:process.env.NAMING_SCREENSHOT});
  await page.locator('#naming-cancel').click();assert.equal(await page.locator('#doc-state').textContent(),'Saved');assert.equal(writes,0);
  // Rebuild from default, exercise saved state and read-only gating.
  await page.locator('#naming-rule').click();await page.locator('#naming-source-status').filter({hasText:'Company custom fields available'}).waitFor();
  assert.equal(await page.locator('#naming-enabled').isChecked(),false);
  await page.locator('#naming-enabled').check();await rows.nth(0).getByLabel('Text',{exact:true}).fill('APRSB-IIR-');
  await rows.nth(1).getByLabel('Minimum digits').fill('2');
  await add('member_custom');await rows.nth(2).getByLabel('Custom field').selectOption('12');await page.getByRole('button',{name:'Move component 3 up'}).click();
  await page.locator('#naming-apply').click();assert.equal(await page.locator('#doc-state').textContent(),'Unsaved');
  await page.locator('#doc-quick-save').click();await page.locator('#doc-state').filter({hasText:'Saved'}).waitFor();
  assert.equal(doc.version,6);assert.equal(doc.namingRule.components[1].fieldId,'12');assert.equal(writes,1);
  assert.equal(Object.hasOwn(doc.namingRule.components[1],'sample'),false);
  await page.reload();await page.locator('#doc-app[aria-busy=false]').waitFor();await page.locator('[data-tab=file]').click();await page.locator('#naming-rule').click();
  await page.locator('#naming-source-status').filter({hasText:'Company custom fields available'}).waitFor();
  assert.equal(await page.locator('#naming-enabled').isChecked(),true);assert.equal(await rows.nth(1).getByLabel('Custom field').inputValue(),'12');await page.locator('#naming-cancel').click();
  // Publish preserves metadata but uses the existing user-entered template filename.
  await page.locator('#publish-form').click();await page.locator('#publish-confirm').click();await page.waitForURL('**/luqform.html?id=2');
  await page.locator('#doc-app[aria-busy=false]').waitFor();
  assert.deepEqual(form.document.namingRule,doc.namingRule);assert.equal(await page.locator('#doc-name').textContent(),'Incoming Inspection.lqform');assert.equal(await page.locator('#doc-error').isVisible(),false);
  mode='read_only';await page.goto(url+'/document.html?id=1');await page.locator('#doc-app[aria-busy=false]').waitFor();await page.locator('[data-tab=file]').click();assert.equal(await page.locator('#naming-rule').isDisabled(),true);
  // Turn custom naming off explicitly and preserve v6 stale-editor guard.
  mode='full';await page.reload();await page.locator('#doc-app[aria-busy=false]').waitFor();await page.locator('[data-tab=file]').click();await page.locator('#naming-rule').click();await page.locator('#naming-enabled').uncheck();await page.locator('#naming-apply').click();await page.locator('#doc-quick-save').click();await page.locator('#doc-state').filter({hasText:'Saved'}).waitFor();assert.equal(Object.hasOwn(doc,'namingRule'),false);assert.equal(doc.version,6);
  assert.deepEqual(errors,[]);console.log('Naming Rule Designer browser test passed.');
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);server.close();process.exitCode=1;});
