// Dense inspection-style fixture based on the reported A4 layout. No customer
// files, live database, network or Stripe calls are used.
const R=require('../public/js/document_rich');
const {blankDocument}=require('../utils/document');
const {picture}=require('./document_image_fixture.cjs');
const p=(text,opts={})=>({type:'paragraph',align:opts.align||'left',runs:[{text,...(opts.bold?{bold:true}:{}),...(opts.italic?{italic:true}:{}),...(opts.size?{size:opts.size}:{})}]});
const f=(id,name)=>({type:'field',id:'f_'+id,name,placeholder:name,required:false});
function fixture(remarksHeight=40){
 const d=R.convert(blankDocument());d.version=4;
 d.margins={top:33.5,bottom:25.4,left:15,right:15};
 d.headerMode='fixed';d.headerHeight=29;d.footerMode='auto';d.footerHeight=21.4;
 const header=R.makeTable(1,2);header.columnWidths=[2600,7400];header.rowHeights=[13.5];header.rows[0][0]=[{...picture(100,30),widthMm:36}];header.rows[0][1]=[p('ENGINEERING COMPANY SDN BHD',{bold:true,align:'center',size:14})];
 d.header=[R.blank(),p('Rev. 02 Sheet 8 of 10',{align:'right'}),header];
 d.footer=[p('This document is the property of Engineering Company Sdn. Bhd. and contains confidential information. Any distribution, reproduction, or disclosure without written permission is strictly prohibited.',{italic:true,align:'justify'})];
 let info=R.makeTable(3,6);info.columnWidths=[1400,1600,1750,1750,1050,2450];
 ['Part No.:','Supplier:','Batch Qty:'].forEach((label,i)=>{info.rows[i][0]=[p(label,{bold:true})];info.rows[i][1]=[f(['part','supplier','batch'][i],label)];info.rows[i][4]=[p(['Date:','DO No.:','PO No.:'][i],{bold:true})];});
 info.rows[2][2]=[p('Sampling Qty:',{bold:true})];
 for(const row of [0,1])info=R.mergeCells(info,{row,col:1,rowSpan:1,colSpan:3});
 const sketch=R.makeTable(1,1);sketch.rows[0][0]=[p('Sketch:\n  APPEARANCE\n  A-NO SHARP EDGES\n  B-NO RUST\n\n  FUNCTION\n  C-OPERATION\n\n  D-DIMENSIONAL')];
 let sample=R.makeTable(8,13);sample.columnWidths=R.equalWidths(13);
 sample.rows[0][0]=[p('Check\nPoint')];sample.rows[0][1]=[p('Spec')];sample.rows[0][2]=[p('Sample',{align:'center'})];
 sample=R.mergeCells(sample,{row:0,col:0,rowSpan:2,colSpan:1});sample=R.mergeCells(sample,{row:0,col:1,rowSpan:2,colSpan:1});sample=R.mergeCells(sample,{row:0,col:2,rowSpan:1,colSpan:11});
 const remarks=R.makeTable(2,1);remarks.rowHeights=[null,remarksHeight];remarks.rows[0][0]=[p('Remarks:')];remarks.rows[1][0]=[f('remarks','Remarks:')];
 let end=R.makeTable(3,3);end.columnWidths=[2500,2500,5000];end.rows[0]=[[p('Check by:')],[p('Confirm by:')],[p('Disposition')]];end.rows[1][2]=[p('☐ Accept')];end.rows[2][2]=[p('☐ Reject MDR No:')];
 end=R.mergeCells(end,{row:1,col:0,rowSpan:2,colSpan:1});end=R.mergeCells(end,{row:1,col:1,rowSpan:2,colSpan:1});
 const tail=R.makeTable(1,1);tail.rows[0][0]=[p('Form No.: QA-F-06-01',{align:'right'})];
 d.body=[p('INCOMING INSPECTION REPORT',{align:'center',size:14}),info,sketch,sample,remarks,end,tail];
 return d;
}
const answers={f_part:'Test 1',f_supplier:'Test 2',f_batch:'10',f_remarks:'All samples in good condition.'};
module.exports={fixture,answers};
