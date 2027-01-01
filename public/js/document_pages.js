/* View-only pagination. Page spacers and repeated regions are never persisted.
 * The single live body editor retains its original DOM and table model. */
'use strict';
(()=>{
 const R=window.LuqtechDocumentRich,pxPerMm=R.LAYOUT.pxPerMm,GAP=24,MAX_PAGES=30;
 function clear(paper,body){
  for(const el of paper.querySelectorAll('[data-page-repeat],[data-page-sheet],[data-page-gap]'))el.remove();
  paper.classList.remove('paged-document');const footer=paper.querySelector('#footer-region,.preview-footer-region');if(footer)footer.style.top='';
  body.style.height='';body.style.bottom='';body.style.overflow='';
  const editor=body.firstElementChild;if(editor)editor.style.minHeight='';
 }
 // Measure the same content box before resolving automatic/fixed regions.
 function regionWanted(region,editor,mode,fixed,zoom=1){
  region.style.height='auto';region.style.overflow='visible';
  const content=Math.max(R.LAYOUT.minRegionPx,editor.getBoundingClientRect().height/zoom+2)/pxPerMm;
  // Fixed is a minimum, matching the existing safe PDF behaviour.
  return mode==='fixed'?Math.max(fixed,content):content;
 }
 function textField(field,value=''){
  const input=document.createElement('textarea');
  input.className='doc-text-answer';input.rows=1;input.maxLength=2000;input.required=field.required;
  input.placeholder=field.placeholder||field.name;input.setAttribute('aria-label',field.name);
  input.style.textAlign=R.Smart.align(field);input.value=value;return input;
 }
 function resizeFields(root){
  for(const input of root.querySelectorAll('.doc-text-answer')){
   if(input.closest('[data-page-repeat]')||!input.getClientRects().length)continue;
   const min=Number(input.dataset.minLines)||1;
   input.style.height=(1.35*min)+'em';
   if(!input.value)continue; // A placeholder is not document content.
   const line=parseFloat(getComputedStyle(input).lineHeight);
   if(line>0)input.style.height=Math.max(min,Math.round(input.scrollHeight/line))*line+'px';
  }
 }
 function paginate({paper,body,header,footer,height,top,bottom,zoom=1}){
  clear(paper,body);
  const H=height*pxPerMm,T=top*pxPerMm,B=bottom*pxPerMm,capacity=H-T-B,step=H+GAP;
  const editor=body.firstElementChild;
  paper.style.height=H+'px';
  body.style.bottom='auto';body.style.height='auto';body.style.overflow='visible';
  editor.style.minHeight=Math.max(0,capacity-2)+'px';
  const origin=paper.getBoundingClientRect().top,units=[];
  function measure(node){
   if(node.nodeType===1)return node.getBoundingClientRect();
   const range=document.createRange();range.selectNodeContents(node);return range.getBoundingClientRect();
  }
  function walk(container){
   for(const node of Array.from(container.childNodes)){
    if(node.nodeType===3){if(node.textContent.trim())units.push({node,last:node});continue;}
    if(node.nodeType!==1)continue;
    if(node.tagName==='TABLE'){
     const map=R.domTableGrid(node),rows=R.logicalRows(node);
     for(let start=0;start<rows.length;){
      let end=start+1;
      for(let i=start;i<end;i++)for(const a of map.anchors)if(a.row===i)end=Math.max(end,a.row+a.rowSpan);
      units.push({node:rows[start],last:rows[end-1],cols:map.cols,table:true});start=end;
     }
    }else if(node.querySelector('table'))walk(node);
    else units.push({node,last:node});
   }
  }
  walk(editor);
  let page=0,warning='';
  for(const u of units){
   let start=(measure(u.node).top-origin)/zoom,end=(measure(u.last).bottom-origin)/zoom;
   if(end-start>capacity-4){warning='A paragraph, picture or merged row is taller than one page. Resize it or divide its content before PDF export.';break;}
   if(end>page*step+H-B-4){
    if(++page>=MAX_PAGES){warning='Document exceeds the 30-page preview limit.';break;}
    const distance=page*step+T+3-start,spacer=document.createElement(u.table?'tr':'div');
    spacer.dataset.pageGap='true';spacer.contentEditable='false';spacer.setAttribute('aria-hidden','true');
    spacer.style.height=Math.max(0,distance)+'px';
    if(u.table){const td=document.createElement('td');td.colSpan=u.cols;spacer.append(td);}
    u.node.parentNode.insertBefore(spacer,u.node);
    const movedEnd=(measure(u.last).bottom-origin)/zoom;
    if(movedEnd>page*step+H-B+.5){warning='Content cannot fit safely within a page. Resize the affected cell or picture.';break;}
   }
  }
  if(warning){
   clear(paper,body);body.style.bottom='auto';body.style.height='auto';body.style.overflow='visible';
   const full=Math.max(H,T+editor.offsetHeight+B+8);
   paper.style.height=full+'px';paper.style.setProperty('--page-first-height',full+'px');
   return {count:1,totalHeight:full,warning};
  }
  const count=page+1,totalHeight=count*H+page*GAP;
  paper.style.height=totalHeight+'px';
  paper.style.setProperty('--page-first-height',H+'px');
  if(count>1){
   const headerTop=header.hidden?0:(header.getBoundingClientRect().top-paper.getBoundingClientRect().top)/zoom;
   paper.style.setProperty('--footer-height',footer.offsetHeight+'px');paper.classList.add('paged-document');footer.style.top=(H-2*pxPerMm-footer.offsetHeight)+'px';
   for(let n=0;n<count;n++){
    const sheet=document.createElement('div');sheet.dataset.pageSheet='true';sheet.style.top=n*step+'px';sheet.style.height=H+'px';paper.prepend(sheet);
    if(n)for(const [source,isFooter] of [[header,false],[footer,true]]){
     if(source.hidden)continue;
     const clone=source.cloneNode(true);clone.dataset.pageRepeat='true';clone.removeAttribute('id');clone.setAttribute('aria-hidden','true');clone.inert=true;
     for(const el of clone.querySelectorAll('[id]'))el.removeAttribute('id');
     for(const el of clone.querySelectorAll('[contenteditable]'))el.contentEditable='false';
     for(const el of clone.querySelectorAll('input,button,select,textarea')){
      // A repeated header/footer must not join the live native radio group.
      if(el.type==='radio')el.removeAttribute('name');
      el.disabled=true;
     }
     clone.style.top=(isFooter?n*step+H-2*pxPerMm-source.offsetHeight:n*step+headerTop)+'px';clone.style.bottom='auto';
     clone.style.overflow='hidden';paper.append(clone);
    }
   }
  }
  return {count,totalHeight,warning:''};
 }
 window.LuqtechPages={clear,paginate,regionWanted,textField,resizeFields,GAP,MAX_PAGES};
})();
