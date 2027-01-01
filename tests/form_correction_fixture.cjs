'use strict';
const R=require('../public/js/document_rich'),{design,field}=require('./form_signer_fixture.cjs'),{picture}=require('./document_image_fixture.cjs');
function correctionDesign(){
 const doc=design(true);
 doc.body[1].rowHeights=[100,100];
 doc.body[1].rows[0][1].find(b=>b.id==='f_disposition').required=false;
 const extra=[
  [field('sketch','Sketch',{kind:'image',widthMm:55,heightMm:35,align:'center'}),field('remarks','Remarks',{kind:'longtext',lines:3,align:'justify'})],
  [field('date','Inspection date',{kind:'date'}),field('dropdown','Category',{kind:'dropdown',options:['Routine','Special']})],
  [field('tick','Visual inspection',{kind:'checkbox',showLabel:true}),field('unchecked','Optional check',{kind:'checkbox',showLabel:true,required:false})],
  [field('total','Sampling quantity',{kind:'formula',expression:'[f_qty]*10%',rounding:'none',decimals:0})],
  [field('signer','Checker name',{kind:'user',signatureId:'f_checked',property:'name'})],
  ...Array.from({length:4},(_,i)=>[field('page_'+(i+7),'Page '+(i+7)+' entry',{kind:'longtext',lines:2})])
 ];
 for(let i=0;i<extra.length;i++){
  const table=R.makeTable(1,1);table.rowHeights=[200];
  table.rows[0][0]=[{type:'paragraph',align:'left',runs:[{text:'Inspection section '+(i+2)}]},...extra[i]];
  doc.body.push(table);
 }
 return doc;
}
function originalAnswers(){
 const img=picture(220,220);
 return {f_qty:'30',f_disposition:'',f_sketch:{mime:img.mime,data:img.data},f_remarks:'First inspection\nKeep this note',f_date:'2027-01-01',f_dropdown:'Routine',f_tick:'true',f_unchecked:'',
  ...Object.fromEntries(Array.from({length:4},(_,i)=>['f_page_'+(i+7),'Original content on page '+(i+7)]))};
}
const route=id=>'/workspace/forms/'+id;
async function publish(f,name='Inspection',mode='copy'){
 const r=await f.req('/workspace/forms/publish','POST',{source_id:10,folder_id:11,name,revision:2,output:{format:'lqform',mode,folder_id:mode==='copy'?14:null}},1,'full','application/json');
 if(r.status!==200)throw Error(r.data.message);return r.data.id;
}
async function submit(f,gen,answers=originalAnswers()){
 const {data}=await f.req(route(gen));
 const r=await f.req(route(gen)+'/sign','POST',{revision:data.revision,field_id:'f_checked',answers});
 if(r.status!==200)throw Error(r.data.message);return r.data.created?.id??gen;
}
module.exports={correctionDesign,originalAnswers,route,publish,submit};
