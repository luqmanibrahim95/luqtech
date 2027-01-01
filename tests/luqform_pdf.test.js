'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {PDFDocument,PDFName,PDFDict}=require('pdf-lib');
const sharp=require('sharp');
const R=require('../public/js/document_rich'),F=require('../utils/luqform');
const {renderFormPdf}=require('../utils/luqform_pdf');
const {blankDocument}=require('../utils/document');
const {picture}=require('./document_image_fixture.cjs');
const field={type:'field',id:'f_report',name:'Report',placeholder:'',required:true};
function makeDocument(){
 const d=R.convert(blankDocument());d.version=4;d.body=[field];return d;
}
test('PDF renderer handles A4/landscape, header/footer, rich text, PNG/JPEG/WebP and image sizes',async()=>{
 const d=makeDocument(),source=picture(),bytes=Buffer.from(source.data,'base64');
 const jpeg={...source,mime:'image/jpeg',data:(await sharp(bytes).jpeg().toBuffer()).toString('base64'),widthMm:30};
 const webp={...source,mime:'image/webp',data:(await sharp(bytes).webp().toBuffer()).toString('base64'),widthMm:30};
 d.orientation='landscape';d.margins.top=45;d.margins.bottom=25.4;
 d.header=[{type:'paragraph',align:'center',runs:[{text:'Engineering Ω',font:'Cambria',size:14,bold:true,underline:true}]}, {...source,widthMm:30}];
 d.footer=[{type:'paragraph',align:'right',runs:[{text:'Rev 00',font:'Arial',size:10,italic:true}]}];
 const table=R.makeTable(1,3);table.rows[0]=[[jpeg],[webp],[field]];
 d.body=[table];
 const form=F.updateAnswers(F.snapshot(d),{f_report:'Test report, readable text'});
 const before=JSON.stringify(form),pdf=await PDFDocument.load(await renderFormPdf(form));
 assert.equal(JSON.stringify(form),before);assert.equal(pdf.getPageCount(),1);
 const page=pdf.getPage(0);assert.ok(Math.abs(page.getWidth()-841.89)<.01);
 const images=page.node.Resources().lookup(PDFName.of('XObject'),PDFDict);
 assert.equal(images.keys().length,3);
 assert.ok(page.node.Resources().lookup(PDFName.of('Font'),PDFDict).keys().length>=2);
});
test('PDF grows fixed header when content fits and paginates long body answers and refuses oversized headers or unsupported glyphs',async()=>{
 const d=makeDocument();
 const overflow=F.updateAnswers(F.snapshot(d),{f_report:('Long report line\n').repeat(100)});
 assert.ok((await PDFDocument.load(await renderFormPdf(overflow))).getPageCount()>1);
 d.headerMode='fixed';d.headerHeight=5;
 d.header=[{type:'paragraph',align:'left',runs:[{text:'A large header',size:48}]}];
 assert.equal((await PDFDocument.load(await renderFormPdf(F.updateAnswers(F.snapshot(d),{f_report:'ok'})))).getPageCount(),1);
 d.header=[{type:'paragraph',align:'left',runs:[{text:('Large header\n').repeat(30),size:48}]}];
 await assert.rejects(renderFormPdf(F.updateAnswers(F.snapshot(d),{f_report:'ok'})),e=>e.status===400);
 await assert.rejects(renderFormPdf(F.updateAnswers(F.snapshot(makeDocument()),{f_report:'\u{10FFFF}'})),e=>e.status===400);
});

test('PDF export preserves sized tables and embeds emoji without changing answers',async()=>{
 const d=makeDocument(),t=R.makeTable(2,2);
 t.columnWidths=[3000,7000];t.rowHeights=[24,15.5];
 t.rows[0][0]=[{type:'paragraph',align:'left',runs:[{text:'Title:'}]}];t.rows[0][1]=[field];d.body=[t];
 const value='Bobot Tomey 😍 😚 🥰 🇲🇾 👩‍🔧 👍🏽 ❤️';
 const form=F.updateAnswers(F.snapshot(d),{f_report:value}),before=JSON.stringify(form);
 const pdf=await PDFDocument.load(await renderFormPdf(form));
 assert.equal(JSON.stringify(form),before);
 assert.deepEqual(form.document.body[0].columnWidths,[3000,7000]);
 assert.deepEqual(form.document.body[0].rowHeights,[24,15.5]);
 assert.equal(pdf.getPage(0).node.Resources().lookup(PDFName.of('XObject'),PDFDict).keys().length,7);
 // Exact PDF geometry: rectangle height/width operands from uncompressed page content.
 const z=require('node:zlib'),contents=pdf.getPage(0).node.Contents();
 const stream=pdf.context.lookup(contents.get(0));
 const operators=z.inflateSync(stream.getContents()).toString();
 assert.ok(operators.includes(String(24*72/25.4))||operators.includes(String(24*(72/25.4))));
 const pt=72/25.4,firstWidth=(210*pt-(d.margins.left+d.margins.right)*pt-6)*.3;
 assert.ok(operators.includes(String(firstWidth))||operators.includes(String(firstWidth).slice(0,11)));
 assert.equal(pdf.getPageCount(),1);
});

test('Screenshot-like fixed 29 mm header, merged logo table and coloured emoji generate a single page without cropping',async()=>{
 const d=makeDocument();d.margins={top:33.5,bottom:25.4,left:15,right:15};d.headerMode='fixed';d.headerHeight=29;
 const logo=R.makeTable(1,3);logo.columnWidths=[2400,3800,3800];logo.rowHeights=[13.8];
 logo.rows[0][0]=[{...picture(),widthMm:38}];logo.rows[0][1]=[{type:'paragraph',align:'center',runs:[{text:'ANZECO POWER RANGE SDN BHD',bold:true,size:14}]}];
 d.header=[R.blank(),{type:'paragraph',align:'right',runs:[{text:'Rev. 02 Sheet 8 of 10'}]},R.mergeCells(logo,{row:0,col:1,rowSpan:1,colSpan:2})];
 const t=R.makeTable(3,6);t.columnWidths=[1400,3300,1700,1600,1000,1000];t.rowHeights=[10,16,16];
 t.rows[0][0]=[{type:'paragraph',align:'left',runs:[{text:'Part No.:'}]}];t.rows[0][1]=[field];
 t.rows[1][0]=[{type:'paragraph',align:'left',runs:[{text:'Supplier:'}]}];
 d.body=[{type:'paragraph',align:'center',runs:[{text:'INCOMING INSPECTION REPORT'}]},R.mergeCells(t,{row:1,col:1,rowSpan:2,colSpan:2})];
 const f=F.updateAnswers(F.snapshot(d),{f_report:'Luqtech-01 😍'}),before=JSON.stringify(f);
 const pdf=await PDFDocument.load(await renderFormPdf(f));
 assert.equal(pdf.getPageCount(),1);assert.equal(JSON.stringify(f),before);
 assert.equal(pdf.getPage(0).node.Resources().lookup(PDFName.of('XObject'),PDFDict).keys().length,2);
});

test('Multipage PDF prints repeated regions and all row groups without changing the source table',async()=>{
 const d=makeDocument();const t=R.makeTable(10,3);t.columnWidths=[3000,3000,4000];t.rowHeights=Array(10).fill(45);
 t.rows[0][0]=[field];t.rows[4][1]=[{type:'paragraph',align:'left',runs:[{text:'Merged row group'}]}];t.rows[9][2]=[{type:'paragraph',align:'left',runs:[{text:'Last row'}]}];
 d.body=[R.mergeCells(t,{row:4,col:1,rowSpan:2,colSpan:1})];d.header=[picture(64,64)];d.footer=[{type:'paragraph',align:'left',runs:[{text:'Repeated footer'}]}];
 const form=F.updateAnswers(F.snapshot(d),{f_report:'Multi-page'}),before=JSON.stringify(form);
 const pdf=await PDFDocument.load(await renderFormPdf(form));assert.ok(pdf.getPageCount()>1);assert.equal(JSON.stringify(form),before);
 for(const page of pdf.getPages())assert.ok(page.node.Resources().lookup(PDFName.of('XObject'),PDFDict).keys().length>=1);
 // A single unsplittable merged group larger than the page must fail safely.
 const big=R.makeTable(2,1);big.rowHeights=[180,180];big.rows[0][0]=[field];d.body=[R.mergeCells(big,{row:0,col:0,rowSpan:2,colSpan:1})];
 await assert.rejects(renderFormPdf(F.updateAnswers(F.snapshot(d),{f_report:'Too tall'})),/taller than one PDF page/);
});

test('Dense inspection A4 at the page boundary retains the form number and checkbox symbols on one page',async()=>{
 const {fixture,answers}=require('./document_layout_fixture.cjs');
 const d=fixture(41),form=F.updateAnswers(F.snapshot(d),answers),before=JSON.stringify(form);
 const pdf=await PDFDocument.load(await renderFormPdf(form));
 assert.equal(pdf.getPageCount(),1);
 assert.equal(JSON.stringify(form),before);
 const fontDict=pdf.getPage(0).node.Resources().lookup(PDFName.of('Font'),PDFDict);
 assert.ok(fontDict.keys().length>=3,'The serif variants and Unicode symbol font must be embedded');
 // Genuine overflow is still paginated rather than shrunk or clipped.
 assert.equal((await PDFDocument.load(await renderFormPdf(F.updateAnswers(F.snapshot(fixture(43)),answers)))).getPageCount(),2);
});

test('PDF renders copied Unicode checkbox and check/cross symbols as text',async()=>{
 const form=F.updateAnswers(F.snapshot(makeDocument()),{f_report:'☐ ☑ ☒ ✓ ✗'});
 const bytes=await renderFormPdf(form),pdf=await PDFDocument.load(bytes);
 assert.equal(pdf.getPageCount(),1);
 assert.ok(pdf.getPage(0).node.Resources().lookup(PDFName.of('Font'),PDFDict).keys().length>=1);
});
