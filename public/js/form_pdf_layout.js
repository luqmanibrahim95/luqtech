/* Measure the locked Viewer, not the editable Designer. Only physical
 * geometry is sent; text, pictures and answers remain server-authoritative. */
'use strict';
(()=>{
 const R=window.LuqtechDocumentRich,P=window.LuqtechPages;
 const PT=72/25.4,pxToPt=R.LAYOUT.ptPerPx;
 const round=n=>Math.round(n*100)/100;
 function capture(paper,d,fit,count,heightMm,zoom=1){
  const origin=paper.getBoundingClientRect(),step=heightMm*R.LAYOUT.pxPerMm+P.GAP;
  function rect(element,key){
   const b=element.getBoundingClientRect(),top=(b.top-origin.top)/zoom;
   const page=key==='body'?Math.max(0,Math.floor((top+.25)/step)):0;
   return [page,round((b.left-origin.left)/zoom*pxToPt),round((top-page*step)*pxToPt),round(b.width/zoom*pxToPt),round(b.height/zoom*pxToPt)];
  }
  function blocks(model,container,key){
   const elements=Array.from(container.children).filter(el=>!el.hasAttribute('data-page-gap'));
   if(!model.length)return [];
   if(elements.length!==model.length)throw Error('The form preview is not ready. Reload the form and try again.');
   return model.map((block,i)=>{
    const el=elements[i];
    if(block.type!=='table')return rect(block.type==='field'?(el.querySelector('[data-pdf-field-text]')||el):el,key);
    if(el.tagName!=='TABLE')throw Error('The form table preview is not ready.');
    const source=R.tableGrid(block),dom=R.domTableGrid(el);
    if(source.rows!==dom.rows||source.cols!==dom.cols||source.anchors.length!==dom.anchors.length)throw Error('The form table preview has changed.');
    // The ordered anchors include actual rowspan/colspan cell rectangles.
    // Page gap rows are excluded by domTableGrid/logicalRows.
    const rows=R.logicalRows(el).map(row=>rect(row,key));
    const cells=source.anchors.map((a,j)=>{
     const b=dom.anchors[j];
     if(a.row!==b.row||a.col!==b.col||a.rowSpan!==b.rowSpan||a.colSpan!==b.colSpan)throw Error('The form cell preview has changed.');
     return [rect(b.cell,key),blocks(block.rows[a.row][a.col],b.cell,key)];
    });
    return {rows,cells};
   });
  }
  const regions={};
  for(const key of R.KEYS){
   if(key!=='body'&&!d[key+'Enabled']){regions[key]=null;continue;}
   const element=paper.querySelector('#'+key+'-region');
   const bounds=key==='body'?[round(fit.bodyTop*PT),round((heightMm-fit.bodyBottom)*PT)]:(()=>{const b=rect(element,key);return [b[2],round(b[2]+b[4])];})();
   regions[key]={bounds,blocks:blocks(d[key],element.firstElementChild,key)};
  }
  return {version:1,pageCount:count,regions};
 }
 window.LuqtechFormPdfLayout={capture};
})();
