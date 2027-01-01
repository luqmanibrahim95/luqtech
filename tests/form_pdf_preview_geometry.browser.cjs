'use strict';
// This specifically reproduces a one-page Viewer with a full-width header
// image and a blank pasted line. The independent PDF paginator adds page 2;
// the real Save as PDF action must instead follow the Viewer.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const express=require('express'),path=require('node:path'),assert=require('node:assert/strict'),fs=require('node:fs');
const {PDFDocument}=require('pdf-lib'),{fixture,answers}=require('./document_layout_fixture.cjs');
const {picture}=require('./document_image_fixture.cjs'),F=require('../utils/luqform'),{renderFormPdf}=require('../utils/luqform_pdf');
const R=require('../public/js/document_rich');
function inspection(){
 const d=fixture(41);
 d.header=[
  {type:'paragraph',align:'left',runs:[{text:'\n'}]},
  {type:'paragraph',align:'right',runs:[{text:'Rev. 02 Sheet 8 of 10'}]},
  {...picture(1000,80),widthMm:180}
 ];
 return d;
}
let d=inspection(),form=F.snapshot(d,{format:'pdf',mode:'copy',folder_id:14}),saved,bytes,requests=0;
const session={sessionMarker:'test',serverNow:Date.now(),idleExpiresAt:Date.now()+3600000,absoluteExpiresAt:Date.now()+7200000,warningMs:60000};
const app=express();app.use(express.static(path.resolve(__dirname,'../public')));
app.use(express.json({type:F.MIME,limit:'1000kb'}));
app.get('/api/check-user',(_req,res)=>res.json({user:{id:1,company_id:5},session}));
app.get('/api/session/status',(_req,res)=>res.json(session));app.post('/api/session/activity',(_req,res)=>res.json(session));
app.get('/api/workspace/forms/21',(_req,res)=>res.json({success:true,name:'Inspection.lqform',folder_id:11,form,output:F.outputSettings(form),output_folder_name:'Outputs',revision:'fixture',can_edit:true}));
app.put('/api/workspace/forms/21',async(req,res)=>{
 try{
  requests++;saved=req.body;
  assert.ok(saved.pdf_layout,'Save as PDF must send the Viewer geometry');
  bytes=await renderFormPdf(F.updateAnswers(form,saved.answers),saved.pdf_layout);
  res.json({success:true,revision:'fixture',created:{id:22,folder_id:14,name:'Inspection - 001.pdf',format:'pdf'}});
 }catch(e){console.error('PDF export error:',e.message);res.status(e.status||400).json({success:false,message:e.message});}
});
function tailPosition(pdf){
 const page=pdf.getPage(0),stream=pdf.context.lookup(page.node.Contents().get(0));
 const ops=require('node:zlib').inflateSync(stream.getContents()).toString();
 const rects=[...ops.matchAll(/0\.65 w\n[^\n]+\n1 0 0 1 ([\d.]+) ([\d.]+) cm\n1 0 0 1 0 0 cm\n1 0 0 1 0 0 cm\n0 0 m\n0 ([\d.]+) l\n/g)];
 const last=rects.at(-1);assert.ok(last);
 return [page.getHeight()-Number(last[2])-Number(last[3]),Number(last[3])];
}
(async()=>{
 const server=app.listen(0,'127.0.0.1');let browser;
 try{
  await new Promise(resolve=>server.once('listening',resolve));
  browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(10000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const origin='http://127.0.0.1:'+server.address().port;
  async function open(){await page.goto(origin+'/luqform.html?id=21');await page.locator('#doc-app[aria-busy=false]').waitFor();}
  async function fill(all){for(const [id,value] of Object.entries(all)){const f=F.fields(d).find(field=>field.id===id);await page.getByRole('textbox',{name:f.name,exact:true}).fill(value);}}
  async function save(){
   await page.locator('#doc-save').click();
   await page.waitForFunction(()=>!document.querySelector('#form-output-result').hidden||!document.querySelector('#doc-error').hidden);
   assert.equal(await page.locator('#doc-error').isHidden(),true,await page.locator('#doc-error').textContent());
   return PDFDocument.load(bytes);
  }
  await open();await fill(answers);
  const viewerCount=await page.locator('#page-count').textContent();
  const rect=await page.evaluate(()=>{const paper=document.querySelector('#doc-paper').getBoundingClientRect(),cell=document.querySelector('#body-text table:last-child td').getBoundingClientRect();return [(cell.top-paper.top)*.75,cell.height*.75];});
  const legacy=await PDFDocument.load(await renderFormPdf(F.updateAnswers(form,answers)));
  console.log('Independent renderer:',legacy.getPageCount(),'Viewer:',viewerCount);
  assert.equal(viewerCount,'Page 1 of 1');assert.equal(legacy.getPageCount(),2,'The fixture must reproduce the reported independent PDF overflow');
  if(process.env.LAYOUT_ARTIFACT_DIR)await page.screenshot({path:path.join(process.env.LAYOUT_ARTIFACT_DIR,'preview-viewer.png')});
  const pdf=await save();assert.equal(pdf.getPageCount(),1);assert.equal(saved.pdf_layout.pageCount,1);
  const tail=tailPosition(pdf);assert.ok(Math.abs(tail[0]-rect[0])<.05);assert.ok(Math.abs(tail[1]-rect[1])<.05);
  if(process.env.LAYOUT_ARTIFACT_DIR)fs.writeFileSync(path.join(process.env.LAYOUT_ARTIFACT_DIR,'preview-aligned.pdf'),bytes);
  const onePlan=structuredClone(saved.pdf_layout),filled=F.updateAnswers(form,answers);
  // Geometry is merely a hint: reject tampered pages, out-of-bounds and missing cells.
  const rejects=async edit=>{const bad=structuredClone(onePlan);edit(bad);await assert.rejects(renderFormPdf(filled,bad),e=>e.status===400);};
  await rejects(p=>p.pageCount=2);
  await rejects(p=>p.regions.body.blocks.pop());
  await rejects(p=>p.regions.body.blocks[1].cells.pop());
  await rejects(p=>p.regions.body.blocks[0][1]=-100);
  await rejects(p=>p.regions.header.bounds[1]=750);
  // A long real answer must paginate exactly as seen in the Viewer.
  await fill({...answers,f_remarks:Array(10).fill('Inspection note requiring another line.').join('\n')});
  assert.equal(await page.locator('#page-count').textContent(),'Pages: 2');
  assert.equal((await save()).getPageCount(),2);assert.equal(saved.pdf_layout.pageCount,2);
  // Actual multipage merged-row table, with repeated header/footer.
  d=R.convert(require('../utils/document').blankDocument());d.version=4;
  d.header=[{type:'paragraph',align:'left',runs:[{text:'Repeated header'}]}];
  d.footer=[{type:'paragraph',align:'left',runs:[{text:'Repeated footer'}]}];
  let table=R.makeTable(9,2);table.rowHeights=Array(9).fill(45);table.rows[8][1]=[{type:'field',id:'f_later',name:'Later',placeholder:'',required:true}];
  table=R.mergeCells(table,{row:4,col:0,rowSpan:2,colSpan:1});d.body=[table];
  form=F.snapshot(d,{format:'pdf',mode:'copy',folder_id:14});await open();await fill({f_later:'Later answer'});
  assert.equal(await page.locator('#page-count').textContent(),'Pages: 2');
  assert.equal((await save()).getPageCount(),2);assert.equal(saved.pdf_layout.pageCount,2);
  assert.equal(requests,3);assert.deepEqual(errors,[]);
  console.log('Viewer-authoritative PDF geometry: original 2-page export fixed to 1; exact last-row location; genuine 2-page content; invalid hints rejected.');
 }finally{if(browser)await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
