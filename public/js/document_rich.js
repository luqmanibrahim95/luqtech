// Luqtech document V3 JSON model and DOM codec. Only a small, explicit set of
// text properties and raster images is serialized; never persist editor HTML.
(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./document_smart'):root.LuqtechSmartFields,typeof module==='object'&&module.exports?require('./document_naming'):root.LuqtechDocumentNaming);if(typeof module==='object'&&module.exports)module.exports=api;else root.LuqtechDocumentRich=api;})(typeof globalThis!=='undefined'?globalThis:this,function(Smart,Naming){
 'use strict';
 const KEYS=['header','body','footer'];
 const FONTS=['Cambria','Arial','Calibri','Times New Roman','Georgia','Verdana','Tahoma'];
 // Shared physical layout metrics. All lengths are CSS pixels at 96 dpi;
 // the PDF converts them to points instead of inventing different dimensions.
 const LAYOUT=Object.freeze({pxPerMm:96/25.4,ptPerPx:.75,insetPx:4,cellPaddingPx:4,cellBorderPx:1,tableMarginPx:2,defaultFontPt:12,lineHeight:1.35,minRowEm:1.5,minRegionPx:22});
 const FONT_FAMILIES=Object.freeze({'Cambria':'LiberationSerif','Times New Roman':'LiberationSerif','Arial':'LiberationSans','Calibri':'LiberationSans','Georgia':'NotoSerif','Verdana':'NotoSans','Tahoma':'NotoSans'});
 function fontFamily(name){return FONT_FAMILIES[name]||FONT_FAMILIES.Cambria;}
 const SIZES=[8,9,10,11,12,14,16,18,20,24,28,36,48];
 const ALIGNS=['left','center','right','justify'];
 const MAX_IMAGES=12,MAX_TABLES=12,MAX_ROWS=40,MAX_COLS=48,MAX_CELLS=1000,MAX_BLOCKS=3000,MAX_RUNS=6000,MAX_DOCUMENT_BYTES=1500000,MAX_IMAGE_BYTES=300000;
 const blank=()=>({type:'paragraph',align:'left',runs:[]});
 function oldParagraph(text,key){return {type:'paragraph',align:'left',runs:text?[{text,font:'Arial',size:key==='body'?11:10}]:[]};}
 function convert(d){
  if(![1,2,3,4,5,6,7,8,9,10].includes(d.version))throw Error('Unsupported document version.');
  const result={version:Math.max(3,d.version),paper:d.paper,orientation:d.orientation,margins:{...d.margins},headerEnabled:d.headerEnabled,footerEnabled:d.footerEnabled,
    headerMode:d.version>=3?d.headerMode:'auto',footerMode:d.version>=3?d.footerMode:'auto',
    headerHeight:d.version>=3?d.headerHeight:Math.max(5,Math.round((d.margins.top-4)*10)/10),
    footerHeight:d.version>=3?d.footerHeight:Math.max(5,Math.round((d.margins.bottom-4)*10)/10)};
  if(d.version>=3)Object.assign(result,regionSpacing(d));
  for(const key of KEYS){
    if(d.version>=3){result[key]=JSON.parse(JSON.stringify(d[key]));continue;}
    if(d.version===1){result[key]=d[key]?[oldParagraph(d[key],key)]:[];continue;}
    result[key]=d[key].flatMap(b=>b.type==='image'?[{...b}]:b.text?[oldParagraph(b.text,key)]:[]);
  }
  if(d.namingRule!==undefined)result.namingRule=JSON.parse(JSON.stringify(d.namingRule));
  if(d.formAccess!==undefined)result.formAccess=JSON.parse(JSON.stringify(d.formAccess));
  return result;
 }
 // Optional settings; old documents keep the original 2 mm minimum and
 // margin-respecting layout. Compact mode uses the actual region heights.
 const REGION_EDGE=2,DEFAULT_REGION_GAP=2,MAX_REGION_GAP=15;
 function regionSpacing(d){
  const result={};
  for(const key of ['headerGap','footerGap'])if(d[key]!==undefined){
   const n=d[key];if(typeof n!=='number'||!Number.isFinite(n)||n<0||n>MAX_REGION_GAP||Math.abs(n*10-Math.round(n*10))>1e-7)throw Error('Header/footer gap must be 0–15 mm, in 0.1 mm steps.');
   result[key]=n;
  }
  if(d.regionSpacing!==undefined){
   if(!['margins','compact'].includes(d.regionSpacing))throw Error('Invalid header/footer spacing mode.');
   result.regionSpacing=d.regionSpacing;
  }
  if(d.headerPlacement!==undefined){
   if(!['body','edge'].includes(d.headerPlacement))throw Error('Invalid header position.');
   result.headerPlacement=d.headerPlacement;
  }
  if(d.footerPlacement!==undefined){
   if(!['body','edge'].includes(d.footerPlacement))throw Error('Invalid footer position.');
   result.footerPlacement=d.footerPlacement;
  }
  return result;
 }
 // Existing documents with the implicit 2 mm gap retain their original
 // header position. Explicit custom gaps default to an exact body-facing
 // placement, unless the author deliberately selects Page edge.
 function headerPosition(d){return d.headerPlacement??((d.headerGap??DEFAULT_REGION_GAP)!==DEFAULT_REGION_GAP?'body':'edge');}
 function regionMargins(d){
  const compact=d.regionSpacing==='compact';
  return {top:compact&&d.headerEnabled?0:d.margins.top,bottom:compact&&d.footerEnabled?0:d.margins.bottom};
 }
 function makeTable(rows,cols){
  if(!Number.isInteger(rows)||!Number.isInteger(cols)||rows<1||rows>20||cols<1||cols>13)throw Error('New table must be 1–20 rows and 1–13 columns.');
  return {type:'table',rows:Array.from({length:rows},()=>Array.from({length:cols},()=>[]))};
 }
 // Optional sizing metadata is backwards compatible with V3/V4 tables.
 // Widths use integer basis points (10000 = full table width). Row heights
 // are minimum millimetres; null retains automatic sizing.
 const WIDTH_TOTAL=10000,MIN_COL_WIDTH=1,MIN_ROW_MM=5,MAX_ROW_MM=200;
 function equalWidths(cols){return Array.from({length:cols},(_,i)=>Math.floor(WIDTH_TOTAL/cols)+(i<WIDTH_TOTAL%cols?1:0));}
 function tableSizing(value,rows,cols){
  const result={};
  if(value.columnWidths!==undefined){
   const a=value.columnWidths;
   if(!Array.isArray(a)||a.length!==cols||a.some(n=>!Number.isInteger(n)||n<MIN_COL_WIDTH)||a.reduce((sum,n)=>sum+n,0)!==WIDTH_TOTAL)throw Error('Invalid table column widths.');
   result.columnWidths=[...a];
  }
  if(value.rowHeights!==undefined){
   const a=value.rowHeights;
   if(!Array.isArray(a)||a.length!==rows||a.some(n=>n!==null&&(typeof n!=='number'||!Number.isFinite(n)||n<MIN_ROW_MM||n>MAX_ROW_MM||Math.abs(n*10-Math.round(n*10))>1e-7)))throw Error('Invalid table row heights.');
   result.rowHeights=[...a];
  }
  return result;
 }
 // A border belongs to both cells on a shared edge. A merged cell's
 // side is one continuous edge; toggling part of it toggles the whole side.
 // Bitmask: top=1, right=2, bottom=4, left=8. Absent metadata = all visible.
 const BORDER_SIDES=['top','right','bottom','left'],BORDER_BITS=[1,2,4,8];
 function borderNeighbors(map,a,side){
  const out=new Set();
  if(side===0||side===2){
   const r=side===0?a.row-1:a.row+a.rowSpan;
   for(let c=a.col;c<a.col+a.colSpan;c++)if(map.grid[r]?.[c])out.add(map.grid[r][c]);
  }else{
   const c=side===3?a.col-1:a.col+a.colSpan;
   for(let r=a.row;r<a.row+a.rowSpan;r++)if(map.grid[r]?.[c])out.add(map.grid[r][c]);
  }
  return [...out];
 }
 function setEdges(map,targets,hide){
  const seen=new Set(),queue=[...targets];
  for(let i=0;i<queue.length;i++){
   const [a,side]=queue[i],id=a.row+':'+a.col+':'+side;
   if(seen.has(id))continue;seen.add(id);
   const next=hide?(a.hidden||0)|BORDER_BITS[side]:(a.hidden||0)&~BORDER_BITS[side];
   if(next)a.hidden=next;else delete a.hidden;
   for(const neighbor of borderNeighbors(map,a,side))queue.push([neighbor,(side+2)%4]);
  }
 }
 function borderEntries(map){return map.anchors.filter(a=>a.hidden).map(a=>[a.row,a.col,a.hidden]);}
 function readBorders(map,value){
  if(value===undefined)return;
  if(!Array.isArray(value)||value.length>map.anchors.length)throw Error('Invalid hidden table borders.');
  const seen=new Set(),targets=[];
  for(const entry of value){
   if(!Array.isArray(entry)||entry.length!==3||!entry.every(Number.isInteger))throw Error('Invalid hidden table border.');
   const [r,c,mask]=entry,a=map.grid[r]?.[c],id=r+':'+c;
   if(!a||a.row!==r||a.col!==c||mask<1||mask>15||seen.has(id))throw Error('Invalid hidden table border.');
   seen.add(id);for(let side=0;side<4;side++)if(mask&BORDER_BITS[side])targets.push([a,side]);
  }
  setEdges(map,targets,true);
 }
 function borderTargets(map,rect,action){
  const targets=[];
  for(const a of map.anchors.filter(a=>inRect(a,rect))){
   const outside=[a.row===rect.row,a.col+a.colSpan===rect.col+rect.colSpan,a.row+a.rowSpan===rect.row+rect.rowSpan,a.col===rect.col];
   for(let side=0;side<4;side++){
    if(action==='all'||action==='none'||action==='outside'&&outside[side]||action==='inside'&&!outside[side]||BORDER_SIDES[side]===action&&outside[side])targets.push([a,side]);
   }
  }
  return targets;
 }
 function borderState(block,rect,action){
  const targets=borderTargets(tableGrid(block),rect,action);
  return targets.length>0&&targets.every(([a,side])=>!!(a.hidden&BORDER_BITS[side]));
 }
 function changeBorders(block,rect,action){
  const map=tableGrid(block),targets=borderTargets(map,rect,action);
  if(!targets.length)return block;
  const hide=action==='none'||action!=='all'&&!targets.every(([a,side])=>!!(a.hidden&BORDER_BITS[side]));
  setEdges(map,targets,hide);
  const result={...block},entries=borderEntries(map);
  if(entries.length)result.hiddenBorders=entries;else delete result.hiddenBorders;
  return result;
 }
 function paintBorders(table,block){
  const map=tableGrid(block),dom=domTableGrid(table);
  for(let i=0;i<dom.anchors.length;i++){
   const cell=dom.anchors[i].cell,mask=map.anchors[i].hidden||0;
   if(mask)cell.dataset.hiddenBorders=String(mask);else delete cell.dataset.hiddenBorders;
   for(let side=0;side<4;side++){
    const key='hide'+BORDER_SIDES[side][0].toUpperCase()+BORDER_SIDES[side].slice(1);
    if(mask&BORDER_BITS[side])cell.dataset[key]='true';else delete cell.dataset[key];
   }
  }
 }
 // New internal dividers are visible. Preserve the old perimeter.
 function splitBorderMask(a,axis,index,count){
  const mask=a.hidden||0;
  return axis==='col'?mask&~((index?8:0)|(index<count-1?2:0)):mask&~((index?1:0)|(index<count-1?4:0));
 }
 // The persisted rows remain a rectangular logical grid. Covered cells
 // must be empty, with content held only by their top-left anchor.
 function tableGrid(block){
  const rows=block.rows, nr=rows?.length,nc=rows?.[0]?.length;
  if(!Number.isInteger(nr)||nr<1||nr>MAX_ROWS||!Number.isInteger(nc)||nc<1||nc>MAX_COLS||rows.some(row=>!Array.isArray(row)||row.length!==nc||row.some(cell=>!Array.isArray(cell))))throw Error('Invalid table dimensions.');
  const grid=rows.map(row=>row.map(()=>null)),anchors=[];
  const merges=block.merges===undefined?[]:block.merges;
  if(!Array.isArray(merges)||merges.length>nr*nc)throw Error('Invalid merged cells.');
  function place(a){
   const {row,col,rowSpan,colSpan}=a;
   if(![row,col,rowSpan,colSpan].every(Number.isInteger)||row<0||col<0||rowSpan<1||colSpan<1||row+rowSpan>nr||col+colSpan>nc)throw Error('Merged cell exceeds table boundaries.');
   for(let r=row;r<row+rowSpan;r++)for(let c=col;c<col+colSpan;c++){
    if(grid[r][c])throw Error('Merged cells overlap.');
    if((r!==row||c!==col)&&rows[r][c].length)throw Error('Covered cells must be empty.');
    grid[r][c]=a;
   }
   anchors.push(a);
  }
  for(const m of merges){if(!m||m.rowSpan===1&&m.colSpan===1)throw Error('Invalid merged cell.');place({row:m.row,col:m.col,rowSpan:m.rowSpan,colSpan:m.colSpan});}
  for(let r=0;r<nr;r++)for(let c=0;c<nc;c++)if(!grid[r][c])place({row:r,col:c,rowSpan:1,colSpan:1});
  anchors.sort((a,b)=>a.row-b.row||a.col-b.col);
  const map={grid,anchors,rows:nr,cols:nc,merges:anchors.filter(a=>a.rowSpan>1||a.colSpan>1).map(({row,col,rowSpan,colSpan})=>({row,col,rowSpan,colSpan}))};
  readBorders(map,block.hiddenBorders);return map;
 }
 function logicalRows(table){return Array.from(table.rows).filter(row=>row.dataset?.pageGap!=='true');}
 function domTableGrid(table){
  const rows=logicalRows(table),nr=rows.length,grid=rows.map(()=>[]),anchors=[];
  if(!nr||nr>MAX_ROWS)throw Error('Invalid table rows.');
  let nc=0;
  for(let r=0;r<nr;r++){
   let c=0;
   for(const cell of Array.from(rows[r].cells)){
    while(grid[r][c])c++;
    const rowSpan=cell.rowSpan,colSpan=cell.colSpan;
    if(!Number.isInteger(rowSpan)||!Number.isInteger(colSpan)||rowSpan<1||colSpan<1||r+rowSpan>nr||c+colSpan>MAX_COLS)throw Error('Invalid table spans.');
    const a={row:r,col:c,rowSpan,colSpan,cell};
    for(let rr=r;rr<r+rowSpan;rr++)for(let cc=c;cc<c+colSpan;cc++){
     if(grid[rr][cc])throw Error('Overlapping table spans.');grid[rr][cc]=a;
    }
    anchors.push(a);c+=colSpan;nc=Math.max(nc,c);
   }
   nc=Math.max(nc,grid[r].length);
  }
  if(!nc||grid.some(row=>row.length!==nc||Array.from({length:nc},(_,c)=>!row[c]).some(Boolean)))throw Error('Incomplete table grid.');
  return {grid,anchors,rows:nr,cols:nc};
 }
 function readTable(table){
  const map=domTableGrid(table),rows=Array.from({length:map.rows},()=>Array.from({length:map.cols},()=>[])),merges=[],hiddenBorders=[];
  for(const {row,col,rowSpan,colSpan,cell} of map.anchors){
   rows[row][col]=readBlocks(cell,false);
   if(cell.dataset.hiddenBorders)hiddenBorders.push([row,col,Number(cell.dataset.hiddenBorders)]);
   if(rowSpan>1||colSpan>1)merges.push({row,col,rowSpan,colSpan});
  }
  return {type:'table',rows,...readTableSizing(table),...(merges.length?{merges}:{}),...(hiddenBorders.length?{hiddenBorders}:{})};
 }
 function selectionRect(map,start,end){
  let r=Math.min(start.row,end.row),c=Math.min(start.col,end.col),bottom=Math.max(start.row+start.rowSpan,end.row+end.rowSpan),right=Math.max(start.col+start.colSpan,end.col+end.colSpan);
  let changed;
  do{changed=false;for(const a of map.anchors)if(a.row<bottom&&a.row+a.rowSpan>r&&a.col<right&&a.col+a.colSpan>c){
   const nr=Math.min(r,a.row),nc=Math.min(c,a.col),nb=Math.max(bottom,a.row+a.rowSpan),nt=Math.max(right,a.col+a.colSpan);
   if(nr!==r||nc!==c||nb!==bottom||nt!==right){r=nr;c=nc;bottom=nb;right=nt;changed=true;}
  }}while(changed);
  return {row:r,col:c,rowSpan:bottom-r,colSpan:right-c};
 }
 function inRect(a,b){return a.row>=b.row&&a.col>=b.col&&a.row+a.rowSpan<=b.row+b.rowSpan&&a.col+a.colSpan<=b.col+b.colSpan;}
 function fromAnchors(nr,nc,anchors,sizing){
  const rows=Array.from({length:nr},()=>Array.from({length:nc},()=>[])),merges=[];
  for(const a of anchors){rows[a.row][a.col]=a.blocks;if(a.rowSpan>1||a.colSpan>1)merges.push({row:a.row,col:a.col,rowSpan:a.rowSpan,colSpan:a.colSpan});}
  const hiddenBorders=anchors.filter(a=>a.hidden).map(a=>[a.row,a.col,a.hidden]);
  const result={type:'table',rows,...tableSizing(sizing,nr,nc),...(merges.length?{merges}:{}),...(hiddenBorders.length?{hiddenBorders}:{})};
  const entries=borderEntries(tableGrid(result));if(entries.length)result.hiddenBorders=entries;return result;
 }
 function mergeCells(block,rect){
  const map=tableGrid(block),members=map.anchors.filter(a=>inRect(a,rect));
  if(members.length<2||members.reduce((n,a)=>n+a.rowSpan*a.colSpan,0)!==rect.rowSpan*rect.colSpan)throw Error('Select two or more complete cells.');
  const anchors=map.anchors.filter(a=>!members.includes(a)).map(a=>({...a,blocks:block.rows[a.row][a.col]}));
  let hidden=0;
  for(let side=0;side<4;side++){
   const boundary=members.filter(a=>[a.row===rect.row,a.col+a.colSpan===rect.col+rect.colSpan,a.row+a.rowSpan===rect.row+rect.rowSpan,a.col===rect.col][side]);
   if(boundary.length&&boundary.every(a=>a.hidden&BORDER_BITS[side]))hidden|=BORDER_BITS[side];
  }
  anchors.push({...rect,hidden,blocks:members.flatMap(a=>block.rows[a.row][a.col])});
  return fromAnchors(map.rows,map.cols,anchors,block);
 }
 function splitCell(block,row,col,axis='col'){
  const map=tableGrid(block),anchor=map.grid[row]?.[col];if(!anchor)throw Error('Select a cell first.');
  const anchors=map.anchors.map(a=>({...a,blocks:block.rows[a.row][a.col]})),a=anchors.find(a=>a.row===anchor.row&&a.col===anchor.col);
  if(a.rowSpan>1||a.colSpan>1){
   const original={...a};anchors.splice(anchors.indexOf(a),1);
   for(let r=a.row;r<a.row+a.rowSpan;r++)for(let c=a.col;c<a.col+a.colSpan;c++){
    const mask=splitBorderMask({...original,hidden:splitBorderMask(original,'row',r-a.row,a.rowSpan)},'col',c-a.col,a.colSpan);
    anchors.push({row:r,col:c,rowSpan:1,colSpan:1,hidden:mask,blocks:r===a.row&&c===a.col?a.blocks:[]});
   }
   return fromAnchors(map.rows,map.cols,anchors,block);
  }
  const coord=axis==='row'?'row':'col',span=coord+'Span',idx=a[coord],size=axis==='row'?map.rows:map.cols;
  if(size>=(axis==='row'?MAX_ROWS:MAX_COLS))throw Error('Table has reached its maximum size.');
  for(const other of anchors){
   if(other===a)continue;
   if(other[coord]>idx)other[coord]++;else if(other[coord]+other[span]>idx)other[span]++;
  }
  const sizing=tableSizing(block,map.rows,map.cols);
  if(axis==='col'){
   const widths=sizing.columnWidths||equalWidths(map.cols),w=widths[idx];if(w<2*MIN_COL_WIDTH)throw Error('Widen this column before splitting it.');
   const first=Math.floor(w/2);widths.splice(idx,1,first,w-first);sizing.columnWidths=widths;
  }else if(sizing.rowHeights){const h=sizing.rowHeights[idx];if(h!==null&&h>=2*MIN_ROW_MM){const first=Math.floor(h*5)/10;sizing.rowHeights.splice(idx,1,first,Math.round((h-first)*10)/10);}else sizing.rowHeights.splice(idx,1,null,null);}
  const oldMask=a.hidden||0;
  a.hidden=splitBorderMask(a,axis,0,2);
  anchors.push({...a,[coord]:idx+1,hidden:splitBorderMask({...a,hidden:oldMask},axis,1,2),blocks:[]});
  return fromAnchors(map.rows+(axis==='row'?1:0),map.cols+(axis==='col'?1:0),anchors,sizing);
 }
 // Independent cell cuts refine the shared logical grid, then span all
 // unaffected cells across the new tracks. Old boundaries remain invisible
 // wherever the selected cell spans them.
 function partitionCell(block,row,col,axis,count=2,fraction=null,measuredRows=null){
  const map=tableGrid(block),selected=map.grid[row]?.[col];
  if(!selected||!['row','col'].includes(axis)||!Number.isInteger(count)||count<2||count>13||fraction!==null&&(count!==2||!Number.isFinite(fraction)||fraction<=0||fraction>=1))throw Error('Choose 2–13 divisions.');
  const coord=axis,span=coord+'Span',size=axis==='col'?map.cols:map.rows;
  const sizing=tableSizing(block,map.rows,map.cols);
  const weights=axis==='col'?sizing.columnWidths||equalWidths(size):Array.from({length:size},(_,i)=>Math.max(50,Math.round((measuredRows?.[i]||sizing.rowHeights?.[i]||10)*10)));
  const edges=[0];for(const w of weights)edges.push(edges.at(-1)+w);
  const start=edges[selected[coord]],end=edges[selected[coord]+selected[span]],length=end-start;
  const cuts=Array.from({length:count-1},(_,i)=>start+Math.round(length*(fraction===null?(i+1)/count:fraction)));
  const parts=[start,...cuts,end],min=axis==='col'?100:50;
  if(parts.some((v,i)=>i&&v-parts[i-1]<min))throw Error('The cell is too small for these divisions. Widen or increase its height first.');
  const refined=[...new Set([...edges,...cuts])].sort((a,b)=>a-b);
  const n=refined.length-1;
  if(n>(axis==='col'?MAX_COLS:MAX_ROWS)||n*(axis==='col'?map.rows:map.cols)>MAX_CELLS)throw Error('Table has reached its logical grid limit.');
  const anchors=[];
  for(const a of map.anchors){
   const blocks=block.rows[a.row][a.col],first=edges[a[coord]],last=edges[a[coord]+a[span]];
   const ranges=a===selected?parts:[first,last];
   for(let i=0;i<ranges.length-1;i++){
    const pos=refined.indexOf(ranges[i]),stop=refined.indexOf(ranges[i+1]);
    anchors.push({...a,[coord]:pos,[span]:stop-pos,hidden:splitBorderMask(a,axis,i,ranges.length-1),blocks:i===0?blocks:[]});
   }
  }
  if(axis==='col')sizing.columnWidths=refined.slice(1).map((v,i)=>v-refined[i]);
  else sizing.rowHeights=refined.slice(1).map((v,i)=>{
   const old=edges.indexOf(refined[i]);
   if(old>=0&&edges[old+1]===v)return sizing.rowHeights?.[old]??null;
   return Math.min(MAX_ROW_MM,Math.max(MIN_ROW_MM,(v-refined[i])/10));
  });
  return fromAnchors(axis==='row'?n:map.rows,axis==='col'?n:map.cols,anchors,sizing);
 }
 // A single pen stroke may cut several cells. All cuts use one shared
 // coordinate and are committed together, retaining all anchor content.
 function drawDivider(block,axis,cut,targets,measuredRows=null){
  const map=tableGrid(block),sizing=tableSizing(block,map.rows,map.cols),span=axis+'Span';
  if(!['col','row'].includes(axis)||!Number.isInteger(cut)||!Array.isArray(targets))throw Error('Draw a divider inside the table.');
  const size=axis==='col'?map.cols:map.rows;
  const weights=axis==='col'?sizing.columnWidths||equalWidths(size):Array.from({length:size},(_,i)=>Math.max(50,Math.round((measuredRows?.[i]||sizing.rowHeights?.[i]||10)*10)));
  const edges=[0];for(const w of weights)edges.push(edges.at(-1)+w);
  const selected=new Set(targets.map(a=>map.grid[a.row]?.[a.col]).filter(Boolean));
  const cuts=map.anchors.filter(a=>selected.has(a)&&edges[a[axis]]<cut&&edges[a[axis]+a[span]]>cut);
  if(!cuts.length)return block;
  const min=axis==='col'?100:50;
  if(cuts.some(a=>cut-edges[a[axis]]<min||edges[a[axis]+a[span]]-cut<min))throw Error('The divider is too close to a cell border.');
  const refined=[...new Set([...edges,cut])].sort((a,b)=>a-b),n=refined.length-1;
  if(n>(axis==='col'?MAX_COLS:MAX_ROWS)||n*(axis==='col'?map.rows:map.cols)>MAX_CELLS)throw Error('Table has reached its logical grid limit.');
  const anchors=[];
  for(const a of map.anchors){
   const first=edges[a[axis]],last=edges[a[axis]+a[span]],parts=cuts.includes(a)?[first,cut,last]:[first,last];
   for(let i=0;i<parts.length-1;i++){
    const pos=refined.indexOf(parts[i]),end=refined.indexOf(parts[i+1]);
    anchors.push({...a,[axis]:pos,[span]:end-pos,hidden:splitBorderMask(a,axis,i,parts.length-1),blocks:i===0?block.rows[a.row][a.col]:[]});
   }
  }
  if(axis==='col')sizing.columnWidths=refined.slice(1).map((v,i)=>v-refined[i]);
  else if(n!==size){
   sizing.rowHeights=refined.slice(1).map((v,i)=>{
    const old=edges.indexOf(refined[i]);if(old>=0&&edges[old+1]===v)return sizing.rowHeights?.[old]??null;
    const mm=(v-refined[i])/10;if(mm<MIN_ROW_MM||mm>MAX_ROW_MM)throw Error('The divider is too close to a row border.');
    return mm;
   });
  }
  return fromAnchors(axis==='row'?n:map.rows,axis==='col'?n:map.cols,anchors,sizing);
 }
 // Equalize selected visible columns, not hidden grid tracks. A merged
 // cell may span aligned columns; incompatible row layouts are rejected.
 function distributeTracks(block,rect,axis,measuredRows=null){
  const map=tableGrid(block),sizing=tableSizing(block,map.rows,map.cols);
  const {row,col,rowSpan,colSpan}=rect;
  if(![row,col,rowSpan,colSpan].every(Number.isInteger)||row<0||col<0||rowSpan<1||colSpan<1||row+rowSpan>map.rows||col+colSpan>map.cols)throw Error('Select complete cells.');
  if(axis==='row'){
   if(rowSpan<2)throw Error('Select at least two rows.');
   const heights=sizing.rowHeights||Array(map.rows).fill(null);
   const average=Math.round(Array.from({length:rowSpan},(_,i)=>measuredRows?.[row+i]||heights[row+i]||10).reduce((a,b)=>a+b,0)/rowSpan*10)/10;
   if(!Number.isFinite(average)||average<MIN_ROW_MM||average>MAX_ROW_MM)throw Error('Selected rows exceed the supported height range.');
   heights.fill(average,row,row+rowSpan);
   return {...block,rowHeights:heights};
  }
  if(axis!=='col')throw Error('Invalid distribution axis.');
  const selected=map.anchors.filter(a=>inRect(a,rect));
  if(selected.reduce((n,a)=>n+a.rowSpan*a.colSpan,0)!==rowSpan*colSpan)throw Error('Select complete cells.');
  const stop=col+colSpan,patterns=[];
  for(let r=row;r<row+rowSpan;r++){
   const cuts=[col];for(let c=col+1;c<stop;c++)if(map.grid[r][c-1]!==map.grid[r][c])cuts.push(c);cuts.push(stop);patterns.push(cuts);
  }
  const columns=patterns.reduce((a,b)=>a.length>=b.length?a:b);
  if(columns.length<3)throw Error('Select at least two visible columns.');
  if(patterns.some(p=>p.some(c=>!columns.includes(c))))throw Error('Select columns with aligned borders to distribute them.');
  const edges=[0];for(const w of sizing.columnWidths||equalWidths(map.cols))edges.push(edges.at(-1)+w);
  const start=edges[col],end=edges[stop],count=columns.length-1;
  const positions=new Map(columns.map((c,i)=>[c,start+Math.round((end-start)*i/count)]));
  if([...positions.values()].some((v,i,p)=>i&&v-p[i-1]<1))throw Error('Selected columns are too narrow.');
  const ranges=map.anchors.map(a=>({...a,start:selected.includes(a)?positions.get(a.col):edges[a.col],end:selected.includes(a)?positions.get(a.col+a.colSpan):edges[a.col+a.colSpan],blocks:block.rows[a.row][a.col]}));
  // Retain unrelated hidden tracks, but remove moved borders unless still used.
  const moved=new Set(columns.filter(c=>edges[c]!==positions.get(c)).map(c=>edges[c]));
  const refined=[...new Set([...edges.filter(x=>!moved.has(x)),...ranges.flatMap(a=>[a.start,a.end])])].sort((a,b)=>a-b),n=refined.length-1;
  if(n>MAX_COLS||n*map.rows>MAX_CELLS)throw Error('Table has reached its logical grid limit.');
  const anchors=ranges.map(a=>({...a,col:refined.indexOf(a.start),colSpan:refined.indexOf(a.end)-refined.indexOf(a.start)}));
  sizing.columnWidths=refined.slice(1).map((v,i)=>v-refined[i]);
  return fromAnchors(map.rows,n,anchors,sizing);
 }
 // Resize a continuous visible vertical border, not the tiny logical tracks
 // introduced by independent splits. Disconnected borders keep their positions.
 function resizeColumnBoundary(block,row,boundary,delta,minWidth=1,snapTolerance=0){
  const map=tableGrid(block),sizing=tableSizing(block,map.rows,map.cols),edges=[0];
  for(const w of sizing.columnWidths||equalWidths(map.cols))edges.push(edges.at(-1)+w);
  const visible=r=>r>=0&&r<map.rows&&map.grid[r][boundary-1]!==map.grid[r][boundary];
  if(!Number.isInteger(row)||!Number.isInteger(boundary)||boundary<=0||boundary>=map.cols||!visible(row)||!Number.isFinite(delta)||!Number.isFinite(minWidth))throw Error('Select a visible inner column border.');
  let firstRow=row,lastRow=row;
  while(visible(firstRow-1))firstRow--;
  while(visible(lastRow+1))lastRow++;
  const left=new Set(),right=new Set(),old=edges[boundary];
  for(let r=firstRow;r<=lastRow;r++){left.add(map.grid[r][boundary-1]);right.add(map.grid[r][boundary]);}
  const minimum=Math.max(1,Math.ceil(minWidth));
  let low=0,high=WIDTH_TOTAL;
  for(const a of left){const start=edges[a.col];low=Math.max(low,start+Math.min(old-start,minimum));}
  for(const a of right){const end=edges[a.col+a.colSpan];high=Math.min(high,end-Math.min(end-old,minimum));}
  const requested=old+Math.round(delta);
  let position=Math.max(low,Math.min(high,requested)),snapped=false;
  // Only the immediately adjacent rows can join this segment. Snap to
  // their visible edges, but never include them in this drag's anchor set.
  if(snapTolerance>0&&delta!==0){
   const candidates=[];
   for(const r of [firstRow-1,lastRow+1])if(r>=0&&r<map.rows){
    for(let c=1;c<map.cols;c++)if(map.grid[r][c-1]!==map.grid[r][c]&&edges[c]!==old&&edges[c]>=low&&edges[c]<=high&&Math.abs(edges[c]-requested)<=snapTolerance)candidates.push(edges[c]);
   }
   candidates.sort((a,b)=>Math.abs(a-requested)-Math.abs(b-requested)||a-b);
   if(candidates.length){position=candidates[0];snapped=true;}
  }
  if(position===old)return {block,position,old,firstRow,lastRow,snapped};
  const ranges=map.anchors.map(a=>({...a,start:right.has(a)?position:edges[a.col],end:left.has(a)?position:edges[a.col+a.colSpan],blocks:block.rows[a.row][a.col]}));
  // Keep other existing tracks (including hidden dividers that may be
  // restored by Split Cells). Drop only the moved edge if no cell still
  // uses it. Moving across hidden edges does not move unrelated cells.
  const refined=[...new Set([...edges.filter(x=>x!==old),...ranges.flatMap(a=>[a.start,a.end])])].sort((a,b)=>a-b),n=refined.length-1;
  if(n>MAX_COLS||n*map.rows>MAX_CELLS)throw Error('Table has reached its logical grid limit.');
  const anchors=ranges.map(a=>({...a,col:refined.indexOf(a.start),colSpan:refined.indexOf(a.end)-refined.indexOf(a.start)}));
  sizing.columnWidths=refined.slice(1).map((v,i)=>v-refined[i]);
  return {block:fromAnchors(map.rows,n,anchors,sizing),position,old,firstRow,lastRow,snapped};
 }
 // Insert/remove logical tracks, retaining spanning anchors and their content.
 function editTrack(block,axis,index,insert,sourceRow=index-1){
  const map=tableGrid(block),coord=axis==='row'?'row':'col',span=coord+'Span',count=axis==='row'?map.rows:map.cols;
  if(insert?count>=(axis==='row'?MAX_ROWS:MAX_COLS):count<=1)throw Error(insert?'Table has reached its maximum size.':'Use Remove table to delete the last track.');
  const anchors=[],removed=[];
  for(const item of map.anchors){
   const a={...item,blocks:block.rows[item.row][item.col]},start=a[coord],end=start+a[span];
   if(insert){if(start>=index)a[coord]++;else if(end>index)a[span]++;}
   else if(start>index)a[coord]--;
   else if(start<=index&&index<end){if(a[span]===1){removed.push(...a.blocks);continue;}a[span]--;}
   anchors.push(a);
  }
  // Duplicate the visible cell boundaries of the selected source row.
  // Do not expose underlying tracks created by independent splits elsewhere.
  if(axis==='row'&&insert){
   const source=map.grid[Math.max(0,Math.min(map.rows-1,sourceRow))],occupied=Array(map.cols).fill(false);
   for(const a of anchors)if(a.row<=index&&index<a.row+a.rowSpan)for(let c=a.col;c<a.col+a.colSpan;c++)occupied[c]=true;
   for(let c=0;c<map.cols;){
    if(occupied[c]){c++;continue;}
    const original=source[c];let end=c+1;
    while(end<map.cols&&!occupied[end]&&source[end]===original)end++;
    anchors.push({row:index,col:c,rowSpan:1,colSpan:end-c,hidden:(original.hidden||0)&10,blocks:[]});c=end;
   }
  }
  const sizing=tableSizing(block,map.rows,map.cols);
  if(axis==='row'&&sizing.rowHeights)sizing.rowHeights.splice(index,insert?0:1,...(insert?[null]:[]));
  if(axis==='col'&&sizing.columnWidths){
   const widths=sizing.columnWidths;
   if(insert){const at=Math.max(0,index-1),w=widths[at];if(w<2*MIN_COL_WIDTH)throw Error('Widen this column before inserting another.');const part=Math.floor(w/2);widths[at]=part;widths.splice(index,0,w-part);}
   else{const w=widths.splice(index,1)[0];widths[Math.max(0,index-1)]+=w;}
  }
  let result=fromAnchors(map.rows+(axis==='row'?(insert?1:-1):0),map.cols+(axis==='col'?(insert?1:-1):0),anchors,sizing);
  if(insert&&map.anchors.every(a=>a.hidden===15))result=changeBorders(result,{row:0,col:0,rowSpan:result.rows.length,colSpan:result.rows[0].length},'none');
  return {block:result,removed};
 }
 function readTableSizing(table){
  const value={};
  for(const key of ['columnWidths','rowHeights'])if(table.dataset[key]!==undefined)value[key]=JSON.parse(table.dataset[key]);
  const map=domTableGrid(table);return tableSizing(value,map.rows,map.cols);
 }
 function setTableSizing(table,sizing){
  const map=domTableGrid(table),clean=tableSizing(sizing,map.rows,map.cols);
  for(const key of ['columnWidths','rowHeights']){
   if(clean[key]===undefined)delete table.dataset[key];else table.dataset[key]=JSON.stringify(clean[key]);
  }
  for(const group of Array.from(table.children).filter(el=>el.tagName==='COLGROUP'))group.remove();
  if(clean.columnWidths||map.anchors.some(a=>a.colSpan>1)){
   const group=table.ownerDocument.createElement('colgroup');
   for(const width of clean.columnWidths||equalWidths(map.cols)){const col=table.ownerDocument.createElement('col');col.style.width=(width/100)+'%';group.append(col);}
   table.insertBefore(group,table.firstChild);
  }
  logicalRows(table).forEach((row,i)=>{const height=clean.rowHeights?.[i];row.style.height=height==null?'':height+'mm';});
 }
 // Text extraction joins the exact old text segments, including their own
 // newlines. New paragraphs/cells remain separate structural objects.
 function regionText(blocks,separator=''){return blocks.map(b=>b.type==='paragraph'?b.runs.map(r=>r.text).join(''):b.type==='table'?b.rows.flat().map(c=>regionText(c,separator)).join(separator):'').join(separator);}
 function count(d){const totals={images:0,tables:0,cells:0,blocks:0,runs:0};function walk(blocks){for(const b of blocks){totals.blocks++;if(b.type==='image')totals.images++;if(b.type==='paragraph')totals.runs+=b.runs.length;if(b.type==='table'){totals.tables++;for(const row of b.rows){totals.cells+=row.length;row.forEach(walk);}}}}KEYS.forEach(k=>walk(d[k]));return totals;}
 function validateSize(d){
  const n=count(d);
  if(n.images>MAX_IMAGES)return 'A document can contain up to 12 images.';
  if(n.tables>MAX_TABLES||n.cells>MAX_CELLS||n.blocks>MAX_BLOCKS||n.runs>MAX_RUNS)return 'Document exceeds the table or formatting complexity limit.';
  const plain={version:1,paper:d.paper,orientation:d.orientation,margins:d.margins,headerEnabled:d.headerEnabled,footerEnabled:d.footerEnabled};
  for(const k of KEYS){plain[k]=regionText(d[k]);if(plain[k].length>(k==='body'?60000:2000))return 'Document text exceeds its limit.';}
  if(new TextEncoder().encode(JSON.stringify(plain)).length>70000)return 'Document text exceeds the 70 KB limit.';
  if(new TextEncoder().encode(JSON.stringify(d)).length>MAX_DOCUMENT_BYTES)return 'Document exceeds the 1.5 MB limit.';
  try{Smart.validateDocument(d);if(d.namingRule!==undefined)Naming.validateRule(d.namingRule,Smart.fields(d));}catch(e){return e.message;}
  return '';
 }
 // mm calculation is independent of DOM/zoom. Margins are minimums; the
 // header/footer may push the body inward but must retain 20 mm of body.
 function fitRegions({pageHeight,top,bottom,headerEnabled,footerEnabled,headerWanted,footerWanted,headerGap=DEFAULT_REGION_GAP,footerGap=DEFAULT_REGION_GAP,regionSpacing='margins',headerPlacement=headerPosition({headerGap}),footerPlacement='body'}){
  if(regionSpacing==='compact'){if(headerEnabled)top=0;if(footerEnabled)bottom=0;}
  const headerClearance=REGION_EDGE+headerGap,footerClearance=REGION_EDGE+footerGap;
  const h=headerEnabled?Math.max(0,headerWanted):0,f=footerEnabled?Math.max(0,footerWanted):0;
  const extraTop=headerEnabled?Math.max(0,h+headerClearance-top):0,extraBottom=footerEnabled?Math.max(0,f+footerClearance-bottom):0;
  const available=Math.max(0,pageHeight-top-bottom-20),total=extraTop+extraBottom;
  const ratio=total>available&&total>0?available/total:1;
  const bodyTop=top+extraTop*ratio,bodyBottom=bottom+extraBottom*ratio;
  const headerHeight=headerEnabled?Math.min(h,Math.max(0,bodyTop-headerClearance)):0,footerCapacity=Math.max(0,bodyBottom-footerClearance);
  // Reserve the rest of the bottom margin for the footer. Its text starts
  // adjacent to the body; spare space stays BELOW the text. Body capacity
  // is unchanged. Edge mode preserves the previous short anchored region.
  const footerHeight=footerEnabled?(footerPlacement==='edge'?Math.min(f,footerCapacity):footerCapacity):0;
  const headerTop=headerEnabled&&headerPlacement==='body'?Math.max(REGION_EDGE,bodyTop-headerGap-headerHeight):REGION_EDGE;
  return {bodyTop,bodyBottom,headerTop,headerHeight,footerHeight,clipped:headerHeight<h-0.01||footerHeight<f-0.01};
 }
 function fontName(value){const first=String(value||'').split(',')[0].trim().replace(/^['"]|['"]$/g,'');return FONTS.find(f=>f.toLowerCase()===first.toLowerCase());}
 function fontSize(value){const m=String(value||'').match(/^([\d.]+)(pt|px)$/i);if(!m)return;const pt=Number(m[1])*(m[2].toLowerCase()==='px'?0.75:1);return SIZES.find(n=>Math.abs(n-pt)<.03);}
 function runStyle(el,base){
  const next={...base},tag=el.tagName,style=el.style||{};
  const font=fontName(style.fontFamily||el.getAttribute?.('face'));if(font)next.font=font;
  const size=fontSize(style.fontSize);if(size)next.size=size;
  if(tag==='B'||tag==='STRONG')next.bold=true;
  if(tag==='I'||tag==='EM')next.italic=true;
  if(tag==='U')next.underline=true;
  if(style.fontWeight){next.bold=style.fontWeight==='bold'||Number(style.fontWeight)>=600;if(!next.bold)delete next.bold;}
  if(style.fontStyle){if(style.fontStyle==='italic'||style.fontStyle==='oblique')next.italic=true;else delete next.italic;}
  if(style.textDecorationLine||style.textDecoration){if((style.textDecorationLine||style.textDecoration).includes('underline'))next.underline=true;else delete next.underline;}
  return next;
 }
 function fieldDefinition(field){
  if(typeof field.id!=='string'||!/^f_[a-zA-Z0-9_-]{1,64}$/.test(field.id)||
     typeof field.name!=='string'||!field.name.trim()||field.name.length>80||
     typeof field.placeholder!=='string'||field.placeholder.length>160||typeof field.required!=='boolean'){
   throw Error('Invalid text field definition.');
  }
  const clean={type:'field',id:field.id,name:field.name,placeholder:field.placeholder,required:field.required};
  return Smart.definition(field,clean);
 }
 function renderBlocks(doc,container,blocks){
  for(const b of blocks){
   if(b.type==='paragraph'){
    const p=doc.createElement('div');p.className='doc-paragraph';p.style.textAlign=b.align;
    if(!b.runs.length){const br=doc.createElement('br');br.dataset.placeholder='true';p.append(br);}
    for(const run of b.runs){
     const span=doc.createElement('span');if(run.font)span.style.fontFamily=run.font;if(run.size)span.style.fontSize=run.size+'pt';if(run.bold)span.style.fontWeight='bold';if(run.italic)span.style.fontStyle='italic';if(run.underline)span.style.textDecoration='underline';span.textContent=run.text;p.append(span);
    }
    container.append(p);
   }else if(b.type==='field'){
    const chip=doc.createElement('span');
    chip.className='doc-field';chip.contentEditable='false';
    chip.dataset.field=JSON.stringify(fieldDefinition(b));chip.textContent=(b.kind==='image'?'▧ ':'')+b.name+(b.required?' *':'');
    if(b.kind&&b.kind!=='image'&&b.kind!=='text'){
     chip.dataset.kind=b.kind;chip.title=b.kind==='system'?'System Field · Document Number (assigned on save)':Smart.LABELS[b.kind]+' field: '+b.name;
     if(b.kind==='radio'||b.kind==='checkbox'&&b.showLabel){
      chip.classList.add('doc-choice-design');chip.textContent=Smart.display(b,'');
      chip.setAttribute('aria-label',b.name+(b.required?' (required)':''));
      if(b.required)chip.title+=' (required)';
     }
     if(b.kind==='longtext')chip.style.height=(b.lines||3)*LAYOUT.lineHeight+'em';
    }
    if(b.kind==='signature'){
     chip.classList.add('doc-signature-design');chip.style.width=b.widthMm+'mm';chip.replaceChildren();
     const ink=doc.createElement('span');ink.className='doc-signature-ink';ink.style.height=b.heightMm+'mm';ink.textContent=b.name+(b.required?' *':'');chip.append(ink);
     const hints=[...(b.showName!==false?['Signer name']:[]),...(b.showDate!==false?['Date / time']:[])];
     for(const hint of hints){const caption=doc.createElement('span');caption.className='doc-signature-caption';caption.textContent=hint;chip.append(caption);}
    }
    if(b.kind==='image'){chip.classList.add('doc-image-field');chip.style.width=b.widthMm+'mm';chip.style.height=b.heightMm+'mm';}
    // Explicit alignment affects only this field, not neighbouring blocks.
    if(b.align){chip.dataset.fieldAlign=Smart.align(b);if(!Smart.fixedBox(b)||b.kind==='signature')chip.style.textAlign=Smart.align(b);}
    container.append(chip);
   }else if(b.type==='image'){
    const img=doc.createElement('img');img.className='doc-picture';img.contentEditable='false';img.alt='Document picture';img.draggable=false;img.tabIndex=0;img.dataset.widthMm=String(b.widthMm);img.style.width=b.widthMm+'mm';img.src='data:'+b.mime+';base64,'+b.data;container.append(img);
   }else if(b.type==='table'){
    const table=doc.createElement('table');table.className='doc-table';const tbody=table.createTBody();
    const map=tableGrid(b);
    for(let r=0;r<map.rows;r++){const tr=tbody.insertRow();for(let c=0;c<map.cols;c++){const a=map.grid[r][c];if(a.row!==r||a.col!==c)continue;const td=tr.insertCell();td.rowSpan=a.rowSpan;td.colSpan=a.colSpan;renderBlocks(doc,td,b.rows[r][c]);if(!td.childNodes.length)td.append(doc.createElement('br'));}}
    setTableSizing(table,b);paintBorders(table,b);container.append(table);
   }
  }
 }
 // The DOM is a view/edit surface, not the stored representation. Native
 // contenteditable may introduce DIV/P/FONT/SPAN/BR during typing/formatting.
 // Interpret only allowed marks, blocks and images; no arbitrary HTML.
 function readBlocks(container,allowTables=true){
  const blocks=[];let runs=[],align='left';
  function add(text,style){if(!text)return;const next={text,...style},last=runs.at(-1);if(last&&JSON.stringify({...last,text:''})===JSON.stringify({...next,text:''}))last.text+=text;else runs.push(next);}
  function flush(force=false){if(runs.length||force){blocks.push({type:'paragraph',align,runs});runs=[];}}
  function parseImage(el){
    const match=String(el.getAttribute('src')||'').match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
    const widthMm=Number(el.dataset.widthMm);
    if(!match||!Number.isFinite(widthMm)||widthMm<5||widthMm>400)throw Error('An unsupported picture is present. Use Insert picture or remove it explicitly.');
    return {type:'image',mime:match[1],data:match[2],widthMm};
  }
  function visit(node,style,alignment){
    if(node.nodeType===3){if(align!==alignment&&runs.length)flush();align=alignment;add(node.nodeValue,style);return;}
    if(node.nodeType!==1||node.dataset?.pageGap==='true')return;
    const tag=node.tagName;
    if(['SCRIPT','STYLE','IFRAME','OBJECT','EMBED','SVG','VIDEO','AUDIO','INPUT','BUTTON'].includes(tag))throw Error('Unsupported content in document.');
    if(tag==='SPAN'&&node.dataset.field){flush();blocks.push(fieldDefinition(JSON.parse(node.dataset.field)));return;}
    if(tag==='IMG'){flush();blocks.push(parseImage(node));return;}
    if(tag==='TABLE'){
      if(!allowTables)throw Error('Nested tables are not supported.');
      flush();blocks.push(readTable(node));return;
    }
    if(tag==='BR'){// Browser placeholder BR is not a stored line break.
      if(node.parentNode.childNodes.length===1)return;
      if(node.dataset.placeholder==='true'&&node===node.parentNode.lastChild)return;
      // A browser caret filler immediately after a non-editable field is
      // not a new paragraph. A real blank block or additional BRs remain.
      const siblings=Array.from(node.parentNode.childNodes),at=siblings.indexOf(node);
      if(!runs.length&&blocks.at(-1)?.type==='field'&&
       siblings.slice(at+1).every(n=>n.nodeType===3&&!n.nodeValue)&&
       siblings.slice(0,at).some(n=>n.nodeType===1&&n.dataset?.field))return;
      if(align!==alignment&&runs.length)flush();align=alignment;add('\n',style);return;
    }
    const isBlock=['DIV','P','LI','H1','H2','H3','H4','H5','H6','BLOCKQUOTE','PRE'].includes(tag);
    const ownAlign=ALIGNS.includes(node.style.textAlign)?node.style.textAlign:ALIGNS.includes(node.getAttribute('align'))?node.getAttribute('align'):alignment;
    const nextStyle=runStyle(node,style);
    if(isBlock){flush();align=ownAlign;const before=blocks.length;for(const child of node.childNodes)visit(child,nextStyle,ownAlign);flush(blocks.length===before);align=alignment;}
    else for(const child of node.childNodes)visit(child,nextStyle,ownAlign);
  }
  const initialAlign=ALIGNS.includes(container.style.textAlign)?container.style.textAlign:'left';
  for(const node of container.childNodes)visit(node,{},initialAlign);
  flush();
  return blocks;
 }
 return {Smart,LAYOUT,REGION_EDGE,DEFAULT_REGION_GAP,MAX_REGION_GAP,regionSpacing,headerPosition,regionMargins,BORDER_BITS,borderEntries,borderState,changeBorders,paintBorders,fontFamily,tableGrid,domTableGrid,logicalRows,readTable,selectionRect,inRect,mergeCells,splitCell,partitionCell,drawDivider,distributeTracks,resizeColumnBoundary,editTrack,tableSizing,readTableSizing,setTableSizing,equalWidths,WIDTH_TOTAL,MIN_COL_WIDTH,MIN_ROW_MM,MAX_ROW_MM,fieldDefinition,KEYS,FONTS,SIZES,ALIGNS,MAX_IMAGES,MAX_TABLES,MAX_ROWS,MAX_COLS,MAX_CELLS,MAX_BLOCKS,MAX_RUNS,MAX_DOCUMENT_BYTES,MAX_IMAGE_BYTES,blank,convert,makeTable,regionText,count,validateSize,fitRegions,renderBlocks,readBlocks,fontName,fontSize};
});
