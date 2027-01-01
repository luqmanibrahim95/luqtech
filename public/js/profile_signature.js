'use strict';
// Private profile image setup only. It does not sign or approve a form.
(()=>{
 const URL_PATH='/api/profile/signature',MAX_BYTES=3*1024*1024;
 const allowed=new Set(['image/png','image/jpeg','image/webp']);
 function mount(root,tab,sessionMarker){
  if(!root||!tab)return;
  root.innerHTML=`
   <section class="profile-card signature-card">
    <div class="profile-card-heading"><div><h3>My Signature</h3><p>Manage the signature image associated with your personal account.</p></div><span class="signature-private">Private</span></div>
    <div class="signature-grid">
     <div class="signature-saved">
      <div class="signature-title"><strong>Saved signature</strong><span id="signatureState" role="status">Not loaded</span></div>
      <div class="signature-preview"><img id="signatureSavedImage" alt="Your saved signature" hidden><span id="signatureEmpty">No signature saved</span></div>
      <p id="signatureUpdated" class="profile-note"></p>
      <button type="button" class="profile-btn profile-btn-secondary signature-remove" id="signatureRemove" disabled>Remove signature</button>
     </div>
     <div class="signature-editor">
      <strong id="signatureEditorTitle">Create your signature</strong>
      <div class="signature-modes" role="group" aria-label="Signature input method">
       <button type="button" id="signatureDrawMode" class="profile-btn profile-btn-secondary is-selected" aria-pressed="true">Draw signature</button>
       <button type="button" id="signatureUploadMode" class="profile-btn profile-btn-secondary" aria-pressed="false">Upload image</button>
      </div>
      <div id="signatureDrawPanel">
       <canvas id="signatureCanvas" width="1000" height="320" aria-label="Draw your signature using a mouse, touch or pen"></canvas>
       <div class="signature-actions"><span>Use your mouse, touch or pen.</span><div><button type="button" id="signatureUndo" class="profile-btn profile-btn-secondary" disabled>Undo</button> <button type="button" id="signatureClear" class="profile-btn profile-btn-secondary" disabled>Clear</button></div></div>
      </div>
      <div id="signatureUploadPanel" hidden>
       <label class="profile-field signature-file"><span>Signature image</span><input id="signatureFile" type="file" accept="image/png,image/jpeg,image/webp"><small>PNG, JPG or WebP up to 3 MB. A dark signature on a white or transparent background works best.</small></label>
       <canvas id="signatureUploadPreview" width="1000" height="320" aria-label="Uploaded signature preview" hidden></canvas>
       <button type="button" id="signatureClearUpload" class="profile-btn profile-btn-secondary" disabled>Clear image</button>
      </div>
      <p class="profile-note">The saved image is cropped and white or near-white background is removed. Saving here does not sign any document.</p>
     </div>
    </div>
    <div class="profile-form-footer signature-footer"><span id="signatureMessage" class="profile-inline-message" role="status" aria-live="polite"></span><button type="button" id="signatureRetry" class="profile-btn profile-btn-secondary" hidden>Retry</button><button type="button" id="signatureSave" class="profile-btn profile-btn-primary" disabled>Save signature</button></div>
   </section>`;
  const $=id=>root.querySelector('#'+id),canvas=$('signatureCanvas'),context=canvas.getContext('2d');
  const preview=$('signatureUploadPreview'),previewContext=preview.getContext('2d');
  let saved=null,loaded=false,busy=false,uploadPending=false,mode='draw',strokes=[],current=null,pointerId=null,uploadFile=null,uploadVersion=0;
  const message=(text='',type='')=>{const el=$('signatureMessage');el.textContent=text;el.className='profile-inline-message'+(type?' is-'+type:'');};
  function ready(){return loaded&&!busy&&!uploadPending;}
  function controls(){
   const draft=mode==='draw'?strokes.length>0:!!uploadFile;
   const editable=ready();
   $('signatureDrawMode').disabled=busy||!loaded;$('signatureUploadMode').disabled=busy||!loaded;
   $('signatureFile').disabled=!editable;
   $('signatureUndo').disabled=!editable||!strokes.length||pointerId!==null;
   $('signatureClear').disabled=!editable||!strokes.length||pointerId!==null;
   $('signatureClearUpload').disabled=busy||!loaded||(!uploadFile&&!uploadPending);
   $('signatureSave').disabled=!editable||!draft||pointerId!==null;
   $('signatureSave').textContent=busy?'Please wait…':saved?'Replace signature':'Save signature';
   $('signatureRemove').disabled=!editable||!saved;
   canvas.classList.toggle('is-disabled',!editable);
   canvas.setAttribute('aria-disabled',String(!editable));
  }
  function renderSaved(){
   const img=$('signatureSavedImage'),empty=$('signatureEmpty'),state=$('signatureState');
   if(saved){
    img.src='data:image/png;base64,'+saved.data;img.hidden=false;empty.hidden=true;
    state.textContent='Saved';state.classList.add('is-saved');
    const date=new Date(saved.updated_at);
    $('signatureUpdated').textContent=Number.isFinite(date.getTime())?'Last updated: '+date.toLocaleString():'';
   }else{
    img.hidden=true;img.removeAttribute('src');empty.hidden=false;
    state.textContent=loaded?'Not set':'Unavailable';state.classList.remove('is-saved');$('signatureUpdated').textContent='';
   }
   $('signatureEditorTitle').textContent=saved?'Create a replacement':'Create your signature';
  }
  async function request(method='GET',body){
   if(!sessionMarker)throw Error('Unable to verify this session. Refresh the profile and try again.');
   const response=await fetch(URL_PATH,{method,body,credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json','X-Luqtech-Session':sessionMarker}});
   const result=await response.json().catch(()=>({}));
   if(!response.ok||!result.success)throw Object.assign(Error(result.message||'Unable to access your signature. Try again.'),{status:response.status});
   if(result.signature!==null&&(!result.signature||result.signature.mime!=='image/png'||typeof result.signature.data!=='string'||! /^[A-Za-z0-9+/]+={0,2}$/.test(result.signature.data)))throw Error('Invalid signature response.');
   return result.signature;
  }
  function handleFailure(error){
   if([401,409].includes(error.status)){
    // Do not leave the prior account's image or draft on a stale page.
    loaded=false;saved=null;strokes=[];redraw();clearUpload();renderSaved();
    $('signatureRetry').hidden=true;$('signatureState').textContent='Session changed';
   }
   message(error.message,'error');
  }
  async function load(){
   if(loaded||busy)return;
   busy=true;controls();$('signatureState').textContent='Loading…';$('signatureRetry').hidden=true;message('');
   try{saved=await request();loaded=true;}
   catch(error){handleFailure(error);$('signatureRetry').hidden=[401,409].includes(error.status);}
   finally{busy=false;renderSaved();controls();}
  }
  tab.addEventListener('click',load);$('signatureRetry').onclick=load;
  function setMode(next){
   mode=next;
   for(const [name,button,panel] of [['draw','signatureDrawMode','signatureDrawPanel'],['upload','signatureUploadMode','signatureUploadPanel']]){
    const active=mode===name;$(button).classList.toggle('is-selected',active);$(button).setAttribute('aria-pressed',String(active));$(panel).hidden=!active;
   }
   message('');controls();
  }
  $('signatureDrawMode').onclick=()=>setMode('draw');$('signatureUploadMode').onclick=()=>setMode('upload');
  function ink(ctx){
   ctx.strokeStyle='#1b3455';ctx.fillStyle='#1b3455';ctx.lineWidth=4.2;ctx.lineCap='round';ctx.lineJoin='round';
  }
  function dot(point){
   ink(context);context.beginPath();context.arc(point.x,point.y,2.1,0,Math.PI*2);context.fill();
  }
  function segment(a,b){
   ink(context);context.beginPath();context.moveTo(a.x,a.y);context.lineTo(b.x,b.y);context.stroke();
  }
  function redraw(){
   context.clearRect(0,0,canvas.width,canvas.height);
   for(const stroke of strokes){dot(stroke[0]);for(let i=1;i<stroke.length;i++)segment(stroke[i-1],stroke[i]);}
  }
  function point(event){
   const r=canvas.getBoundingClientRect();
   return {x:Math.min(canvas.width,Math.max(0,(event.clientX-r.left)*canvas.width/r.width)),y:Math.min(canvas.height,Math.max(0,(event.clientY-r.top)*canvas.height/r.height))};
  }
  canvas.addEventListener('pointerdown',event=>{
   if(!ready()||pointerId!==null||event.button!==0)return;
   event.preventDefault();message('');
   if(strokes.length>=250){message('Clear or undo some strokes before adding more.','error');return;}
   pointerId=event.pointerId;current=[point(event)];strokes.push(current);dot(current[0]);canvas.setPointerCapture(pointerId);controls();
  });
  canvas.addEventListener('pointermove',event=>{
   if(pointerId!==event.pointerId||!current||current.length>=12000)return;
   const p=point(event),last=current.at(-1);
   if(Math.hypot(p.x-last.x,p.y-last.y)<.6)return;
   current.push(p);segment(last,p);
  });
  function finish(event){
   if(event.pointerId!==pointerId)return;
   pointerId=null;current=null;controls();
  }
  canvas.addEventListener('pointerup',finish);canvas.addEventListener('pointercancel',finish);canvas.addEventListener('lostpointercapture',finish);
  $('signatureUndo').onclick=()=>{strokes.pop();redraw();message('');controls();};
  $('signatureClear').onclick=()=>{strokes=[];redraw();message('');controls();};
  function clearUpload(resetInput=true){
   uploadVersion++;uploadPending=false;uploadFile=null;if(resetInput)$('signatureFile').value='';previewContext.clearRect(0,0,preview.width,preview.height);preview.hidden=true;controls();
  }
  $('signatureClearUpload').onclick=()=>{clearUpload();message('');};
  $('signatureFile').onchange=async()=>{
   const file=$('signatureFile').files?.[0];
   clearUpload(false);message('');
   if(!file)return;
   if(!allowed.has(file.type)||file.size>MAX_BYTES||!file.size){$('signatureFile').value='';message('Choose a PNG, JPG or WebP image up to 3 MB.','error');return;}
   // The selected File stays in memory; only an ephemeral local preview is
   // created. Send the original raster to the server for actual validation.
   const version=++uploadVersion;uploadPending=true;controls();
   const localUrl=URL.createObjectURL(file);
   try{
    const image=new Image();image.src=localUrl;await image.decode();
    if(version!==uploadVersion||!root.isConnected)return;
    if(!image.naturalWidth||!image.naturalHeight||image.naturalWidth*image.naturalHeight>8000000||Math.max(image.naturalWidth,image.naturalHeight)>6000)throw Error('Image exceeds the 8 megapixel size limit.');
    const scale=Math.min(preview.width/image.naturalWidth,preview.height/image.naturalHeight);
    const width=image.naturalWidth*scale,height=image.naturalHeight*scale;
    previewContext.clearRect(0,0,preview.width,preview.height);
    previewContext.drawImage(image,(preview.width-width)/2,(preview.height-height)/2,width,height);
    preview.hidden=false;uploadFile=file;
   }catch(error){if(version===uploadVersion){$('signatureFile').value='';message(error.message||'Unable to preview image.','error');}}
   finally{URL.revokeObjectURL(localUrl);if(version===uploadVersion){uploadPending=false;controls();}}
  };
  $('signatureSave').onclick=async()=>{
   if(!ready()||pointerId!==null)return;
   if(mode==='draw'&&!strokes.length||mode==='upload'&&!uploadFile)return;
   const replacing=!!saved;
   if(replacing&&!confirm('Replace your saved profile signature?'))return;
   busy=true;controls();message('');
   try{
    const data=new FormData();
    if(mode==='draw'){
     const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
     if(!blob)throw Error('Unable to create your signature image.');
     data.append('signature',blob,'signature.png');
    }else data.append('signature',uploadFile,uploadFile.name);
    saved=await request('PUT',data);
    strokes=[];redraw();clearUpload();renderSaved();message('Signature saved successfully.','success');
   }catch(error){handleFailure(error);}
   finally{busy=false;controls();}
  };
  $('signatureRemove').onclick=async()=>{
   if(!ready()||!saved||!confirm('Remove your saved profile signature?'))return;
   busy=true;controls();message('');
   try{saved=await request('DELETE');renderSaved();message('Signature removed.','success');}
   catch(error){handleFailure(error);}
   finally{busy=false;controls();}
  };
  controls();
 }
 window.LuqtechProfileSignature={mount};
})();
