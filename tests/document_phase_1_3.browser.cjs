'use strict';
// Phase 1–3 integrated regression: actual browser UI, saved structured
// document, locked Viewer, and real server PDF generator. No production DB.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const express=require('express'),path=require('node:path'),assert=require('node:assert/strict'),zlib=require('node:zlib');
const {PDFDocument}=require('pdf-lib'),R=require('../public/js/document_rich'),D=require('../utils/document'),F=require('../utils/luqform');
const {renderFormPdf}=require('../utils/luqform_pdf'),{fixture,answers}=require('./document_layout_fixture.cjs'),{picture}=require('./document_image_fixture.cjs');
const p=text=>({type:'paragraph',align:'left',runs:[{text}]});
const output={format:'pdf',mode:'copy',folder_id:14};
let d=R.convert(D.blankDocument()),form,revision=1,saved,bytes,requests=0;
d.version=4;d.header=[p('Test header')];d.footer=[p('Test footer')];
let t=R.makeTable(3,3);t.rowHeights=[20,25,25];t.rows[0][0]=[p('Merged title')];t.rows[1][0]=[p('Data')];t.rows[1][1]=[{type:'field',id:'f_test',name:'Test field',placeholder:'',required:true}];
d.body=[R.mergeCells(t,{row:0,col:0,rowSpan:1,colSpan:3})];
const session={sessionMarker:'test',serverNow:Date.now(),idleExpiresAt:Date.now()+3600000,absoluteExpiresAt:Date.now()+7200000,warningMs:60000};
const app=express();app.use(express.static(path.resolve(__dirname,'../public')));
app.use(express.json({type:['application/vnd.luqtech.document+json',F.MIME],limit:'2mb'}));
app.get('/api/check-user',(_req,res)=>res.json({user:{id:1,company_id:5},session}));
app.get('/api/session/status',(_req,res)=>res.json(session));app.post('/api/session/activity',(_req,res)=>res.json(session));
app.get('/api/documents/10',(_req,res)=>res.json({success:true,name:'Spacing and border test',parent_folder_id:11,document:d,revision,can_edit:true}));
app.put('/api/documents/10',(req,res)=>{
 try{assert.equal(req.body.revision,revision);d=D.validateDocument(req.body.document);res.json({success:true,revision:++revision});}
 catch(e){res.status(e.status||400).json({success:false,message:e.message});}
});
app.get('/api/workspace/forms/21',(_req,res)=>res.json({success:true,name:'Test.lqform',folder_id:11,form,output,output_folder_name:'Outputs',revision:'fixture',can_edit:true}));
app.put('/api/workspace/forms/21',async(req,res)=>{
 try{requests++;saved=req.body;assert.ok(saved.pdf_layout);bytes=await renderFormPdf(F.updateAnswers(form,saved.answers),saved.pdf_layout);
 res.json({success:true,revision:'fixture',created:{id:22,folder_id:14,name:'Test - 001.pdf',format:'pdf'}});
 }catch(e){console.error('PDF export error:',e.message);res.status(e.status||400).json({success:false,message:e.message});}
});
function comparePlan(a,b){
 if(typeof a==='number'){assert.equal(typeof b,'number');assert.ok(Math.abs(a-b)<=.035, 'Geometry changed: '+a+' vs '+b);return;}
 if(a===null||typeof a!=='object'){assert.equal(a,b);return;}
 assert.deepEqual(Object.keys(a),Object.keys(b));for(const k of Object.keys(a))comparePlan(a[k],b[k]);
}
function strokeCount(pdf){return pdf.getPages().reduce((sum,page)=>{
 const stream=pdf.context.lookup(page.node.Contents().get(0)),ops=zlib.inflateSync(stream.getContents()).toString();
 return sum+(ops.match(/0\.65 w\n/g)||[]).length;
},0);}
async function geometry(page){
 return page.evaluate(()=>{
  const paper=document.querySelector('#doc-paper'),r=paper.getBoundingClientRect(),zoom=Number(document.querySelector('#zoom-slider').value)/100;
  const rect=el=>{const b=el.getBoundingClientRect();return [(b.left-r.left)/zoom,(b.top-r.top)/zoom,b.width/zoom,b.height/zoom];};
  return {pageCount:document.querySelector('#page-count').textContent,rows:[...document.querySelectorAll('#body-text tr:not([data-page-gap])')].map(rect),header:rect(document.querySelector('#header-region')),footer:rect(document.querySelector('#footer-region')),top:parseFloat(paper.style.getPropertyValue('--mt')),bottom:parseFloat(paper.style.getPropertyValue('--mb'))};
 });
}
(async()=>{
 const server=app.listen(0,'127.0.0.1');let browser;
 try{
  await new Promise(resolve=>server.once('listening',resolve));
  browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(10000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const origin='http://127.0.0.1:'+server.address().port;
  async function open(view){await page.goto(origin+'/'+(view==='designer'?'document.html?id=10':'luqform.html?id=21'));await page.locator('#doc-app[aria-busy=false]').waitFor();await page.evaluate(()=>document.fonts.ready);assert.equal(await page.locator('#doc-error').isHidden(),true,await page.locator('#doc-error').textContent());}
  async function save(){
   await page.locator('#doc-save').click();
   await page.waitForFunction(()=>!document.querySelector('#form-output-result').hidden||!document.querySelector('#doc-error').hidden);
   assert.equal(await page.locator('#doc-error').isHidden(),true,await page.locator('#doc-error').textContent());
   return PDFDocument.load(bytes);
  }
  async function zoom(n){await page.locator('#zoom-slider').evaluate((el,value)=>{el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));},String(n));}
  await open('designer');
  const original=await geometry(page);
  await page.locator('#body-text td').first().click();
  await page.locator('[data-tab=design]').click();
  await page.locator('#border-bottom').click();
  assert.equal(await page.locator('#body-text tr').first().locator('td').getAttribute('data-hide-bottom'),'true');
  assert.equal(await page.locator('#body-text tr').nth(1).locator('td[data-hide-top=true]').count(),3);
  assert.equal(await page.locator('#body-text td').first().evaluate(e=>getComputedStyle(e).borderBottomStyle),'dashed');
  await page.locator('#border-bottom').click();
  assert.equal(await page.locator('#body-text td[data-hide-bottom=true]').count(),0);
  await page.locator('#body-text td').last().click({modifiers:['Shift']});
  await page.locator('#border-none').click();
  assert.equal(await page.locator('#body-text td[data-hidden-borders="15"]').count(),7);
  const hidden=await geometry(page);comparePlan(original,hidden);
  await page.locator('#border-all').click();assert.equal(await page.locator('#body-text td[data-hidden-borders]').count(),0);
  await page.locator('#border-inside').click();assert.equal(await page.locator('#body-text tr').nth(1).locator('td').nth(1).getAttribute('data-hidden-borders'),'15');
  await page.locator('#border-outside').click();assert.equal(await page.locator('#body-text td[data-hidden-borders="15"]').count(),7);
  // Keep precisely one visible line (top of merged cell) on an otherwise
  // borderless table, and verify the actual PDF draws only that stroke.
  await page.locator('#body-text td').first().click();
  await page.locator('#border-top').click();
  assert.equal(await page.locator('#body-text td').first().getAttribute('data-hidden-borders'),'14');
  await page.locator('[data-tab=view]').click();await page.locator('#guides').uncheck();
  assert.equal(await page.locator('#body-text td').first().evaluate(e=>getComputedStyle(e).borderBottomColor),'rgba(0, 0, 0, 0)');
  comparePlan(original,await geometry(page));
  await page.locator('[data-tab=layout]').click();await page.locator('#header-gap').fill('0');await page.locator('#footer-gap').fill('1.5');
  const respect=await geometry(page);assert.equal(respect.top,25.4);assert.equal(respect.bottom,25.4);
  await page.locator('#region-spacing').selectOption('compact');
  assert.equal(await page.locator('#top').isDisabled(),true);assert.equal(await page.locator('#bottom').isDisabled(),true);
  const compact=await geometry(page);assert.ok(compact.top<respect.top&&compact.bottom<respect.bottom);
  if(process.env.LAYOUT_ARTIFACT_DIR)await page.screenshot({path:path.join(process.env.LAYOUT_ARTIFACT_DIR,'phase123-layout.png')});
  assert.ok(Math.abs(compact.top-(compact.header[1]+compact.header[3])/R.LAYOUT.pxPerMm)<.02);
  assert.ok(Math.abs(compact.bottom-(297-compact.footer[1]/R.LAYOUT.pxPerMm)-1.5)<.02);
  await page.locator('#doc-quick-save').click();await page.waitForFunction(()=>document.querySelector('#doc-state').textContent==='Saved');
  assert.equal(d.headerGap,0);assert.equal(d.footerGap,1.5);assert.equal(d.regionSpacing,'compact');
  assert.equal(d.body[0].hiddenBorders.length,7);assert.equal(d.body[0].hiddenBorders[0][2],14);
  await open('designer');assert.equal(await page.locator('#header-gap').inputValue(),'0');assert.equal(await page.locator('#footer-gap').inputValue(),'1.5');
  assert.equal(await page.locator('#region-spacing').inputValue(),'compact');assert.equal(await page.locator('#body-text td').first().getAttribute('data-hidden-borders'),'14');
  form=F.updateAnswers(F.snapshot(d,output),{f_test:'Test value'});
  await open('viewer');
  const before=await geometry(page);
  if(process.env.LAYOUT_ARTIFACT_DIR)await page.screenshot({path:path.join(process.env.LAYOUT_ARTIFACT_DIR,'phase123-viewer.png')});
  assert.equal(before.pageCount,'Page 1 of 1');
  assert.equal(await page.locator('#body-text td').first().evaluate(e=>getComputedStyle(e).borderBottomColor),'rgba(0, 0, 0, 0)');
  assert.equal(await page.locator('#body-text td').first().evaluate(e=>getComputedStyle(e).borderTopColor),'rgb(83, 103, 124)');
  const first=await save();assert.equal(first.getPageCount(),1);assert.equal(strokeCount(first),1);
  assert.equal(strokeCount(await PDFDocument.load(await renderFormPdf(form))),1,'Legacy PDF fallback also honours hidden borders');
  const plan=structuredClone(saved.pdf_layout);
  assert.ok(Math.abs(plan.regions.header.bounds[1]-plan.regions.body.bounds[0])<.035);
  assert.ok(Math.abs(plan.regions.footer.bounds[0]-plan.regions.body.bounds[1]-1.5*72/25.4)<.035);
  const tampered=structuredClone(plan);tampered.regions.body.bounds[0]+=5;await assert.rejects(renderFormPdf(form,tampered),e=>e.status===400);
  for(const n of [25,137,200]){
   await zoom(n);assert.equal(await page.locator('#zoom-info').textContent(),n+'%');
   assert.notEqual(await page.locator('#doc-state').textContent(),'Unsaved answers');
   const pdf=await save();assert.equal(pdf.getPageCount(),1);assert.equal(strokeCount(pdf),1);comparePlan(plan,saved.pdf_layout);
  }
  await page.locator('#zoom-info').click();assert.equal(await page.locator('#zoom-slider').inputValue(),'100');
  await page.locator('#zoom-in').click();assert.equal(await page.locator('#zoom-info').textContent(),'110%');
  await page.locator('#zoom-out').click();assert.equal(await page.locator('#zoom-info').textContent(),'100%');
  await page.locator('#fit-page').click();assert.ok(Number(await page.locator('#zoom-slider').inputValue())<100);
  await page.locator('#fit-width').click();assert.ok(Number(await page.locator('#zoom-slider').inputValue())>100);
  await page.locator('#zoom-info').click();
  await page.locator('#doc-canvas').dispatchEvent('wheel',{deltaY:-100,ctrlKey:true,clientX:500,clientY:400});assert.equal(await page.locator('#zoom-info').textContent(),'110%');
  // Re-run the exact one-page regression at multiple zooms. A long
  // answer still creates TWO real pages without truncation or blank pages.
  d=fixture(41);d.header=[p('\n'),{type:'paragraph',align:'right',runs:[{text:'Rev. 02 Sheet 8 of 10'}]},{...picture(1000,80),widthMm:180}];
  form=F.updateAnswers(F.snapshot(d,output),answers);await open('viewer');
  assert.equal(await page.locator('#page-count').textContent(),'Page 1 of 1');
  assert.equal((await save()).getPageCount(),1);const one=structuredClone(saved.pdf_layout);
  for(const n of [25,200]){await zoom(n);assert.equal((await save()).getPageCount(),1);comparePlan(one,saved.pdf_layout);}
  await page.getByRole('textbox',{name:'Remarks:',exact:true}).fill(Array(10).fill('Inspection note requiring another line.').join('\n'));
  assert.equal(await page.locator('#page-count').textContent(),'Pages: 2');assert.equal((await save()).getPageCount(),2);
  // Multipage merged table using compact spacing and hidden borders.
  d=R.convert(D.blankDocument());d.version=4;d.header=[p('Repeated header')];d.footer=[p('Repeated footer')];Object.assign(d,{headerGap:0,footerGap:0,regionSpacing:'compact'});
  t=R.makeTable(9,2);t.rowHeights=Array(9).fill(45);t.rows[8][1]=[{type:'field',id:'f_test',name:'Test field',placeholder:'',required:true}];
  t=R.mergeCells(t,{row:4,col:0,rowSpan:2,colSpan:1});d.body=[R.changeBorders(t,{row:0,col:0,rowSpan:9,colSpan:2},'none')];
  form=F.updateAnswers(F.snapshot(d,output),{f_test:'Later answer'});await open('viewer');
  assert.equal(await page.locator('#page-count').textContent(),'Pages: 2');await zoom(200);
  const two=await save();assert.equal(two.getPageCount(),2);assert.equal(strokeCount(two),0);const twoPlan=structuredClone(saved.pdf_layout);
  await zoom(25);assert.equal((await save()).getPageCount(),2);comparePlan(twoPlan,saved.pdf_layout);
  assert.deepEqual(errors,[]);assert.equal(requests,10);
  console.log('Phase 1–3 passed: shared hidden borders, merged cells, persistent spacing, real vector PDF strokes, 25–200% invariant geometry, and one/two-page exports.');
 }finally{if(browser)await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
