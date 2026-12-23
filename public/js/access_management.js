(() => {
  'use strict';
  let activeTab='roles',selectedFolder=null;
  const modules=[['planning','Planning'],['procedure','Procedure'],['forms','Forms']];
  const esc=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  async function api(path='',method='GET',body){
    const response=await fetch('/api/company-roles'+path,{method,cache:'no-store',headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
    const data=await response.json();
    if(!response.ok||!data.success)throw Error(data.message||'Request failed.');
    return data;
  }
  function passwordDialog(panel,title,description){
    return new Promise(resolve=>{
      const d=document.createElement('dialog');d.className='am-dialog';
      d.innerHTML='<form><h2>'+esc(title)+'</h2><p>'+esc(description)+'</p><label>Current password<input name="password" type="password" autocomplete="current-password" required></label><div class="am-actions"><button type="button" class="cm-btn cm-btn-secondary">Cancel</button><button type="submit" class="cm-btn cm-btn-primary">Confirm</button></div></form>';
      panel.append(d);const form=d.querySelector('form');let done=false;
      const signal=window.luqRouteSignal?.();
      const finish=result=>{if(done)return;done=true;signal?.removeEventListener('abort',abort);d.remove();resolve(result);};
      const abort=()=>finish(null);
      signal?.addEventListener('abort',abort,{once:true});
      d.addEventListener('cancel',e=>{e.preventDefault();finish(null);});
      d.querySelector('button[type=button]').onclick=()=>finish(null);
      form.onsubmit=e=>{e.preventDefault();finish(form.elements.password.value);};
      d.showModal();
    });
  }
  async function readSidebar(path){
    const response=await fetch('/api/sidebar'+path,{cache:'no-store',signal:window.luqRouteSignal?.()});
    if(!response.ok){let msg='Unable to load workspace permissions.';try{msg=(await response.json()).message||msg}catch{}throw Error(msg);}
    return response.json();
  }
  async function loadWorkspace(host,isAdmin){
    host.innerHTML='<div class="am-card">Loading folders...</div>';
    try{
      const result=await readSidebar(isAdmin?'/manage':'');
      if(!host.isConnected)return;
      const folders=(result.menus||[]).filter(m=>m.menu_scope==='company'&&m.menu_type==='folder'&&Number(m.is_active)===1);
      const map=new Map(folders.map(m=>[String(m.id),m]));
      const path=m=>{const names=[m.menu_name],seen=new Set([String(m.id)]);while(m.parent_id!=null){const k=String(m.parent_id);if(seen.has(k)||!map.has(k))break;seen.add(k);m=map.get(k);names.unshift(m.menu_name);}return names.join(' / ');};
      folders.sort((a,b)=>path(a).localeCompare(path(b)));
      host.innerHTML='<div class="am-card"><h2>Workspace Permissions</h2><p>'+(isAdmin?'Select a company folder to review actual member access and edit its permission policy. Only folders you can configure are listed.':'Your accessible company folders and content permissions.')+'</p><div class="am-workspace-grid"><div><input class="am-folder-search" type="search" placeholder="Search folder or path..." aria-label="Search folder"><div class="am-folder-list"></div><p class="am-folder-count"></p></div><div class="am-folder-detail"></div></div></div>';
      const search=host.querySelector('input'),list=host.querySelector('.am-folder-list'),detail=host.querySelector('.am-folder-detail'),count=host.querySelector('.am-folder-count');
      let request=0;
      const levels={none:'No Access',view:'View',manage:'Manage'};
      async function select(m){
        selectedFolder=String(m.id);const token=++request;
        for(const b of list.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.id===selectedFolder));
        detail.innerHTML='<p>Loading folder access...</p>';
        if(!isAdmin){detail.innerHTML='<h2>'+esc(m.menu_name)+'</h2><p>'+esc(path(m))+'</p><p>Your access: <strong>'+(m.can_manage_content?'Manage':'View')+'</strong></p>';return;}
        try{
          const report=await readSidebar('/permissions/'+encodeURIComponent(m.id));
          if(!host.isConnected||token!==request)return;
          const rows=report.members.map(u=>'<tr><td><strong>'+esc(u.name)+'</strong><small>'+(u.is_admin?'Administrator':'User')+'</small></td><td><span class="am-level am-level-'+esc(u.level)+'">'+esc(levels[u.level]||'No Access')+'</span></td><td>'+(u.can_configure?'Folder Administrator':'—')+'</td></tr>').join('');
          detail.innerHTML='<div class="am-folder-head"><div><h2>'+esc(m.menu_name)+'</h2><p>'+esc(path(m))+'</p></div><button type="button" class="cm-btn cm-btn-primary" data-edit-folder>Edit permissions</button></div>'+
            '<p><strong>'+(report.permission_mode==='inherit'?'Inherits parent permissions':'Custom permissions')+'</strong> · '+esc(({all:'All members',admin:'Administrators only',members:'Selected members',departments:'Selected departments',hidden:'Hidden'})[report.visibility]||'Unavailable')+'</p>'+
            '<div class="am-table-wrap"><table class="am-table"><thead><tr><th>Member / role</th><th>Content access</th><th>Folder settings</th></tr></thead><tbody>'+rows+'</tbody></table></div>'+
            '<p>Manage permits content changes. Folder Administrator means an existing administrator authorised to change this folder’s settings. Parent restrictions and subscription checks still apply.</p>';
          detail.querySelector('[data-edit-folder]').onclick=()=>window.openWorkspacePermissionsEditor(m.id,()=>{if(host.isConnected)window.loadAccessManagement();});
        }catch(e){if(host.isConnected&&token===request)detail.textContent=e.message;}
      }
      function render(){
        const q=search.value.trim().toLowerCase(),shown=folders.filter(m=>path(m).toLowerCase().includes(q));
        list.replaceChildren();count.textContent=shown.length+' of '+folders.length+' folders';
        for(const m of shown){const b=document.createElement('button');b.type='button';b.dataset.id=String(m.id);b.setAttribute('aria-pressed',String(b.dataset.id===selectedFolder));b.innerHTML='📁 '+esc(m.menu_name)+'<small>'+esc(path(m))+' · '+(m.permission_mode==='inherit'?'Inherited':'Custom')+'</small>';b.onclick=()=>select(m);list.append(b);}
      }
      search.oninput=render;render();
      const initial=map.get(selectedFolder)||folders[0];if(initial)select(initial);else detail.textContent='No company folders available.';
    }catch(e){if(host.isConnected)host.textContent=e.message;}
  }
  window.loadAccessManagement=async function(){
    const panel=document.getElementById('mainContent');if(!panel)return;
    panel.innerHTML='<div class="workspace-loading">Loading access management...</div>';
    try{
      const data=await api();if(!panel.isConnected)return;
      const members=data.members||[];
      const name=id=>members.find(m=>String(m.id)===String(id))?.fullname||'User #'+id;
      const options=members.filter(m=>m.eligible&&!m.is_primary).map(m=>'<option value="'+esc(m.id)+'">'+esc(m.fullname)+' · LQT-'+esc(String(m.id).padStart(6,'0'))+'</option>').join('');
      const pending=data.transfer;
      panel.innerHTML=`<section class="am-page">
        <header><small>COMPANY MANAGEMENT</small><h1>Access Management</h1><p>Separate account roles from module access. Billing access remains independent.</p></header>
        <nav class="am-tabs" role="tablist" aria-label="Access management sections"><button type="button" role="tab" data-am-tab="roles">Company Roles</button><button type="button" role="tab" data-am-tab="modules">Module Permissions</button><button type="button" role="tab" data-am-tab="workspace">Workspace Permissions</button></nav>
        <div class="am-card" data-am-section="roles"><h2>Primary Administrator</h2>
        <p>${data.primary_id?(members.length?esc(name(data.primary_id)):'Your company has a Primary Administrator.'):'No verified Primary Administrator. Contact Luqtech Support to review the company registration.'}</p>
        ${pending?`<div class="am-notice">Transfer pending: ${esc(pending.from_name||name(pending.from_user_id))} → ${esc(pending.to_name||name(pending.to_user_id))}. Valid for 24 hours.</div><div class="am-actions">${!data.is_primary?'<button type="button" id="amAccept" class="cm-btn cm-btn-primary">Accept transfer</button>':''}<button type="button" id="amCancel" class="cm-btn cm-btn-secondary">Cancel transfer</button></div>`:''}
        ${data.is_primary&&options?`<div class="am-transfer"><label>Transfer to<select id="amTarget"><option value="">Select another company user</option>${options}</select></label><button type="button" id="amTransfer" class="cm-btn cm-btn-secondary">Request transfer</button></div><p class="am-muted">Recipient must accept with their password. You remain an Administrator after the transfer. Billing grants are unchanged.</p>`:''}</div>
        ${!members.length?`<div class="am-card" data-am-section="modules"><h2>My module permissions</h2><ul>${modules.map(([k,label])=>'<li>'+esc(label)+': '+esc(data.self_permissions?.[k]||'none')+'</li>').join('')}</ul></div>`:''}
        ${members.length?`<div class="am-card" data-am-section="modules"><h2>Module Permissions</h2><p>View enables reading; Manage enables create, edit, delete and submit. No Access blocks opening the module.</p>
        <div class="am-table-wrap"><table class="am-table"><thead><tr><th>Member / role</th>${modules.map(([,label])=>'<th>'+label+'</th>').join('')}<th></th></tr></thead><tbody>
        ${members.map(m=>`<tr data-am-user="${esc(m.id)}"><td><strong>${esc(m.fullname)}</strong><small>${m.is_primary?'Primary Administrator':m.is_admin?'Administrator':'User'}${m.eligible?'':' · Inactive'}</small></td>${modules.map(([key])=>`<td><select aria-label="${esc(key+' access for '+m.fullname)}" data-am-key="${key}" ${m.can_assign?'':'disabled'}>${[['none','No Access'],['view','View'],['manage','Manage']].map(([v,label])=>`<option value="${v}" ${m.permissions[key]===v?'selected':''}>${label}</option>`).join('')}</select></td>`).join('')}<td>${m.can_assign?'<button class="cm-btn cm-btn-primary" type="button" data-am-save>Save</button>':''}</td></tr>`).join('')}</tbody></table></div></div>
        <div class="am-card" data-am-section="roles"><h2>Role & permission audit</h2><p>Latest 100 events.</p><div class="am-table-wrap"><table class="am-table"><thead><tr><th>Date</th><th>Action</th><th>Actor</th><th>Target</th><th>Details</th></tr></thead><tbody>${(data.audit||[]).map(a=>`<tr><td>${esc(new Date(a.created_at).toLocaleString('en-MY'))}</td><td>${esc(a.event_type.replaceAll('_',' '))}</td><td>${esc(name(a.actor_user_id))}</td><td>${esc(a.target_user_id?name(a.target_user_id):'—')}</td><td>${a.details?'<details><summary>View</summary><pre>'+esc(a.details)+'</pre></details>':'—'}</td></tr>`).join('')||'<tr><td colspan="5">No changes recorded yet.</td></tr>'}</tbody></table></div></div>`:''}
        <div data-am-section="workspace" id="amWorkspace" hidden></div>
        <p id="amStatus" role="status" class="am-status"></p></section>`;
      const workspace=panel.querySelector('#amWorkspace');
      let workspaceLoaded=false;
      function tab(key){
        activeTab=key;
        const statusNode=panel.querySelector('#amStatus');if(statusNode)statusNode.textContent='';
        for(const b of panel.querySelectorAll('[data-am-tab]'))b.setAttribute('aria-selected',String(b.dataset.amTab===key));
        for(const section of panel.querySelectorAll('[data-am-section]'))section.hidden=section.dataset.amSection!==key;
        if(key==='workspace'&&!workspaceLoaded){workspaceLoaded=true;loadWorkspace(workspace,Boolean(members.length));}
      }
      for(const b of panel.querySelectorAll('[data-am-tab]'))b.onclick=()=>tab(b.dataset.amTab);
      tab(activeTab);
      function status(message,error=false){if(!panel.isConnected)return;const n=panel.querySelector('#amStatus');if(n){n.textContent=message;n.classList.toggle('is-error',error);}}
      const run=async(button,fn,reload=false)=>{
        if(button.disabled)return;button.disabled=true;
        try{const changed=await fn();if(!panel.isConnected)return;if(changed===false)return;if(reload)location.reload();else{await window.loadAccessManagement();status('Changes saved.');}}
        catch(e){status(e.message,true);}
        finally{button.disabled=false;}
      };
      panel.querySelectorAll('[data-am-save]').forEach(button=>button.onclick=()=>run(button,async()=>{
        const row=button.closest('[data-am-user]');const permissions=Object.fromEntries([...row.querySelectorAll('[data-am-key]')].map(s=>[s.dataset.amKey,s.value]));
        await api('/permissions','PUT',{user_id:row.dataset.amUser,permissions});
      }));
      const transfer=panel.querySelector('#amTransfer');
      if(transfer)transfer.onclick=()=>run(transfer,async()=>{
        const user_id=panel.querySelector('#amTarget').value;if(!user_id)throw Error('Select a user first.');
        const password=await passwordDialog(panel,'Transfer Primary Administrator','Send a transfer request to '+name(user_id)+'?');if(password===null||!panel.isConnected)return false;
        await api('/transfer','POST',{user_id,password});
      });
      const accept=panel.querySelector('#amAccept');if(accept)accept.onclick=()=>run(accept,async()=>{
        const password=await passwordDialog(panel,'Accept Primary Administrator','You will become responsible for company role management.');if(password===null||!panel.isConnected)return false;
        await api('/transfer/accept','POST',{password});
      },true);
      const cancel=panel.querySelector('#amCancel');if(cancel)cancel.onclick=()=>run(cancel,async()=>{if(!confirm('Cancel this transfer request?'))return false;await api('/transfer/cancel','POST',{});});
    }catch(e){if(panel.isConnected)panel.textContent=e.message;}
  };
})();
