'use strict';
(function(){
 const S=window.LuqtechFormAccess,$=id=>document.getElementById(id);
 const labels={all:'All users with Workspace access',admin:'Company administrators only',members:'Selected company members',departments:'Selected departments',manage:'Workspace managers only'};
 function create({getPolicy,getScope,loadSources,onApply}){
  const dialog=$('form-access-dialog'),container=$('form-access-rules'),err=$('form-access-error'),apply=$('form-access-apply');
  let draft,source=null,loading=false,epoch=0;
  const fail=message=>{err.textContent=message||'';};
  function draw(){
   container.replaceChildren();
   const company=getScope()==='company';
   for(const key of ['fill','export']){
    const rule=draft[key],section=document.createElement('fieldset'),legend=document.createElement('legend');
    legend.textContent=key==='fill'?'Who can Fill & Save?':'Who can Export PDF?';section.append(legend);
    const select=document.createElement('select');select.setAttribute('aria-label',legend.textContent);
    for(const mode of S.MODES){if(company||['all','manage'].includes(mode)||mode===rule.mode)select.add(new Option(labels[mode],mode));}
    select.value=rule.mode;
    select.onchange=()=>{draft[key]={mode:select.value,targets:[]};fail('');draw();};
    section.append(select);
    if(['members','departments'].includes(rule.mode)){
     const search=document.createElement('input');search.type='search';search.placeholder=rule.mode==='members'?'Search company members…':'Search departments…';search.setAttribute('aria-label',search.placeholder);
     const list=document.createElement('div');list.className='form-access-targets';
     const count=document.createElement('p');count.className='field-hint';
     section.append(search,list,count);
     const refresh=()=>{
      list.replaceChildren();count.textContent=rule.targets.length+' selected (maximum '+S.MAX_TARGETS+')';
      if(loading){list.textContent='Loading company directory…';return;}
      if(!source){list.textContent='Company directory unavailable. Reopen this dialog to retry.';return;}
      const data=source[rule.mode]||[],byId=new Map(data.map(m=>[m.id,m]));
      const options=[...rule.targets.filter(id=>!byId.has(id)).map(id=>({id,name:'Unavailable ID '+id})),...data];
      const q=search.value.toLowerCase().trim();
      for(const person of options.filter(m=>rule.targets.includes(m.id)||[m.name,m.position,m.id].join(' ').toLowerCase().includes(q))){
       const label=document.createElement('label'),checkbox=document.createElement('input'),span=document.createElement('span');
       checkbox.type='checkbox';checkbox.checked=rule.targets.includes(person.id);
       span.textContent=person.name+(person.position?' · '+person.position:'');
       checkbox.onchange=()=>{if(checkbox.checked){if(rule.targets.length>=S.MAX_TARGETS){checkbox.checked=false;fail('Maximum '+S.MAX_TARGETS+' selections.');return;}rule.targets.push(person.id);}else rule.targets=rule.targets.filter(id=>id!==person.id);count.textContent=rule.targets.length+' selected (maximum '+S.MAX_TARGETS+')';fail('');};
       label.append(checkbox,span);list.append(label);
      }
      if(!list.children.length)list.textContent='No matching entries.';
     };search.oninput=refresh;refresh();
    }
    container.append(section);
   }
  }
  async function show(){
   const token=++epoch;draft=JSON.parse(JSON.stringify(getPolicy()||S.defaults()));source=null;loading=getScope()==='company';fail('');draw();apply.disabled=false;dialog.showModal();
   if(!loading)return;
   try{const result=await loadSources();if(token!==epoch||!dialog.open)return;source=result;loading=false;draw();}
   catch(e){if(token!==epoch||!dialog.open)return;loading=false;draw();fail(e.message);}
  }
  $('form-access-cancel').onclick=()=>dialog.close();
  $('form-access-settings').onsubmit=e=>{
   e.preventDefault();
   try{const p=S.validate(draft);
    for(const key of ['fill','export'])if(p[key].targets.length&&(!source||p[key].targets.some(id=>!source[p[key].mode]?.some(m=>m.id===id))))throw Error('Remove unavailable targets or reload the company directory.');
    onApply(p);dialog.close();
   }catch(e){fail(e.message);}
  };
  return {show,labels};
 }
 window.LuqtechFormAccessDesigner={create,labels};
})();
