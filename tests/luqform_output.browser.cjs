// Isolated UI fixture; actual Form Designer and Viewer, mocked authenticated API.
// Run with Playwright and Chromium installed (CHROMIUM_EXECUTABLE is optional).
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const express=require('express'),path=require('node:path'),assert=require('node:assert/strict');
const R=require('../public/js/document_rich'),F=require('../utils/luqform');
const {blankDocument}=require('../utils/document');
const {picture}=require('./document_image_fixture.cjs');
const {renderFormPdf}=require('../utils/luqform_pdf');
const d=R.convert(blankDocument());d.version=4;
const field={type:'field',id:'f_title',name:'Title',placeholder:'Enter title',required:true};
d.headerMode='fixed';d.headerHeight=5;d.header=[{...picture(),widthMm:25}];
const table=R.makeTable(1,3);table.columnWidths=[3200,3400,3400];table.rowHeights=[24];table.rows[0][0]=[{type:'paragraph',align:'left',runs:[{text:'Title:'}]}];table.rows[0][1]=[field];d.body=[R.mergeCells(table,{row:0,col:1,rowSpan:1,colSpan:2}),{type:'field',id:'f_sketch',name:'Sketch',placeholder:'',required:true,kind:'image',widthMm:70,heightMm:40}];
const session={sessionMarker:'test',serverNow:Date.now(),idleExpiresAt:Date.now()+3600000,absoluteExpiresAt:Date.now()+7200000,warningMs:60000};
const app=express();app.use(express.json({type:['application/json',F.MIME],limit:'1000kb'}));
app.get('/api/check-user',(_req,res)=>res.json({user:{id:1,company_id:5},session}));
app.get('/api/session/status',(_req,res)=>res.json(session));app.post('/api/session/activity',(_req,res)=>res.json(session));
app.get('/api/documents/10',(_req,res)=>res.json({success:true,name:'Inspection',parent_folder_id:11,document:d,revision:2,can_edit:true}));
app.get('/api/workspace/forms/destinations/10',(_req,res)=>res.json({success:true,parent_folder_id:11,folders:[{id:11,name:'Master'},{id:14,name:'Outputs'}]}));
let published,form,answer,bytes;
app.post('/api/workspace/forms/publish',(req,res)=>{published=req.body;form=F.snapshot(d,published.output);res.json({success:true,id:21,folder_id:11});});
app.get('/api/workspace/forms/21',(_req,res)=>res.json({success:true,name:'Inspection.lqform',folder_id:11,form,output:F.outputSettings(form),output_folder_name:'Outputs',revision:'fixture',can_edit:true}));
app.put('/api/workspace/forms/21',async(req,res)=>{
 try{answer=req.body;bytes=await renderFormPdf(F.updateAnswers(form,answer.answers),answer.pdf_layout);res.json({success:true,revision:'fixture',created:{id:22,folder_id:14,name:'Inspection - 001.pdf',format:'pdf'}});}
 catch(e){console.error('PDF fixture error:',e.message);res.status(400).json({success:false,message:e.message});}
});
app.get('/api/workspace/preview/22',(_req,res)=>res.type('pdf').send(bytes));
app.use(express.static(path.resolve(__dirname,'../public')));
(async()=>{
 const server=app.listen(0,'127.0.0.1');let browser;
 try{
  await new Promise(resolve=>server.once('listening',resolve));
  browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(10000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const origin='http://127.0.0.1:'+server.address().port;
  await page.goto(origin+'/document.html?id=10');
  await page.locator('#doc-app[aria-busy=false]').waitFor();
  await page.locator('[data-tab=file]').click();
  await page.locator('#publish-form').click();
  await page.locator('#publish-confirm:enabled').waitFor();
  assert.equal(await page.locator('#publish-mode').inputValue(),'update');
  await page.locator('#publish-format').selectOption('pdf');
  assert.equal(await page.locator('#publish-mode').inputValue(),'copy');
  assert.equal(await page.locator('#publish-mode option[value=update]').evaluate(el=>el.disabled),true);
  await page.locator('#publish-output-folder').selectOption('14');
  await page.locator('#publish-confirm').click();await page.waitForURL('**/luqform.html?id=21');
  await page.locator('#doc-app[aria-busy=false]').waitFor();
  assert.deepEqual(published.output,{format:'pdf',mode:'copy',folder_id:14});
  assert.equal(await page.locator('#doc-save').textContent(),'Save as PDF');
  const input=page.getByRole('textbox',{name:'Title',exact:true});
  assert.deepEqual(await page.locator('.doc-table').evaluate(t=>JSON.parse(t.dataset.columnWidths)),[3200,3400,3400]);
  assert.equal(await page.locator('.doc-table td:last-child').getAttribute('colspan'),'2');
  assert.equal(await page.locator('.doc-table tr').evaluate(t=>t.style.height),'24mm');
  await input.fill('RMU inspected 😍 😚 🥰');
  await page.locator('#doc-save').click();
  assert.match(await page.locator('#doc-error').textContent(),/required/);
  await page.getByLabel('Sketch image').setInputFiles({name:'sketch.png',mimeType:'image/png',buffer:require('./document_image_fixture.cjs').png(100,40)});
  await page.locator('.image-answer.has-image img').waitFor();
  assert.equal(await page.locator('#doc-save').isEnabled(),true);
  await page.locator('#doc-save').click();
  await page.locator('#form-output-result').waitFor();
  assert.equal(answer.answers.f_title,'RMU inspected 😍 😚 🥰');
  assert.equal(answer.pdf_layout.pageCount,1);
  assert.ok(answer.answers.f_sketch.data.length>0);
  const {PDFDocument,PDFName,PDFDict}=require('pdf-lib'),pdf=await PDFDocument.load(bytes);
  assert.ok(pdf.getPage(0).node.Resources().lookup(PDFName.of('XObject'),PDFDict).keys().length>=3);
  assert.equal(await page.locator('.image-answer.has-image').count(),0);
  assert.equal(await input.inputValue(),'');
  assert.equal(await page.locator('#form-output-open').getAttribute('href'),'/api/workspace/preview/22');
  assert.equal(await page.locator('#form-output-folder').getAttribute('href'),'/dashboard.html?page=workspace&folder=14');
  assert.equal((await page.request.get(origin+'/api/workspace/preview/22')).headers()['content-type'],'application/pdf');
  assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
  // A multipage form keeps the later field usable, repeats locked header
  // and footer, and sends only its original unique answer fields.
  const multi=R.convert(blankDocument());multi.version=4;
  multi.header=[{type:'paragraph',align:'left',runs:[{text:'Repeated header'}]}];multi.footer=[{type:'paragraph',align:'left',runs:[{text:'Repeated footer'}]}];
  const longTable=R.makeTable(9,2);longTable.rowHeights=Array(9).fill(45);longTable.rows[8][1]=[field];multi.body=[longTable];
  form=F.snapshot(multi,{format:'pdf',mode:'copy',folder_id:14});await page.reload();await page.locator('#doc-app[aria-busy=false]').waitFor();
  assert.equal(await page.locator('[data-page-sheet]').count(),2);assert.equal(await page.locator('[data-page-repeat]').count(),2);
  await page.getByRole('textbox',{name:'Title',exact:true}).fill('Later page answer');
  await page.locator('#doc-save').click();await page.locator('#form-output-result').waitFor();
  assert.deepEqual(answer.answers,{f_title:'Later page answer'});assert.equal(answer.pdf_layout.pageCount,2);assert.equal((await PDFDocument.load(bytes)).getPageCount(),2);
  assert.deepEqual(errors,[]);
  console.log('Form V2.0 browser fixture passed: merged and sized tables, fixed-header expansion, emoji/uploaded sketch and multipage form PDF export.');
 }finally{if(browser)await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
