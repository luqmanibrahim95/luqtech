'use strict';
(()=>{
 const $=id=>document.getElementById(id);
 const R=window.LuqtechDocumentRich,P=window.LuqtechPages,Widgets=window.LuqtechSmartWidgets;
 const params=new URLSearchParams(location.search),id=Number(params.get('id')),requestedAttempt=params.get('attempt');
 const url='/api/workspace/forms/'+id;
 const sizes={A3:[297,420],A4:[210,297],A5:[148,210],Letter:[215.9,279.4],Legal:[215.9,355.6]};
 const inputs=new Map(),paper=$('doc-paper'),pxPerMm=96/25.4;
 let form,revision,output,sessionMarker,documentNumber=null,signingPermissions=null,workflow=null,workflowAction=null,history=[],attemptNumber=1,viewingAttempt=null,canEdit=false,canExport=false,canSaveOutput=false,savedRecord=false,configuredAccess=false,outputFolderName=null,dirty=false,saving=false,zoom=1,pageSize=sizes.A4,pageStackHeight=297*pxPerMm;
 const MIN_ZOOM=25,MAX_ZOOM=200;
 function state(value){$('doc-state').textContent=value;}
 function error(message){$('doc-error').textContent=message||'';$('doc-error').hidden=!message;}
 async function request(path,options){
  const response=await fetch(path,{cache:'no-store',...options});
  const data=await response.json();
  if(!response.ok||!data.success)throw Object.assign(Error(data.message||'Request failed.'),{status:response.status});
  return data;
 }
 const hasSystemFields=()=>!!form&&R.Smart.systemFields(form.document).length>0;
 const needsNumber=()=>hasSystemFields()&&!documentNumber&&!locked()&&!form.history?.length;
 const exportable=()=>output?.mode==='update'&&(configuredAccess?savedRecord:signatureFields().length>0||!!documentNumber)&&(!hasSystemFields()||!!documentNumber);
 const signatureFields=()=>[...inputs.values()].filter(w=>w.field.kind==='signature');
 const closed=()=>['rejected','withdrawn'].includes(workflow?.status)||!!form?.workflow?.closed;
 const locked=()=>closed()||signatureFields().some(w=>!!form?.answers[w.field.id]);
 // Production always returns server-computed permissions. For legacy
 // responses, fail closed for policy-bearing fields.
 const signAccess=field=>closed()?{allowed:false,label:workflow?.status==='withdrawn'||form?.workflow?.closed?.action==='withdrawn'?'Withdrawn':'Rejected',reason:'This record is closed.'}:signingPermissions?.[field.id]||{allowed:!signingPermissions&&!R.Smart.signaturePolicy(field)&&canEdit,label:'Read-only',reason:'Reload to check signing permission.'};
 const headers=()=>({'Content-Type':'application/vnd.luqtech.form+json','X-Luqtech-Session':sessionMarker});
 const answersOnly=answers=>Object.fromEntries(Object.entries(answers).filter(([id])=>!['signature','user','system'].includes(inputs.get(id)?.field.kind)));
 function controls(){
  const sealed=locked();
  for(const input of inputs.values()){
   if(input.field.kind==='signature'){
    const permission=signAccess(input.field);
    input.setDisabled(saving||!permission.allowed,permission.reason,permission.allowed?'':permission.label);
   }else input.setDisabled(!canEdit||saving||sealed);
  }
  const pending=[...inputs.values()].some(input=>input.pending);
  $('doc-save').disabled=!canEdit||!canSaveOutput||saving||sealed||pending||(!dirty&&output?.mode!=='copy'&&!needsNumber()&&!(configuredAccess&&!savedRecord));
  $('doc-export-pdf').hidden=!exportable();
  $('doc-export-pdf').title=canExport?'Export saved form as PDF':'Export PDF permission required';
  $('doc-export-pdf').disabled=!canExport||saving||pending||dirty||closed()||!!viewingAttempt||(configuredAccess&&!!workflow&&workflow.status!=='approved')||(history.length>0&&workflow?.status!=='approved');
  const canSign=signatureFields().some(w=>!form.answers[w.field.id]&&signAccess(w.field).allowed);
  if(sealed)$('doc-access').textContent=canEdit?'Signed record · answers locked':canSign?'Assigned signer · answers locked':'Signed record · read-only';
  else if(canSign&&!canEdit)$('doc-access').textContent='Assigned signer · saved answers only';
  if(closed())$('doc-access').textContent=viewingAttempt?'Archived attempt · read-only':'Closed attempt · read-only';
  else if(history.length&&!sealed)$('doc-access').textContent=canEdit?'Correction draft · editable answers':'Correction draft · read-only';
  if(configuredAccess&&!closed()&&!sealed&&!canSign&&!history.length)$('doc-access').textContent=canEdit?(canSaveOutput?(output?.mode==='copy'&&outputFolderName?'Create a new record in '+outputFolderName:'Fillable form · editable answers'):'Fill allowed · PDF output requires Export permission'):(canExport?'Read-only answers · Export allowed on saved reports':'Read-only · Form permissions');
  $('doc-fill-hint').textContent=closed()?'Closed record · retained for reference':sealed?'Signed record · answers locked':canEdit?'Design locked · Fill the designated fields':'Design locked · Read-only answers';
  updateWorkflow();
 }
 function updateWorkflow(){
  const w=workflow;
  $('doc-workflow').hidden=!w;
  $('doc-reopen').hidden=!w?.can_reopen||!!viewingAttempt;
  $('doc-reopen').disabled=saving||!w?.can_reopen||!!viewingAttempt;
  $('doc-history').hidden=!history.length;
  $('doc-history').disabled=saving;
  $('doc-current-attempt').hidden=!viewingAttempt;
  $('doc-current-attempt').href='/luqform.html?id='+id;
  $('doc-withdraw').hidden=!w?.can_withdraw;
  $('doc-reject').hidden=!w?.reject_fields?.length;
  $('doc-withdraw').disabled=saving||!w?.can_withdraw||closed();
  $('doc-reject').disabled=saving||!w?.reject_fields?.length||closed();
  if(!w)return;
  const labels={draft:'Draft',pending:'Awaiting approval',approved:'Approved',rejected:'Rejected',withdrawn:'Withdrawn'};
  $('workflow-badge').dataset.status=w.status;
  $('workflow-badge').textContent=labels[w.status]||'Record';
  $('workflow-attempt').hidden=!history.length;
  $('workflow-attempt').textContent='Attempt '+(viewingAttempt||attemptNumber)+(viewingAttempt?' · Archived':' · Current');
  const event=w.closed;
  if(w.status==='draft')$('workflow-summary').textContent=history.length?'Correct the saved answers, then sign again to resubmit.':'Complete the form and sign to submit.';
  else if(w.status==='pending')$('workflow-summary').textContent='Required signatures remaining: '+w.pending_fields.map(f=>f.name).join(', ');
  else if(w.status==='approved')$('workflow-summary').textContent='All required signatures completed.';
  else $('workflow-summary').textContent=viewingAttempt?'Approval stopped · Archived attempt':'Approval stopped · Attempt closed';
  $('workflow-closure').hidden=!event;
  if(event){
   const field=signatureFields().find(widget=>widget.field.id===event.field_id)?.field;
   $('workflow-actor').textContent=(labels[event.action]||'Closed')+' by '+event.name+(event.position?' · '+event.position:'')+' · '+R.Smart.signedDate(event.at)+' MYT'+(field?' · '+field.name:'');
   $('workflow-reason').textContent='Reason: '+event.reason;
   $('workflow-archive-note').textContent=viewingAttempt?'Archived attempt — retained for reference only. Editing, signing and PDF export are disabled.':'Closed attempt — prior signatures are not approval. Use Edit & Resubmit if authorized to correct this report.';
   $('workflow-reopen-hint').hidden=!w.reopen_hint;
   $('workflow-reopen-hint').textContent=w.reopen_hint||'';
  }
  const previous=history.at(-1);
  $('workflow-previous').hidden=!!viewingAttempt||w.status!=='draft'||!previous;
  if(previous)$('workflow-previous').textContent='Previous attempt '+previous.closed.action+' by '+previous.closed.name+': '+previous.closed.reason;
 }
 function updateNumber(result){
  if(Object.hasOwn(result,'document_number'))documentNumber=result.document_number||null;
  if(result.name){$('doc-name').textContent=result.name;document.title=result.name+' | Luqtech';}
  const el=$('doc-number-status');
  el.hidden=!documentNumber&&!form?.document?.namingRule;
  el.textContent=documentNumber?'Document No.: '+documentNumber+' · Locked':
    form?.document?.namingRule?(form.version===4||R.Smart.fields(form.document).some(f=>f.kind==='signature'&&form.answers[f.id])?'Existing record · original filename retained.':'Custom naming: number allocated on first successful save / sign or new output. Your naming field values may appear in the filename.'):'';
 }
 function updateServerState(result){
  form=result.form;updateNumber(result);
  signingPermissions=result.signing_permissions??null;
  workflow=result.workflow??null;
  history=Array.isArray(result.history)?result.history:[];
  attemptNumber=result.attempt_number||1;
  viewingAttempt=result.viewing_attempt??null;
  updateCapabilities(result);
 }
 function updateCapabilities(result){
  if(typeof result.can_edit==='boolean')canEdit=result.can_edit;
  if(typeof result.can_export_pdf==='boolean')canExport=result.can_export_pdf;else if(typeof result.can_edit==='boolean')canExport=canEdit;
  if(typeof result.can_save_output==='boolean')canSaveOutput=result.can_save_output;else if(typeof result.can_edit==='boolean')canSaveOutput=canEdit;
  if(typeof result.saved_record==='boolean')savedRecord=result.saved_record;
  if(typeof result.configured_access==='boolean')configuredAccess=result.configured_access;
 }
 function clearAccess(){
  canEdit=false;canExport=false;canSaveOutput=false;signingPermissions={};
  if(workflow)workflow={...workflow,can_withdraw:false,reject_fields:[],can_reopen:false};
 }
 function layout(){
  if(!form)return;
  const d=form.document,[pw,ph]=sizes[d.paper],[w,h]=d.orientation==='landscape'?[ph,pw]:[pw,ph];
  P.clear(paper,$('body-region'));paper.style.width=w+'mm';paper.style.height=h+'mm';
  pageSize=[w,h];
  paper.style.setProperty('--ml',d.margins.left+'mm');paper.style.setProperty('--mr',d.margins.right+'mm');
  Widgets.calculate(inputs);P.resizeFields(paper);
  function wanted(key){
   if(!d[key+'Enabled'])return 0;
   return P.regionWanted($(key+'-region'),$(key+'-text'),d[key+'Mode'],d[key+'Height'],zoom);
  }
  const fit=R.fitRegions({pageHeight:h,top:d.margins.top,bottom:d.margins.bottom,headerEnabled:d.headerEnabled,footerEnabled:d.footerEnabled,headerWanted:wanted('header'),footerWanted:wanted('footer'),...R.regionSpacing(d)});
  $('header-region').style.top=fit.headerTop+'mm';
  paper.style.setProperty('--mt',fit.bodyTop+'mm');paper.style.setProperty('--mb',fit.bodyBottom+'mm');
  for(const key of ['header','footer'])$(key+'-region').style.height=fit[key+'Height']+'mm';
  $('paper-info').textContent=d.paper+' · '+w+' × '+h+' mm';
  const pages=P.paginate({paper,body:$('body-region'),header:$('header-region'),footer:$('footer-region'),height:h,top:fit.bodyTop,bottom:fit.bodyBottom,zoom});
  pageStackHeight=pages.totalHeight;applyZoom();$('page-count').textContent=pages.count===1?'Page 1 of 1':'Pages: '+pages.count;
  const clipped=fit.clipped||['header','footer'].some(k=>!$(k+'-region').hidden&&$(k+'-region').scrollHeight>$(k+'-region').clientHeight+2);
  $('overflow').hidden=!pages.warning&&!clipped;
  $('overflow').textContent=pages.warning||'Header or footer exceeds the available page region.';
  return {fit,pages,height:h,clipped};
 }
 // Scale the visual page only. All pagination and exported geometry
 // continue to use unscaled CSS pixels and physical millimetres.
 function applyZoom(){
  const percent=Math.round(zoom*100),wrap=$('paper-wrap');
  paper.style.transform='scale('+zoom+')';wrap.style.width=pageSize[0]*pxPerMm*zoom+'px';wrap.style.height=pageStackHeight*zoom+'px';
  $('zoom-info').textContent=percent+'%';$('zoom-slider').value=String(percent);$('zoom-slider').setAttribute('aria-valuetext',percent+'%');
  $('zoom-out').disabled=percent<=MIN_ZOOM;$('zoom-in').disabled=percent>=MAX_ZOOM;
 }
 function setZoom(percent,point){
  const next=Math.min(MAX_ZOOM,Math.max(MIN_ZOOM,Math.round(percent)))/100;
  if(!Number.isFinite(next)||next===zoom)return;
  const canvas=$('doc-canvas'),viewport=canvas.getBoundingClientRect(),old=paper.getBoundingClientRect();
  const x=point?.x??viewport.left+canvas.clientWidth/2,y=point?.y??viewport.top+canvas.clientHeight/2;
  const px=(x-old.left)/zoom,py=(y-old.top)/zoom;
  zoom=next;applyZoom();
  const now=paper.getBoundingClientRect();canvas.scrollLeft+=now.left+px*zoom-x;canvas.scrollTop+=now.top+py*zoom-y;
 }
 function fitZoom(onePage){
  const canvas=$('doc-canvas'),css=getComputedStyle(canvas);
  const width=(canvas.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight))/(pageSize[0]*pxPerMm);
  const height=(canvas.clientHeight-parseFloat(css.paddingTop)-parseFloat(css.paddingBottom))/(pageSize[1]*pxPerMm);
  setZoom(Math.floor(100*(onePage?Math.min(width,height):width)));
 }
 $('zoom-slider').oninput=()=>setZoom(Number($('zoom-slider').value));
 $('zoom-out').onclick=()=>setZoom(zoom*100-10);
 $('zoom-in').onclick=()=>setZoom(zoom*100+10);
 $('zoom-info').onclick=()=>setZoom(100);
 $('fit-width').onclick=()=>fitZoom(false);$('fit-page').onclick=()=>fitZoom(true);
 $('doc-canvas').addEventListener('wheel',event=>{
  if(!event.ctrlKey&&!event.metaKey)return;
  event.preventDefault();if(event.deltaY)setZoom(zoom*100+(event.deltaY<0?10:-10),{x:event.clientX,y:event.clientY});
 },{passive:false});
 function render(){
  inputs.clear();
  const d=form.document;
  for(const key of R.KEYS){
   const editor=$(key+'-text'),region=$(key+'-region');
   region.hidden=key!=='body'&&!d[key+'Enabled'];
   editor.replaceChildren();R.renderBlocks(document,editor,d[key]);
   for(const chip of editor.querySelectorAll('.doc-field')){
    if(region.hidden)continue;
    const field=JSON.parse(chip.dataset.field);
    if(field.kind==='signature'){
     const widget=window.LuqtechSignatureField.create(field,form.answers[field.id],()=>sign(field));
     inputs.set(field.id,widget);chip.replaceWith(widget.element);continue;
    }
    if(field.kind==='image'){
     const widget=window.LuqtechImageField.create(field,form.answers[field.id],(changed=true)=>{if(changed&&canEdit&&!saving&&!locked()){dirty=true;state('Unsaved answers');}layout();controls();},error);
     inputs.set(field.id,widget);chip.replaceWith(widget.element);continue;
    }
    const input=Widgets.create(field,field.kind==='system'?R.Smart.systemValue(field,documentNumber):form.answers[field.id]??'');
    inputs.set(field.id,input);chip.replaceWith(input.element);
   }
   for(const img of editor.querySelectorAll('img'))img.addEventListener('load',layout);
  }
  layout();controls();
 }
 function answerChanged(event){
  if(!event.target.closest('.doc-editor')||!canEdit||saving||locked())return;
  dirty=true;state('Unsaved answers');error('');controls();layout();
 }
 $('doc-app').addEventListener('input',answerChanged);
 $('doc-app').addEventListener('change',event=>{if(event.target.matches('.doc-smart-native'))answerChanged(event);});
 $('doc-app').addEventListener('submit',async event=>{
  event.preventDefault();
  if(!canEdit||!canSaveOutput||saving||locked()||(!dirty&&output?.mode!=='copy'&&!needsNumber()&&!(configuredAccess&&!savedRecord)))return;
  const {answers,problem}=Widgets.calculate(inputs,true,{allowUnsigned:!!signatureFields().length});
  if(problem){error(problem.message);problem.widget?.focus();return;}
  if(new TextEncoder().encode(JSON.stringify(answers)).length>590000){error('Combined answers exceed 590 KB. Reduce image sizes.');return;}
  saving=true;controls();state(output?.mode==='copy'?'Generating file…':'Saving…');error('');$('form-output-result').hidden=true;
  try{
   const payload={revision,answers:answersOnly(answers)};
   // The exact number doesn't exist yet for a PDF-only generator. Render
   // that output using server pagination with the allocated value, never
   // the browser's geometry measured with an unallocated placeholder.
   if(output?.format==='pdf'&&!signatureFields().length&&!hasSystemFields())payload.pdf_layout=await capturePdf();
   const result=await request(url,{method:'PUT',headers:{'Content-Type':'application/vnd.luqtech.form+json'},body:JSON.stringify(payload)});
   revision=result.revision;dirty=false;
   if(result.form)updateServerState(result);else{updateNumber(result);updateCapabilities(result);}
   if(result.created){
    const created=result.created;
    showOutput(created);
    for(const [key,input] of inputs)input.setValue(input.field.kind==='system'?R.Smart.systemValue(input.field,documentNumber):form.answers[key]);layout();
    state('Output file saved');
   }else{if(!result.form)form.answers=answers;for(const input of inputs.values())if(input.field.kind==='system')input.setValue(R.Smart.systemValue(input.field,documentNumber));layout();state('Answers saved');}
  }catch(e){
   state('Not saved');error(e.message);
   if([401,402,403,404].includes(e.status))clearAccess();
  }finally{saving=false;controls();}
 });
 function showOutput(created){
  $('form-output-message').textContent=created.name+(created.reused?' already exists for this saved revision.':' saved successfully.');
  $('form-output-open').href=created.format==='pdf'?'/api/workspace/preview/'+Number(created.id):'/luqform.html?id='+Number(created.id);
  $('form-output-open').target=created.format==='pdf'?'_blank':'_self';
  $('form-output-open').rel='noopener';
  $('form-output-folder').href='/dashboard.html?page=workspace&folder='+Number(created.folder_id);
  $('form-output-result').hidden=false;
 }
 async function capturePdf(){
  await document.fonts.ready;
  await Promise.all([...paper.querySelectorAll('img:not([hidden])')].filter(img=>!img.closest('[hidden],[data-page-repeat]')).map(img=>img.decode()));
  const measured=layout();
  if(measured.pages.warning||measured.clipped)throw Error(measured.pages.warning||'Header or footer exceeds the available page region. Adjust the document before exporting.');
  const plan=window.LuqtechFormPdfLayout.capture(paper,form.document,measured.fit,measured.pages.count,measured.height,zoom);
  if(new TextEncoder().encode(JSON.stringify(plan)).length>360000)throw Error('The form layout is too complex to export. Divide the document into smaller forms.');
  return plan;
 }
 function reportFailure(e,label){
  error(e.message);state(label);
  if([401,402,403,404].includes(e.status))clearAccess();
 }
 async function sign(field){
  if(!signAccess(field).allowed||saving||form.answers[field.id])return;
  if(!sessionMarker){error('Session unavailable. Reload the form.');return;}
  const payload={revision,field_id:field.id};
  if(!locked()&&canEdit){
   const {answers,problem}=Widgets.calculate(inputs,true,{allowUnsigned:true});
   if(problem){error(problem.message);problem.widget?.focus();return;}
   payload.answers=answersOnly(answers);
   if(new TextEncoder().encode(JSON.stringify(payload.answers)).length>590000){error('Combined answers exceed 590 KB. Reduce image sizes.');return;}
  }
  const message=locked()?'Sign '+field.name+' with your saved My Signature? This signature cannot be replaced here.':
   'Sign '+field.name+' with your saved My Signature? '+(output.mode==='copy'?'A new saved form record will open. ':'')+(canEdit?'The inspection answers will be saved and locked. ':'You are signing the existing saved answers, which will be locked. ')+'If required approval is still pending, the first signer can withdraw the record if corrections are needed.';
  if(!window.confirm(message))return;
  saving=true;controls();state('Signing…');error('');$('form-output-result').hidden=true;
  try{
   const result=await request(url+'/sign',{method:'POST',headers:headers(),body:JSON.stringify(payload)});
   dirty=false;revision=result.revision;
   if(result.created){saving=false;location.href='/luqform.html?id='+Number(result.created.id);return;}
   updateServerState(result);render();state(field.name+' signed');
  }catch(e){reportFailure(e,'Not signed');}
  finally{saving=false;controls();}
 }
 function openWorkflow(action){
  if(saving||closed()||!sessionMarker)return;
  if((action==='reject'&&!workflow?.reject_fields?.length)||(action==='withdraw'&&!workflow?.can_withdraw))return;
  workflowAction=action;
  const rejecting=action==='reject',fields=rejecting?workflow.reject_fields:[];
  $('workflow-dialog-title').textContent=rejecting?'Reject this report?':'Withdraw this report?';
  $('workflow-dialog-description').textContent=rejecting?'Return a reason instead of signing your assigned approval field.':'Stop this report before all required signatures are completed.';
  $('workflow-review-field').replaceChildren(...fields.map(f=>{const option=document.createElement('option');option.value=f.id;option.textContent=f.name;return option;}));
  $('workflow-review-label').hidden=!rejecting;
  $('workflow-review-field').disabled=!rejecting;
  $('workflow-action-reason').value='';
  $('workflow-dialog-error').hidden=true;
  $('workflow-confirm').textContent=rejecting?'Reject report':'Withdraw report';
  $('workflow-dialog').showModal();$('workflow-action-reason').focus();
 }
 $('doc-reject').onclick=()=>openWorkflow('reject');
 $('doc-withdraw').onclick=()=>openWorkflow('withdraw');
 $('workflow-cancel').onclick=()=>$('workflow-dialog').close();
 $('workflow-dialog').addEventListener('cancel',event=>{if(saving)event.preventDefault();});
 $('workflow-action-form').onsubmit=async event=>{
  event.preventDefault();
  const action=workflowAction,reason=$('workflow-action-reason').value.trim();
  if(saving||closed()||!['reject','withdraw'].includes(action))return;
  if(!reason||reason.length>500){$('workflow-dialog-error').textContent='Enter a reason (1–500 characters).';$('workflow-dialog-error').hidden=false;$('workflow-action-reason').focus();return;}
  const payload={revision,reason};
  if(action==='reject')payload.field_id=$('workflow-review-field').value;
  saving=true;controls();error('');$('form-output-result').hidden=true;
  $('workflow-confirm').disabled=$('workflow-cancel').disabled=$('workflow-action-reason').disabled=true;
  $('workflow-review-field').disabled=true;
  state(action==='reject'?'Rejecting…':'Withdrawing…');
  try{
   const result=await request(url+'/'+action,{method:'POST',headers:headers(),body:JSON.stringify(payload)});
   dirty=false;revision=result.revision;updateServerState(result);$('workflow-dialog').close();
   render();state(action==='reject'?'Rejected':'Withdrawn');
  }catch(e){
   if([401,402,403,404,409].includes(e.status)){
    clearAccess();$('workflow-dialog').close();reportFailure(e,'Action not saved');
   }else{
    $('workflow-dialog-error').textContent=e.message;$('workflow-dialog-error').hidden=false;state('Action not saved');
   }
  }finally{
   saving=false;$('workflow-confirm').disabled=$('workflow-cancel').disabled=$('workflow-action-reason').disabled=false;
   $('workflow-review-field').disabled=action!=='reject';controls();
  }
 };
 $('doc-reopen').onclick=async()=>{
  if(saving||viewingAttempt||!closed()||!workflow?.can_reopen)return;
  if(!sessionMarker){error('Session unavailable. Reload the form.');return;}
  if(!window.confirm('Edit and resubmit this report? All saved answers and images will be carried forward. The current closed attempt and its signatures will be kept in history. You must sign again after correction.'))return;
  saving=true;controls();error('');state('Opening correction…');$('form-output-result').hidden=true;
  try{
   const result=await request(url+'/reopen',{method:'POST',headers:headers(),body:JSON.stringify({revision})});
   revision=result.revision;dirty=false;updateServerState(result);
   render();state('Correction draft saved');
  }catch(e){
   if(e.status===409)clearAccess();
   reportFailure(e,'Correction not opened');
  }finally{saving=false;controls();}
 };
 $('doc-history').onclick=()=>{
  if(saving||!history.length)return;
  const list=$('history-list');list.replaceChildren();
  for(const entry of [...history].reverse()){
   const article=document.createElement('article');article.className='history-attempt';
   const heading=document.createElement('div');heading.className='history-attempt-heading';
   const title=document.createElement('strong');title.textContent='Attempt '+entry.attempt;
   const badge=document.createElement('span');badge.className='workflow-badge';badge.dataset.status=entry.closed.action;badge.textContent=entry.closed.action==='rejected'?'Rejected':'Withdrawn';
   heading.append(title,badge);
   const meta=document.createElement('p');meta.className='history-meta';meta.textContent=entry.closed.name+' · '+R.Smart.signedDate(entry.closed.at)+' MYT';
   const reason=document.createElement('p');reason.className='history-reason';reason.textContent=entry.closed.reason;
   const opened=document.createElement('p');opened.className='history-meta';opened.textContent='Correction opened by '+entry.reopened.name+' · '+R.Smart.signedDate(entry.reopened.at)+' MYT';
   const link=document.createElement('a');link.className='workflow-current-link';link.textContent=viewingAttempt===entry.attempt?'Viewing this attempt':'View attempt';link.href='/luqform.html?id='+id+'&attempt='+entry.attempt;
   article.append(heading,meta,reason,opened,link);list.append(article);
  }
  $('history-dialog').showModal();
 };
 $('history-close').onclick=()=>$('history-dialog').close();
 $('doc-export-pdf').onclick=async()=>{
  if(!canExport||saving||dirty||closed()||viewingAttempt||(configuredAccess&&workflow&&workflow.status!=='approved')||(history.length&&workflow?.status!=='approved')||!exportable())return;
  const {problem}=Widgets.calculate(inputs,true);
  if(problem){error(problem.message);problem.widget?.focus();return;}
  saving=true;controls();error('');state('Exporting PDF…');$('form-output-result').hidden=true;
  try{
   const payload={revision,pdf_layout:await capturePdf()};
   const result=await request(url+'/export-pdf',{method:'POST',headers:headers(),body:JSON.stringify(payload)});
   showOutput(result.created);state('PDF saved');
  }catch(e){reportFailure(e,'PDF not saved');}
  finally{saving=false;controls();}
 };
 window.addEventListener('beforeunload',event=>{if(dirty||saving){event.preventDefault();event.returnValue='';}});
 window.addEventListener('keydown',event=>{
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();$('doc-app').requestSubmit();}
 });
 async function init(){
  try{
   if(!Number.isSafeInteger(id)||id<=0)throw Error('Invalid form ID.');
   const accountResponse=await fetch('/api/check-user',{cache:'no-store'});
   if(!accountResponse.ok)throw Error('Please sign in again.');
   const account=await accountResponse.json();
   if(!account.user?.id||!account.session)throw Error('Session unavailable.');
   window.luqSessionMonitor.start(account.session);sessionMarker=account.session.sessionMarker;
   const data=await request(url+(requestedAttempt!==null?'?attempt='+encodeURIComponent(requestedAttempt):''));
   updateServerState(data);revision=data.revision;outputFolderName=data.output_folder_name||null;output=data.output||{format:'lqform',mode:'update'};
   $('doc-name').textContent=data.name;document.title=data.name+' | Luqtech';
   const signatureTemplate=R.Smart.fields(form.document).some(f=>f.kind==='signature');
   if(output.mode==='copy'){
    $('doc-save').textContent=signatureTemplate?'Save new record':output.format==='pdf'?'Save as PDF':'Save new form';
    $('doc-access').textContent=canEdit?'Create a new '+(signatureTemplate?'form record':output.format==='pdf'?'PDF':'form')+' in '+data.output_folder_name:'Read-only · Workspace or output folder access';
   }else $('doc-access').textContent=canEdit?'Fillable form · editable answers':'Read-only · Workspace access';
   $('doc-back').href='/dashboard.html?page=workspace&folder='+Number(data.folder_id);
   render();await document.fonts.ready;layout();state(closed()?(workflow?.status==='withdrawn'?'Withdrawn':'Rejected'):locked()?'Signed record':canEdit?'All changes saved':'Read-only');
  }catch(e){state('Unable to open');error(e.message);}
  finally{$('doc-app').setAttribute('aria-busy','false');}
 }
 document.fonts.addEventListener('loadingdone',layout);
 void init();
})();
