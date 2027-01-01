'use strict';
(()=>{
 const $=id=>document.getElementById(id),id=Number(new URLSearchParams(location.search).get('id'));
 const R=window.LuqtechDocumentRich,P=window.LuqtechPages,keys=R.KEYS;
 const sizes={A3:[297,420],A4:[210,297],A5:[148,210],Letter:[215.9,279.4],Legal:[215.9,355.6]},sides=['top','right','bottom','left'],pxPerMm=96/25.4;
 const editors=Object.fromEntries(keys.map(k=>[k,$(k+'-text')])),regions=Object.fromEntries(keys.map(k=>[k,$(k+'-region')]));
 const settingsControls=[...document.querySelectorAll('[data-setting]')],formatControls=[...document.querySelectorAll('[data-format]')],insertControls=[...document.querySelectorAll('[data-insert],[data-image-control]')],tableControls=[...document.querySelectorAll('[data-table]')];
 let headerPositionChosen=false,fieldVersion=3,pageSize=sizes.A4,pageStackHeight=297*pxPerMm,tableDrag=null,cellSelection=null,penMode=false,penDrag=null,pictureDrag=null;
 const MIN_ZOOM=25,MAX_ZOOM=200;
 let namingRule,formAccess,documentScope=null,loaded=false,canEdit=false,saving=false,importing=false,dirty=false,revision=0,zoom=1,valid=false,target='body',ranges={},picture=null,cell=null,frame=0,layoutWarning='';
 const editable=()=>loaded&&canEdit&&!saving&&!importing;
 const state=value=>{
  const status=$('doc-state');
  status.textContent=({'All changes saved':'Saved','Unsaved changes':'Unsaved'})[value]||value;
  status.title=value;
  status.dataset.state=value==='All changes saved'?'saved':value==='Unsaved changes'?'dirty':value==='Not saved'||value==='Unable to open'?'error':'neutral';
 };
 function error(message){$('doc-error').textContent=message||'';$('doc-error').hidden=!message;}
 function enabled(key){return key==='body'||$(key+'-enabled').checked;}
 function activePicture(){return picture&&Object.values(editors).some(e=>e.contains(picture))?picture:null;}
 function activeCell(){return cell&&Object.values(editors).some(e=>e.contains(cell))?cell:null;}
 function controls(){
  const on=editable();if(!on&&penMode)togglePen(false);
  $('preview-form').disabled=!loaded||saving||importing;
  $('publish-form').disabled=!on||!valid;
  $('naming-rule').disabled=!on;
  $('form-permissions').disabled=!on;
  $('naming-rule-status').textContent=namingRule?'Custom naming configured':'Default naming';
  settingsControls.forEach(c=>c.disabled=!on);
  for(const k of ['header','footer']){$(k+'-height').disabled=!on||$(k+'-mode').value!=='fixed'||!enabled(k);$(k+'-mode').disabled=!on||!enabled(k);$(k+'-gap').disabled=!on||!enabled(k);}
  for(const k of ['header','footer'])$(k+'-position').disabled=!on||!enabled(k);
  for(const k of ['header','footer'])$(k==='header'?'top':'bottom').disabled=!on||enabled(k)&&$('region-spacing').value==='compact';
  for(const k of keys)if(editors[k].contentEditable!==String(on))editors[k].contentEditable=String(on);
  formatControls.forEach(c=>c.disabled=!on);
  insertControls.forEach(c=>c.disabled=!on);
  $('image-input').disabled=!on;
  $('insert-image').disabled=!on||!enabled(target);
  $('insert-table').disabled=!on||!enabled(target);
  $('image-width').disabled=!on||!activePicture();
  $('remove-image').disabled=$('crop-image').disabled=!on||!activePicture();updatePictureHandle();
  tableControls.forEach(c=>c.disabled=!on||!activeCell());
  if(on&&activeCell()){
   const table=cell.closest('table'),map=R.domTableGrid(table),a=map.anchors.find(a=>a.cell===cell);
   const rect=cellSelection?.table===table?cellSelection.rect:a;
   $('border-inside').disabled=rect.rowSpan*rect.colSpan<=1||(!cellSelection||cellSelection.count<2);
  }
  $('merge-cells').disabled=!on||!cellSelection||cellSelection.count<2;
  $('distribute-cols').disabled=!on||!cellSelection||cellSelection.count<2||cellSelection.rect.colSpan<2;
  $('distribute-rows').disabled=!on||!cellSelection||cellSelection.count<2||cellSelection.rect.rowSpan<2;
  $('doc-save').disabled=$('doc-quick-save').disabled=!on||!dirty||!valid;
 }
 function settings(){
  const margins={};for(const k of sides)margins[k]=$(k).value===''?NaN:Number($(k).value);
  const spacing={};for(const key of ['header','footer']){const val=$(key+'-gap').value,n=val===''?NaN:Number(val);if(n!==R.DEFAULT_REGION_GAP)spacing[key+'Gap']=n;}
  if($('region-spacing').value!=='margins')spacing.regionSpacing=$('region-spacing').value;
  if(headerPositionChosen||$('header-position').value!==R.headerPosition(spacing))spacing.headerPlacement=$('header-position').value;
  if($('footer-position').value!=='body')spacing.footerPlacement=$('footer-position').value;
  return {...spacing,version:fieldVersion,paper:$('paper').value,orientation:$('orientation').value,margins,headerEnabled:$('header-enabled').checked,footerEnabled:$('footer-enabled').checked,
    headerMode:$('header-mode').value,footerMode:$('footer-mode').value,headerHeight:$('header-height').value===''?NaN:Number($('header-height').value),footerHeight:$('footer-height').value===''?NaN:Number($('footer-height').value)};
 }
 function read(){const d=settings();for(const k of keys)d[k]=R.readBlocks(editors[k]);if(namingRule!==undefined)d.namingRule=namingRule;if(formAccess!==undefined)d.formAccess=formAccess;return d;}
 function dimensions(d){const [w,h]=sizes[d.paper];return d.orientation==='portrait'?[w,h]:[h,w];}
 function validate(d){
  const [w,h]=dimensions(d),m=d.margins;
  if(sides.some(k=>!Number.isFinite(m[k])||m[k]<0||m[k]>200||Math.abs(m[k]*10-Math.round(m[k]*10))>1e-7))return 'Margins must be 0–200 mm, in 0.1 mm steps.';
  if(w-m.left-m.right<20||h-m.top-m.bottom<20)return 'Leave at least 20 mm of body width and height.';
  if(d.headerEnabled&&m.top<10||d.footerEnabled&&m.bottom<10)return 'Enabled header/footer needs at least 10 mm of top/bottom margin.';
  for(const k of ['headerHeight','footerHeight'])if(!Number.isFinite(d[k])||d[k]<5||d[k]>200||Math.abs(d[k]*10-Math.round(d[k]*10))>1e-7)return 'Header/footer height must be 5–200 mm.';
  try{R.regionSpacing(d);}catch(e){return e.message;}
  return R.validateSize(d);
 }
 function measureRegion(key,d){
  if(!enabled(key))return 0;
  return P.regionWanted(regions[key],editors[key],d[key+'Mode'],d[key+'Height'],zoom);
 }
 function overflow(d){
  const text=R.regionText(d.body,' ');
  $('word-count').textContent=(text.trim()?text.trim().split(/\s+/).length:0)+' words';
  const clipped=['header','footer'].some(k=>!regions[k].hidden&&regions[k].scrollHeight>regions[k].clientHeight+2);
  $('overflow').hidden=!(clipped||layoutWarning);$('overflow').textContent=layoutWarning||'Header or footer exceeds its available area — resize content.';
 }
 function layout(){
  let d,message;try{d=read();message=validate(d);}catch(e){message=e.message;}
  valid=!message;error(message);$('region-gap-summary').textContent='';
  if(valid){
   const [w,h]=dimensions(d),paper=$('doc-paper');
   P.clear(paper,regions.body);paper.style.width=w+'mm';paper.style.height=h+'mm';
   paper.style.setProperty('--ml',d.margins.left+'mm');paper.style.setProperty('--mr',d.margins.right+'mm');
   regions.header.hidden=!d.headerEnabled;regions.footer.hidden=!d.footerEnabled;
   const hw=measureRegion('header',d),fw=measureRegion('footer',d);
   const fit=R.fitRegions({pageHeight:h,top:d.margins.top,bottom:d.margins.bottom,headerEnabled:d.headerEnabled,footerEnabled:d.footerEnabled,headerWanted:hw,footerWanted:fw,...R.regionSpacing(d)});
   const actualGap=(key,margin)=>d[key+'Enabled']?Math.max(0,margin-(key==='header'?fit.headerTop:R.REGION_EDGE)-fit[key+'Height']).toFixed(1)+' mm':'—';
   $('region-gap-summary').textContent='Actual gaps: H '+actualGap('header',fit.bodyTop)+' · F '+actualGap('footer',fit.bodyBottom);
   regions.header.style.top=fit.headerTop+'mm';
   paper.style.setProperty('--mt',fit.bodyTop+'mm');paper.style.setProperty('--mb',fit.bodyBottom+'mm');
   for(const k of ['header','footer']){
    regions[k].style.height=fit[k+'Height']+'mm';
    regions[k].style.overflow='auto';
    // No inner scrollbar for auto-fit content that fits; fixed height or
    // page-limit overflow stays scrollable rather than discarding content.
    if(d[k+'Mode']==='auto'&&!fit.clipped&&regions[k].scrollHeight<=regions[k].clientHeight+2)regions[k].style.overflow='hidden';
   }
   layoutWarning=fit.clipped?'Header/footer is too large for this page. Reduce its size or adjust margins.':'';
   const pages=P.paginate({paper,body:regions.body,header:regions.header,footer:regions.footer,height:h,top:fit.bodyTop,bottom:fit.bodyBottom,zoom});
   pageStackHeight=pages.totalHeight;$('page-count').textContent=pages.count===1?'Page 1 of 1':'Pages: '+pages.count;
   if(pages.warning)layoutWarning=pages.warning;
   pageSize=[w,h];applyZoom();
   $('paper-info').textContent=d.paper+' · '+w+' × '+h+' mm';overflow(d);
  }
  if(!enabled(target)){setTarget('body');clearObjects();}
  controls();
 }
 function applyZoom(){
  const [w,h]=pageSize,paper=$('doc-paper'),wrap=$('paper-wrap'),percent=Math.round(zoom*100);
  paper.style.transform='scale('+zoom+')';wrap.style.width=w*pxPerMm*zoom+'px';wrap.style.height=pageStackHeight*zoom+'px';
  updatePictureHandle();$('zoom-info').textContent=percent+'%';$('zoom-slider').value=String(percent);
  $('zoom-slider').setAttribute('aria-valuetext',percent+'%');
  $('zoom-out').disabled=percent<=MIN_ZOOM;$('zoom-in').disabled=percent>=MAX_ZOOM;
  const custom=$('zoom-custom'),preset=[...$('zoom').options].find(option=>option!==custom&&Number(option.value)===zoom);
  custom.hidden=!!preset;custom.value=String(zoom);custom.textContent=percent+'%';$('zoom').value=preset?preset.value:custom.value;
 }
 function setZoom(percent,point){
  const next=Math.min(MAX_ZOOM,Math.max(MIN_ZOOM,Math.round(percent)))/100;
  if(!Number.isFinite(next)||next===zoom)return;
  const canvas=$('doc-canvas'),paper=$('doc-paper'),viewport=canvas.getBoundingClientRect(),old=paper.getBoundingClientRect();
  const x=point?.x??viewport.left+canvas.clientWidth/2,y=point?.y??viewport.top+canvas.clientHeight/2;
  // Anchor to the document coordinate under the pointer (or canvas centre).
  const px=(x-old.left)/zoom,py=(y-old.top)/zoom;
  zoom=next;applyZoom();
  const now=paper.getBoundingClientRect();
  canvas.scrollLeft+=now.left+px*zoom-x;canvas.scrollTop+=now.top+py*zoom-y;
 }
 function scheduleLayout(){if(frame)return;frame=requestAnimationFrame(()=>{frame=0;layout();});}
 function changed(){if(!editable())return;dirty=true;state('Unsaved changes');layout();}
 function openTab(tab){if(tab!=='insert'&&penMode)togglePen(false);document.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===tab)));document.querySelectorAll('[data-panel]').forEach(p=>p.hidden=p.dataset.panel!==tab);}
 function setTarget(key){target=key;$('image-region').value=key;}
 function elementOf(node){return node?.nodeType===1?node:node?.parentElement;}
 function keyFor(node){return keys.find(k=>node&&editors[k].contains(node));}
 function clearObjects(){
  picture?.classList.remove('selected');cell?.classList.remove('active-cell');clearCellSelection();picture=null;cell=null;$('image-width').value='';controls();
 }
 function choosePicture(img){clearObjects();picture=img;picture.classList.add('selected');img.focus({preventScroll:true});$('image-width').value=img.dataset.widthMm;setTarget(keyFor(img));openTab('insert');controls();}
 const pictureHandle=document.createElement('button');
 pictureHandle.type='button';pictureHandle.className='picture-resize-handle';pictureHandle.title='Drag to resize picture';pictureHandle.setAttribute('aria-label','Resize selected picture');pictureHandle.hidden=true;document.body.append(pictureHandle);
 function updatePictureHandle(){
  // During initialization controls() runs after this handle is created.
  const img=activePicture(),canvas=$('doc-canvas').getBoundingClientRect();
  if(!img||!editable()||penMode){pictureHandle.hidden=true;return;}
  const b=img.getBoundingClientRect();pictureHandle.hidden=b.right<canvas.left||b.right>canvas.right||b.bottom<canvas.top||b.bottom>canvas.bottom;
  Object.assign(pictureHandle.style,{left:b.right+'px',top:b.bottom+'px'});
 }
 function removePicture(){
  if(!editable()||!activePicture())return;
  const img=picture,key=keyFor(img),caret=document.createRange();caret.setStartBefore(img);caret.collapse(true);img.remove();clearObjects();setSelection(key,caret);changed();
 }
 pictureHandle.addEventListener('pointerdown',e=>{
  if(!editable()||!activePicture()||e.button!==0)return;
  e.preventDefault();const box=picture.getBoundingClientRect();
  pictureDrag={img:picture,pointer:e.pointerId,x:e.clientX,y:e.clientY,width:box.width,height:box.height,old:Number(picture.dataset.widthMm)};
  pictureHandle.setPointerCapture(e.pointerId);
 });
 pictureHandle.addEventListener('pointermove',e=>{
  const d=pictureDrag;if(!d||d.pointer!==e.pointerId)return;
  e.preventDefault();const dx=e.clientX-d.x,dy=e.clientY-d.y,delta=(dx*d.width+dy*d.height)/(d.width*d.width+d.height*d.height);
  const next=Math.round(Math.max(5,Math.min(400,d.width/(zoom*pxPerMm)*(1+delta)))*10)/10;
  d.img.dataset.widthMm=String(next);d.img.style.width=next+'mm';$('image-width').value=next;updatePictureHandle();
 });
 function endPictureResize(e,cancel=false){
  const d=pictureDrag;if(!d||e&&d.pointer!==e.pointerId)return;
  pictureDrag=null;if(pictureHandle.hasPointerCapture(d.pointer))pictureHandle.releasePointerCapture(d.pointer);
  if(cancel){d.img.dataset.widthMm=String(d.old);d.img.style.width=d.old+'mm';$('image-width').value=d.old;updatePictureHandle();}
  else if(Number(d.img.dataset.widthMm)!==d.old)changed();
 }
 pictureHandle.addEventListener('pointerup',e=>endPictureResize(e));
 pictureHandle.addEventListener('pointercancel',e=>endPictureResize(e,true));
 pictureHandle.addEventListener('lostpointercapture',e=>endPictureResize(e,true));
 $('doc-canvas').addEventListener('scroll',updatePictureHandle,{passive:true});window.addEventListener('resize',updatePictureHandle);
 let cropTarget=null,cropStart=null;
 const cropEdges=['left','top','right','bottom'];
 function cropValues(){return Object.fromEntries(cropEdges.map(k=>[k,Number($('crop-'+k).value)]));}
 function cropBox(){
  const v=cropValues();if(v.left+v.right>=100||v.top+v.bottom>=100||Object.values(v).some(n=>!Number.isFinite(n)||n<0||n>95))return false;
  Object.assign($('crop-box').style,Object.fromEntries(cropEdges.map(k=>[k,v[k]+'%'])));return true;
 }
 $('crop-image').onclick=()=>{
  if(!editable()||!activePicture())return;
  cropTarget=picture;$('crop-source').src=picture.src;for(const k of cropEdges)$('crop-'+k).value=0;$('crop-error').textContent='';cropBox();$('crop-dialog').showModal();
 };
 for(const k of cropEdges)$('crop-'+k).oninput=cropBox;
 function cropPoint(e){const b=$('crop-source').getBoundingClientRect();return [Math.max(0,Math.min(100,(e.clientX-b.left)/b.width*100)),Math.max(0,Math.min(100,(e.clientY-b.top)/b.height*100))];}
 $('crop-preview').onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();cropStart=cropPoint(e);$('crop-preview').setPointerCapture(e.pointerId);};
 $('crop-preview').onpointermove=e=>{if(!cropStart)return;const [x,y]=cropPoint(e),[a,b]=cropStart;const vals=[Math.min(x,a),Math.min(y,b),100-Math.max(x,a),100-Math.max(y,b)];if(Math.abs(x-a)<5||Math.abs(y-b)<5)return;cropEdges.forEach((k,i)=>$('crop-'+k).value=Math.min(95,Math.round(vals[i])));cropBox();};
 $('crop-preview').onpointerup=$('crop-preview').onpointercancel=()=>{cropStart=null;};
 $('crop-cancel').onclick=()=>$('crop-dialog').close();$('crop-dialog').oncancel=e=>{if($('crop-apply').disabled)e.preventDefault();};
 $('crop-settings').onsubmit=async e=>{
  e.preventDefault();const img=cropTarget;if(!editable()||!img?.isConnected||!cropBox()){$('crop-error').textContent='Select a valid crop area.';return;}
  $('crop-apply').disabled=true;$('crop-cancel').disabled=true;const v=cropValues();
  try{
   await img.decode();const nw=img.naturalWidth,nh=img.naturalHeight;
   const x=Math.floor(nw*v.left/100),y=Math.floor(nh*v.top/100),w=Math.max(1,Math.floor(nw*(100-v.right)/100)-x),h=Math.max(1,Math.floor(nh*(100-v.bottom)/100)-y);
   const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');let blob,scale=1;
   for(let i=0;i<8;i++){canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));ctx.drawImage(img,x,y,w,h,0,0,canvas.width,canvas.height);blob=await new Promise(r=>canvas.toBlob(r,'image/webp',.92));if(blob&&blob.size<=R.MAX_IMAGE_BYTES)break;scale*=.72;}
   if(!blob||blob.size>R.MAX_IMAGE_BYTES)throw Error('Cropped image exceeds the size limit.');
   const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
   const oldSrc=img.src,oldWidth=img.dataset.widthMm,next=Math.max(5,Math.round(Number(oldWidth)*w/nw*10)/10);
   img.src='data:'+blob.type+';base64,'+btoa(binary);img.dataset.widthMm=String(next);img.style.width=next+'mm';
   const limit=R.validateSize(read());if(limit){img.src=oldSrc;img.dataset.widthMm=oldWidth;img.style.width=oldWidth+'mm';throw Error(limit);}
   $('crop-dialog').close();choosePicture(img);changed();
  }catch(err){$('crop-error').textContent=err.message;}
  finally{$('crop-apply').disabled=$('crop-cancel').disabled=false;}
 };
 function clearCellSelection(){if(cellSelection){for(const td of cellSelection.table.querySelectorAll('.merge-selected'))td.classList.remove('merge-selected');cellSelection=null;}}
 function chooseCell(td){if(cell===td)return;clearCellSelection();cell?.classList.remove('active-cell');cell=td;if(cell)cell.classList.add('active-cell');controls();}
 function selectCells(first,last){
  if(!first||!last||first===last||first.closest('table')!==last.closest('table'))return false;
  const table=first.closest('table'),map=R.domTableGrid(table),a=map.anchors.find(a=>a.cell===first),b=map.anchors.find(a=>a.cell===last);
  if(!a||!b)return false;clearCellSelection();
  const rect=R.selectionRect(map,a,b),selected=map.anchors.filter(a=>R.inRect(a,rect));
  selectCellAnchor(first);for(const item of selected)item.cell.classList.add('merge-selected');
  cellSelection={table,rect,count:selected.length};controls();return true;
 }
 function selectCellAnchor(td){cell?.classList.remove('active-cell');cell=td;if(td)td.classList.add('active-cell');}

 function recordSelection(){
  const sel=window.getSelection();if(!sel?.rangeCount)return;
  const range=sel.getRangeAt(0),key=keyFor(range.startContainer);
  if(!key||keyFor(range.endContainer)!==key)return;
  if(!editors[key].contains(document.activeElement))return;
  ranges[key]=range.cloneRange();
  if(activePicture())return;
  setTarget(key);
  const a=elementOf(range.startContainer),td=a?.closest('td');
  const end=elementOf(range.endContainer)?.closest('td');if(td?.closest('[data-page-gap]')||end?.closest('[data-page-gap]'))return;
  if(!range.collapsed&&td&&end&&td!==end&&td.closest('table')===end.closest('table'))selectCells(td,end);
  else if(!cellSelection||!td||cellSelection.table!==td.closest('table'))chooseCell(td&&editors[key].contains(td)?td:null);
  if(!range.collapsed){
   // Reflect the start-run's current attributes (mixed selections show
   // the start value, not a misleading invented document-wide default).
   const css=getComputedStyle(a||editors[key]);
   const font=R.fontName(css.fontFamily),size=R.fontSize(css.fontSize);
   if(font)$('font-family').value=font;if(size)$('font-size').value=String(size);
   for(const btn of document.querySelectorAll('[data-command]')){try{btn.setAttribute('aria-pressed',String(document.queryCommandState(btn.dataset.command)));}catch{btn.removeAttribute('aria-pressed');}}
  }
 }
 function rangeFor(key){
  const old=ranges[key];
  if(old&&editors[key].contains(old.startContainer)&&editors[key].contains(old.endContainer))return old.cloneRange();
  const r=document.createRange();r.selectNodeContents(editors[key]);r.collapse(false);return r;
 }
 function setSelection(key,range){editors[key].focus({preventScroll:true});const sel=window.getSelection();sel.removeAllRanges();sel.addRange(range);ranges[key]=range.cloneRange();setTarget(key);}
 function command(cmd,value){
  if(!editable()||!enabled(target))return;
  const key=target,r=rangeFor(key);
  if(r.collapsed&&!cmd.startsWith('justify')){error('Select the text you want to format first.');return;}
  setSelection(key,r);
  try{
   // Native browser commands manage selections spanning runs and cells.
   // Only the allowlisted JSON marks are saved, never the generated HTML.
   document.execCommand('styleWithCSS',false,false);
   if(cmd==='fontSize'){
    document.execCommand('fontSize',false,'7');
    for(const el of editors[key].querySelectorAll('font[size="7"]')){el.style.fontSize=value+'pt';el.removeAttribute('size');}
    for(const el of editors[key].querySelectorAll('span'))if(el.style.fontSize==='xxx-large')el.style.fontSize=value+'pt';
   }else document.execCommand(cmd,false,value??null);
   changed();
  }catch(e){error('Text formatting is unavailable in this browser.');}
 }
 function insertNode(key,node,range){
  const r=range.cloneRange();r.collapse(false);r.insertNode(node);
  const after=document.createRange();after.setStartAfter(node);after.collapse(true);setSelection(key,after);
 }
 function replaceText(key,text){
  const range=rangeFor(key);setSelection(key,range);
  // insertText is handled as a plain-text edit by the browser; never insert
  // clipboard HTML. The fallback also creates only a literal text node.
  if(!document.execCommand('insertText',false,text)){range.deleteContents();const node=document.createTextNode(text);range.insertNode(node);range.setStartAfter(node);range.collapse(true);setSelection(key,range);}
  changed();
 }
 async function decodeRaster(file){
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||!file.size||file.size>10000000)throw Error('Choose a PNG, JPEG or WebP image under 10 MB.');
  // Reject obviously invalid formats before decoding; SVG or remote URLs are not accepted.
  const head=new Uint8Array(await file.slice(0,12).arrayBuffer());
  const matches=file.type==='image/png'?head[0]===137&&head[1]===80&&head[2]===78&&head[3]===71:file.type==='image/jpeg'?head[0]===255&&head[1]===216:head[0]===82&&head[1]===73&&head[2]===70&&head[3]===70&&head[8]===87&&head[9]===69&&head[10]===66&&head[11]===80;
  if(!matches)throw Error('Invalid image file.');
  const url=URL.createObjectURL(file),image=new Image();
  try{
   image.src=url;await image.decode();
   if(!image.naturalWidth||!image.naturalHeight)throw Error('Invalid image dimensions.');
   const ratio=image.naturalWidth/image.naturalHeight;
   let scale=Math.min(1,1600/Math.max(image.naturalWidth,image.naturalHeight));
   const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');if(!ctx)throw Error('Image processing is unavailable.');
   let blob;
   for(let i=0;i<8;i++){
    canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    // WebP preserves transparency and keeps logo/image payloads small.
    blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',i<2?.92:.85));
    if(blob&&blob.size<=R.MAX_IMAGE_BYTES)break;
    scale*=.72;
   }
   if(!blob||blob.size>R.MAX_IMAGE_BYTES||!['image/png','image/jpeg','image/webp'].includes(blob.type))throw Error('Picture cannot fit the 300 KB limit.');
   const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';
   for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
   return {mime:blob.type,data:btoa(binary),ratio};
  }catch(e){throw Error(e.message||'Unable to read picture.');}finally{URL.revokeObjectURL(url);}
 }
 async function importPicture(file,key,range){
  if(!editable()||!enabled(key))return;
  try{if(R.count(read()).images>=R.MAX_IMAGES)throw Error('A document can contain up to 12 images.');}catch(e){error(e.message);return;}
  importing=true;controls();state('Preparing picture…');error('');
  try{
   const image=await decodeRaster(file),d=settings(),[w]=dimensions(d),usable=w-d.margins.left-d.margins.right;
   const isCell=elementOf(range.endContainer)?.closest('td');
   const cellMm=isCell?isCell.clientWidth/pxPerMm-8/pxPerMm:usable-2;
   const h=key==='body'?150:Math.max(12,d.margins[key==='header'?'top':'bottom']-6);
   const widthMm=Math.round(Math.max(5,Math.min(usable-2,cellMm,key==='body'?95:45,h*image.ratio))*10)/10;
   const holder=document.createElement('div');R.renderBlocks(document,holder,[{type:'image',mime:image.mime,data:image.data,widthMm}]);const img=holder.firstChild;
   if(!editors[key].contains(range.endContainer))range=rangeFor(key);
   insertNode(key,img,range);
   // Check the complete candidate before retaining the new object.
   let limit;try{limit=R.validateSize(read());}catch(e){limit=e.message;}
   if(limit){img.remove();throw Error(limit);}
   choosePicture(img);dirty=true;state('Unsaved changes');layout();
  }catch(e){state(dirty?'Unsaved changes':'All changes saved');error(e.message||'Unable to insert picture.');}
  finally{importing=false;controls();}
 }
 // Only an entirely empty text block is disposable. Objects, field chips,
 // tables and multiple explicit line breaks are never treated as placeholders.
 function emptyTextBlock(node){
  return node?.nodeType===1&&(['DIV','P','BR'].includes(node.tagName))&&
   node.dataset?.pageGap!=='true'&&!node.textContent.replace(/[ \t\u00a0\u200b\ufeff]/g,'')&&!node.querySelector('table,img,[data-field],[contenteditable=false]')&&
   node.querySelectorAll('br').length<=1;
 }
 function topChild(root,node){if(node===root)return null;while(node&&node.parentNode!==root)node=node.parentNode;return node;}
 function blankAt(root,range){
  if(!range.collapsed)return null;
  if(range.startContainer===root){
   const beside=[root.childNodes[range.startOffset],root.childNodes[range.startOffset-1]];
   return beside.find(emptyTextBlock)||null;
  }
  const block=topChild(root,range.startContainer);
  return emptyTextBlock(block)?block:null;
 }
 function neighbor(node,direction){
  let next=direction==='forward'?node?.nextSibling:node?.previousSibling;
  while(next&&(next.nodeType===3&&!next.textContent||next.dataset?.pageGap==='true'))next=direction==='forward'?next.nextSibling:next.previousSibling;
  return next;
 }
 function tableNode(node){return node?.nodeType===1&&node.tagName==='TABLE';}
 function atEdge(root,range,direction){
  const probe=document.createRange();probe.selectNodeContents(root);
  if(direction==='backward')probe.setEnd(range.startContainer,range.startOffset);
  else probe.setStart(range.startContainer,range.startOffset);
  const fragment=probe.cloneContents();
  return !fragment.textContent.replace(/[\u200b\ufeff]/g,'')&&!fragment.querySelector('table,img,[data-field]')&&fragment.querySelectorAll('br').length<=1;
 }
 // A table can temporarily sit inside a browser-generated paragraph until
 // the next save/reopen. Walk the caret boundary without crossing actual text.
 function boundaryNeighbor(root,range,direction){
  let node=range.startContainer,offset=range.startOffset;
  if(node.nodeType===3){
   if(offset!==(direction==='backward'?0:node.length))return null;
  }else{
   const beside=node.childNodes[offset-(direction==='backward'?1:0)];
   if(beside)return beside;
  }
  while(node&&node!==root){
   const beside=neighbor(node,direction);if(beside)return beside;
   node=node.parentNode;
  }
  return null;
 }
 // A cell's legacy phantom line can be an empty paragraph or a paragraph
 // containing the serialized placeholder newline. Never remove a real text
 // run, multiple line breaks, picture or field.
 function fieldGap(node){
  return node?.nodeType===1&&['DIV','P','BR'].includes(node.tagName)&&
   /^[ \t\u00a0\u200b\ufeff]*(?:\n[ \t\u00a0\u200b\ufeff]*)?$/.test(node.textContent)&&
   !node.querySelector('table,img,[data-field],[contenteditable=false]')&&
   node.querySelectorAll('br').length<=1;
 }
 function fieldAtBoundary(node,direction){
  if(!node)return null;
  if(node.nodeType===3)return null;
  if(node.matches?.('.doc-field[data-field]'))return node;
  if(node.matches?.('table,td,img,br'))return null;
  const children=Array.from(node.childNodes||[]);
  if(direction==='backward')children.reverse();
  for(const child of children){
   if(child.nodeType===3&&!child.textContent)continue;
   return fieldAtBoundary(child,direction);
  }
  return null;
 }
 function protectFieldDelete(key,event,range,scope,direction){
  if(!range.collapsed){
   if([...scope.querySelectorAll('.doc-field')].some(chip=>range.intersectsNode(chip))){
    event.preventDefault();error('Click the field and use Remove field to delete it.');return true;
   }
   return false;
  }
  // Remove a disposable line adjacent to a field before native Backspace
  // can delete the non-editable chip. Restrict the operation to this cell/region.
  let candidates=[];
  if(range.startContainer===scope)candidates=[scope.childNodes[range.startOffset],scope.childNodes[range.startOffset-1]];
  else candidates=[topChild(scope,range.startContainer)];
  // A browser may also position the caret just inside a wrapper around a chip.
  const ancestor=elementOf(range.startContainer);
  if(ancestor&&ancestor!==scope&&fieldGap(ancestor))candidates.push(ancestor);
  for(const gap of candidates.filter(fieldGap)){
   const before=fieldAtBoundary(neighbor(gap,'backward'),'backward'),after=fieldAtBoundary(neighbor(gap,'forward'),'forward');
   const chip=before||after;
   if(!chip)continue;
   event.preventDefault();gap.remove();
   const caret=document.createRange();if(before)caret.setStartAfter(chip);else caret.setStartBefore(chip);
   caret.collapse(true);setSelection(key,caret);changed();return true;
  }
  // Do not cross the cell boundary or let a collapsed delete consume a chip.
  // Explicit field removal remains available in its settings dialog.
  const adjacent=boundaryNeighbor(scope,range,direction);
  if(fieldAtBoundary(adjacent,direction)||elementOf(range.startContainer)?.closest('.doc-field')){
   event.preventDefault();return true;
  }
  // The browser can resolve a visual caret to a wider deletion range
  // (e.g. Ctrl+Backspace or around a non-editable inline object).
  for(const targetRange of event.getTargetRanges?.()||[]){
   const probe=document.createRange();probe.setStart(targetRange.startContainer,targetRange.startOffset);probe.setEnd(targetRange.endContainer,targetRange.endOffset);
   if([...scope.querySelectorAll('.doc-field')].some(chip=>probe.intersectsNode(chip))){
    event.preventDefault();return true;
   }
  }
  return false;
 }
 function protectTableDelete(key,event,kind=event.inputType){
  if(!kind?.startsWith('delete'))return;
  const root=editors[key],selection=window.getSelection();
  if(!selection?.rangeCount)return;
  const range=selection.getRangeAt(0);
  if(!root.contains(range.startContainer)||!root.contains(range.endContainer))return;
  const startCell=elementOf(range.startContainer)?.closest('td'),endCell=elementOf(range.endContainer)?.closest('td');
  const direction=kind.includes('Backward')?'backward':'forward';
  if(protectFieldDelete(key,event,range,startCell&&startCell===endCell?startCell:root,direction))return;
  if(!range.collapsed){
   // Normal text deletion inside a single cell is safe. Structural selections
   // crossing a table must use the explicit Remove table/row/column controls.
   if(startCell&&startCell===endCell)return;
   if([...root.querySelectorAll('table')].some(table=>range.intersectsNode(table))){
    event.preventDefault();error('Use Remove table, Remove row or Remove column to delete table structure.');
   }
   return;
  }
  if(startCell){
   if(atEdge(startCell,range,direction))event.preventDefault();
   return;
  }
  const blank=blankAt(root,range);
  if(blank){
   const before=neighbor(blank,'backward'),after=neighbor(blank,'forward'),table=tableNode(after)?after:tableNode(before)?before:null;
   if(table){
    event.preventDefault();blank.remove();clearObjects();
    const anchors=R.domTableGrid(table).anchors,td=(table===after?anchors[0]:anchors.at(-1)).cell;
    const caret=document.createRange();caret.selectNodeContents(td);caret.collapse(table===after);setSelection(key,caret);chooseCell(td);changed();return;
   }
  }
  const block=topChild(root,range.startContainer);
  let adjacent=null;
  if(range.startContainer===root)adjacent=root.childNodes[range.startOffset-(direction==='backward'?1:0)];
  else if(block&&atEdge(block,range,direction))adjacent=neighbor(block,direction);
  if(tableNode(adjacent)||tableNode(boundaryNeighbor(root,range,direction)))event.preventDefault();
 }
 function insertTable(){
  if(!editable()||!enabled(target))return;
  const key=target,range=rangeFor(key);
  if(elementOf(range.endContainer)?.closest('td')){error('Nested tables are not supported. Click outside the existing table.');return;}
  let table,replaced=null;try{
   const block=R.makeTable(Number($('table-rows').value),Number($('table-cols').value)),holder=document.createElement('div');R.renderBlocks(document,holder,[block]);table=holder.firstChild;
   // Replace a blank paragraph instead of leaving a phantom line above a
   // new table. Existing non-empty text/formatting is left in place.
   replaced=blankAt(editors[key],range);
   if(replaced)replaced.replaceWith(table);else insertNode(key,table,range);
   const message=R.validateSize(read());if(message)throw Error(message);
   const td=table.rows[0].cells[0],r=document.createRange();r.selectNodeContents(td);r.collapse(true);setSelection(key,r);chooseCell(td);changed();
  }catch(e){if(replaced&&table?.isConnected)table.replaceWith(replaced);else table?.remove();ranges[key]=null;error(e.message);}
 }
 function nonEmpty(cells){return cells.some(td=>td.textContent.trim()||td.querySelector('img'));}
 function tableAction(action,options={}){
  if(!editable()||!activeCell()||tableDrag)return;
  const td=cell,table=td.closest('table'),key=keyFor(table);
  let replacement=null;
  try{
   const model=R.readTable(table),map=R.domTableGrid(table),a=map.anchors.find(a=>a.cell===td);
   let nextRow=a.row,nextCol=a.col,next;
   if(action.startsWith('border-')){
    const rect=cellSelection?.table===table?cellSelection.rect:a;
    next=R.changeBorders(model,rect,action.slice(7));
    R.paintBorders(table,next);changed();return;
   }
   if(action==='remove-table'){
    if(nonEmpty(Array.from(table.querySelectorAll('td')))&&!confirm('Remove this table and all its contents?'))return;
    table.remove();clearObjects();ranges[key]=null;changed();return;
   }
   if(action==='merge-cells'){
    if(!cellSelection||cellSelection.table!==table)return;
    next=R.mergeCells(model,cellSelection.rect);nextRow=cellSelection.rect.row;nextCol=cellSelection.rect.col;
   }else if(action==='distribute-cols'||action==='distribute-rows'){
    if(!cellSelection||cellSelection.table!==table)return;
    next=R.distributeTracks(model,cellSelection.rect,action==='distribute-cols'?'col':'row',R.logicalRows(table).map(r=>r.getBoundingClientRect().height/zoom/pxPerMm));
    nextRow=cellSelection.rect.row;nextCol=Math.min(cellSelection.rect.col,next.rows[0].length-1);
   }else if(action==='draw-divider'){
    next=R.drawDivider(model,options.axis,options.cut,options.targets,options.measuredRows);
    if(next===model)return;
   }else if(action==='split-custom'){
    next=R.partitionCell(model,a.row,a.col,options.axis,options.count,options.fraction??null,R.logicalRows(table).map(r=>r.getBoundingClientRect().height/zoom/pxPerMm));
   }else if(action==='split-cells'||action==='split-rows'){
    next=R.splitCell(model,a.row,a.col,action==='split-rows'?'row':'col');
   }else{
    const axis=action.endsWith('row')?'row':'col',insert=action.startsWith('add'),coord=axis==='row'?a.row:a.col,span=axis==='row'?a.rowSpan:a.colSpan;
    const index=insert?coord+span:coord,result=R.editTrack(model,axis,index,insert,a.row+a.rowSpan-1);
    const meaningful=result.removed.some(b=>b.type!=='paragraph'||b.runs.some(run=>run.text.trim()));
    if(meaningful&&!confirm('Remove this '+axis+' and its contents?'))return;
    next=result.block;
    if(axis==='row')nextRow=Math.min(index,next.rows.length-1);else nextCol=Math.min(index,next.rows[0].length-1);
   }
   const holder=document.createElement('div');R.renderBlocks(document,holder,[next]);replacement=holder.firstChild;
   table.replaceWith(replacement);
   const message=R.validateSize(read());if(message)throw Error(message);
   clearObjects();ranges[key]=null;
   const selected=R.domTableGrid(replacement).grid[nextRow][nextCol].cell,caret=document.createRange();
   caret.selectNodeContents(selected);caret.collapse(false);setSelection(key,caret);chooseCell(selected);changed();
  }catch(e){
   if(replacement?.isConnected){replacement.replaceWith(table);clearObjects();ranges[key]=null;layout();}
   error(e.message);
  }
 }
 function togglePen(on){
  penMode=on&&editable();$('draw-table-cut').setAttribute('aria-pressed',String(penMode));$('doc-paper').classList.toggle('draw-divider-mode',penMode);
  if(!penMode&&penDrag){const d=penDrag;penDrag=null;d.line.remove();if(d.editor.hasPointerCapture(d.pointer))d.editor.releasePointerCapture(d.pointer);}
 }
 function penStart(e,editor){
  if(!penMode||!editable()||e.button!==0)return false;
  e.preventDefault();e.stopPropagation();
  const td=e.target.closest?.('td');if(!td||td.closest('[data-page-gap]'))return true;
  if(penDrag)return true;
  const table=td.closest('table'),map=R.domTableGrid(table),rows=R.logicalRows(table),sizing=R.readTableSizing(table);
  const box=td.getBoundingClientRect(),line=document.createElement('div');line.className='table-divider-preview';line.hidden=true;document.body.append(line);
  const measuredRows=rows.map(r=>r.getBoundingClientRect().height/zoom/pxPerMm);
  const colEdges=[0],rowEdges=[0];
  for(const w of sizing.columnWidths||R.equalWidths(map.cols))colEdges.push(colEdges.at(-1)+w);
  for(const h of measuredRows)rowEdges.push(rowEdges.at(-1)+Math.max(50,Math.round(h*10)));
  penDrag={td,table,map,rows,box,line,colEdges,rowEdges,measuredRows,x:e.clientX,y:e.clientY,pointer:e.pointerId,editor};editor.setPointerCapture(e.pointerId);return true;
 }
 function penMove(e){
  const d=penDrag;if(!d||e.pointerId!==d.pointer)return;
  e.preventDefault();
  const dx=e.clientX-d.x,dy=e.clientY-d.y;
  d.axis=Math.abs(dy)>=Math.abs(dx)?'col':'row';
  const vertical=d.axis==='col',axis=vertical?'col':'row',span=axis+'Span',cross=vertical?(d.x+e.clientX)/2:(d.y+e.clientY)/2;
  const from=vertical?Math.min(d.y,e.clientY):Math.min(d.x,e.clientX),to=vertical?Math.max(d.y,e.clientY):Math.max(d.x,e.clientX);
  const {line,table,map}=d,tableBox=table.getBoundingClientRect();
  const edges=vertical?d.colEdges:d.rowEdges;
  d.valid=false;line.hidden=true;
  if(Math.hypot(dx,dy)<10||cross<=(vertical?tableBox.left:tableBox.top)||cross>=(vertical?tableBox.right:tableBox.bottom))return;
  // Do not cut through the page break spacer or draw into another table.
  if(vertical&&Array.from(table.rows).some(r=>r.dataset.pageGap==='true'&&r.getBoundingClientRect().bottom>from&&r.getBoundingClientRect().top<to))return;
  const candidates=map.anchors.map(a=>({a,b:a.cell.getBoundingClientRect()})).filter(({b})=>{
   const first=vertical?b.top:b.left,last=vertical?b.bottom:b.right;
   const lo=vertical?b.left:b.top,hi=vertical?b.right:b.bottom;
   return Math.min(to,last)-Math.max(from,first)>1&&cross>lo+1&&cross<hi-1;
  });
  if(!candidates.length)return;
  // Read coordinates from a rendered cell (at arbitrary zoom), then use
  // a single integer grid position for all cells touched by the stroke.
  let cut;
  if(vertical){
   const ref=candidates[0],a=ref.a,b=ref.b;
   cut=Math.round(edges[a.col]+(edges[a.col+a.colSpan]-edges[a.col])*(cross-b.left)/b.width);
  }else{
   const index=d.rows.findIndex(r=>{const b=r.getBoundingClientRect();return cross>=b.top&&cross<=b.bottom;});
   if(index<0)return;const b=d.rows[index].getBoundingClientRect();
   cut=Math.round(edges[index]+(edges[index+1]-edges[index])*(cross-b.top)/b.height);
  }
  // Snap drawing to an existing grid edge within two screen pixels, so
  // pen strokes can extend an existing border rather than make a sliver.
  const near=vertical?2*R.WIDTH_TOTAL/tableBox.width:2/zoom/pxPerMm*10;
  const nearest=edges.reduce((a,b)=>Math.abs(a-cut)<=Math.abs(b-cut)?a:b);
  if(Math.abs(nearest-cut)<=near)cut=nearest;
  const targets=candidates.filter(({a})=>edges[a[axis]]<cut&&cut<edges[a[axis]+a[span]]);
  if(!targets.length)return;
  const min=vertical?100:50;
  if(targets.some(({a})=>cut-edges[a[axis]]<min||edges[a[axis]+a[span]]-cut<min))return;
  d.cut=cut;d.targets=targets.map(({a})=>({row:a.row,col:a.col}));d.valid=true;
  const canvas=$('doc-canvas').getBoundingClientRect();
  const start=Math.max(vertical?canvas.top:canvas.left,Math.min(...targets.map(({b})=>vertical?b.top:b.left)));
  const end=Math.min(vertical?canvas.bottom:canvas.right,Math.max(...targets.map(({b})=>vertical?b.bottom:b.right)));
  if(end<=start){d.valid=false;return;}
  const ref=targets[0],a=ref.a,b=ref.b;
  const x=vertical?b.left+b.width*(cut-edges[a.col])/(edges[a.col+a.colSpan]-edges[a.col]):start;
  const y=vertical?start:cross;
  line.hidden=false;Object.assign(line.style,{left:x+'px',top:y+'px',width:(vertical?2:end-start)+'px',height:(vertical?end-start:2)+'px'});
 }
 function penEnd(e,cancel=false){
  const d=penDrag;if(!d||e.pointerId!==d.pointer)return;
  if(!cancel)penMove(e);penDrag=null;d.line.remove();
  if(d.editor.hasPointerCapture(d.pointer))d.editor.releasePointerCapture(d.pointer);
  if(!cancel&&d.valid&&d.td.isConnected){chooseCell(d.td);tableAction('draw-divider',{axis:d.axis,cut:d.cut,targets:d.targets,measuredRows:d.measuredRows});}
 }
 $('draw-table-cut').onclick=()=>togglePen(!penMode);
 $('split-custom').onclick=()=>{if(editable()&&activeCell()){$('split-count').value=2;$('split-dialog').showModal();}};
 $('split-cancel').onclick=()=>$('split-dialog').close();
 $('split-settings').onsubmit=e=>{e.preventDefault();const count=Number($('split-count').value),axis=$('split-axis').value;$('split-dialog').close();tableAction('split-custom',{axis,count});};
 // Pointer resizing uses screen coordinates; stored widths are ratios and
 // row minimum heights are expressed in mm regardless of canvas zoom.
 function resizeEdge(e,root){
  if(!editable()||e.pointerType==='touch'||e.target.closest?.('.doc-picture,.doc-field'))return null;
  const td=e.target.closest?.('td');if(!td||!root.contains(td)||td.closest('[data-page-gap]'))return null;
  const table=td.closest('table'),rect=td.getBoundingClientRect(),threshold=Math.min(7,Math.max(2,5*zoom));
  const map=R.domTableGrid(table),a=map.anchors.find(a=>a.cell===td),cols=map.cols,ci=a.col,ri=a.row;
  const candidates=[];
  if(ci>0)candidates.push({axis:'col',index:ci-1,side:1,borderX:rect.left,distance:Math.abs(e.clientX-rect.left)});
  if(ci+a.colSpan<cols)candidates.push({axis:'col',index:ci+a.colSpan-1,side:0,borderX:rect.right,distance:Math.abs(e.clientX-rect.right)});
  if(ri>0)candidates.push({axis:'row',index:ri-1,distance:Math.abs(e.clientY-rect.top)});
  candidates.push({axis:'row',index:ri+a.rowSpan-1,distance:Math.abs(e.clientY-rect.bottom)});
  const hit=candidates.sort((a,b)=>a.distance-b.distance)[0];
  return hit&&hit.distance<=threshold?{...hit,table,td,root,row:ri}:null;
 }
 function cursor(root,axis){
  root.classList.toggle('doc-resize-col',axis==='col');root.classList.toggle('doc-resize-row',axis==='row');
 }
 function beginResize(e,root){
  if(tableDrag||e.button!==0)return;
  const edge=resizeEdge(e,root);if(!edge)return;
  e.preventDefault();e.stopPropagation();
  const {table,axis,index}=edge,original=R.readTableSizing(table);
  tableDrag={...edge,original,pointerId:e.pointerId,x:e.clientX,y:e.clientY,width:table.getBoundingClientRect().width,
   rowMm:R.logicalRows(table)[index]?.getBoundingClientRect().height/zoom/pxPerMm,
   heights:original.rowHeights||Array(R.logicalRows(table).length).fill(null)};
  if(axis==='col'){
   try{
    const drag=tableDrag;drag.model=R.readTable(table);drag.minWidth=Math.ceil(24*R.WIDTH_TOTAL/(drag.width/zoom));
    drag.result=R.resizeColumnBoundary(drag.model,drag.row,index+1,0,drag.minWidth);
    drag.guide=document.createElement('div');drag.guide.className='table-divider-preview';drag.guide.hidden=true;document.body.append(drag.guide);
   }catch(err){tableDrag=null;error(err.message);return;}
  }
  root.setPointerCapture(e.pointerId);cursor(root,axis);
  document.body.classList.add('doc-table-dragging',axis==='col'?'doc-drag-col':'doc-drag-row');
 }
 function moveResize(e){
  const drag=tableDrag;if(!drag||e.pointerId!==drag.pointerId)return;
  e.preventDefault();
  const {table,axis,index,original}=drag;
  if(axis==='col'){
   try{
    const delta=Math.round((e.clientX-drag.x)*R.WIDTH_TOTAL/drag.width);
    drag.result=R.resizeColumnBoundary(drag.model,drag.row,index+1,delta,drag.minWidth,e.altKey?0:Math.round(8*R.WIDTH_TOTAL/drag.width));drag.error=null;
    const {position,old,firstRow,lastRow,snapped}=drag.result,rows=R.logicalRows(table),canvas=$('doc-canvas').getBoundingClientRect();
    const top=Math.max(canvas.top,rows[firstRow].getBoundingClientRect().top),bottom=Math.min(canvas.bottom,rows[lastRow].getBoundingClientRect().bottom);
    const x=drag.borderX+(position-old)*drag.width/R.WIDTH_TOTAL;
    drag.guide.classList.toggle('snapped',snapped);
    drag.guide.hidden=position===old||bottom<=top||x<canvas.left||x>canvas.right;
    Object.assign(drag.guide.style,{left:x+'px',top:top+'px',height:Math.max(0,bottom-top)+'px',width:'2px'});
   }catch(err){drag.error=err;drag.guide.hidden=true;}
  }else{
   const delta=(e.clientY-drag.y)/zoom/pxPerMm;
   if(Math.abs(delta)<.05){R.setTableSizing(table,original);return;}
   const heights=[...drag.heights];
   heights[index]=Math.round(Math.min(R.MAX_ROW_MM,Math.max(R.MIN_ROW_MM,drag.rowMm+delta))*10)/10;
   R.setTableSizing(table,{...original,rowHeights:heights});
  }
 }
 function endResize(e,cancel=false){
  const drag=tableDrag;if(!drag||(e&&e.pointerId!==drag.pointerId))return;
  if(!cancel&&e&&drag.axis==='col')moveResize(e);
  tableDrag=null;
  drag.guide?.remove();
  const {root,table,original,pointerId}=drag;
  if(root.hasPointerCapture(pointerId))root.releasePointerCapture(pointerId);
  document.body.classList.remove('doc-table-dragging','doc-drag-col','doc-drag-row');cursor(root,null);
  if(drag.axis==='col'){
   if(cancel||!editable())return;
   if(drag.error){error(drag.error.message);return;}
   if(drag.result.block===drag.model)return;
   let replacement=null;const key=keyFor(table);
   try{
    const holder=document.createElement('div');R.renderBlocks(document,holder,[drag.result.block]);replacement=holder.firstChild;
    table.replaceWith(replacement);
    const message=R.validateSize(read());if(message)throw Error(message);
    clearObjects();ranges[key]=null;
    const widths=drag.result.block.columnWidths;
    let boundary=0,sum=0;while(sum<drag.result.position)sum+=widths[boundary++];
    const selected=R.domTableGrid(replacement).grid[drag.row][boundary-1+drag.side].cell,caret=document.createRange();
    caret.selectNodeContents(selected);caret.collapse(false);setSelection(key,caret);chooseCell(selected);changed();
   }catch(err){
    if(replacement?.isConnected){replacement.replaceWith(table);clearObjects();ranges[key]=null;layout();}
    error(err.message);
   }
   return;
  }
  if(cancel||!editable()){R.setTableSizing(table,original);return;}
  const current=R.readTableSizing(table);
  if(JSON.stringify(current)===JSON.stringify(original))return;
  try{const message=R.validateSize(read());if(message)throw Error(message);changed();}
  catch(err){R.setTableSizing(table,original);error(err.message);}
 }
 function populate(d){
  const rich=R.convert(d);fieldVersion=rich.version;namingRule=rich.namingRule;formAccess=rich.formAccess;
  $('paper').value=rich.paper;$('orientation').value=rich.orientation;
  for(const s of sides)$(s).value=rich.margins[s];
  for(const k of ['header','footer']){$(k+'-enabled').checked=rich[k+'Enabled'];$(k+'-mode').value=rich[k+'Mode'];$(k+'-height').value=rich[k+'Height'];$(k+'-gap').value=rich[k+'Gap']??R.DEFAULT_REGION_GAP;}
  $('region-spacing').value=rich.regionSpacing||'margins';$('header-position').value=R.headerPosition(rich);headerPositionChosen=rich.headerPlacement!==undefined;$('footer-position').value=rich.footerPlacement||'body';
  for(const k of keys){editors[k].replaceChildren();R.renderBlocks(document,editors[k],rich[k]);}
  ranges={};clearObjects();
 }
 async function request(url,opts){const res=await fetch(url,{cache:'no-store',...opts});let data;try{data=await res.json();}catch{throw Error('Unexpected server response. Please sign in again.');}if(!res.ok||!data.success)throw Object.assign(Error(data.message||'Request failed.'),{status:res.status});return data;}
 async function save(){
  if(!editable()||!dirty||tableDrag||pictureDrag)return;
  layout();if(!valid)return;
  let document;try{document=read();}catch(e){error(e.message);return;}
  saving=true;controls();state('Saving…');error('');
  try{const result=await request('/api/documents/'+id,{method:'PUT',headers:{'Content-Type':'application/vnd.luqtech.document+json'},body:JSON.stringify({document,revision})});revision=result.revision;dirty=false;state('All changes saved');}
  catch(e){state('Not saved');error(e.message);if([401,402,403,404].includes(e.status)){canEdit=false;$('doc-access').textContent='Access changed — unsaved content retained on this page.';}}
  finally{saving=false;controls();}
 }
 for(const key of keys){
  const editor=editors[key];
  editor.addEventListener('pointerdown',e=>{
   if(penStart(e,editor))return;
   const td=e.target.closest?.('td');
   if(editable()&&e.shiftKey&&e.button===0&&activeCell()&&td&&td!==cell&&td.closest('table')===cell.closest('table')){
    e.preventDefault();e.stopPropagation();selectCells(cell,td);return;
   }
   if(!e.shiftKey&&cellSelection){clearCellSelection();controls();}beginResize(e,editor);
  },true);
  editor.addEventListener('pointermove',e=>{if(penDrag)penMove(e);else if(penMode)return;else if(tableDrag)moveResize(e);else cursor(editor,resizeEdge(e,editor)?.axis);});
  editor.addEventListener('pointerleave',()=>{if(!tableDrag)cursor(editor,null);});
  editor.addEventListener('pointerup',e=>{if(penDrag)penEnd(e);else endResize(e);});
  editor.addEventListener('pointercancel',e=>{if(penDrag)penEnd(e,true);else endResize(e,true);});
  editor.addEventListener('lostpointercapture',e=>{if(penDrag)penEnd(e,true);else endResize(e,true);});
  editor.addEventListener('focus',()=>{if(target!==key)clearObjects();setTarget(key);});
  editor.addEventListener('input',()=>{clearCellSelection();if(picture&&!activePicture())clearObjects();changed();});
  editor.addEventListener('click',e=>{if(penMode){e.preventDefault();e.stopImmediatePropagation();return;}if(e.shiftKey&&cellSelection)return;setTarget(key);const img=e.target.closest?.('.doc-picture');if(img){choosePicture(img);return;}if(picture)clearObjects();const td=e.target.closest?.('td')||null;if(td?.closest('[data-page-gap]'))return;if(!cellSelection)chooseCell(td);recordSelection();});
  editor.addEventListener('keydown',e=>{
   if(editable()&&activePicture()&&['Delete','Backspace'].includes(e.key)&&!e.ctrlKey&&!e.metaKey&&!e.altKey){e.preventDefault();removePicture();return;}
   if(e.target.matches?.('.doc-picture')&&(e.key==='Enter'||e.key===' ')){e.preventDefault();choosePicture(e.target);return;}
   if(editable()&&!e.isComposing&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&['Delete','Backspace'].includes(e.key))protectTableDelete(key,e,e.key==='Backspace'?'deleteContentBackward':'deleteContentForward');
  });
  editor.addEventListener('load',e=>{if(e.target.matches?.('.doc-picture'))scheduleLayout();},true);
  editor.addEventListener('error',e=>{if(e.target.matches?.('.doc-picture'))error('A picture cannot be displayed. Its stored data has not been removed.');},true);
  editor.addEventListener('beforeinput',e=>{if(!editable()||['insertFromDrop','insertFromPaste','insertFromPasteAsQuotation'].includes(e.inputType)){e.preventDefault();return;}protectTableDelete(key,e);});
  editor.addEventListener('dragover',e=>e.preventDefault());editor.addEventListener('drop',e=>e.preventDefault());
  editor.addEventListener('paste',e=>{
   e.preventDefault();if(!editable())return;recordSelection();
   const item=Array.from(e.clipboardData?.items||[]).find(i=>i.kind==='file'&&i.type.startsWith('image/'));
   const file=item?.getAsFile()||Array.from(e.clipboardData?.files||[]).find(f=>f.type.startsWith('image/'));
   if(file){void importPicture(file,key,rangeFor(key));return;}
   const text=e.clipboardData?.getData('text/plain');if(text)replaceText(key,text);
  });
 }
 document.addEventListener('selectionchange',recordSelection);
 document.querySelectorAll('[data-tab]').forEach(btn=>btn.addEventListener('click',()=>openTab(btn.dataset.tab)));
 document.querySelectorAll('[data-command]').forEach(btn=>{btn.addEventListener('mousedown',e=>e.preventDefault());btn.onclick=()=>command(btn.dataset.command);});
 $('font-family').onchange=()=>command('fontName',$('font-family').value);$('font-size').onchange=()=>command('fontSize',$('font-size').value);
 settingsControls.forEach(el=>el.addEventListener('input',()=>{
  if(el.id==='header-position')headerPositionChosen=true;
  if(el.id==='header-gap'&&!headerPositionChosen){$('header-position').value='body';headerPositionChosen=true;}
  changed();
 }));
 $('reset-margins').onclick=()=>{for(const s of sides)$(s).value='25.4';changed();};
 $('doc-body-focus').onclick=()=>setSelection('body',rangeFor('body'));
 $('doc-select-all').onclick=()=>{const r=document.createRange();r.selectNodeContents(editors.body);setSelection('body',r);};
 $('image-region').onchange=()=>{setTarget($('image-region').value);clearObjects();controls();};
 $('insert-image').onclick=()=>{if(editable()&&enabled(target))$('image-input').click();};
 $('image-input').onchange=()=>{const file=$('image-input').files?.[0];$('image-input').value='';if(file)void importPicture(file,target,rangeFor(target));};
 $('image-width').onchange=()=>{if(!editable()||!activePicture())return;const v=Number($('image-width').value);if(!$('image-width').value||!Number.isFinite(v)||v<5||v>400||Math.abs(v*10-Math.round(v*10))>1e-7){$('image-width').value=picture.dataset.widthMm;error('Image width must be 5–400 mm.');return;}picture.dataset.widthMm=String(v);picture.style.width=v+'mm';changed();};
 $('remove-image').onclick=removePicture;
 for(const b of document.querySelectorAll('[data-border]'))b.onclick=()=>tableAction('border-'+b.dataset.border);
 $('insert-table').onclick=insertTable;for(const b of tableControls)b.addEventListener('mousedown',e=>e.preventDefault());for(const action of ['add-row','add-col','remove-row','remove-col','remove-table','merge-cells','split-cells','split-rows','distribute-cols','distribute-rows'])$(action).onclick=()=>tableAction(action);
 const namingEditor=window.LuqtechNamingDesigner.create({getDocument:read,getScope:()=>documentScope,loadSources:()=>request('/api/documents/'+id+'/naming-sources'),onApply:rule=>{
  if(!editable())throw Error('Document is read-only.');
  if(JSON.stringify(rule)===JSON.stringify(namingRule))return;
  namingRule=rule;if(rule)fieldVersion=Math.max(fieldVersion,rule.components.some(p=>p.sequenceScope!==undefined)?9:rule.components.some(p=>p.valueFormat)?7:6);changed();
 }});
 $('naming-rule').onclick=()=>{if(editable())try{namingEditor.show();}catch(e){error(e.message);}};
 const accessEditor=window.LuqtechFormAccessDesigner.create({getPolicy:()=>formAccess,getScope:()=>documentScope,loadSources:()=>request('/api/documents/'+id+'/form-access-sources'),onApply:value=>{
  if(!editable())throw Error('Document is read-only.');
  if(JSON.stringify(value)===JSON.stringify(formAccess))return;
  formAccess=value;fieldVersion=Math.max(fieldVersion,10);changed();
 }});
 $('form-permissions').onclick=()=>{if(editable())void accessEditor.show();};
 let publishing=false;
 let outputFolderChosen=false;
 function refreshOutputSettings(){
  const pdf=$('publish-format').value==='pdf';
  if(pdf)$('publish-mode').value='copy';
  $('publish-mode').options[0].disabled=pdf;
  const copy=$('publish-mode').value==='copy';
  $('publish-output-section').hidden=!copy;
  $('publish-access-mode-note').textContent=copy?(pdf?'Direct PDF output requires both Fill & Save and Export PDF permission (signature forms save a record first).':'Each user creates a separate record; the template stays blank.'):'One shared record: the first authorized saver becomes its owner. Choose Create new copy for multiple staff reports.';
  $('publish-output-folder').required=copy;
  if(!outputFolderChosen)$('publish-output-folder').value=$('publish-folder').value;
 }
 $('publish-format').onchange=refreshOutputSettings;
 $('publish-mode').onchange=refreshOutputSettings;
 $('publish-folder').onchange=refreshOutputSettings;
 $('publish-output-folder').onchange=()=>{outputFolderChosen=true;};
 $('publish-form').onclick=async()=>{
  if(!editable()||publishing)return;
  if(dirty){error('Save document first, then choose Save as Form.');return;}
  if(Smart.systemFields(read()).length&&!namingRule){error('Configure custom Naming Rules before publishing a Document Number system field.');return;}
  $('publish-name').value=$('doc-name').textContent;
  $('publish-folder').replaceChildren();$('publish-output-folder').replaceChildren();
  const signatureTemplate=R.Smart.fields(read()).some(f=>f.kind==='signature');
  $('publish-signature-hint').hidden=!signatureTemplate;
  $('publish-naming-hint').hidden=!namingRule;
  const accessPolicy=formAccess||window.LuqtechFormAccess.defaults(),labels=accessEditor.labels;
  $('publish-access-hint').textContent='Fill & Save: '+labels[accessPolicy.fill.mode]+' · Export PDF: '+labels[accessPolicy.export.mode]+(formAccess?'':' (default for this new publication).');
  $('publish-output-naming-help').textContent=namingRule?'New files receive their own document number when saved.':'New files use the form name with a numbered suffix, for example Report - 001.pdf.';
  $('publish-format').value='lqform';$('publish-mode').value=signatureTemplate||documentScope==='company'?'copy':'update';outputFolderChosen=false;refreshOutputSettings();
  $('publish-error').textContent='Loading writable folders…';
  $('publish-confirm').disabled=true;
  $('publish-dialog').showModal();
  try{
   const data=await request('/api/workspace/forms/destinations/'+id);
   for(const folder of data.folders){
    const option=new Option(folder.name,String(folder.id));
    $('publish-folder').add(option);$('publish-output-folder').add(new Option(folder.name,String(folder.id)));
   }
   if(data.folders.some(f=>f.id===data.parent_folder_id))$('publish-folder').value=String(data.parent_folder_id);
   refreshOutputSettings();
   $('publish-error').textContent=data.folders.length?'':'No writable folder available.';
   $('publish-confirm').disabled=!data.folders.length;
  }catch(e){$('publish-error').textContent=e.message;}
 };
 $('publish-cancel').onclick=()=>{if(!publishing)$('publish-dialog').close();};
 $('publish-dialog').oncancel=event=>{if(publishing)event.preventDefault();};
 $('publish-settings').onsubmit=async event=>{
  event.preventDefault();
  if(!editable()||dirty||publishing)return;
  publishing=true;$('publish-confirm').disabled=true;$('publish-cancel').disabled=true;
  $('publish-error').textContent='Creating form…';
  try{
   const result=await request('/api/workspace/forms/publish',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({source_id:id,revision,form_access_default:true,folder_id:Number($('publish-folder').value),name:$('publish-name').value,output:{format:$('publish-format').value,mode:$('publish-mode').value,folder_id:$('publish-mode').value==='copy'?Number($('publish-output-folder').value):null}})});
   location.href='/luqform.html?id='+encodeURIComponent(result.id);
  }catch(e){$('publish-error').textContent=e.message;}
  finally{publishing=false;$('publish-confirm').disabled=false;$('publish-cancel').disabled=false;}
 };
 const Smart=R.Smart,Widgets=window.LuqtechSmartWidgets;
 let fieldTarget,signerSearchGeneration=0,selectedSigners=new Set(),signerMembers=new Map(),signerResults=[];
 const memberLabel=id=>signerMembers.get(id)?.name||'Member LQT-'+id.padStart(6,'0');
 function renderSignerMembers(){
  const selected=$('signature-selected'),results=$('signature-member-results');
  selected.replaceChildren();results.replaceChildren();
  function row(memberId,chosen){
   const member=signerMembers.get(memberId),el=document.createElement('div');el.className='signature-member-row';
   const info=document.createElement('div'),name=document.createElement('strong'),meta=document.createElement('small');
   name.textContent=memberLabel(memberId);
   meta.textContent='LQT-'+memberId.padStart(6,'0')+(member?' · '+(member.is_admin?'Admin':'User')+(member.position?' · '+member.position:''):' · unavailable or not loaded');
   info.append(name,meta);
   const button=document.createElement('button');button.type='button';button.textContent=chosen?'Remove':'Add';
   button.setAttribute('aria-label',(chosen?'Remove ':'Add ')+memberLabel(memberId));
   button.disabled=!chosen&&selectedSigners.size>=Smart.MAX_SIGNERS;
   button.onclick=()=>{if(chosen)selectedSigners.delete(memberId);else if(selectedSigners.size<Smart.MAX_SIGNERS)selectedSigners.add(memberId);renderSignerMembers();};
   el.append(info,button);return el;
  }
  for(const id of selectedSigners)selected.append(row(id,true));
  if(!selectedSigners.size){const hint=document.createElement('p');hint.className='field-hint';hint.textContent='No authorized members selected.';selected.append(hint);}
  for(const id of signerResults)if(!selectedSigners.has(id))results.append(row(id,false));
 }
 function updateSignerSettings(){
  const signature=$('field-kind').value==='signature',mode=$('signature-mode'),active=signature&&mode.value==='members';
  mode.querySelector('option[value=members]').disabled=documentScope==='personal';
  $('signature-member-settings').hidden=!active;
  for(const el of $('signature-member-settings').querySelectorAll('button,input'))el.disabled=!active;
  if(active)renderSignerMembers();
 }
 async function loadSignerMembers(){
  if(!$('field-dialog').open||$('field-kind').value!=='signature'||$('signature-mode').value!=='members')return;
  const generation=++signerSearchGeneration,q=$('signature-member-search').value.trim();
  const query=new URLSearchParams({q,include:[...selectedSigners].join(',')});
  $('signature-member-status').textContent='Loading company members…';
  try{
   const result=await request('/api/documents/'+id+'/signers?'+query);
   if(generation!==signerSearchGeneration||!$('field-dialog').open||$('field-kind').value!=='signature'||$('signature-mode').value!=='members')return;
   if(!result.available)throw Error('Specific signers are available only in Company Workspace.');
   // Refresh selected member labels as well as search results. An account
   // removed from the company is not silently removed from the assignment.
   for(const [key] of signerMembers)if(selectedSigners.has(key))signerMembers.delete(key);
   for(const m of result.members||[])signerMembers.set(String(m.id),m);
   signerResults=(result.members||[]).map(m=>String(m.id));
   $('signature-member-status').textContent=result.more?'Showing up to 100 members. Search to narrow the list.':signerResults.length?'Choose the members permitted to sign.':'No active verified members found.';
   renderSignerMembers();
  }catch(e){
   if(generation!==signerSearchGeneration||!$('field-dialog').open)return;
   signerResults=[];$('signature-member-status').textContent=e.message;renderSignerMembers();
  }
 }
 $('signature-mode').onchange=()=>{signerSearchGeneration++;updateSignerSettings();if($('signature-mode').value==='members')void loadSignerMembers();};
 $('signature-member-find').onclick=()=>void loadSignerMembers();
 $('signature-member-search').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();void loadSignerMembers();}});
 function fieldError(message){$('field-error').textContent=message||'';$('field-error').hidden=!message;}
 function updateFieldSettings(){
  const kind=$('field-kind').value;
  $('field-heading').textContent=kind==='system'?'System Field':Smart.LABELS[kind]+' field';
  const system=kind==='system';
  $('field-required-label').hidden=$('field-placeholder-label').hidden=system;
  $('field-required').disabled=$('field-placeholder').disabled=system;
  if(system&&!$('field-name').value.trim())$('field-name').value='Doc. No.';
  const box=Smart.fixedBox({kind}),alignment=$('field-align');
  alignment.querySelector('option[value=justify]').disabled=box;
  if(box&&alignment.value==='justify')alignment.value='left';
  $('field-align-hint').textContent=box?'Align the field box within its cell or page. The image stays proportional; signature captions follow the selected alignment.':'Align the filled answer. Justify spreads wrapped lines, not the last line or a single-line answer.';
  const groups={image:'image-field-size',longtext:'longtext-settings',number:'number-settings',checkbox:'checkbox-settings',dropdown:'dropdown-settings',formula:'formula-settings',signature:'signature-settings',user:'user-settings',system:'system-settings'};
  for(const [k,id] of Object.entries(groups)){
   const group=$(id),active=k===kind||(k==='dropdown'&&kind==='radio');group.hidden=!active;for(const el of group.querySelectorAll('input,select,textarea,button'))el.disabled=!active;
  }
  $('radio-hint').hidden=kind!=='radio';
  $('field-decimals').disabled=kind!=='formula'||$('field-rounding').value==='none';
  $('formula-insert').disabled=kind!=='formula'||!$('formula-reference').value;
  updateSignerSettings();
 }
 function configureField(chip=null,kind='text'){
  if(!editable())return;
  const key=chip?keyFor(chip):target;if(!enabled(key))return;
  const field=chip?JSON.parse(chip.dataset.field):{};
  kind=chip?Smart.kind(field):kind;
  const list=Smart.fields(read(),false);
  fieldTarget={chip,key,range:rangeFor(key),id:field.id||'f_'+crypto.randomUUID(),list};
  $('field-kind').value=kind;$('field-align').value=Smart.align(field);
  $('field-width').value=field.widthMm||80;$('field-height').value=field.heightMm||45;
  $('signature-width').value=field.kind==='signature'?field.widthMm:40;$('signature-height').value=field.kind==='signature'?field.heightMm:12;
  signerSearchGeneration++;selectedSigners=new Set(field.signerIds||[]);signerMembers=new Map();signerResults=[];
  $('signature-mode').value=field.signerIds?'members':'manage';$('signature-member-search').value='';$('signature-member-status').textContent='';
  const prior=$('signature-prerequisite');prior.replaceChildren(new Option('No prerequisite',''));
  for(const f of Smart.fields(read()).filter(f=>f.kind==='signature'&&f.id!==fieldTarget.id))prior.add(new Option(Smart.referenceLabel(f,list),f.id));
  // Retain an unresolved dependency to surface a validation error rather
  // than silently changing an existing rule when editing.
  if(field.requiresSignature&&!Array.from(prior.options).some(o=>o.value===field.requiresSignature))prior.add(new Option('Unavailable signature field',field.requiresSignature));
  prior.value=field.requiresSignature||'';
  $('signature-name').checked=field.showName!==false;$('signature-date').checked=field.showDate!==false;$('signature-distinct').checked=!!field.differentSigner;
  const ref=$('signature-reference');ref.replaceChildren(new Option('Select a signature field…',''));
  for(const f of Smart.fields(read()).filter(f=>f.kind==='signature'&&f.id!==fieldTarget.id))ref.add(new Option(Smart.referenceLabel(f,list),f.id));
  ref.value=field.signatureId||'';$('signer-property').value=field.property||'name';
  $('field-name').value=field.name||(kind==='system'?'Doc. No.':'');$('system-source').value=field.source||'document_number';$('field-placeholder').value=field.placeholder||'';$('field-required').checked=!!field.required;
  $('field-lines').value=field.lines||3;$('field-min').value=field.min??'';$('field-max').value=field.max??'';
  $('field-options').value=(field.options||[]).join('\n');$('field-checkbox-label').checked=!!field.showLabel;
  $('field-expression').value=Smart.friendly(field.expression,list);$('field-rounding').value=field.rounding||'none';$('field-decimals').value=field.decimals??0;
  const select=$('formula-reference');select.replaceChildren(new Option('Choose a numeric field…',''));
  for(const f of list.filter(f=>Smart.numeric(f)&&f.id!==fieldTarget.id))select.add(new Option(f.name+(list.filter(x=>x.name===f.name).length>1?' ('+f.id+')':''),f.id));
  $('delete-field').hidden=!chip;fieldError('');updateFieldSettings();$('field-dialog').showModal();if(kind==='signature'&&$('signature-mode').value==='members')void loadSignerMembers();
 }
 $('field-kind').onchange=()=>{signerSearchGeneration++;fieldError('');updateFieldSettings();if($('field-kind').value==='signature'&&$('signature-mode').value==='members')void loadSignerMembers();};
 $('field-rounding').onchange=updateFieldSettings;$('formula-reference').onchange=updateFieldSettings;
 $('formula-insert').onclick=()=>{
  const field=fieldTarget.list.find(f=>f.id===$('formula-reference').value);if(!field)return;
  const area=$('field-expression');area.setRangeText('['+Smart.referenceLabel(field,fieldTarget.list)+']',area.selectionStart,area.selectionEnd,'end');area.focus();
 };
 for(const btn of document.querySelectorAll('[data-formula-function]'))btn.onclick=()=>{
  const area=$('field-expression'),start=area.selectionStart,end=area.selectionEnd,selection=area.value.slice(start,end),fn=btn.dataset.formulaFunction;
  const template=fn==='IF'?'IF('+selection+', , )':fn+'('+selection+')';
  area.setRangeText(template,start,end,'end');area.focus();
  const cursor=start+fn.length+1+selection.length;area.setSelectionRange(cursor,cursor);
 };
 $('insert-field').onclick=()=>configureField();$('insert-image-field').onclick=()=>configureField(null,'image');
 for(const btn of document.querySelectorAll('[data-smart-insert]'))btn.onclick=()=>configureField(null,btn.dataset.smartInsert);
 for(const editor of Object.values(editors))editor.addEventListener('click',event=>{
  const chip=event.target.closest('.doc-field');if(chip)configureField(chip);
 });
 $('cancel-field').onclick=()=>$('field-dialog').close();
 function checkFieldChange(next){
  const d=read(),oldId=fieldTarget.id,all=Smart.fields(d,false).filter(f=>f.id!==oldId),visible=Smart.fields(d).filter(f=>f.id!==oldId);
  if(next){all.push(next);if(enabled(fieldTarget.key))visible.push(next);}
  Smart.graph(all,visible);
  if(namingRule)window.LuqtechDocumentNaming.validateRule(namingRule,visible);
 }
 $('delete-field').onclick=()=>{
  if(!editable()||!fieldTarget.chip)return;
  try{checkFieldChange(null);}catch(e){fieldError(e.message);return;}
  fieldTarget.chip.remove();$('field-dialog').close();changed();
 };
 $('field-settings').onsubmit=event=>{
  event.preventDefault();if(!editable())return;
  const {chip,key,range,id}=fieldTarget,kind=$('field-kind').value,name=$('field-name').value.trim();
  if(!name){$('field-name').focus();return;}
  if(!chip&&Smart.fields(read(),false).length>=100){fieldError('Maximum 100 fields per document.');return;}
  const field={type:'field',id,name,placeholder:$('field-placeholder').value,required:$('field-required').checked,align:$('field-align').value};
  if(kind!=='text')field.kind=kind;
  if(kind==='system')Object.assign(field,{source:$('system-source').value,required:false,placeholder:''});
  if(kind==='image')Object.assign(field,{widthMm:Number($('field-width').value),heightMm:Number($('field-height').value)});
  if(kind==='signature'){
   Object.assign(field,{widthMm:Number($('signature-width').value),heightMm:Number($('signature-height').value),showName:$('signature-name').checked,showDate:$('signature-date').checked,differentSigner:$('signature-distinct').checked});
   if($('signature-mode').value==='members'){
    if(documentScope==='personal'){fieldError('Specific signers require Company Workspace.');return;}
    field.signerIds=[...selectedSigners];
   }
   if($('signature-prerequisite').value)field.requiresSignature=$('signature-prerequisite').value;
  }
  if(kind==='user')Object.assign(field,{signatureId:$('signature-reference').value,property:$('signer-property').value});
  if(kind==='longtext')field.lines=Number($('field-lines').value);
  if(kind==='number')for(const k of ['min','max'])if($('field-'+k).value!=='')field[k]=Number($('field-'+k).value);
  if(kind==='checkbox'&&$('field-checkbox-label').checked)field.showLabel=true;
  if(kind==='dropdown'||kind==='radio')field.options=$('field-options').value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
  const holder=document.createElement('div');
  try{
   if(kind==='formula'){
    const list=Smart.fields(read(),false).filter(f=>f.id!==id);list.push(field);
    Object.assign(field,{expression:Smart.compile($('field-expression').value,list),rounding:$('field-rounding').value,decimals:Number($('field-decimals').value)});
   }
   const clean=R.fieldDefinition(field);checkFieldChange(clean);R.renderBlocks(document,holder,[clean]);
  }catch(e){fieldError(e.message);return;}
  $('field-dialog').close();
  if(chip)chip.replaceWith(holder.firstChild);
  else{
   const node=holder.firstChild,scope=elementOf(range.endContainer)?.closest('td')||editors[key];
   const placeholder=blankAt(scope,range);
   // A blank paragraph/BR supplies a caret in an empty cell. Inserting
   // a field should replace that placeholder rather than persist it.
   if(placeholder){
    placeholder.replaceWith(node);
    const caret=document.createRange();caret.setStartAfter(node);caret.collapse(true);setSelection(key,caret);
   }else insertNode(key,node,range);
  }
  fieldVersion=Math.max(fieldVersion,kind==='system'?8:Smart.signaturePolicy(field)?5:4);changed();
 };
 function layoutPreview(){
  const paper=$('preview-page').querySelector('.preview-sheet');
  if(!paper||!valid)return;
  const d=settings(),[w,h]=dimensions(d);
  const region=key=>paper.querySelector('.preview-'+key+'-region');
  P.clear(paper,region('body'));paper.style.width=w+'mm';paper.style.height=h+'mm';
  Widgets.calculate($('preview-fields').inputs||new Map());P.resizeFields(paper);
  const wanted=key=>enabled(key)?P.regionWanted(region(key),region(key).firstElementChild,d[key+'Mode'],d[key+'Height']):0;
  const fit=R.fitRegions({pageHeight:h,top:d.margins.top,bottom:d.margins.bottom,headerEnabled:d.headerEnabled,footerEnabled:d.footerEnabled,headerWanted:wanted('header'),footerWanted:wanted('footer'),...R.regionSpacing(d)});
  region('header').style.top=fit.headerTop+'mm';
  paper.style.setProperty('--mt',fit.bodyTop+'mm');paper.style.setProperty('--mb',fit.bodyBottom+'mm');
  for(const key of ['header','footer']){region(key).style.height=fit[key+'Height']+'mm';region(key).style.overflow='hidden';}
  P.paginate({paper,body:region('body'),header:region('header'),footer:region('footer'),height:h,top:fit.bodyTop,bottom:fit.bodyBottom});
 }
 $('preview-form').onclick=()=>{
  if(!loaded)return;
  const paper=$('doc-paper').cloneNode(true);
  paper.removeAttribute('id');paper.className='preview-sheet';
  paper.style.transform='none';
  for(const item of paper.querySelectorAll('[id]')){
   item.classList.add('preview-'+item.id);item.removeAttribute('id');
  }
  for(const editor of paper.querySelectorAll('[contenteditable]'))editor.contentEditable='false';
  const previewInputs=new Map();
  for(const chip of paper.querySelectorAll('.doc-field')){
   if(chip.closest('[data-page-repeat],[hidden]'))continue;
   const field=JSON.parse(chip.dataset.field);
   const widget=field.kind==='image'?window.LuqtechImageField.create(field,'',()=>{$('preview-result').textContent='';layoutPreview();},message=>{$('preview-result').textContent=message;}):field.kind==='signature'?window.LuqtechSignatureField.create(field):Widgets.create(field);
   previewInputs.set(field.id,widget);chip.replaceWith(widget.element);
  }
  $('preview-fields').inputs=previewInputs;$('preview-result').textContent='';$('preview-page').replaceChildren(paper);$('fill-preview').showModal();layoutPreview();
 };
 $('preview-fields').onsubmit=event=>{event.preventDefault();const result=Widgets.calculate($('preview-fields').inputs||new Map(),true);$('preview-result').textContent=result.problem?.message||'Required fields complete.';if(result.problem?.widget)result.problem.widget.focus();};
 $('preview-fields').oninput=()=>{$('preview-result').textContent='';layoutPreview();};
 $('preview-fields').onchange=()=>layoutPreview();
 $('close-preview').onclick=()=>$('fill-preview').close();
 $('fill-preview').onclose=()=>{$('preview-page').replaceChildren();$('preview-fields').inputs=new Map();};
 $('guides').onchange=()=>$('doc-paper').classList.toggle('guides',$('guides').checked);
 $('zoom').onchange=()=>setZoom(Number($('zoom').value)*100);
 $('zoom-slider').oninput=()=>setZoom(Number($('zoom-slider').value));
 $('zoom-out').onclick=()=>setZoom(zoom*100-10);
 $('zoom-in').onclick=()=>setZoom(zoom*100+10);
 $('zoom-info').onclick=()=>setZoom(100);
 $('fit').onclick=()=>{const canvas=$('doc-canvas'),css=getComputedStyle(canvas);setZoom(Math.floor((canvas.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight))/(pageSize[0]*pxPerMm)*100));};
 $('doc-canvas').addEventListener('wheel',e=>{
  if(!e.ctrlKey&&!e.metaKey)return;
  e.preventDefault();if(e.deltaY)setZoom(zoom*100+(e.deltaY<0?10:-10),{x:e.clientX,y:e.clientY});
 },{passive:false});
 $('doc-save').onclick=$('doc-quick-save').onclick=save;
 window.addEventListener('keydown',e=>{if(e.key==='Escape'&&pictureDrag){e.preventDefault();endPictureResize(null,true);return;}if(e.key==='Escape'&&penMode){e.preventDefault();togglePen(false);return;}if(e.key==='Escape'&&tableDrag){e.preventDefault();endResize(null,true);return;}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();if(!document.querySelector("dialog[open]"))void save();}});
 window.addEventListener('beforeunload',e=>{if(dirty||saving||importing){e.preventDefault();e.returnValue='';}});
 async function init(){layout();try{
  if(!Number.isSafeInteger(id)||id<=0)throw Error('Invalid document ID. Return to Workspace.');
  const accountRes=await fetch('/api/check-user',{cache:'no-store'});if(!accountRes.ok)throw Error('Please sign in again.');
  const account=await accountRes.json();if(!account.user?.id||!account.session)throw Error('Session unavailable.');window.luqSessionMonitor.start(account.session);
  const data=await request('/api/documents/'+id);documentScope=data.document_scope||null;populate(data.document);revision=data.revision;canEdit=data.can_edit===true;loaded=true;
  $('doc-name').textContent=data.name;$('doc-name').title=data.name;document.title=data.name+' | Luqtech';$('doc-access').textContent=canEdit?'Document · editable':'Read-only · Workspace access';
  if(Number.isSafeInteger(data.parent_folder_id)&&data.parent_folder_id>0)$('doc-back').href='/dashboard.html?page=workspace&folder='+data.parent_folder_id;
  layout();await document.fonts.ready;layout();state(canEdit?'All changes saved':'Read-only');
 }catch(e){state('Unable to open');$('doc-access').textContent='Document unavailable';error(e.message);controls();}finally{$('doc-app').setAttribute('aria-busy','false');}}
 document.fonts.addEventListener('loadingdone',()=>{if(loaded)scheduleLayout();});
 void init();
})();
