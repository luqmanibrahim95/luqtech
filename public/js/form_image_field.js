'use strict';
(()=>{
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
    if(blob&&blob.size<=300000)break;
    scale*=.72;
   }
   if(!blob||blob.size>300000||!['image/png','image/jpeg','image/webp'].includes(blob.type))throw Error('Picture cannot fit the 300 KB limit.');
   const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';
   for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
   return {mime:blob.type,data:btoa(binary),ratio};
  }catch(e){throw Error(e.message||'Unable to read picture.');}finally{URL.revokeObjectURL(url);}
 }

 function create(field,initial,onChange,onError){
  const box=document.createElement('div');box.className='image-answer';
  box.style.width=field.widthMm+'mm';box.style.height=field.heightMm+'mm';
  if(field.align)box.dataset.fieldAlign=window.LuqtechSmartFields.align(field);
  const label=document.createElement('span');label.className='image-answer-name';label.textContent=(field.placeholder||field.name)+(field.required?' *':'');
  const image=document.createElement('img');image.alt=field.name;image.hidden=true;
  const file=document.createElement('input');file.type='file';file.accept='image/png,image/jpeg,image/webp';file.setAttribute('aria-label',field.name+' image');
  const actions=document.createElement('div');actions.className='image-answer-actions';
  const choose=document.createElement('button');choose.type='button';choose.textContent='Choose image';
  const remove=document.createElement('button');remove.type='button';remove.textContent='Remove';
  actions.append(choose,remove);box.append(label,image,file,actions);
  let value=initial||'',disabled=false,pending=false;
  function refresh(){
   const has=!!value;box.classList.toggle('has-image',has);image.hidden=!has;label.hidden=has;
   if(has)image.src='data:'+value.mime+';base64,'+value.data;else image.removeAttribute('src');
   choose.textContent=has?'Replace':'Choose image';remove.hidden=!has;
   file.disabled=disabled||pending;choose.disabled=remove.disabled=disabled||pending;
   actions.hidden=disabled&&!pending;
  }
  choose.onclick=()=>file.click();
  remove.onclick=()=>{if(disabled||pending)return;value='';file.value='';refresh();onChange();};
  file.onchange=async()=>{
   const selected=file.files?.[0];file.value='';if(!selected||disabled||pending)return;
   pending=true;refresh();onChange(false);
   try{const decoded=await decodeRaster(selected);value={mime:decoded.mime,data:decoded.data};onError('');onChange();}
   catch(e){onError(e.message||'Unable to read image.');}
   finally{pending=false;refresh();onChange(false);}
  };
  refresh();
  return {element:box,file,field,get value(){return value;},get pending(){return pending;},setValue(v){value=v||'';refresh();},setDisabled(v){disabled=v;refresh();},focus(){choose.focus();}};
 }
 window.LuqtechImageField={create};
})();
