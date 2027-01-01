'use strict';
// The geometry is an untrusted preview hint. Only the stored, validated
// document and validated answers supply PDF content. No client HTML, PDF,
// image bytes or text are accepted through this object.
const R=require('../public/js/document_rich');
const PT=72/25.4,EPS=1,MAX_BYTES=360000,MAX_PAGES=30;
const fail=()=>{throw Object.assign(Error('The PDF preview layout is invalid or out of date. Reload the form and try again.'),{status:400});};
const finite=n=>typeof n==='number'&&Number.isFinite(n);
const near=(a,b)=>Math.abs(a-b)<=EPS;
function validatePdfLayout(form,plan,w,h){
 if(!plan||plan.version!==1||!Number.isInteger(plan.pageCount)||plan.pageCount<1||plan.pageCount>MAX_PAGES||!plan.regions||Buffer.byteLength(JSON.stringify(plan))>MAX_BYTES)fail();
 const d=form.document,regions={},usedPages=new Set(),left=d.margins.left*PT,right=w-d.margins.right*PT;
 if(!['header','body','footer'].every(k=>Object.hasOwn(plan.regions,k)))fail();
 const bounds={};
 for(const key of R.KEYS){
  const enabled=key==='body'||d[key+'Enabled'],input=plan.regions[key];
  if(!enabled){if(input!==null)fail();bounds[key]=null;continue;}
  const b=input?.bounds;
  if(!Array.isArray(b)||b.length!==2||!b.every(finite)||b[0]<-EPS||b[1]>h+EPS||b[1]<b[0])fail();
  bounds[key]=b;
 }
 const body=bounds.body,{top,bottom}=R.regionMargins(d);
 const headerGap=(d.headerGap??R.DEFAULT_REGION_GAP)*PT,footerGap=(d.footerGap??R.DEFAULT_REGION_GAP)*PT,edge=R.REGION_EDGE*PT;
 if(body[0]<top*PT-EPS||body[1]>h-bottom*PT+EPS||body[1]-body[0]<20*PT-EPS)fail();
 if(bounds.header){
  if(bounds.header[0]<edge-EPS||bounds.header[1]>body[0]-headerGap+EPS)fail();
  if(R.headerPosition(d)==='body'){if(!near(bounds.header[1],body[0]-headerGap))fail();}
  else if(!near(bounds.header[0],edge))fail();
 }
 if(bounds.footer&&(!near(bounds.footer[1],h-edge)||bounds.footer[0]<body[1]+footerGap-EPS))fail();
 if(d.regionSpacing==='compact'){
  if(bounds.header&&!near(body[0],bounds.header[1]+headerGap))fail();
  if(bounds.footer&&!near(body[1],bounds.footer[0]-footerGap))fail();
 }
 function box(raw,key,container){
  if(!Array.isArray(raw)||raw.length!==5||!raw.every(finite))fail();
  const [page,x,y,width,height]=raw;
  if(!Number.isInteger(page)||page<0||page>=plan.pageCount||(key!=='body'&&page!==0)||width<0||height<0||x<left-EPS||x+width>right+EPS||y<bounds[key][0]-EPS||y+height>bounds[key][1]+EPS)fail();
  const r={page,x,y,width,height,right:x+width,bottom:y+height};
  if(container&&(r.page!==container.page||r.x<container.x-EPS||r.right>container.right+EPS||r.y<container.y-EPS||r.bottom>container.bottom+EPS))fail();
  if(key==='body')usedPages.add(page);
  return r;
 }
 function ordered(){
  let page=-1,lastY=-Infinity,active=[];
  return r=>{
   if(r.page<page||(r.page===page&&r.y<lastY-EPS))fail();
   if(r.page!==page){page=r.page;active=[];lastY=-Infinity;}
   active=active.filter(a=>a.bottom>r.y+EPS);
   if(active.some(a=>Math.min(a.right,r.right)-Math.max(a.x,r.x)>EPS&&Math.min(a.bottom,r.bottom)-Math.max(a.y,r.y)>EPS))fail();
   active.push(r);lastY=Math.max(lastY,r.y);
  };
 }
 function walk(model,data,key,container,ops){
  if(!Array.isArray(data)||data.length!==model.length)fail();
  const order=ordered();
  for(let i=0;i<model.length;i++){
   const block=model[i],raw=data[i];
   if(block.type!=='table'){
    const r=box(raw,key,container);order(r);
    if(block.type==='field'&&(block.kind==='signature'||block.kind==='image'&&block.align)){
     const L=R.LAYOUT,available=container?container.width-2*(L.cellPaddingPx+L.cellBorderPx/2)*L.ptPerPx:right-left-2*L.insetPx*L.ptPerPx;
     const expected=Math.min(available,block.widthMm*PT);
     if(Math.abs(r.width-expected)>2||r.height<block.heightMm*PT-EPS)fail();
     if(block.align){
      const start=container?container.x+(L.cellPaddingPx+L.cellBorderPx/2)*L.ptPerPx:left+L.insetPx*L.ptPerPx;
      const x=start+R.Smart.alignmentOffset(block,available,expected);
      if(Math.abs(r.x-x)>2)fail();
     }
    }
    ops.push({block,rect:r});continue;
   }
   if(container||!raw||!Array.isArray(raw.rows)||!Array.isArray(raw.cells))fail();
   const map=R.tableGrid(block);
   if(raw.rows.length!==map.rows||raw.cells.length!==map.anchors.length)fail();
   const rowRects=raw.rows.map(r=>box(r,key,null));
   rowRects.forEach((r,j)=>{
    if(!r.width||!r.height||!near(r.x,rowRects[0].x)||!near(r.width,rowRects[0].width))fail();
    if(j&&r.page===rowRects[j-1].page&&!near(r.y,rowRects[j-1].bottom))fail();
    order(r);
   });
   const edges=[];
   function edge(n,value){if(edges[n]!==undefined&&!near(edges[n],value))fail();edges[n]=value;}
   edge(0,rowRects[0].x);edge(map.cols,rowRects[0].right);
   for(let j=0;j<map.anchors.length;j++){
    const a=map.anchors[j],hint=raw.cells[j];
    if(!Array.isArray(hint)||hint.length!==2)fail();
    const r=box(hint[0],key,null),first=rowRects[a.row],last=rowRects[a.row+a.rowSpan-1];
    if(r.page!==first.page||last.page!==first.page||!near(r.y,first.y)||!near(r.bottom,last.bottom)||r.x<first.x-EPS||r.right>first.right+EPS)fail();
    edge(a.col,r.x);edge(a.col+a.colSpan,r.right);
    ops.push({cell:true,rect:r,hidden:a.hidden||0});
    walk(block.rows[a.row][a.col],hint[1],key,r,ops);
   }
   let edgeBefore=-Infinity;
   for(const e of edges)if(e!==undefined){if(e<edgeBefore-EPS)fail();edgeBefore=e;}
  }
 }
 for(const key of R.KEYS){
  regions[key]=[];
  if(bounds[key])walk(d[key],plan.regions[key].blocks,key,null,regions[key]);
 }
 // No synthetic blank pages, skipped page indexes, or omitted body content.
 if(usedPages.size===0)usedPages.add(0);
 if(usedPages.size!==plan.pageCount||Array.from({length:plan.pageCount},(_,i)=>i).some(i=>!usedPages.has(i)))fail();
 return {pageCount:plan.pageCount,regions};
}
module.exports={validatePdfLayout,MAX_BYTES};
