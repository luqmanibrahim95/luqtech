// Draft-only naming editor. Apply changes the document's in-memory metadata;
// the existing Save document / Save as Form flow persists it.
(function(root){
 'use strict';
 const N=root.LuqtechDocumentNaming,Smart=root.LuqtechSmartFields,$=id=>document.getElementById(id);
 function create({getDocument,getScope,loadSources,onApply}){
  const dialog=$('naming-dialog'),list=$('naming-components'),toggle=$('naming-enabled'),alert=$('naming-rule-error'),preview=$('naming-preview'),previewHint=$('naming-preview-hint');
  let entries=[],fields=[],custom=[],company=null,member=null,generation=0,loading=false,available=false;
  const today=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  const element=(tag,className,text)=>{const el=document.createElement(tag);if(className)el.className=className;if(text!==undefined)el.textContent=text;return el;};
  function button(text,title,fn,disabled=false){const el=element('button','naming-small',text);el.type='button';el.title=title;el.setAttribute('aria-label',title);el.disabled=disabled;el.onclick=fn;return el;}
  function labeled(label,control){const el=element('label','naming-control');el.append(element('span','',label),control);return el;}
  function select(options,value,fn){
   const el=element('select');
   for(const [id,label] of options)el.add(new Option(label,id));
   if(value!==undefined&&!options.some(o=>o[0]===value))el.add(new Option(value?'Unavailable: '+value:'Select a source…',value));
   el.value=value??'';el.onchange=()=>fn(el.value);return el;
  }
  function input(value,fn,{type='text',maxLength=170,min,max}={}){
   const el=element('input');el.type=type;el.value=value??'';
   if(type==='text')el.maxLength=maxLength;
   if(min!==undefined)el.min=min;if(max!==undefined)el.max=max;
   if(type==='number')el.step='1';
   el.oninput=()=>fn(el.value);return el;
  }
  const fieldFor=id=>fields.find(f=>f.id===id),customFor=id=>custom.find(f=>f.id===id);
  function defaultSample(p){
   if(p.type==='date')return today();
   if(p.type==='company')return company?.[p.source]||({code:'COMP',name:'Example Company'}[p.source]||'');
   if(p.type==='member')return member?.[p.source]||{id:'LQT-000009',name:'Sample Member',position:'Engineer'}[p.source]||'';
   if(p.type==='member_custom'){const actual=customFor(p.fieldId)?.example;return typeof actual==='string'?actual:p.fieldType==='Date'?today():['Number','Currency'].includes(p.fieldType)?'9':p.fieldType==='Yes / No'?'Yes':'009';}
   if(p.type==='field'){
    const f=fieldFor(p.fieldId);return !f?'':f.kind==='date'?today():['number','formula'].includes(f.kind)?'100':f.kind==='checkbox'?'true':f.options?.[0]??'EXAMPLE';
   }
   return '';
  }
  function fresh(type){
   switch(type){
    case 'text':return {type,text:'-'};
    case 'date':return {type,format:'YYMMDD'};
    case 'company':return {type,source:'code'};
    case 'member':return {type,source:'id'};
    case 'member_custom':{const f=custom[0];return {type,fieldId:f?.id||'',fieldType:f?.field_type||'',...(f?.field_type==='Date'?{format:'YYMMDD'}:{})};}
    case 'field':{const f=fields[0];return {type,fieldId:f?.id||'',...(f?.kind==='date'?{format:'YYMMDD'}:{})};}
    case 'sequence':return {type,digits:3,start:1,reset:'never'};
   }
  }
  function entry(p){return {part:p,sample:defaultSample(p),sampleEdited:false};}
  const draft=()=>({version:1,components:entries.map(e=>e.part)});
  function validate(){
   if(!toggle.checked)return undefined;
   const clean=N.validateRule(draft(),fields);
   N.validateScope(clean,getScope());
   if(clean.components.some(p=>p.type==='member_custom')){
    if(loading)throw Error('Wait for company custom fields to load.');
    if(!available)throw Error('Company custom fields could not be loaded. Reopen the dialog to retry or remove that component.');
    N.validateScope(clean,getScope(),custom);
   }
   return clean;
  }
  function refresh(){
   alert.textContent='';$('naming-apply').disabled=false;
   $('naming-add').disabled=!toggle.checked||entries.length>=N.MAX_COMPONENTS;
   $('naming-add-type').disabled=!toggle.checked;
   $('naming-custom-controls').hidden=!toggle.checked;
   if(!toggle.checked){preview.textContent='Report - 001';previewHint.textContent='Default naming (illustrative). Existing Save behaviour is unchanged.';return;}
   try{validate();}catch(e){alert.textContent=e.message;$('naming-apply').disabled=true;}
   try{
    preview.textContent=N.preview(draft(),fields,entries.map(e=>e.sample));
    previewHint.textContent='Example only · MYT document date; running number is allocated on save.';
   }catch(e){preview.textContent='—';previewHint.textContent=e.message+' (example only)';}
  }
  function render(){
   list.replaceChildren();
   const scope=getScope();
   const types=Object.entries(N.TYPES).filter(([k])=>scope==='company'||!['company','member','member_custom'].includes(k));
   const add=$('naming-add-type'),old=add.value;
   add.replaceChildren(...types.map(([k,label])=>new Option(label,k)));
   if(types.some(([k])=>k===old))add.value=old;
   for(const [index,e] of entries.entries()){
    const p=e.part,row=element('div','naming-component'),top=element('div','naming-component-top');
    const type=select(types,p.type,v=>{entries[index]=entry(fresh(v));render();});
    type.setAttribute('aria-label','Component '+(index+1)+' type');
    top.append(element('span','naming-order',String(index+1)),type,
     button('↑','Move component '+(index+1)+' up',()=>{[entries[index-1],entries[index]]=[entries[index],entries[index-1]];render();},index===0),
     button('↓','Move component '+(index+1)+' down',()=>{[entries[index+1],entries[index]]=[entries[index],entries[index+1]];render();},index===entries.length-1),
     button('×','Remove component '+(index+1),()=>{entries.splice(index,1);render();}));
    row.append(top);
    const options=element('div','naming-component-options');
    const change=(key,v)=>{p[key]=v;refresh();};
    const replaceSource=(key,v,format)=>{
     p[key]=v;if(format)p.format=format;else delete p.format;delete p.valueFormat;delete p.minDigits;
     e.sample=defaultSample(p);e.sampleEdited=false;render();
    };
    const dateFormat=()=>labeled('Date format',select(N.FORMATS.map(v=>[v,v]),p.format||'YYMMDD',v=>change('format',v)));
    if(p.type==='text')options.append(labeled('Text',input(p.text,v=>change('text',v))));
    if(p.type==='date')options.append(dateFormat());
    if(p.type==='company'||p.type==='member')options.append(labeled('Source',select(Object.entries(p.type==='company'?N.COMPANY:N.MEMBER),p.source,v=>replaceSource('source',v))));
    if(p.type==='member_custom'){
     const choices=[['','Select a custom field…'],...custom.map(f=>[f.id,f.name+' · '+f.field_type])];
     options.append(labeled('Custom field',select(choices,p.fieldId,v=>{
      const f=customFor(v);p.fieldType=f?.field_type||'';replaceSource('fieldId',v,f?.field_type==='Date'?'YYMMDD':undefined);
     })));
     if(p.fieldType==='Date')options.append(dateFormat());
    }
    if(p.type==='field'){
     const optionsList=[['','Select a Smart Field…'],...fields.map(f=>[f.id,Smart.referenceLabel(f,fields)+' · '+Smart.LABELS[f.kind||'text']])];
     options.append(labeled('Field name',select(optionsList,p.fieldId,v=>replaceSource('fieldId',v,fieldFor(v)?.kind==='date'?'YYMMDD':undefined))));
     if(fieldFor(p.fieldId)?.kind==='date')options.append(dateFormat());
    }
    const formatAllowed=p.type==='member_custom'&&['Text','Number','Currency'].includes(p.fieldType)||p.type==='field'&&['text','longtext','number','formula'].includes(fieldFor(p.fieldId)?.kind||'text');
    if(formatAllowed){
     options.append(labeled('Value format',select(Object.entries(N.VALUE_FORMATS),p.valueFormat||'original',v=>{
      if(v==='original')delete p.valueFormat;else p.valueFormat=v;
      if(v==='pad')p.minDigits=3;else delete p.minDigits;render();
     })));
     if(p.valueFormat==='pad')options.append(labeled('Value minimum digits',input(p.minDigits,v=>change('minDigits',Number(v)),{type:'number',min:1,max:30})));
    }
    if(p.type==='sequence'){
     options.className+=' naming-sequence-options';
     const settings=N.sequenceSettings(p);
     const changeSettings=(key,value)=>{
      const next={...N.sequenceSettings(p),[key]:value};
      delete p.sequenceScope;Object.assign(p,N.encodeSequenceSettings(next.scope,next.reset));refresh();
     };
     options.append(labeled('Minimum digits',input(p.digits,v=>change('digits',Number(v)),{type:'number',min:1,max:9})),
      labeled('Start at',input(p.start,v=>change('start',Number(v)),{type:'number',min:1,max:999999999})));
     const scopeControl=labeled('Sequence scope',select(Object.entries(N.SEQUENCE_SCOPES),settings.scope,v=>changeSettings('scope',v)));
     const resetControl=labeled('Reset policy',select(Object.entries(N.RESET_PERIODS),settings.reset,v=>changeSettings('reset',v)));
     options.append(scopeControl,resetControl);
     row.append(options,element('p','naming-hint','Scope and reset apply within the naming rule. Use a unique member value and a matching date component where needed. Existing document numbers are never reused. Prefix means resolved text before Auto increment.'));
     list.append(row);continue;
    }
    if(!['text','sequence'].includes(p.type)){
     const sampleOpts=fieldFor(p.fieldId)?.options;
     const onSample=v=>{e.sample=v;e.sampleEdited=true;refresh();};
     const sample=p.type==='field'&&Array.isArray(sampleOpts)?select(sampleOpts.map(v=>[v,v]),e.sample,onSample):input(e.sample,onSample,{type:p.type==='date'||!!p.format?'date':'text'});
     options.append(labeled('Example value (not saved)',sample));
    }
    row.append(options);list.append(row);
   }
   if(!entries.length)list.append(element('p','naming-hint','Add a component to build your custom filename.'));
   refresh();
  }
  function show(){
   const d=getDocument();fields=Smart.fields(d).filter(f=>N.FIELD_KINDS.includes(f.kind||'text'));
   const current=d.namingRule;toggle.checked=!!current;custom=[];company=null;member=null;available=false;loading=getScope()==='company';
   entries=(current?.components||[{type:'text',text:'REPORT-'},{type:'sequence',digits:3,start:1,reset:'never'}]).map(p=>entry({...p}));
   const token=++generation;
   $('naming-source-status').textContent=loading?'Loading company field definitions…':'Company naming sources are available in Company Workspace only.';
   render();dialog.showModal();
   if(loading)Promise.resolve(loadSources()).then(data=>{
    if(token!==generation||!dialog.open)return;
    custom=(data.memberCustomFields||[]).filter(f=>N.CUSTOM_TYPES.includes(f.field_type)).map(f=>({...f,id:String(f.id)}));
    company=data.company;member=data.member;available=true;loading=false;
    $('naming-source-status').textContent=custom.length?'Company custom fields available.':'No eligible company member custom fields found.';
    for(const e of entries)if(!e.sampleEdited&&['company','member','member_custom'].includes(e.part.type))e.sample=defaultSample(e.part);
    render();
   }).catch(()=>{
    if(token!==generation||!dialog.open)return;
    loading=false;available=false;$('naming-source-status').textContent='Company fields unavailable. Other naming components can still be used.';render();
   });
  }
  toggle.onchange=refresh;
  $('naming-add').onclick=()=>{if(toggle.checked&&entries.length<N.MAX_COMPONENTS){entries.push(entry(fresh($('naming-add-type').value)));render();}};
  $('naming-cancel').onclick=()=>dialog.close();
  $('naming-settings').onsubmit=e=>{
   e.preventDefault();
   try{const clean=validate();onApply(clean);dialog.close();}catch(err){alert.textContent=err.message;}
  };
  return {show};
 }
 root.LuqtechNamingDesigner={create};
})(window);
