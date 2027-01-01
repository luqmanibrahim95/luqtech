// Shared policy schema for the Document Designer and the server.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.LuqtechFormAccess=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const MODES=['all','admin','members','departments','manage'];
 const MAX_TARGETS=200,ID=/^[1-9][0-9]{0,19}$/;
 const defaults=()=>({version:1,fill:{mode:'all',targets:[]},export:{mode:'all',targets:[]}});
 function validate(value){
  if(!value||value.version!==1||Object.keys(value).some(k=>!['version','fill','export'].includes(k)))throw Error('Invalid form access policy.');
  const out={version:1};
  for(const key of ['fill','export']){
   const rule=value[key];
   if(!rule||!MODES.includes(rule.mode)||Object.keys(rule).some(k=>!['mode','targets'].includes(k))||!Array.isArray(rule.targets)||rule.targets.length>MAX_TARGETS||rule.targets.some(id=>typeof id!=='string'||!ID.test(id)))throw Error('Invalid form permission selection.');
   const selected=['members','departments'].includes(rule.mode);
   if(selected!==!!rule.targets.length)throw Error(selected?'Select at least one member or department.':'Unexpected permission targets.');
   out[key]={mode:rule.mode,targets:[...new Set(rule.targets)].sort()};
  }
  return out;
 }
 return {MODES,MAX_TARGETS,ID,defaults,validate};
});
