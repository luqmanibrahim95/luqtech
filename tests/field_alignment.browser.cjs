'use strict';
// Local fixture only; no production accounts, database or Stripe.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const express=require('express'),path=require('node:path'),assert=require('node:assert/strict'),fs=require('node:fs');
const {PDFDocument}=require('pdf-lib'),R=require('../public/js/document_rich'),D=require('../utils/document'),F=require('../utils/luqform');
const {renderFormPdf}=require('../utils/luqform_pdf'),{picture,png}=require('./document_image_fixture.cjs');
const p=text=>({type:'paragraph',align:'left',runs:[{text}]});
const field=(id,name,props={})=>({type:'field',id:'f_'+id,name,placeholder:'',required:false,...props});
let d=R.convert(D.blankDocument());d.version=4;d.headerEnabled=false;d.footerEnabled=false;d.margins={top:15,right:15,bottom:15,left:15};
let table=R.makeTable(5,3);
const populate=(r,c,name,props)=>{table.rows[r][c]=[p(name+':'),field(name.replace(/\s+/g,'_').toLowerCase(),name,props)];};
table.rows[0][0]=[p('Left:')];
populate(0,1,'Center',{align:'center'});populate(0,2,'Right',{align:'right'});
populate(1,0,'Batch',{kind:'number',align:'center'});
populate(1,1,'Total',{kind:'formula',expression:'[f_batch]*2',rounding:'none',decimals:0,align:'right'});
populate(1,2,'Date',{kind:'date',align:'center'});
populate(2,0,'Disposition',{kind:'dropdown',options:['Pass','Fail'],align:'right'});
populate(2,1,'Check',{kind:'checkbox',showLabel:true,align:'center'});
populate(2,2,'Result',{kind:'radio',options:['Pass','Fail'],align:'right'});
populate(3,0,'Remarks',{kind:'longtext',lines:4,align:'justify'});
table.rows[3][1]=[];table.rows[3][2]=[];table=R.mergeCells(table,{row:3,col:0,rowSpan:1,colSpan:3});
populate(4,0,'Sketch',{kind:'image',widthMm:24,heightMm:12,align:'center'});
populate(4,1,'Checked by',{kind:'signature',widthMm:30,heightMm:9,showName:true,showDate:true,differentSigner:false,required:true,align:'right'});
populate(4,2,'Signer',{kind:'user',signatureId:'f_checked_by',property:'name',align:'center'});
d.body=[p('FIELD ALIGNMENT — TEST FORM'),table];
let revision=1,form,record,bytes,exportCount=0,canEdit=true,plan;
const identity={mime:'image/png',data:picture(90,24).data,name:'Staff 1',user_id:'1',position:'Engineer',signed_at:'2026-12-31T19:30:00.000Z'};
const session={sessionMarker:'test',serverNow:Date.now(),idleExpiresAt:Date.now()+3600000,absoluteExpiresAt:Date.now()+7200000,warningMs:60000};
const app=express();app.use(express.static(path.resolve(__dirname,'../public')));
app.use(express.json({type:['application/json','application/vnd.luqtech.document+json',F.MIME],limit:'2mb'}));
app.get('/api/check-user',(_req,res)=>res.json({user:{id:1,company_id:5},session}));
app.get('/api/session/status',(_req,res)=>res.json(session));app.post('/api/session/activity',(_req,res)=>res.json(session));
app.get('/api/documents/10',(_req,res)=>res.json({success:true,name:'Alignment test',parent_folder_id:11,document:d,revision,can_edit:true}));
app.put('/api/documents/10',(req,res)=>{try{d=D.validateDocument(req.body.document);res.json({success:true,revision:++revision});}catch(e){res.status(e.status||400).json({success:false,message:e.message});}});
app.get('/api/workspace/forms/destinations/10',(_req,res)=>res.json({success:true,folders:[{id:11,name:'Test folder'}],parent_folder_id:11}));
app.post('/api/workspace/forms/publish',(req,res)=>{try{assert.equal(req.body.revision,revision);form=F.snapshot(d,req.body.output);res.json({success:true,id:21});}catch(e){res.status(e.status||400).json({success:false,message:e.message});}});
app.get('/api/workspace/forms/:id',(req,res)=>{const f=req.params.id==='21'?form:record;res.json({success:true,name:'Test.lqform',folder_id:11,form:f,output:F.outputSettings(f),output_folder_name:'Test folder',revision:'fixture',can_edit:canEdit});});
app.post('/api/workspace/forms/:id/sign',(req,res)=>{
 try{assert.equal(req.get('X-Luqtech-Session'),'test');
  const updated=F.signForm(form,req.body.answers,req.body.field_id,identity);
  record={...updated,version:2,output:{format:'lqform',mode:'update',folder_id:null}};
  res.json({success:true,revision:'fixture',created:{id:22,folder_id:11,name:'Test - 001.lqform',format:'lqform'}});
 }catch(e){res.status(e.status||400).json({success:false,message:e.message});}
});
app.post('/api/workspace/forms/22/export-pdf',async(req,res)=>{
 try{plan=req.body.pdf_layout;bytes=await renderFormPdf(F.completeRecord(record),plan);exportCount++;
  res.json({success:true,revision:'fixture',created:{id:23,folder_id:11,name:'Test - 001.pdf',format:'pdf'}});
 }catch(e){console.error(e.message);res.status(e.status||400).json({success:false,message:e.message});}
});
(async()=>{
 const server=app.listen(0,'127.0.0.1');let browser;
 try{
  await new Promise(resolve=>server.once('listening',resolve));browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:1440,height:1100}});page.setDefaultTimeout(10000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',dialog=>dialog.accept());
  const origin='http://127.0.0.1:'+server.address().port;
  async function ready(){await page.locator('#doc-app[aria-busy=false]').waitFor();await page.evaluate(()=>document.fonts.ready);assert.equal(await page.locator('#doc-error').isHidden(),true,await page.locator('#doc-error').textContent());}
  async function open(url){await page.goto(origin+'/'+url);await ready();}
  async function apply(){await page.locator('#field-settings > button:last-child').click();await page.locator('#field-dialog').waitFor({state:'hidden'});}
  const alignOf=locator=>locator.evaluate(el=>getComputedStyle(el).textAlign);
  const edit=async(name)=>{const chips=page.locator('#body-text .doc-field');const n=await chips.evaluateAll((els,n)=>els.findIndex(el=>JSON.parse(el.dataset.field).name===n),name);assert.ok(n>=0);await chips.nth(n).click();};
  await open('document.html?id=10');
  // Insert fresh field and exercise the same setting on a previously saved field.
  const cell=page.locator('#body-text td').first();await cell.click();
  await cell.evaluate(el=>{const r=document.createRange();r.selectNodeContents(el);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);el.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));});
  await page.locator('[data-tab=fields]').click();await page.locator('#insert-field').click();
  await page.locator('#field-name').fill('Left');assert.equal(await page.locator('#field-align').inputValue(),'left');await apply();
  await edit('Center');assert.equal(await page.locator('#field-align').inputValue(),'center');await page.locator('#field-align').selectOption('right');await apply();
  await edit('Center');assert.equal(await page.locator('#field-align').inputValue(),'right');await page.locator('#field-align').selectOption('center');await apply();
  await edit('Checked by');assert.equal(await page.locator('#field-align').inputValue(),'right');assert.equal(await page.locator('#field-align option[value=justify]').evaluate(el=>el.disabled),true);await page.locator('#cancel-field').click();
  await page.locator('#doc-quick-save').click();await page.waitForFunction(()=>document.querySelector('#doc-state').textContent==='Saved');
  const fields=F.fields(d),byName=name=>fields.find(f=>f.name===name);
  assert.equal(Object.hasOwn(byName('Left'),'align'),false);assert.equal(byName('Center').align,'center');
  await open('document.html?id=10');await page.locator('[data-tab=fields]').click();await page.locator('#preview-form').click();
  const preview=page.locator('#preview-page');
  assert.equal(await alignOf(preview.getByRole('textbox',{name:'Center',exact:true})),'center');
  assert.equal(await alignOf(preview.getByRole('textbox',{name:'Remarks',exact:true})),'justify');
  assert.equal(await preview.getByRole('button',{name:'Sign Checked by'}).isDisabled(),true);
  await page.locator('#close-preview').click();
  // Publish the saved model and open the actual Form Viewer.
  await page.locator('[data-tab=file]').click();await page.locator('#publish-form').click();
  await page.locator('#publish-confirm:enabled').click();await page.waitForURL('**/luqform.html?id=21');await ready();
  const text=name=>page.getByRole('textbox',{name,exact:true});
  assert.equal(await alignOf(text('Left')),'left');assert.equal(await alignOf(text('Center')),'center');assert.equal(await alignOf(text('Right')),'right');
  assert.equal(await alignOf(text('Batch')),'center');assert.equal(await alignOf(text('Total')),'right');assert.equal(await alignOf(text('Remarks')),'justify');
  assert.equal(await alignOf(page.locator('[data-smart-picker=date] textarea')),'center');assert.equal(await alignOf(page.locator('[data-smart-picker=dropdown] textarea')),'right');assert.equal(await alignOf(page.locator('[data-smart-picker=checkbox] textarea')),'center');
  assert.equal(await alignOf(page.getByRole('radiogroup',{name:'Result'})),'right');assert.equal(await alignOf(text('Signer')),'center');assert.equal(await text('Signer').isEditable(),false);
  for(const name of ['Left','Center','Right'])await text(name).fill('SAMPLE');
  await text('Batch').fill('100');assert.equal(await text('Total').inputValue(),'200');await page.locator('input[type=date]').fill('2027-01-01');await page.getByRole('combobox',{name:'Disposition'}).selectOption('Pass');
  await page.getByRole('checkbox',{name:'Check'}).check();await page.getByRole('radio',{name:'Pass',exact:true}).check();
  const remarks='The inspection sample was checked against all applicable drawings and requirements. All measured dimensions were within the specified tolerance and the housing was free from visible damage.\nFinal result: Pass.';
  await text('Remarks').fill(remarks);
  await page.locator('input[type=file]').setInputFiles({name:'sample.png',mimeType:'image/png',buffer:png(90,42)});
  await page.locator('.image-answer.has-image').waitFor();
  await page.getByRole('button',{name:'Sign Checked by'}).click();await page.waitForURL('**/luqform.html?id=22');await ready();
  assert.equal(await text('Signer').inputValue(),'Staff 1');assert.equal(await text('Remarks').isEditable(),false);
  assert.equal(await record.answers[byName('Left').id],'SAMPLE');assert.equal(await record.answers.f_total,'200');
  // Alignment of fixed-size boxes is geometric, not simply text-align CSS.
  const geom=await page.evaluate(()=>['.image-answer','.doc-signature-widget'].map(sel=>{
   const el=document.querySelector(sel),cell=el.closest('td'),r=el.getBoundingClientRect(),c=cell.getBoundingClientRect();return [r.left-c.left,c.right-r.right];
  }));
  assert.ok(Math.abs(geom[0][0]-geom[0][1])<1,JSON.stringify(geom));assert.ok(geom[1][0]>geom[1][1]+20,JSON.stringify(geom));
  assert.equal(await alignOf(page.locator('.doc-signature-caption').first()),'right');
  if(process.env.LAYOUT_ARTIFACT_DIR)await page.locator('#doc-paper').screenshot({path:path.join(process.env.LAYOUT_ARTIFACT_DIR,'alignment-viewer.png')});
  for(const zoom of [25,100,200]){
   await page.locator('#zoom-slider').evaluate((el,n)=>{el.value=n;el.dispatchEvent(new Event('input',{bubbles:true}));},String(zoom));
   assert.equal(await page.locator('#page-count').textContent(),'Page 1 of 1');
   const count=exportCount;await page.locator('#doc-export-pdf').click();await page.waitForFunction(()=>!document.querySelector('#form-output-result').hidden||!document.querySelector('#doc-error').hidden);
   assert.equal(await page.locator('#doc-error').isHidden(),true,await page.locator('#doc-error').textContent());assert.equal(exportCount,count+1);
   assert.equal((await PDFDocument.load(bytes)).getPageCount(),1);
  }
  if(process.env.LAYOUT_ARTIFACT_DIR){
   fs.writeFileSync(path.join(process.env.LAYOUT_ARTIFACT_DIR,'alignment.pdf'),bytes);
   fs.writeFileSync(path.join(process.env.LAYOUT_ARTIFACT_DIR,'alignment-layout.json'),JSON.stringify(plan));
  }
  canEdit=false;await open('luqform.html?id=22');assert.equal(await alignOf(text('Center')),'center');assert.equal(await page.locator('#doc-export-pdf').isDisabled(),true);
  // Standalone blocks and repeated header/footer must retain their alignment.
  const multi=R.convert(D.blankDocument());multi.version=4;
  multi.header=[field('header','Header ID',{align:'right'})];multi.footer=[field('footer','Footer ID',{align:'center'})];
  multi.body=[field('sign','Standalone signature',{kind:'signature',widthMm:40,heightMm:9,showName:true,showDate:true,differentSigner:false,align:'center',required:true}),
   field('img','Standalone image',{kind:'image',widthMm:40,heightMm:12,align:'right'}),...Array.from({length:75},(_,i)=>p('Inspection note '+(i+1)))];
  record=F.signForm(F.snapshot(multi,{format:'lqform',mode:'update',folder_id:null}),{f_header:'Header ref.',f_footer:'Footer ref.',f_img:{mime:identity.mime,data:identity.data}},'f_sign',identity);
  canEdit=true;await open('luqform.html?id=22');assert.match(await page.locator('#page-count').textContent(),/Pages: [2-9]/);
  assert.equal(await alignOf(page.locator('[data-page-repeat] textarea[aria-label="Header ID"]').first()),'right');
  assert.equal(await alignOf(page.locator('[data-page-repeat] textarea[aria-label="Footer ID"]').first()),'center');
  const count=exportCount;await page.locator('#doc-export-pdf').click();await page.waitForFunction(()=>!document.querySelector('#form-output-result').hidden||!document.querySelector('#doc-error').hidden);
  assert.equal(await page.locator('#doc-error').isHidden(),true,await page.locator('#doc-error').textContent());assert.equal(exportCount,count+1);
  assert.equal((await PDFDocument.load(bytes)).getPageCount(),Number((await page.locator('#page-count').textContent()).split(': ')[1]));
  assert.deepEqual(errors,[]);console.log('Alignment browser passed: insert/edit/reopen, preview and actual publish, all field kinds, image/signature positioning, locked record, PDF at 25/100/200%, read-only, multipage and repeated header/footer.');
 }finally{if(browser)await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
