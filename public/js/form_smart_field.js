// Smart inputs reuse the same text line box as ordinary form answers.
// Date/dropdown/checkbox have native interactive controls over a text
// display; the PDF captures ONLY that display's physical rectangle.
'use strict';
(()=>{
 const S=window.LuqtechSmartFields,P=window.LuqtechPages;
 // Each radio group is one stored scalar answer. Individual radio rows use
 // the same text as the authoritative PDF, and the group remains one block.
 function radioGroup(field,initial){
  const element=document.createElement('div');element.className='doc-radio-group';element.style.textAlign=S.align(field);
  element.setAttribute('role','radiogroup');element.setAttribute('aria-label',field.name);
  element.setAttribute('aria-required',String(field.required));
  if(!field.required){element.title='Select one option. Click the selected option again to clear.';element.setAttribute('aria-description',element.title);}
  const rows=[];let selected='';
  function value(){return rows.find(row=>row.control.checked)?.control.value||'';}
  function refresh(){
   selected=value();
   const lines=S.display(field,selected).split('\n');
   rows.forEach((row,i)=>{row.text.textContent=lines[i];});
  }
  function setValue(v){rows.forEach(({control})=>{control.checked=control.value===v;});refresh();}
  for(const option of field.options){
   const row=document.createElement('label');row.className='doc-radio-option';
   const text=document.createElement('span');text.setAttribute('aria-hidden','true');
   const control=document.createElement('input');control.type='radio';control.name=field.id;
   control.value=option;control.required=field.required;control.className='doc-smart-native';
   control.setAttribute('aria-label',option);
   control.addEventListener('input',refresh);control.addEventListener('change',refresh);
   control.addEventListener('click',()=>{
    if(!field.required&&selected===option){
     setValue('');control.dispatchEvent(new Event('input',{bubbles:true}));control.dispatchEvent(new Event('change',{bubbles:true}));
    }
   });
   control.addEventListener('keydown',event=>{
    if(!field.required&&(event.key==='Escape'||event.key==='Delete')&&selected){
     event.preventDefault();setValue('');control.dispatchEvent(new Event('input',{bubbles:true}));control.dispatchEvent(new Event('change',{bubbles:true}));
    }
   });
   row.append(text,control);element.append(row);rows.push({control,text});
  }
  function setIssue(message){
   element.classList.toggle('doc-smart-invalid',!!message);element.setAttribute('aria-invalid',String(!!message));
   rows[0].control.setCustomValidity(message||'');
  }
  function setDisabled(v){for(const {control} of rows)control.disabled=!!v;}
  setValue(initial);
  return {element,control:rows[0].control,field,get value(){return value();},setValue,setDisabled,setIssue,focus(){(rows.find(row=>row.control.checked)||rows[0]).control.focus();}};
 }
 function create(field,initial=''){
  if(field.kind==='radio')return radioGroup(field,initial);
  const k=S.kind(field),display=P.textField(field),picker=['date','dropdown','checkbox'].includes(k);
  let element=display,control=display,calculated='',disabled=false;
  display.dataset.smartKind=k;
  if(k==='longtext'){display.dataset.minLines=String(field.lines||3);display.style.height=(1.35*(field.lines||3))+'em';}
  if(k==='number')display.inputMode='decimal';
  if(['formula','user','system'].includes(k)){display.readOnly=true;display.placeholder=field.placeholder||field.name;display.classList.add('doc-formula-answer');}
  if(k==='system'){display.placeholder='Assigned on save';display.required=false;display.title='Official document number · read-only';display.classList.add('doc-system-answer');}
  if(picker){
   element=document.createElement('div');element.className='doc-smart-picker-box';
   display.dataset.pdfFieldText='true';display.readOnly=true;display.required=false;display.tabIndex=-1;display.setAttribute('aria-hidden','true');
   if(k==='dropdown'){
    control=document.createElement('select');control.append(new Option(field.placeholder||'Select…',''));
    for(const option of field.options)control.append(new Option(option,option));
   }else{control=document.createElement('input');control.type=k==='checkbox'?'checkbox':'date';if(k==='date'){control.min='0001-01-01';control.max='9999-12-31';}}
   control.className='doc-smart-native';control.setAttribute('aria-label',field.name);control.required=field.required;
   element.dataset.smartPicker=k;element.append(display);
   if(k!=='checkbox'){
    const icon=document.createElement('span');icon.className='doc-smart-indicator';icon.textContent=k==='date'?'▦':'▾';icon.setAttribute('aria-hidden','true');element.append(icon);
   }
   element.append(control);
   function refresh(){display.value=S.display(field,k==='checkbox'?(control.checked?'true':''):control.value);}
   control.addEventListener('input',refresh);control.addEventListener('change',refresh);
  }
  function value(){return ['formula','user','system'].includes(k)?calculated:k==='checkbox'?(control.checked?'true':''):control.value;}
  function setValue(v){
   v=v??'';
   if(['formula','user','system'].includes(k)){calculated=v;display.value=v;}
   else if(k==='checkbox'){control.checked=v==='true';display.value=S.display(field,v);}
   else{control.value=v;if(picker)display.value=S.display(field,control.value);}
  }
  function setIssue(message,waiting=false){
   element.classList.toggle('doc-smart-invalid',!!message);control.setAttribute('aria-invalid',String(!!message));
   control.title=message||(waiting?'Waiting for numeric inputs':k==='formula'?'Calculated automatically':k==='user'?'From saved signature':field.name);
   if(!['formula','user','system'].includes(k))control.setCustomValidity(message||'');
   else display.placeholder=message?(k==='user'?'Signature required':'Calculation error'):(field.placeholder||field.name);
  }
  setValue(initial);
  function setDisabled(v){disabled=!!v;if(picker)control.disabled=disabled;else display.readOnly=disabled||['formula','user','system'].includes(k);}
  return {element,control,field,get value(){return value();},setValue,setDisabled,setIssue,focus(){control.focus();}};
 }
 // Recompute all formulas in dependency order, never from displayed values.
 // Return the first validation problem for submission; styling remains local
 // to the field so errors do not change row heights or pagination.
 function calculate(inputs,required=false,{allowUnsigned=false}={}){
  const list=[...inputs.values()].map(w=>w.field),answers={};let problem=null;
  const issue=(w,message)=>{if(w.setIssue)w.setIssue(message);if(message&&!problem)problem={widget:w,message:w.field.name+': '+message};};
  for(const [id,w] of inputs){
   if(['formula','user','system'].includes(w.field.kind))continue;
   answers[id]=w.value;
   if(w.field.kind==='signature'){
    issue(w,required&&!allowUnsigned&&w.field.required&&!w.value?'Signature required.':'');
   }else if(w.field.kind==='image'){
    if(w.pending)issue(w,'Wait for the image to finish loading.');
    else if(required&&w.field.required&&!w.value)issue(w,'Complete all required fields.');
   }else{
    try{S.checkValue(w.field,w.value,required);issue(w,'');}catch(e){issue(w,e.message);}
   }
  }
  let computed;
  try{computed=S.evaluate(list,answers);}catch(e){return {answers,problem:problem||{message:e.message}};}
  for(const [id,w] of inputs)if(w.field.kind==='formula'){
   const value=computed.values[id]??'';w.setValue(value);answers[id]=value;
   const message=computed.errors[id]||(required&&w.field.required&&value===''?'Complete the numeric fields used by this formula.':'');
   w.setIssue(message,!!computed.waiting[id]);if(message&&!problem)problem={widget:w,message:w.field.name+': '+message};
  }
  for(const [id,w] of inputs)if(w.field.kind==='user'){
   const value=S.userValue(w.field,answers[w.field.signatureId]);w.setValue(value);answers[id]=value;
   issue(w,required&&!allowUnsigned&&w.field.required&&!value?'Signer details required.':'');
  }
  return {answers,problem};
 }
 window.LuqtechSmartWidgets={create,calculate};
})();
