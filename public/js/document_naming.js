// Shared configuration and value formatter. Actual allocation is server-only.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.LuqtechDocumentNaming=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const MAX_COMPONENTS=24,MAX_NAME=170;
 const TYPES={text:'Static text',date:'Document date',company:'Company information',member:'Company member',member_custom:'Company member custom field',field:'Form Smart Field',sequence:'Auto increment'};
 const FORMATS=['YYMMDD','YYYYMMDD','YYMM','YYYYMM','YYYY','DDMMYY','DDMMYYYY','YYYY-MM-DD','DD-MM-YYYY','YY-MM-DD'];
 const COMPANY={code:'Company code',name:'Company name'};
 const MEMBER={id:'Luqtech member ID',name:'Full name',position:'Position'};
 // Keep legacy reset values for existing stored rules and their ledger keys.
 const RESET={never:'Never reset',daily:'Daily',monthly:'Monthly',yearly:'Yearly',member:'Per member',prefix:'Per naming prefix'};
 const SEQUENCE_SCOPES={shared:'Shared sequence (all users)',member:'Per user (individual)',prefix:'Per naming prefix'};
 const RESET_PERIODS={never:'Never reset',daily:'Daily',monthly:'Monthly',yearly:'Yearly'};
 const FIELD_KINDS=['text','longtext','number','date','dropdown','radio','formula','checkbox'];
 const CUSTOM_TYPES=['Text','Number','Currency','Date','Dropdown','Yes / No'];
 const VALUE_FORMATS={original:'Preserve original value',pad:'Minimum digits (zero padding)',numeric:'Numeric value'};
 const ID=/^f_[a-zA-Z0-9_-]{1,64}$/,CUSTOM_ID=/^[1-9]\d{0,19}$/;
 const badChars=/[<>:"/\\|?*\u0000-\u001f\u007f]/;
 const fail=message=>{throw Error(message);};
 const own=(obj,key)=>Object.hasOwn(obj,key);
 const kind=f=>f.kind||'text';
 function formatDate(value,format){
  if(!FORMATS.includes(format))fail('Choose a supported date format.');
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value)fail('Enter a valid date.');
  const [year,month,day]=value.split('-');
  return format.replace(/YYYY|YY|MM|DD/g,token=>({YYYY:year,YY:year.slice(-2),MM:month,DD:day})[token]);
 }
 function valueFormatting(p,allowed){
  if(p.valueFormat===undefined||p.valueFormat==='original'){
   if(p.minDigits!==undefined)fail('Minimum digits requires zero padding.');
   return {};
  }
  if(!allowed||!own(VALUE_FORMATS,p.valueFormat))fail('Unsupported value formatting.');
  if(p.valueFormat==='pad'){
   if(!Number.isInteger(p.minDigits)||p.minDigits<1||p.minDigits>30)fail('Choose 1–30 minimum digits.');
   return {valueFormat:'pad',minDigits:p.minDigits};
  }
  if(p.minDigits!==undefined)fail('Minimum digits requires zero padding.');
  return {valueFormat:'numeric'};
 }
 function formatValue(p,value){
  if(typeof value!=='string'||!value.trim())fail('A naming field is empty. Enter its value before saving.');
  if(p.format)return formatDate(value,p.format);
  if(p.valueFormat==='pad'){
   if(!/^\d+$/.test(value))fail('Zero padding requires a whole, non-negative digit value.');
   return value.padStart(p.minDigits,'0');
  }
  if(p.valueFormat==='numeric'){
   const match=value.match(/^([+-]?)(\d*)(?:\.(\d*))?$/);
   if(!match||!match[2]&&!match[3])fail('Numeric formatting requires a decimal value.');
   const integer=(match[2]||'0').replace(/^0+(?=\d)/,''),fraction=(match[3]||'').replace(/0+$/,'');
   return (match[1]==='-'&&(integer!=='0'||fraction)?'-':'')+integer+(fraction?'.'+fraction:'');
  }
  return value;
 }
 // Decode legacy values into the two independent settings shown in the UI.
 function sequenceSettings(p){
  if(p.sequenceScope!==undefined){
   if(typeof p.sequenceScope!=='string'||typeof p.reset!=='string'||!own(SEQUENCE_SCOPES,p.sequenceScope)||!own(RESET_PERIODS,p.reset))fail('Choose a valid sequence scope and reset policy.');
   return {scope:p.sequenceScope,reset:p.reset};
  }
  if(typeof p.reset!=='string'||!own(RESET,p.reset))fail('Choose a valid reset policy.');
  return p.reset==='member'||p.reset==='prefix'?{scope:p.reset,reset:'never'}:{scope:'shared',reset:p.reset};
 }
 // Equivalent existing modes retain the exact canonical representation,
 // not a renamed/re-keyed counter. New combinations alone need v9.
 function encodeSequenceSettings(scope,reset){
  if(typeof scope!=='string'||typeof reset!=='string'||!own(SEQUENCE_SCOPES,scope)||!own(RESET_PERIODS,reset))fail('Choose a valid sequence scope and reset policy.');
  if(scope==='shared')return {reset};
  if(reset==='never')return {reset:scope};
  return {reset,sequenceScope:scope};
 }
 function validateRule(rule,fields=[]){
  if(!rule||typeof rule!=='object'||Array.isArray(rule)||rule.version!==1||!Array.isArray(rule.components)||!rule.components.length||rule.components.length>MAX_COMPONENTS)fail('Add 1–'+MAX_COMPONENTS+' naming components.');
  const list=new Map(fields.filter(f=>FIELD_KINDS.includes(kind(f))).map(f=>[f.id,f]));
  let sequences=0;
  const components=rule.components.map(p=>{
   if(!p||typeof p!=='object'||!own(TYPES,p.type))fail('Unsupported naming component.');
   if(p.type!=='sequence'&&p.sequenceScope!==undefined)fail('Sequence scope requires Auto increment.');
   if(!['member_custom','field'].includes(p.type)&&(p.valueFormat!==undefined||p.minDigits!==undefined))fail('Value formatting requires a Form or member custom field.');
   switch(p.type){
    case 'text':
     if(typeof p.text!=='string'||!p.text.length||p.text.length>MAX_NAME||badChars.test(p.text))fail('Static text must not be empty or contain filename-invalid characters.');
     return {type:p.type,text:p.text};
    case 'date':
     if(!FORMATS.includes(p.format))fail('Choose a date format.');
     return {type:p.type,format:p.format};
    case 'company':
    case 'member':
     if(!own(p.type==='company'?COMPANY:MEMBER,p.source))fail('Choose a valid '+TYPES[p.type].toLowerCase()+' source.');
     return {type:p.type,source:p.source};
    case 'member_custom':
     if(typeof p.fieldId!=='string'||!CUSTOM_ID.test(p.fieldId)||!CUSTOM_TYPES.includes(p.fieldType))fail('Choose a company member custom field.');
     if(p.fieldType==='Date'&&!FORMATS.includes(p.format))fail('Choose a custom-field date format.');
     return {type:p.type,fieldId:p.fieldId,fieldType:p.fieldType,...(p.fieldType==='Date'?{format:p.format}:{}),...valueFormatting(p,['Text','Number','Currency'].includes(p.fieldType))};
    case 'field':{
     const f=typeof p.fieldId==='string'&&ID.test(p.fieldId)&&list.get(p.fieldId);
     if(!f)fail('A naming component references a missing, hidden or unsupported Form Smart Field.');
     if(kind(f)==='date'&&!FORMATS.includes(p.format))fail('Choose a Smart Field date format.');
     return {type:p.type,fieldId:p.fieldId,...(kind(f)==='date'?{format:p.format}:{}),...valueFormatting(p,['text','longtext','number','formula'].includes(kind(f)))};
    }
    case 'sequence':
     if(++sequences>1)fail('Use at most one auto increment component.');
     if(!Number.isInteger(p.digits)||p.digits<1||p.digits>9||!Number.isSafeInteger(p.start)||p.start<1||p.start>999999999)fail('Auto increment needs 1–9 digits and a starting number from 1 to 999999999.');
     const settings=sequenceSettings(p);
     return {type:p.type,digits:p.digits,start:p.start,...encodeSequenceSettings(settings.scope,settings.reset)};
   }
  });
  if(components.every(p=>p.type==='text'))validateName(components.map(p=>p.text).join(''));
  const minimum=components.reduce((n,p)=>n+(p.type==='text'?p.text.length:p.format?p.format.length:p.type==='sequence'?Math.max(p.digits,String(p.start).length):p.valueFormat==='pad'?p.minDigits:1),0);
  if(minimum>MAX_NAME)fail('Naming rule cannot fit within the filename limit.');
  if(components[0].type==='text'&&/^[ .]/.test(components[0].text)||components.at(-1).type==='text'&&/[ .]$/.test(components.at(-1).text))fail('A filename cannot begin or end with a space or period.');
  return {version:1,components};
 }
 function validateName(value){
  if(typeof value!=='string'||!value.trim()||value.length>MAX_NAME||badChars.test(value)||/^[ .]|[ .]$/.test(value)||/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(value))fail('Example name is empty, invalid for Windows, or exceeds '+MAX_NAME+' characters.');
  return value;
 }
 function validateScope(rule,scope,customFields){
  if(!rule)return;
  for(const p of rule.components){
   if(['company','member','member_custom'].includes(p.type)&&scope!=='company')fail('Company naming sources require a Company Workspace document.');
   if(p.type==='member_custom'&&customFields!==undefined&&!customFields.some(f=>String(f.id)===p.fieldId&&f.field_type===p.fieldType))fail('A company member custom field is unavailable or its type has changed. Update the naming rule.');
  }
 }
 function preview(rule,fields,samples=[]){
  const clean=validateRule(rule,fields);
  const output=clean.components.map((p,i)=>{
   if(p.type==='text')return p.text;
   if(p.type==='sequence')return String(p.start).padStart(p.digits,'0');
   let value=samples[i];
   if(value===undefined||value===null||value==='')fail('Enter an example value for component '+(i+1)+'.');
   return formatValue(p,String(value));
  }).join('');
  return validateName(output);
 }
 return {MAX_COMPONENTS,MAX_NAME,TYPES,FORMATS,COMPANY,MEMBER,RESET,SEQUENCE_SCOPES,RESET_PERIODS,sequenceSettings,encodeSequenceSettings,FIELD_KINDS,CUSTOM_TYPES,VALUE_FORMATS,formatValue,validateRule,validateScope,validateName,formatDate,preview};
});
