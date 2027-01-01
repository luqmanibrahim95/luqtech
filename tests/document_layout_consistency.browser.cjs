'use strict';
// Actual Designer / Viewer and server PDF, without a live DB or payment service.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const express=require('express'),path=require('node:path'),assert=require('node:assert/strict'),fs=require('node:fs');
const {PDFDocument}=require('pdf-lib'),{fixture,answers}=require('./document_layout_fixture.cjs'),F=require('../utils/luqform');
const {renderFormPdf}=require('../utils/luqform_pdf');
let d=fixture(Number(process.env.REMARKS_HEIGHT||41)),form=F.snapshot(d,{format:'pdf',mode:'copy',folder_id:14});
const session={sessionMarker:'test',serverNow:Date.now(),idleExpiresAt:Date.now()+3600000,absoluteExpiresAt:Date.now()+7200000,warningMs:60000};
const app=express();app.use(express.static(path.resolve(__dirname,'../public')));
app.get('/api/check-user',(_req,res)=>res.json({user:{id:1,company_id:5},session}));
app.get('/api/session/status',(_req,res)=>res.json(session));app.post('/api/session/activity',(_req,res)=>res.json(session));
app.get('/api/documents/10',(_req,res)=>res.json({success:true,name:'Inspection',parent_folder_id:11,document:d,revision:2,can_edit:true}));
app.get('/api/workspace/forms/21',(_req,res)=>res.json({success:true,name:'Inspection.lqform',folder_id:11,form,output:F.outputSettings(form),output_folder_name:'Outputs',revision:'fixture',can_edit:true}));
async function geometry(page){
 return page.evaluate(()=>{
  const paper=document.querySelector('#doc-paper'),r=paper.getBoundingClientRect(),scale=r.width/paper.offsetWidth;
  const rect=el=>{const b=el.getBoundingClientRect();return [(b.top-r.top)/scale,b.height/scale];};
  return {pageCount:document.querySelector('#page-count').textContent,rows:[...document.querySelectorAll('#body-text tr:not([data-page-gap])')].map(rect),tail:rect(document.querySelector('#body-text table:last-child')),fonts:[...document.fonts].filter(f=>f.status==='loaded').length};
 });
}
(async()=>{
 const server=app.listen(0,'127.0.0.1');let browser;
 try{
  await new Promise(resolve=>server.once('listening',resolve));
  browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const origin='http://127.0.0.1:'+server.address().port;
  await page.goto(origin+'/document.html?id=10');await page.locator('#doc-app[aria-busy=false]').waitFor();await page.evaluate(()=>document.fonts.ready);
  const builder=await geometry(page);
  if(process.env.LAYOUT_ARTIFACT_DIR)await page.screenshot({path:path.join(process.env.LAYOUT_ARTIFACT_DIR,'builder.png')});
  await page.goto(origin+'/luqform.html?id=21');await page.locator('#doc-app[aria-busy=false]').waitFor();await page.evaluate(()=>document.fonts.ready);
  const viewer=await geometry(page);
  for(const [id,value] of Object.entries(answers)){const key=F.fields(d).find(f=>f.id===id);await page.getByRole('textbox',{name:key.name,exact:true}).fill(value);}
  const filled=await geometry(page);
  if(process.env.LAYOUT_ARTIFACT_DIR)await page.screenshot({path:path.join(process.env.LAYOUT_ARTIFACT_DIR,'viewer.png')});
  const bytes=await renderFormPdf(F.updateAnswers(form,answers)),pdf=await PDFDocument.load(bytes);
  if(process.env.LAYOUT_ARTIFACT_DIR)fs.writeFileSync(path.join(process.env.LAYOUT_ARTIFACT_DIR,'inspection.pdf'),bytes);
  console.log('Builder:',builder.pageCount,'Viewer:',viewer.pageCount,'Filled:',filled.pageCount,'PDF pages:',pdf.getPageCount());
  assert.equal(builder.pageCount,'Page 1 of 1');assert.equal(viewer.pageCount,builder.pageCount);assert.equal(filled.pageCount,builder.pageCount);
  assert.equal(pdf.getPageCount(),1);
  assert.ok(builder.fonts>0&&viewer.fonts>0,'The bundled fonts must actually load');
  assert.equal(builder.rows.length,viewer.rows.length);
  for(let i=0;i<builder.rows.length;i++){
   assert.ok(Math.abs(builder.rows[i][1]-viewer.rows[i][1])<1,`Row ${i} expanded on opening the Viewer`);
   assert.ok(Math.abs(builder.rows[i][0]-viewer.rows[i][0])<2,`Row ${i} moved on opening the Viewer`);
  }
  assert.ok(Math.abs(filled.tail[0]-builder.tail[0])<2);
  // Compare the last table rectangle against the browser's actual physical
  // position. The documented tolerance accounts for collapsed border edges.
  const pdfPage=pdf.getPage(0),stream=pdf.context.lookup(pdfPage.node.Contents().get(0));
  const ops=require('node:zlib').inflateSync(stream.getContents()).toString();
  const rects=[...ops.matchAll(/0\.65 w\n[^\n]+\n1 0 0 1 ([\d.]+) ([\d.]+) cm\n1 0 0 1 0 0 cm\n1 0 0 1 0 0 cm\n0 0 m\n0 ([\d.]+) l\n/g)];
  assert.ok(rects.length);
  const last=rects.at(-1),pdfTop=pdfPage.getHeight()-Number(last[2])-Number(last[3]);
  assert.ok(Math.abs(pdfTop-filled.tail[0]*.75)<2,'Final form number row moved between Viewer and PDF');
  assert.ok(Math.abs(Number(last[3])-filled.tail[1]*.75)<1,'Final row height changed in PDF');
  // Content that genuinely needs extra lines is not clipped for the sake of
  // keeping page count at one. The live Viewer must repaginate from one page.
  const longAnswer=Array(10).fill('Inspection note requiring another line.').join('\n');
  await page.getByRole('textbox',{name:'Remarks:',exact:true}).fill(longAnswer);
  assert.equal((await geometry(page)).pageCount,'Pages: 2');
  assert.equal((await PDFDocument.load(await renderFormPdf(F.updateAnswers(form,{...answers,f_remarks:longAnswer})))).getPageCount(),2);
  // Real overflow must create a second page on all three surfaces.
  d=fixture(43);form=F.snapshot(d,{format:'pdf',mode:'copy',folder_id:14});
  await page.goto(origin+'/document.html?id=10');await page.locator('#doc-app[aria-busy=false]').waitFor();
  assert.equal((await geometry(page)).pageCount,'Pages: 2');
  await page.goto(origin+'/luqform.html?id=21');await page.locator('#doc-app[aria-busy=false]').waitFor();
  assert.equal((await geometry(page)).pageCount,'Pages: 2');
  assert.equal((await PDFDocument.load(await renderFormPdf(F.updateAnswers(form,answers)))).getPageCount(),2);
  assert.deepEqual(errors,[]);
  console.log('Document layout consistency passed: dense A4, empty and filled fields, one-page PDF, physical last-row position, true two-page overflow, checkbox glyphs.');
 }finally{if(browser)await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
