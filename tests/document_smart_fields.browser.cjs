'use strict';
// Real Designer and Viewer UI, with only a local fixture server. Exercise
// all Smart Field kinds, server calculation, footer alignment and actual PDFs.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const express=require('express'),path=require('node:path'),assert=require('node:assert/strict'),fs=require('node:fs');
const {PDFDocument}=require('pdf-lib'),R=require('../public/js/document_rich'),D=require('../utils/document'),F=require('../utils/luqform');
const {renderFormPdf}=require('../utils/luqform_pdf'),{fixture,answers}=require('./document_layout_fixture.cjs');
const p=text=>({type:'paragraph',align:'left',runs:[{text}]});
const field=(id,name,props={})=>({type:'field',id:'f_'+id,name,placeholder:'',required:false,...props});
let d=R.convert(D.blankDocument()),revision=1,form,saved,completed,bytes;
const pdfOutput={format:'pdf',mode:'copy',folder_id:14};
d.version=4;d.margins={top:33.5,bottom:25.4,left:15,right:15};d.footerGap=0;d.headerMode='fixed';d.headerHeight=29;
d.header=[p('Engineering header')];d.footer=[p('Confidential footer')];
let t=R.makeTable(3,3);t.rows[0][0]=[field('batch','Batch Qty')];d.body=[t];
const session={sessionMarker:'test',serverNow:Date.now(),idleExpiresAt:Date.now()+3600000,absoluteExpiresAt:Date.now()+7200000,warningMs:60000};
const app=express();app.use(express.static(path.resolve(__dirname,'../public')));
app.use(express.json({type:['application/vnd.luqtech.document+json',F.MIME],limit:'2mb'}));
app.get('/api/check-user',(_req,res)=>res.json({user:{id:1,company_id:5},session}));
app.get('/api/session/status',(_req,res)=>res.json(session));app.post('/api/session/activity',(_req,res)=>res.json(session));
app.get('/api/documents/10',(_req,res)=>res.json({success:true,name:'Smart field test',parent_folder_id:11,document:d,revision,can_edit:true}));
app.put('/api/documents/10',(req,res)=>{
 try{assert.equal(req.body.revision,revision);d=D.validateDocument(req.body.document);res.json({success:true,revision:++revision});}
 catch(e){res.status(e.status||400).json({success:false,message:e.message});}
});
app.get('/api/workspace/forms/21',(_req,res)=>res.json({success:true,name:'Test.lqform',folder_id:11,form,output:F.outputSettings(form),output_folder_name:'Outputs',revision:'fixture',can_edit:true}));
app.put('/api/workspace/forms/21',async(req,res)=>{
 try{
  saved=req.body;completed=F.updateAnswers(form,saved.answers);
  if(F.outputSettings(form).format==='pdf'){
   assert.ok(saved.pdf_layout);bytes=await renderFormPdf(completed,saved.pdf_layout);
   res.json({success:true,revision:'fixture',created:{id:22,folder_id:14,name:'Test - 001.pdf',format:'pdf'}});
  }else{form=completed;res.json({success:true,revision:'fixture'});}
 }catch(e){console.error('Export error:',e.message);res.status(e.status||400).json({success:false,message:e.message});}
});
async function geometry(page){
 return page.evaluate(()=>{
  const paper=document.querySelector('#doc-paper'),r=paper.getBoundingClientRect(),zoom=Number(document.querySelector('#zoom-slider').value)/100,px=96/25.4;
  const rect=el=>{const b=el.getBoundingClientRect();return [(b.top-r.top)/zoom/px,b.height/zoom/px];};
  return {pages:document.querySelector('#page-count').textContent,header:rect(document.querySelector('#header-region')),bodyTop:parseFloat(paper.style.getPropertyValue('--mt')),footer:rect(document.querySelector('#footer-region')),bodyBottom:parseFloat(paper.style.getPropertyValue('--mb')),footerGap:297-parseFloat(paper.style.getPropertyValue('--mb'))};
 });
}
function planNear(a,b){
 if(typeof a==='number'){assert.ok(Math.abs(a-b)<=.035,a+' differs from '+b);return;}
 if(a===null||typeof a!=='object'){assert.equal(a,b);return;}
 assert.deepEqual(Object.keys(a),Object.keys(b));for(const k of Object.keys(a))planNear(a[k],b[k]);
}
(async()=>{
 const server=app.listen(0,'127.0.0.1');let browser;
 try{
  await new Promise(resolve=>server.once('listening',resolve));browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(10000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const origin='http://127.0.0.1:'+server.address().port;
  async function open(view){await page.goto(origin+'/'+(view==='designer'?'document.html?id=10':'luqform.html?id=21'));await page.locator('#doc-app[aria-busy=false]').waitFor();await page.evaluate(()=>document.fonts.ready);assert.equal(await page.locator('#doc-error').isHidden(),true,await page.locator('#doc-error').textContent());}
  async function apply(){await page.locator('#field-settings > button:last-child').click();await page.locator('#field-dialog').waitFor({state:'hidden'});}
  async function insert(index,kind,name,configure){
   const cell=page.locator('#body-text td').nth(index);await cell.click();
   await cell.evaluate(el=>{const range=document.createRange();range.selectNodeContents(el);range.collapse(true);getSelection().removeAllRanges();getSelection().addRange(range);});
   await page.locator('[data-tab=fields]').click();await page.locator('[data-smart-insert='+kind+']').click();
   await page.locator('#field-name').fill(name);if(configure)await configure();await apply();await cell.locator('.doc-field').waitFor();
  }
  async function zoom(n){await page.locator('#zoom-slider').evaluate((el,value)=>{el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));},String(n));}
  async function savePdf(){await page.locator('#doc-save').click();await page.waitForFunction(()=>!document.querySelector('#form-output-result').hidden||!document.querySelector('#doc-error').hidden);assert.equal(await page.locator('#doc-error').isHidden(),true,await page.locator('#doc-error').textContent());return PDFDocument.load(bytes);}
  await open('designer');
  const legacyHeader=await geometry(page);assert.ok(Math.abs(legacyHeader.header[0]-2)<.03);
  for(const gap of [0,.1,2,0]){
   await page.locator('#header-gap').fill(String(gap));
   const g=await geometry(page);assert.equal(g.bodyTop,33.5);assert.equal(g.pages,legacyHeader.pages);
   assert.ok(Math.abs(g.bodyTop-g.header[0]-g.header[1]-gap)<.03);
   assert.match(await page.locator('#region-gap-summary').textContent(),new RegExp('H '+gap.toFixed(1).replace('.','\\.')+' mm'));
  }
  await page.locator('#header-position').selectOption('edge');assert.ok(Math.abs((await geometry(page)).header[0]-2)<.03);
  await page.locator('#header-position').selectOption('body');
  const near=await geometry(page);assert.equal(near.bodyBottom,25.4);assert.ok(Math.abs(near.footer[0]-near.footerGap)<.03);
  await page.locator('#footer-position').selectOption('edge');const edge=await geometry(page);assert.ok(edge.footer[0]>near.footer[0]+10);assert.equal(edge.bodyBottom,near.bodyBottom);
  await page.locator('#footer-position').selectOption('body');
  // Adding a second actual line keeps the start of the footer fixed rather
  // than moving it up; available bottom-margin space is already reserved.
  await page.locator('#footer-text').click();await page.keyboard.press('End');await page.keyboard.press('Enter');await page.keyboard.type('Second line');
  assert.ok(Math.abs((await geometry(page)).footer[0]-near.footer[0])<.03);
  await page.locator('#body-text .doc-field').first().click();await page.locator('#field-kind').selectOption('number');await page.locator('#field-min').fill('0');await page.locator('#field-required').check();await apply();
  await insert(1,'formula','Sampling Qty',async()=>{
   await page.locator('#formula-reference').selectOption('f_batch');await page.locator('#formula-insert').click();
   assert.equal(await page.locator('#field-expression').inputValue(),'[Batch Qty]');
   await page.locator('#field-expression').fill('[Batch Qty] * 10 / 100');await page.locator('#field-rounding').selectOption('up');await page.locator('#field-decimals').fill('0');await page.locator('#field-required').check();
  });
  await insert(2,'formula','Total sampling',async()=>{await page.locator('[data-formula-function=SUM]').click();assert.equal(await page.locator('#field-expression').inputValue(),'SUM()');await page.locator('#field-expression').fill('SUM([Sampling Qty], [Sampling Qty])');await page.locator('#field-rounding').selectOption('nearest');await page.locator('#field-decimals').fill('2');});
  await insert(3,'date','Date',async()=>{await page.locator('#field-required').check();});
  await insert(4,'dropdown','Disposition',async()=>{await page.locator('#field-options').fill('Accept\nReject\nPending');await page.locator('#field-required').check();});
  await insert(5,'checkbox','Checked');
  await insert(6,'longtext','Remarks',async()=>{await page.locator('#field-lines').fill('3');});
  await insert(7,'formula','Average sampling',async()=>{
   await page.locator('[data-formula-function=AVERAGE]').click();assert.equal(await page.locator('#field-expression').inputValue(),'AVERAGE()');
   await page.locator('#field-expression').fill('AVERAGE([Sampling Qty], [Total sampling])');await page.locator('#field-rounding').selectOption('nearest');await page.locator('#field-decimals').fill('2');
  });
  await insert(8,'formula','Inspection result',async()=>{
   await page.locator('[data-formula-function=IF]').click();assert.equal(await page.locator('#field-expression').inputValue(),'IF(, , )');
   await page.locator('#field-expression').fill('IF([Average sampling] >= 15, "PASS", "FAIL")');
  });
  // Prevent breaking references and maintain stable IDs when renaming.
  await page.locator('#body-text td').first().locator('.doc-field').click();await page.locator('#delete-field').click();assert.match(await page.locator('#field-error').textContent(),/missing or non-numeric/);
  await page.locator('#field-kind').selectOption('text');await page.locator('#field-settings > button:last-child').click();assert.match(await page.locator('#field-error').textContent(),/missing or non-numeric/);
  await page.locator('#field-kind').selectOption('number');await page.locator('#field-name').fill('Batch quantity');await apply();
  await page.locator('#body-text td').nth(1).locator('.doc-field').click();assert.equal(await page.locator('#field-expression').inputValue(),'[Batch quantity] * 10 / 100');await page.locator('#cancel-field').click();
  await page.locator('#doc-quick-save').click();await page.waitForFunction(()=>document.querySelector('#doc-state').textContent==='Saved');
  assert.equal(d.headerPlacement,'body');assert.equal(d.headerGap,0);
  const fields=F.fields(d),byName=name=>fields.find(f=>f.name===name);
  assert.equal(byName('Batch quantity').id,'f_batch');assert.match(byName('Sampling Qty').expression,/\[f_batch\]/);assert.equal(byName('Sampling Qty').rounding,'up');
  await open('designer');await page.locator('[data-tab=fields]').click();await page.locator('#preview-form').click();
  const preview=page.locator('#preview-page');
  await preview.getByRole('textbox',{name:'Batch quantity',exact:true}).fill('101');
  assert.equal(await preview.getByRole('textbox',{name:'Sampling Qty',exact:true}).inputValue(),'11');
  assert.equal(await preview.getByRole('textbox',{name:'Total sampling',exact:true}).inputValue(),'22.00');
  assert.equal(await preview.getByRole('textbox',{name:'Average sampling',exact:true}).inputValue(),'16.50');
  assert.equal(await preview.getByRole('textbox',{name:'Inspection result',exact:true}).inputValue(),'PASS');
  await preview.getByRole('textbox',{name:'Batch quantity',exact:true}).fill('50');
  assert.equal(await preview.getByRole('textbox',{name:'Inspection result',exact:true}).inputValue(),'FAIL');
  await preview.getByRole('textbox',{name:'Batch quantity',exact:true}).fill('101');
  await preview.locator('input[type=date]').fill('2026-12-31');
  assert.equal(await preview.locator('[data-smart-picker=date] textarea').inputValue(),'31/12/2026');
  await preview.getByRole('combobox',{name:'Disposition'}).selectOption('Accept');
  await preview.getByRole('checkbox',{name:'Checked'}).check();
  await preview.getByRole('textbox',{name:'Remarks',exact:true}).fill('Line one\nLine two');
  await page.locator('#close-preview').click();
  form=F.snapshot(d,pdfOutput);await open('viewer');
  assert.equal(await page.getByRole('textbox',{name:'Sampling Qty',exact:true}).isEditable(),false);
  await page.getByRole('textbox',{name:'Batch quantity',exact:true}).fill('101');
  assert.equal(await page.getByRole('textbox',{name:'Sampling Qty',exact:true}).inputValue(),'11');
  assert.equal(await page.getByRole('textbox',{name:'Total sampling',exact:true}).inputValue(),'22.00');
  assert.equal(await page.getByRole('textbox',{name:'Average sampling',exact:true}).inputValue(),'16.50');
  assert.equal(await page.getByRole('textbox',{name:'Inspection result',exact:true}).inputValue(),'PASS');
  await page.locator('input[type=date]').fill('2026-12-31');await page.getByRole('combobox',{name:'Disposition'}).selectOption('Accept');await page.getByRole('checkbox',{name:'Checked'}).check();
  await page.getByRole('textbox',{name:'Remarks',exact:true}).fill('Line one\nLine two');
  assert.equal(await page.locator('[data-smart-picker=checkbox] textarea').inputValue(),'☑');
  if(process.env.LAYOUT_ARTIFACT_DIR)await page.screenshot({path:path.join(process.env.LAYOUT_ARTIFACT_DIR,'smart-viewer.png')});
  const pdf=await savePdf();assert.equal(pdf.getPageCount(),1);assert.equal(completed.answers[byName('Sampling Qty').id],'11');assert.equal(completed.answers[byName('Total sampling').id],'22.00');
  assert.equal(completed.answers[byName('Date').id],'2026-12-31');assert.equal(completed.answers[byName('Disposition').id],'Accept');assert.equal(completed.answers[byName('Checked').id],'true');
  assert.equal(completed.answers[byName('Average sampling').id],'16.50');assert.equal(completed.answers[byName('Inspection result').id],'PASS');
  assert.ok(Math.abs(saved.pdf_layout.regions.header.bounds[1]-saved.pdf_layout.regions.body.bounds[0])<.035);
  assert.ok(Math.abs(saved.pdf_layout.regions.footer.bounds[0]-saved.pdf_layout.regions.body.bounds[1])<.035);
  if(process.env.LAYOUT_ARTIFACT_DIR)fs.writeFileSync(path.join(process.env.LAYOUT_ARTIFACT_DIR,'smart-fields.pdf'),bytes);
  // User's nearly-full inspection layout: changing field types and adding a
  // calculation must not alter the page count or PDF at any viewer zoom.
  d=fixture(41);const info=d.body[1];
  info.rows[2][1][0].kind='number';info.rows[2][1][0].min=0;
  info.rows[2][3]=[field('sampling','Sampling quantity',{kind:'formula',expression:'[f_batch]*10%',rounding:'up',decimals:0})];
  info.rows[0][5]=[field('date','Date',{kind:'date'})];d.footerGap=0;d.headerGap=0;d.headerPlacement='body';
  form=F.updateAnswers(F.snapshot(d,pdfOutput),{...answers,f_batch:'101',f_date:'2026-12-31'});await open('viewer');
  assert.equal(await page.locator('#page-count').textContent(),'Page 1 of 1');assert.equal(await page.getByRole('textbox',{name:'Sampling quantity'}).inputValue(),'11');
  assert.equal((await savePdf()).getPageCount(),1);const plan=structuredClone(saved.pdf_layout);
  for(const n of [25,137,200]){await zoom(n);assert.equal((await savePdf()).getPageCount(),1);planNear(plan,saved.pdf_layout);}
  await page.getByRole('textbox',{name:'Remarks:',exact:true}).fill(Array(10).fill('Inspection note requiring another line.').join('\n'));
  assert.equal(await page.locator('#page-count').textContent(),'Pages: 2');
  const repeat=await page.evaluate(()=>{
   const header=document.querySelector('#header-region'),clone=document.querySelector('[data-page-repeat] .doc-editor')?.parentElement;
   return {first:parseFloat(header.style.top)*96/25.4,second:parseFloat(clone.style.top)-(297*96/25.4+24)};
  });
  assert.ok(Math.abs(repeat.first-repeat.second)<.04);assert.equal((await savePdf()).getPageCount(),2);
  // Existing editable .lqform can save recalculated values and reopen.
  form=F.updateAnswers(F.snapshot(d,{format:'lqform',mode:'update',folder_id:null}),{...answers,f_batch:'101',f_date:'2026-12-31'});await open('viewer');
  await page.getByRole('textbox',{name:'Batch Qty:',exact:true}).fill('201');assert.equal(await page.getByRole('textbox',{name:'Sampling quantity'}).inputValue(),'21');
  await page.locator('#doc-save').click();await page.waitForFunction(()=>document.querySelector('#doc-state').textContent==='Answers saved');
  await open('viewer');assert.equal(await page.getByRole('textbox',{name:'Sampling quantity'}).inputValue(),'21');assert.equal(await page.locator('#doc-save').isDisabled(),true);
  assert.deepEqual(errors,[]);
  console.log('Smart Fields browser passed: exact header gaps, preserved footer, all field controls, stable references, IF/SUM/AVERAGE and live chained calculation, formatted date, checkbox, Viewer-authoritative PDFs at 25–200%, real overflow and editable form persistence.');
 }finally{if(browser)await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
