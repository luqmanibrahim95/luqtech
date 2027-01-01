// Small plain-text/image model shared with the unit tests. No HTML serialization.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.LuqtechDocumentContent=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const KEYS=['header','body','footer'],MAX_IMAGES=12,MAX_IMAGE_BYTES=300000,MAX_DOCUMENT_BYTES=1500000;
 const text=value=>({type:'text',text:value});
 function fromDocument(d){
   if(![1,2].includes(d.version))throw Error('Unsupported document version.');
   const regions={};
   for(const key of KEYS){
     if(d.version===1){if(typeof d[key]!=='string')throw Error('Invalid document text.');regions[key]=[text(d[key])];}
     else{
       if(!Array.isArray(d[key])||!d[key].length||d[key].length%2!==1)throw Error('Invalid document region.');
       regions[key]=d[key].map((b,i)=>{
         if(i%2===0){if(b?.type!=='text'||typeof b.text!=='string')throw Error('Invalid text block.');return text(b.text);}
         if(b?.type!=='image'||!['image/png','image/jpeg','image/webp'].includes(b.mime)||typeof b.data!=='string'||!Number.isFinite(b.widthMm))throw Error('Invalid image block.');
         return {type:'image',mime:b.mime,data:b.data,widthMm:b.widthMm};
       });
     }
   }
   return {rich:d.version===2,regions};
 }
 const regionText=blocks=>blocks.filter(b=>b.type==='text').map(b=>b.text).join('');
 const imageCount=model=>KEYS.reduce((n,k)=>n+model.regions[k].filter(b=>b.type==='image').length,0);
 function serialize(settings,model){
   const d={...settings,version:model.rich?2:1};
   for(const key of KEYS)d[key]=model.rich?model.regions[key].map(b=>({...b})):regionText(model.regions[key]);
   return d;
 }
 function insertImage(model,key,index,offset,image){
   const blocks=model.regions[key],block=blocks?.[index];
   if(block?.type!=='text'||!Number.isInteger(offset)||offset<0||offset>block.text.length||image?.type!=='image')throw Error('Choose a valid insertion point.');
   if(imageCount(model)>=MAX_IMAGES)throw Error('A document can contain up to 12 images.');
   const next={rich:true,regions:{...model.regions,[key]:[...blocks.slice(0,index),text(block.text.slice(0,offset)),{...image},text(block.text.slice(offset)),...blocks.slice(index+1)]}};
   return next;
 }
 function removeImage(model,key,index){
   const blocks=model.regions[key];
   if(blocks?.[index]?.type!=='image'||blocks[index-1]?.type!=='text'||blocks[index+1]?.type!=='text')throw Error('Choose an image first.');
   return {rich:true,regions:{...model.regions,[key]:[...blocks.slice(0,index-1),text(blocks[index-1].text+blocks[index+1].text),...blocks.slice(index+2)]}};
 }
 function validateSize(settings,model){
   for(const key of KEYS)if(regionText(model.regions[key]).length>(key==='body'?60000:2000))return 'Document text exceeds its limit.';
   const plain=serialize(settings,{...model,rich:false});
   if(new TextEncoder().encode(JSON.stringify(plain)).length>70000)return 'Document text exceeds the 70 KB limit.';
   if(imageCount(model)>MAX_IMAGES)return 'A document can contain up to 12 images.';
   if(new TextEncoder().encode(JSON.stringify(serialize(settings,model))).length>MAX_DOCUMENT_BYTES)return 'Document images and text exceed the 1.5 MB limit.';
   return '';
 }
 return {KEYS,MAX_IMAGES,MAX_IMAGE_BYTES,MAX_DOCUMENT_BYTES,fromDocument,regionText,imageCount,serialize,insertImage,removeImage,validateSize};
});
