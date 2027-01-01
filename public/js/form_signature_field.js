'use strict';
(()=>{
 const S=window.LuqtechSmartFields;
 function create(field,initial='',onSign=null){
  const element=document.createElement('div');element.className='doc-signature-widget';element.style.width=field.widthMm+'mm';element.setAttribute('aria-label',field.name);
  if(field.align){element.dataset.fieldAlign=S.align(field);element.style.textAlign=S.align(field);}
  const ink=document.createElement('div');ink.className='doc-signature-ink';ink.style.height=field.heightMm+'mm';
  const button=document.createElement('button');button.type='button';button.className='doc-signature-sign';button.textContent=onSign?'Sign':'Sign in Viewer';button.setAttribute('aria-label','Sign '+field.name);button.onclick=()=>onSign?.();
  const image=document.createElement('img');image.alt='Signature for '+field.name;image.draggable=false;
  ink.append(image,button);element.append(ink);
  const captions=S.signatureLines(field,'').map(()=>{const el=document.createElement('div');el.className='doc-signature-caption';element.append(el);return el;});
  let value='',disabled=false,unavailableReason='',unavailableLabel='';
  function refresh(){button.hidden=!!value;button.disabled=disabled||!onSign;image.hidden=!value;
   if(value){const src='data:image/png;base64,'+value.data;if(image.getAttribute('src')!==src)image.src=src;element.title=value.name+' · '+S.signedDate(value.signed_at)+' MYT';element.classList.add('signed');}
   else{image.removeAttribute('src');element.title=unavailableReason||field.name;element.classList.remove('signed');}
   button.textContent=!onSign?'Sign in Viewer':disabled&&unavailableLabel?unavailableLabel:'Sign';
   button.title=unavailableReason||field.name;
   S.signatureLines(field,value).forEach((line,i)=>{captions[i].textContent=line;});
  }
  function setValue(v){value=v||'';refresh();}
  setValue(initial);
  return {element,field,get value(){return value;},setValue,setDisabled(v,reason='',label=''){disabled=!!v;unavailableReason=reason;unavailableLabel=label;refresh();},setIssue(message){element.classList.toggle('doc-smart-invalid',!!message);element.setAttribute('aria-invalid',String(!!message));},focus(){button.focus();}};
 }
 window.LuqtechSignatureField={create};
})();
