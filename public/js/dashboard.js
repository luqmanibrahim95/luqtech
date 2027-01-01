// LUQTECH Dashboard + Expand / Collapse Sidebar
(() => {
  const layout = document.getElementById('appLayout');
  const sidebar = document.getElementById('appSidebar');
  const sidebarNavigationScroll = document.getElementById('sidebarNavigationScroll');
  const toggle = document.getElementById('sidebarToggle');

  // Restore the user's last sidebar preference on this browser.
  const savedState = localStorage.getItem('luqtech-sidebar-collapsed');
  if (savedState === 'true') layout?.classList.add('sidebar-collapsed');

  const profileCard = sidebar?.querySelector('.sidebar-user');
  const headerBrand = document.querySelector('.header .left-section');
  const mobileSidebar = window.matchMedia('(max-width:760px)');

  function updateToggleState() {
    const collapsed = layout?.classList.contains('sidebar-collapsed');
    if (!toggle) return;

    toggle.title = collapsed ? 'Besarkan sidebar' : 'Kecilkan sidebar';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-expanded', String(!collapsed));

    // Keep the same accessible button in the profile card on desktop.
    // On phones the collapsed sidebar is off-canvas; move it to the header
    // so it remains reachable without covering Workspace content.
    const offCanvas = mobileSidebar.matches && collapsed;
    if (sidebar && !offCanvas) sidebar.inert = false;
    const target = offCanvas ? headerBrand : profileCard;
    if (target && toggle.parentElement !== target) {
      const restoreFocus = document.activeElement === toggle;
      if (offCanvas) target.prepend(toggle);
      else target.appendChild(toggle);
      if (restoreFocus) toggle.focus({preventScroll:true});
    }
    if (sidebar) sidebar.inert = offCanvas;
  }

  toggle?.addEventListener('click', () => {
    layout.classList.toggle('sidebar-collapsed');
    localStorage.setItem('luqtech-sidebar-collapsed', layout.classList.contains('sidebar-collapsed'));
    updateToggleState();
  });
  updateToggleState();
  mobileSidebar.addEventListener('change', updateToggleState);

  // ========================================
  // RESIZABLE SIDEBAR
  // ========================================
  const MIN_SIDEBAR_WIDTH = 220;
  const MAX_SIDEBAR_WIDTH = 440;
  const DEFAULT_SIDEBAR_WIDTH = 260;
  const savedSidebarWidth = Number(localStorage.getItem('luqtech-sidebar-width'));
  const initialSidebarWidth = Number.isFinite(savedSidebarWidth) &&
    savedSidebarWidth >= MIN_SIDEBAR_WIDTH &&
    savedSidebarWidth <= MAX_SIDEBAR_WIDTH
      ? savedSidebarWidth
      : DEFAULT_SIDEBAR_WIDTH;

  sidebar?.style.setProperty('--sidebar-width', `${initialSidebarWidth}px`);

  let resizeHandle = null;
  if (sidebar && !sidebar.querySelector('.sidebar-resize-handle')) {
    resizeHandle = document.createElement('div');
    resizeHandle.className = 'sidebar-resize-handle';
    resizeHandle.setAttribute('role', 'separator');
    resizeHandle.setAttribute('aria-orientation', 'vertical');
    resizeHandle.setAttribute('aria-label', 'Tarik untuk ubah lebar sidebar');
    resizeHandle.setAttribute('title', 'Tarik untuk besarkan atau kecilkan sidebar');
    sidebar.appendChild(resizeHandle);
  }

  let resizeStartX = 0;
  let resizeStartWidth = initialSidebarWidth;

  function applySidebarWidth(width, save = false) {
    const nextWidth = Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, width));
    sidebar?.style.setProperty('--sidebar-width', `${nextWidth}px`);
    if (save) localStorage.setItem('luqtech-sidebar-width', String(nextWidth));
  }

  resizeHandle?.addEventListener('pointerdown', event => {
    if (layout?.classList.contains('sidebar-collapsed') || window.innerWidth <= 760) return;
    event.preventDefault();
    resizeStartX = event.clientX;
    resizeStartWidth = sidebar.getBoundingClientRect().width;
    resizeHandle.classList.add('is-dragging');
    document.body.classList.add('sidebar-is-resizing');
    resizeHandle.setPointerCapture?.(event.pointerId);
  });

  resizeHandle?.addEventListener('pointermove', event => {
    if (!resizeHandle.classList.contains('is-dragging')) return;
    applySidebarWidth(resizeStartWidth + (event.clientX - resizeStartX));
  });

  function finishSidebarResize() {
    if (!resizeHandle?.classList.contains('is-dragging')) return;
    resizeHandle.classList.remove('is-dragging');
    document.body.classList.remove('sidebar-is-resizing');
    const finalWidth = sidebar.getBoundingClientRect().width;
    applySidebarWidth(finalWidth, true);
  }

  resizeHandle?.addEventListener('pointerup', finishSidebarResize);
  resizeHandle?.addEventListener('pointercancel', finishSidebarResize);
  resizeHandle?.addEventListener('lostpointercapture', finishSidebarResize);

  // Custom menu manager (Company + Personal)
  const customBackdrop = document.getElementById('customMenuBackdrop');
  const customForm = document.getElementById('customMenuForm');
  const customType = document.getElementById('customMenuType');
  const customScope = document.getElementById('customMenuScope');
  const customParent = document.getElementById('customMenuParent');
  const customUrlWrap = document.getElementById('customMenuUrlWrap');
  const customParentWrap = document.getElementById('customMenuParentWrap');
  const customParentButton=document.getElementById('customMenuParentButton');
  const customParentText=document.getElementById('customMenuParentText');
  const customMessage = document.getElementById('customMenuMessage');
  const customTitle = document.getElementById('customMenuTitle');
  const customSaveButton = customForm?.querySelector('.custom-menu-save');
  const customMenuMoreBtn = document.getElementById('customMenuMoreBtn');
  const customMenuDropdown = document.getElementById('customMenuDropdown');
  let customMenus = [];
  let currentUser = null;
  let navigationReady = false;
  let sessionMarker;
  // Restored documents can contain data from before logout or a permission change.
  window.addEventListener('pagehide', event => {
    if (event.persisted) document.body.style.visibility = 'hidden';
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) {
      document.body.style.visibility = 'hidden';
      window.location.reload();
    }
  });
  const roleLabel=u=>u?.is_primary?'Primary Administrator':u?.is_admin?'Administrator':'User';
  const moduleLevel=key=>key==='planning'?(currentUser?.module_permissions?.[key] ?? (currentUser?.is_admin?'manage':'view')):'none';
  window.luqModuleCanManage=key=>moduleLevel(key)==='manage'&& !['setup','read_only'].includes(accessState.mode);
  window.luqModuleCanView=key=>moduleLevel(key)!=='none';
  function syncModuleVisibility(){
    for(const key of ['planning']){
      const button=document.querySelector('#sidebarNav [data-action="'+key+'"]');
      if(button)button.hidden=setupMode()||moduleLevel(key)==='none';
      document.body.dataset[key+'Write']=window.luqModuleCanManage(key)?'yes':'no';
    }
    const label=document.getElementById('workGroupLabel');
    if(label)label.hidden=setupMode()||['planning'].every(k=>moduleLevel(k)==='none');
  }
  const canManageBilling=()=>Boolean(currentUser?.company_id&&currentUser?.is_admin&&currentUser?.can_manage_billing===true);
  let accessState = {enabled:false,mode:'full'};
  const setupMode=()=>accessState.enabled && accessState.mode==='setup';
  const accessCopy={
    full:['Full access','Company subscription is active.'],
    grace:['Grace period','Payment overdue. Your workspace remains available temporarily.'],
    read_only:['Read-only access','You can view existing data. Changes require an active subscription.'],
    setup:['Setup & billing only','Subscribe to activate your company workspace.']
  };
  function showAccessNotice(){
    const notice=document.getElementById('subscriptionAccessNotice');
    if(!notice)return;
    closeSidebarDropdowns();
    notice.hidden=!accessState.enabled;
    if(!accessState.enabled)return;
    const [name,message]=accessCopy[accessState.mode]||accessCopy.setup;
    notice.dataset.mode=accessState.mode;
    notice.replaceChildren();
    const label=document.createElement('strong');label.textContent=accessState.mode==='setup'&&!canManageBilling()?'Setup only':name;
    const text=document.createElement('span');text.textContent=!currentUser?.company_id?'Register or join a company to continue.':accessState.mode==='setup'&&!canManageBilling()?'Contact a selected billing administrator to activate your workspace.':message;
    notice.append(label,text);
    if(accessState.mode==='grace'&&accessState.grace_until){
      const deadline=document.createElement('span');deadline.textContent='Until '+new Date(accessState.grace_until).toLocaleString('en-MY',{timeZone:'Asia/Kuala_Lumpur'});notice.append(deadline);
    }
    if(canManageBilling()&&accessState.mode!=='full'){
      const button=document.createElement('button');button.type='button';button.textContent='Subscription & Billing';button.addEventListener('click',()=>navigate('billing'));notice.append(button);
    }
    const check=document.createElement('button');check.type='button';check.textContent='Check access';check.addEventListener('click',()=>window.refreshSubscriptionAccess?.());notice.append(check);
  }
  function applyAccessState(state, autoMenus=true){
    const wasSetup=setupMode();
    const wasWritable=!['setup','read_only'].includes(accessState.mode);
    if(JSON.stringify(accessState)===JSON.stringify(state) && document.body.dataset.accessMode) return;
    accessState=state;
    if(!canWriteWorkspace()&&workspaceFolderClipboard?.mode==='cut')workspaceFolderClipboard=null;
    if(setupMode())workspaceDownloadController?.abort();
    closeWorkspaceContextMenu();
    workspaceSelectionRefresh?.();
    document.body.dataset.accessMode=state.enabled?state.mode:'off';
    showAccessNotice();
    syncModuleVisibility();
    setWorkspaceSectionVisibility();
    if(setupMode()){customMenus=[];document.getElementById('customNavItems')?.replaceChildren();}
    else if(autoMenus&&wasSetup&&currentUser)loadCustomMenus().catch(console.warn);
    else if(customMenus.length&&wasWritable!==!['setup','read_only'].includes(accessState.mode))renderCustomMenus();
    workspacePdfRefresh?.();
  }
  function setWorkspaceSectionVisibility(){
    const section=document.querySelector('.workspace-sidebar-section');
    if(section)section.hidden=setupMode()||!document.getElementById('companyCentreNav').hidden;
  }
  let accessRequestId=0;
  window.refreshSubscriptionAccess=async function(isCurrent=()=>true, pending=null){
    const checkId=++accessRequestId;
    const isLatest=()=>isCurrent()&&checkId===accessRequestId;
    try{
      const response=await (pending || fetch('/api/access/status',{cache:'no-store'}));
      if(!response?.ok)throw Error('Access status unavailable');
      const state=await response.json();
      if(isLatest()) applyAccessState(state, !pending);
      return state;
    }catch(error){
      if(!isLatest())return accessState;
      applyAccessState({enabled:true,mode:'setup',reason:'verification_needed'});
      const notice=document.getElementById('subscriptionAccessNotice');
      if(notice){const text=notice.querySelector('span');if(text)text.textContent=canManageBilling()?'Unable to verify access. Use Billing or Check access to retry.':'Unable to verify access. Check access or contact a billing administrator.';}
      return accessState;
    }
  };
  function showAccessLanding(){
    const section=document.createElement('section');section.className='access-landing';
    const title=document.createElement('h1');title.textContent='Company subscription required';
    const text=document.createElement('p');text.textContent='Your company workspace becomes available once a selected billing administrator activates the subscription. You can still manage your own account.';
    section.append(title,text);
    mainContent.replaceChildren(section);
  }
  let editingMenuId = null;

  let managedMenus=[], accessDirectory={members:[],departments:[]}, editingRecord=null;
  let creationParent=null, editingContentOnly=false, movingFolder=false;
  let parentIndex=null, activeFolderPicker=null, parentDisplayFallback='';
  // Keep the original form field (parent_id) for create/update/move payloads.
  function setParentValue(value){
    customParent.value=value==null?'':String(value);
    const label=customParent.value
      ?parentIndex?.browse.get(customParent.value)?.path||parentDisplayFallback||'Current parent folder'
      :parentIndex?.rootAllowed===false?'Pilih folder induk':window.LuqtechFolderPicker.ROOT;
    customParentText.textContent=label;
    customParentButton.title=label;
  }
  function setParentDisabled(disabled){
    customParent.disabled=disabled;
    customParentButton.disabled=disabled;
  }
  function closeFolderPicker(){
    activeFolderPicker?.close();
    activeFolderPicker=null;
  }
  customParentButton.addEventListener('click',()=>{
    if(!parentIndex||customParent.disabled||!canWriteWorkspace())return;
    closeFolderPicker();
    activeFolderPicker=window.LuqtechFolderPicker.open({
      index:parentIndex,selected:customParent.value,trigger:customParentButton,
      onSelect(id){
        // Ignore a stale selection if settings were closed or changed meanwhile.
        if(customBackdrop.hidden||customParent.disabled||!canWriteWorkspace())return;
        if(!(id===''?parentIndex.rootAllowed:parentIndex.eligible.has(id)))return;
        setParentValue(id);
        customParent.dispatchEvent(new Event('change',{bubbles:true}));
      }
    });
  });
  const isFlowchartMenu=m=>m?.menu_type==='module'&&m.target_url==='/flowchart.html';
  const isDocumentMenu=m=>m?.menu_type==='module'&&m.target_url==='/document.html';
  const isNativeMenu=m=>isFlowchartMenu(m)||isDocumentMenu(m);
  const nativeType=m=>isDocumentMenu(m)?'document':'flowchart';
  const nativeEntry=e=>['flowchart','document'].includes(e?.entry_type);
  let creatingDocument=false;
  const canChooseMove=()=>Boolean(editingMenuId&&(editingRecord?.menu_type==='folder'||isNativeMenu(editingRecord))&&!editingContentOnly&&
    customScope.value===editingRecord.menu_scope);
  const parentValue=record=>record?.parent_id==null?'':String(record.parent_id);
  const movePending=()=>canChooseMove()&&customParent.value!==parentValue(editingRecord);
  function syncMoveControls(){
    document.getElementById('workspaceMoveHint').hidden=!canChooseMove();
    if(customSaveButton)customSaveButton.textContent=movePending()?(isDocumentMenu(editingRecord)?'Pindahkan Document':isFlowchartMenu(editingRecord)?'Pindahkan Flowchart':'Pindahkan Folder'):editingMenuId?'Simpan Perubahan':'Simpan Menu';
  }
  function isDescendantOrSelf(menu,id){
    const map=new Map([...managedMenus,...customMenus].map(m=>[String(m.id),m]));
    const seen=new Set();
    for(let current=menu;current;current=map.get(String(current.parent_id))){
      const key=String(current.id);
      if(key===String(id)||seen.has(key))return true;
      seen.add(key);
      if(current.parent_id==null)return false;
    }
    return true; // broken or inaccessible ancestry is not a valid destination
  }
  const isCompanyAdmin=()=>Boolean(currentUser?.company_id&&Number(currentUser.is_admin)===1);
  const delegatedCreation=()=>editingMenuId===null&&customScope.value==='company'&&!isCompanyAdmin();
  const canEditContentFolder=menu=>Boolean(!isCompanyAdmin()&&menu?.menu_scope==='company'&&menu.menu_type==='folder'&&menu.can_manage_content===true);
  const canWriteWorkspace=()=>!['setup','read_only'].includes(accessState.mode);
  function syncCreationScopes(){
    const selected=customScope.value;
    const allowCompany=isCompanyAdmin()||editingContentOnly||(!editingMenuId&&currentUser?.company_id&&customMenus.some(m=>
      m.menu_scope==='company'&&m.menu_type==='folder'&&m.can_manage_content===true));
    const option=customScope.querySelector('option[value="company"]');
    if(allowCompany&&!option){
      const companyOption=document.createElement('option');
      companyOption.value='company';
      companyOption.textContent='Company – Milik syarikat';
      customScope.appendChild(companyOption);
    }else if(!allowCompany&&option)option.remove();
    customScope.value=allowCompany&&selected==='company'?'company':'personal';
  }
  const visibility=document.getElementById('workspaceVisibility');
  const targetBox=document.getElementById('workspaceTargets');
  const managerMode=document.getElementById('workspaceManageMode'), managerBox=document.getElementById('workspaceManagers');
  const permissionMode=document.getElementById('workspacePermissionMode');
  const workspaceEditTabs=Array.from(customForm.querySelectorAll('[data-workspace-edit-tab]'));
  const workspaceEditPanels=Array.from(customForm.querySelectorAll('[data-workspace-edit-panel]'));
  let workspaceEditOpener=null;
  function setWorkspaceEditTab(key,focusTab=false){
    const selected=workspaceEditTabs.find(b=>!b.hidden&&b.dataset.workspaceEditTab===key)||workspaceEditTabs[0];
    for(const b of workspaceEditTabs){
      b.setAttribute('aria-selected',String(b===selected));
      b.tabIndex=b===selected?0:-1;
    }
    for(const p of workspaceEditPanels)p.hidden=p.dataset.workspaceEditPanel!==selected.dataset.workspaceEditTab;
    customForm.querySelector('.workspace-edit-body').scrollTop=0;
    if(focusTab)selected.focus({preventScroll:true});
  }
  for(const b of workspaceEditTabs){
    b.addEventListener('click',()=>setWorkspaceEditTab(b.dataset.workspaceEditTab));
    b.addEventListener('keydown',e=>{
      const tabs=workspaceEditTabs.filter(tab=>!tab.hidden);
      const i=tabs.indexOf(b);
      const next=e.key==='ArrowRight'?(i+1)%tabs.length:
        e.key==='ArrowLeft'?(i+tabs.length-1)%tabs.length:
        e.key==='Home'?0:e.key==='End'?tabs.length-1:-1;
      if(next!==-1){e.preventDefault();setWorkspaceEditTab(tabs[next].dataset.workspaceEditTab,true);}
    });
  }
  document.getElementById('workspaceEditGoVisibility').addEventListener('click',()=>setWorkspaceEditTab('visibility',true));
  // Native form validation still covers fields on inactive tabs; reveal the failing field before focus.
  customForm.addEventListener('invalid',e=>{
    const pane=e.target.closest('[data-workspace-edit-panel]');
    if(pane?.hidden)setWorkspaceEditTab(pane.dataset.workspaceEditPanel);
  },true);
  let afterFolderSave=null;
  function syncInheritance(){
    const eligible=customScope.value==='company'&&Boolean(editingMenuId?editingRecord?.parent_id:customParent.value);
    document.getElementById('workspaceInheritanceWrap').hidden=!eligible;
    if(delegatedCreation())permissionMode.value='inherit';
    else if(!eligible)permissionMode.value='custom';
    const inherited=permissionMode.value==='inherit';
    document.getElementById('workspaceInheritanceHint').hidden=!inherited;
    document.getElementById('workspaceCustomPolicy').hidden=inherited;
    document.getElementById('workspaceManagementPolicy').hidden=inherited||customScope.value!=='company';
    document.getElementById('workspaceManagementInherited').hidden=!inherited;
    document.getElementById('workspaceManagementPersonal').hidden=customScope.value==='company';
  }
  permissionMode.addEventListener('change',syncInheritance);
  customParent.addEventListener('change',()=>{
    if(!editingMenuId)permissionMode.value=customScope.value==='company'&&customParent.value?'inherit':'custom';
    syncInheritance();
    syncMoveControls();
  });
  customScope.addEventListener('change',syncInheritance);
  function managerEntries(){return accessDirectory.members||[];}
  function syncManagerVisibility(){
    const ids=new Set(customScope.value!=='company'?[]:managerMode.value==='all'?managerEntries().filter(m=>Number(m.is_admin)===1).map(m=>String(m.id)):Array.from(managerBox.querySelectorAll("input:checked"),x=>x.value));
    for(const x of targetBox.querySelectorAll("input[type=checkbox]")){const forced=visibility.value==='members'&&ids.has(x.value);if(forced&&!x.disabled)x.dataset.manual=String(x.checked);if(!forced&&x.disabled)x.checked=x.dataset.manual==='true';if(forced)x.checked=true;x.disabled=forced;x.title=forced?'Folder manager has automatic access':'';}
    targetBox.refreshSelection?.();
  }
  function renderManagers(values=[]){
    document.getElementById('workspaceManagersWrap').hidden=customScope.value!=='company';
    managerBox.replaceChildren();managerBox.hidden=customScope.value!=='company'||managerMode.value!=='selected';
    if(managerBox.hidden){syncManagerVisibility();return;}
    values=values.map(String).filter(id=>managerEntries().some(m=>String(m.id)===id));
    if(!values.length){const own=managerEntries().find(m=>String(m.id)===String(currentUser?.id));if(own)values=[String(own.id)];}
    renderSelectionPanel(managerBox, managerEntries(), values, 'Search user or User ID...', m=>`${m.first_name} ${m.last_name} · ${Number(m.is_admin)===1?'Admin':'User'} · LQT-${String(m.id).padStart(6,'0')}`);
    syncManagerVisibility();
  }
  managerMode.addEventListener('change',()=>renderManagers([currentUser?.id]));
  customScope.addEventListener('change',()=>renderManagers());
  async function getManageData(){const r=await fetch('/api/sidebar/manage');if(!r.ok)throw Error('Cannot load workspace settings');accessDirectory=await r.json();managedMenus=accessDirectory.menus||[];}
  function renderTargets(values = []) {
    const company = customScope.value === 'company';
    for (const o of visibility.options) o.disabled = !company && !['all', 'hidden'].includes(o.value);
    if (visibility.selectedOptions[0]?.disabled) visibility.value = 'all';
    const kind = visibility.value;
    targetBox.replaceChildren();targetBox.refreshSelection=null;
    targetBox.hidden = !['members', 'departments'].includes(kind);
    if (targetBox.hidden) return;
    renderSelectionPanel(targetBox, accessDirectory[kind]||[], values, kind === 'members' ? 'Search name or User ID...' : 'Search department...', m=>kind === 'members' ? `${m.first_name} ${m.last_name} · LQT-${String(m.id).padStart(6, '0')}` : m.name);
    syncManagerVisibility();
  }
  function renderSelectionPanel(box, entries, values, placeholder, displayName) {
    const selected = new Set(values.map(String));
    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = placeholder;
    search.setAttribute('aria-label', search.placeholder);
    const count = document.createElement('div');
    count.className = 'workspace-target-count';
    count.setAttribute('aria-live', 'polite');
    const list = document.createElement('div');
    list.className = 'workspace-target-list';
    const rows = [];
    for (const m of entries) {
      const label = document.createElement('label');
      label.className = 'workspace-target-row';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = m.id;
      checkbox.checked = selected.has(String(m.id));
      const name = document.createElement('span');
      name.textContent = displayName(m);
      label.append(checkbox, name);
      list.append(label);
      rows.push({label, checkbox, text: name.textContent.toLowerCase()});
      checkbox.addEventListener('change', ()=>{refresh();if(box===managerBox)syncManagerVisibility();});
    }
    const empty = document.createElement('div');
    empty.className = 'workspace-target-count';
    empty.textContent = 'No matching results.';
    list.append(empty);
    function refresh() {
      const query = search.value.trim().toLowerCase();
      let shown = 0, checked = 0;
      for (const row of rows) {
        row.label.hidden = !row.text.includes(query);
        if (!row.label.hidden) shown++;
        if (row.checkbox.checked) checked++;
      }
      if(box===managerBox)for(const row of rows){row.checkbox.disabled=checked===1&&row.checkbox.checked;row.checkbox.title=row.checkbox.disabled?'At least one administrator is required':'';}
      count.textContent = `${checked} selected · ${shown} of ${rows.length} shown`;
      empty.hidden = shown !== 0;
    }
    search.addEventListener('input', refresh);
    search.addEventListener('keydown', event => { if (event.key === 'Enter') event.preventDefault(); });
    box.append(search, count, list);
    box.refreshSelection=refresh;
    refresh();
  }
  visibility.addEventListener('change', () => renderTargets());
  customScope.addEventListener('change', () => renderTargets());
  async function showCustomModal(menu = null, onSave = null, initialTab = 'general', parentFolder = null, flowchart = false) {
    const panel = mainContent;
    const opener=document.activeElement;
    if(!canWriteWorkspace())return;
    try{await Promise.all([getManageData(),loadCustomMenus(()=>panel.isConnected)]);}catch(e){if(panel.isConnected)alert(e.message);return;}
    if(!panel.isConnected||!canWriteWorkspace())return;
    if(parentFolder){
      parentFolder=customMenus.find(m=>String(m.id)===String(parentFolder.id)&&m.menu_type==='folder'&&m.can_manage_content===true);
      if(!parentFolder){alert('Manage permission required for this folder.');return;}
    }
    let contentOnly=false;
    if(menu){
      const id=String(menu.id);
      const configured=managedMenus.find(m=>String(m.id)===id);
      const visible=customMenus.find(m=>String(m.id)===id);
      if(configured)menu=configured;
      else if(initialTab==='general'&&canEditContentFolder(visible)){
        menu=visible;contentOnly=true;
      }else{alert('Folder access changed. Reload and try again.');return;}
    }
    editingContentOnly=contentOnly;
    editingRecord=menu;
    creationParent=parentFolder;
    creatingDocument=flowchart==='document';
    afterFolderSave=onSave;
    workspaceEditOpener=opener;

    if (!customBackdrop || !customForm) return;
    editingMenuId = menu ? Number(menu.id) : null;
    customForm.reset();
    // Hidden inputs reflect their value attribute; reset the parent explicitly.
    customParent.value='';
    syncCreationScopes();
    customMessage.textContent = '';
    const editingFolder=menu?.menu_type==='folder';
    const editingFlowchart=isFlowchartMenu(menu),editingDocument=isDocumentMenu(menu);
    customTitle.textContent = (editingFolder||editingFlowchart||editingDocument) ? `${menu.menu_name} Properties` : menu ? (menu.menu_type==='link'?'Link Settings':'Menu Settings') : creatingDocument?'Add Document':parentFolder?'New Folder':flowchart?'Add Flowchart':'Add Custom Menu';
    const subtitle=document.getElementById('customMenuSubtitle');
    subtitle.hidden=editingFolder||editingFlowchart||editingDocument;
    subtitle.textContent=(editingFolder||editingFlowchart||editingDocument)?'':menu?menu.menu_name:creatingDocument?'Create a blank document in your workspace.':parentFolder?'Create a subfolder in '+parentFolder.menu_name:flowchart?'Create a diagram in your workspace.':'Create a folder or link in your workspace.';
    if (customSaveButton) customSaveButton.textContent = menu ? 'Simpan Perubahan' : 'Simpan Menu';

    if (menu) {
      customForm.elements.menu_name.value = menu.menu_name || '';
      customForm.elements.menu_type.value = editingDocument?'document':editingFlowchart?'flowchart':(menu.menu_type || 'folder');
      customForm.elements.menu_icon.value = menu.menu_icon || 'folder';
      customForm.elements.menu_scope.value = menu.menu_scope || 'personal';
      if (customForm.elements.target_url) customForm.elements.target_url.value = menu.target_url || '';
    } else if(creatingDocument) {
      customType.value='document';customForm.elements.menu_icon.value='file-text';
      customScope.value=parentFolder?.menu_scope||(isCompanyAdmin()?'company':'personal');
    } else if(flowchart) {
      customType.value='flowchart';customForm.elements.menu_icon.value='flowchart';
      customScope.value=isCompanyAdmin()?'company':'personal';
    } else if(parentFolder) {
      customScope.value=parentFolder.menu_scope;
      customType.value='folder';
    }

    updateCustomForm();
    managerMode.value=menu?.manage_mode||'all';managerBox.replaceChildren();targetBox.replaceChildren();targetBox.refreshSelection=null;
    visibility.value=menu?.access_visibility||'all';let values=[];try{values=JSON.parse(menu?.access_targets||'[]')}catch(e){}
    managerMode.value=menu?.manage_mode||'all';let managers=[];try{managers=JSON.parse(menu?.manage_targets||'[]')}catch{}renderManagers(managers);renderTargets(values);
    // Refresh after assigning the final type and scope (also handles hidden parent folders).
    updateCustomForm();
    if(menu)setParentValue(menu.parent_id);
    else if(parentFolder)setParentValue(parentFolder.id);
    permissionMode.value=menu?.permission_mode||(customScope.value==='company'&&customParent.value?'inherit':'custom');syncInheritance();syncMoveControls();
    customBackdrop.hidden = false;
    setWorkspaceEditTab(initialTab);
    if(initialTab==='general')customForm.querySelector('[name="menu_name"]')?.focus();
    else workspaceEditTabs.find(b=>b.dataset.workspaceEditTab===initialTab)?.focus();
  }

  window.openWorkspacePermissionsEditor=(id,onSave)=>showCustomModal({id},onSave,'visibility');
  function hideCustomModal() {
    closeFolderPicker();
    afterFolderSave=null;
    const wasOpen=customBackdrop&&!customBackdrop.hidden;
    if (customBackdrop) customBackdrop.hidden = true;
    if(wasOpen&&workspaceEditOpener?.isConnected&&workspaceEditOpener.getClientRects().length)workspaceEditOpener.focus({preventScroll:true});
    workspaceEditOpener=null;
    editingMenuId = null;
    editingContentOnly=false;
    creationParent=null;creatingDocument=false;
    setParentDisabled(false);
    if (customForm?.elements.menu_scope) customForm.elements.menu_scope.disabled = false;
    if (customForm?.elements.menu_type) customForm.elements.menu_type.disabled = false;
  }

  function updateCustomForm() {
    if (!customParent || !customScope) return;
    syncCreationScopes();
    const delegated=delegatedCreation();
    if(delegated||creationParent||creatingDocument)customType.value=creatingDocument?'document':'folder';
    customType.disabled=Boolean(editingMenuId||delegated||creationParent||creatingDocument);
    customScope.disabled=Boolean(creationParent||editingContentOnly||isNativeMenu(editingRecord));
    const isLink = customType.value === 'link';
    if(customType.value==='flowchart')customForm.elements.menu_icon.value='flowchart';
    if(customType.value==='document')customForm.elements.menu_icon.value='file-text';
    if (customUrlWrap) {
      customUrlWrap.hidden = !isLink;
      customUrlWrap.querySelector('input').disabled=!isLink;
    }

    // Search/browse a pre-indexed permitted folder tree rather than creating a
    // native dropdown with every folder. Read-only ancestors may be browsed to
    // reach authorised descendants, but cannot be selected.
    closeFolderPicker();
    const previousParent=customParent.value;
    parentIndex=window.LuqtechFolderPicker.buildIndex(customMenus,{
      scope:customScope.value,excludeId:editingMenuId,delegated
    });
    const existingParent=editingMenuId?parentValue(editingRecord):null;
    const currentParent=existingParent
      ?customMenus.find(m=>String(m.id)===existingParent)||managedMenus.find(m=>String(m.id)===existingParent)
      :creationParent;
    parentDisplayFallback=currentParent?.menu_name||'Current parent folder';
    const selected=editingMenuId?existingParent:
      creationParent?String(creationParent.id):parentIndex.eligible.has(previousParent)?previousParent:'';
    setParentValue(selected);
    setParentDisabled(Boolean(creationParent||(editingMenuId&&!canChooseMove())||movingFolder));
    if(customParentWrap)customParentWrap.hidden=!editingMenuId&&!delegated&&!creationParent&&parentIndex.eligible.size===0;

    // Content managers may edit folder metadata, never the permission policy.
    const limited=delegated||editingContentOnly;
    for(const tab of workspaceEditTabs)tab.hidden=limited&&tab.dataset.workspaceEditTab!=='general';
    const hint=document.getElementById('workspaceDelegatedHint');
    hint.hidden=!limited;
    hint.textContent=editingContentOnly
      ?'You can edit the folder name and icon. Ownership, location and permissions cannot be changed.'
      :'New company folders inherit the parent permissions. Only authorised administrators can change folder permissions.';
    if(limited)setWorkspaceEditTab('general');
    syncInheritance();
    syncMoveControls();
  }

  let menuRequestId=0;
  async function loadCustomMenus(isCurrent=()=>true, onlyIfChanged=false) {
    const checkId=++menuRequestId;
    const response = await fetch('/api/sidebar');
    if (!response.ok) throw new Error('Tidak dapat mengambil custom menu.');
    const data = await response.json();
    if(!isCurrent() || checkId!==menuRequestId || setupMode()) return;
    const nextMenus = (data.menus || []).filter(m=>!(m.menu_type==='module'&&/^\/dashboard\.html\?page=forms&form=[1-9]\d*$/.test(String(m.target_url||''))));
    if(onlyIfChanged && JSON.stringify(nextMenus)===JSON.stringify(customMenus))return;
    customMenus = nextMenus;
    workspaceSelectionRefresh?.();
    workspacePdfRefresh?.();
    renderCustomMenus();
    updateCustomForm();
  }



  // ========================================
  // WORKSPACE DRAG & DROP (files, notes, folders)
  // ========================================
  function installWorkspaceDragStyles() {
    if (document.getElementById('luqtech-drag-drop-styles')) return;
    const style = document.createElement('style');
    style.id = 'luqtech-drag-drop-styles';
    style.textContent = `
      .custom-menu-item[draggable="true"], .custom-menu-row[draggable="true"] { cursor: grab; }
      .workspace-entry-row.is-dragging, .custom-menu-item.is-dragging, .custom-menu-row.is-dragging { opacity: .42; }
      .workspace-entry-row.is-drop-target, .custom-menu-item.is-drop-target > .custom-menu-row {
        outline: 2px dashed #31558f; outline-offset: -2px; background: #eaf1ff !important; border-radius: 9px;
      }
      .custom-menu-item[draggable="true"]:active { cursor: grabbing; }
      .workspace-drag-hint { color: #718096; font-size: 12px; margin: 8px 0 0; }
    `;
    document.head.appendChild(style);
  }

  function readWorkspaceDrag(event) {
    try {
      const raw = event.dataTransfer?.getData('application/x-luqtech-workspace-item');
      return raw ? JSON.parse(raw) : null;
    } catch (_) { return null; }
  }

  async function requestFolderMove(folder,destinationId,fromSettings=false,alreadyConfirmed=false){
    if(!canWriteWorkspace()||!folder)return false;
    const chart=isNativeMenu(folder);
    if(!chart&&folder.menu_type!=='folder')return false;
    if(!fromSettings&&folder.can_manage!==true)throw Error('Folder or flowchart move permission required.');
    if(parentValue(folder)===(destinationId==null?'':String(destinationId)))return false;
    const destination=destinationId==null?null:customMenus.find(m=>String(m.id)===String(destinationId));
    if(destinationId!==null&&(!destination||destination.menu_type!=='folder'||destination.menu_scope!==folder.menu_scope||destination.can_manage!==true||
      isDescendantOrSelf(destination,folder.id)))throw Error('Folder destinasi tidak sah atau tiada kebenaran.');
    const place=destination?getWorkspacePath(destination).map(m=>m.menu_name).join(' / '):'Workspace (Root Level)';
    const accessWarning=folder.menu_scope==='company'
      ? (chart?'\n\nVisibility and management access may change. An inherited flowchart moved to root keeps its current effective policy as custom permissions.':'\n\nVisibility and management access may change for this folder and its subfolders. An inherited folder moved to root keeps its current inherited policy as custom permissions.') : '';
    const settingsWarning=fromSettings?'\n\nOnly the location will be saved. Other unsaved settings will not be saved.':'';
    if(!alreadyConfirmed&&!window.confirm('Pindahkan "'+folder.menu_name+'" ke '+place+'?\n\n'+(chart?(isDocumentMenu(folder)?'The existing document, ID and ownership are retained.':'The existing diagram, ID and ownership are retained.'):'All existing files, notes and subfolders are retained.')+accessWarning+settingsWarning))return false;
    const response=await fetch('/api/sidebar/move/'+Number(folder.id),{
      method:'PUT',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({parent_id:destinationId,expected_parent_id:folder.parent_id??null,confirm_move:true})
    });
    const result=await response.json();
    if(!response.ok||!result.success)throw Error(result.message||'Pemindahan folder gagal.');
    return true;
  }

  async function refreshAfterFolderMove(destinationId){
    await loadCustomMenus();
    if(destinationId!=null){
      const wrapper=document.querySelector('.custom-menu-item[data-menu-id="'+Number(destinationId)+'"]');
      if(wrapper){for(let node=wrapper;node;node=node.parentElement?.closest('.custom-menu-item')){node.classList.add('is-open');node.querySelector(':scope > .custom-menu-row .custom-menu-chevron-btn')?.setAttribute('aria-expanded','true');}saveExpandedFolders();}
    }
    if(activeWorkspaceFolderId){
      if(customMenus.some(m=>String(m.id)===String(activeWorkspaceFolderId)))await loadWorkspaceFolder(activeWorkspaceFolderId);
      else {activeWorkspaceFolderId=null;mainContent.textContent='Folder is no longer visible.';}
    }
  }

  // Typed payload: an Explorer drag snapshots the *whole* current selection.
  // Sidebar drags deliberately refer to just the folder/flowchart being dragged.
  const workspaceMoveBusy=()=>workspaceUploadBusy||workspaceDeleteBusy||workspacePasteBusy;
  let activeWorkspaceDrag=null;
  const moveMenuType=type=>type==='folder'||type==='flowchart'||type==='document';
  function workspaceMoveMembers(payload){
    const entries=payload?.type==='selection'?payload.entries:[payload];
    if(!Array.isArray(entries)||!entries.length||entries.some(e=>!e||!['folder','flowchart','document','file','note'].includes(e.type)||
       !Number.isSafeInteger(e.id)||e.id<=0)||new Set(entries.map(e=>(moveMenuType(e.type)?'menu':'item')+':'+e.id)).size!==entries.length)return [];
    return entries;
  }
  function workspaceMoveMenu(id){return customMenus.find(m=>Number(m.id)===Number(id));}
  function validateWorkspaceMove(payload,destinationId){
    const entries=workspaceMoveMembers(payload);
    if(!entries.length||!canWriteWorkspace())throw Error('Move permission required.');
    const dest=destinationId===null?null:workspaceMoveMenu(destinationId);
    if(destinationId!==null&&(!dest||dest.menu_type!=='folder'))throw Error('Destination folder is not available.');
    const moves=[];
    for(const entry of entries){
      const menu=moveMenuType(entry.type)?workspaceMoveMenu(entry.id):workspaceMoveMenu(entry.expected_parent_id);
      if(!menu||(moveMenuType(entry.type)
        ? (entry.type==='folder'?menu.menu_type!=='folder':!isNativeMenu(menu)||nativeType(menu)!==entry.type)||menu.can_manage!==true||
          (Object.hasOwn(entry,'expected_parent_id')&&parentValue(menu)!==parentValue({parent_id:entry.expected_parent_id}))
        : menu.menu_type!=='folder'||menu.can_manage_content!==true))throw Error('Source location or move permission changed. Refresh and try again.');
      if(dest&&(menu.menu_scope!==dest.menu_scope||(moveMenuType(entry.type)?dest.can_manage!==true:dest.can_manage_content!==true)))
        throw Error('Manage permission required for the destination in the same Workspace.');
      if(!dest&&!moveMenuType(entry.type))throw Error('Files and notes must be moved into a folder.');
      if(dest&&entry.type==='folder'&&isDescendantOrSelf(dest,entry.id))throw Error('Folder cannot be moved into itself or its subfolder.');
      const parent=moveMenuType(entry.type)?menu.parent_id:menu.id;
      if((parent==null?null:Number(parent))!==destinationId)moves.push({entry,menu});
    }
    return moves;
  }

  function reportWorkspaceMove(message,isError=false){
    if(document.getElementById('workspaceStatus'))setWorkspaceStatus(message,isError);
    else if(isError)window.alert(message);
  }

  async function performWorkspaceMove(payload, destinationFolderId) {
    if(!payload||workspaceMoveBusy()||!canWriteWorkspace())return;
    const destinationId=destinationFolderId==null?null:Number(destinationFolderId);
    if(destinationId!==null&&(!Number.isSafeInteger(destinationId)||destinationId<=0))return;
    let moves;
    try{moves=validateWorkspaceMove(payload,destinationId);}
    catch(error){reportWorkspaceMove(error.message,true);return;}
    if(!moves.length)return;
    const batch=moves.length>1;
    const includesMenus=moves.some(({entry})=>moveMenuType(entry.type));
    if(batch&&includesMenus){
      const place=destinationId==null?'Workspace (Root Level)':getWorkspacePath(workspaceMoveMenu(destinationId)).map(m=>m.menu_name).join(' / ');
      if(!window.confirm('Move '+moves.length+' selected items to '+place+'?\n\nExisting contents and IDs are retained. Visibility and management access may change. Inherited folders or flowcharts moved to root keep their effective policy.'))return;
    }
    const actorId=currentUser?.id,companyId=currentUser?.company_id;
    workspacePasteBusy=true; // Shared write lock: no overlapping copy, upload or delete.
    setWorkspaceUploadControls(mainContent?.querySelector('.workspace-page'),true);
    let done=0,errorMessage='',attempted=false,cancelled=false;
    try{
      for(const {entry,menu} of moves){
        if(!canWriteWorkspace()||currentUser?.id!==actorId||currentUser?.company_id!==companyId)throw Error('Account access changed.');
        validateWorkspaceMove(entry,destinationId);
        if(batch)setWorkspaceStatus('Moving '+(done+1)+' of '+moves.length+' items…');
        if(moveMenuType(entry.type)){
          attempted=true;
          if(!await requestFolderMove(menu,destinationId,false,batch)){cancelled=true;break;}
        }else{
          attempted=true;
          const response=await fetch('/api/workspace/items/'+entry.id+'/move',{
            method:'PUT',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({menu_id:destinationId,expected_menu_id:entry.expected_parent_id})
          });
          const result=await response.json();
          if(!response.ok||!result.success)throw Error(result.message||'Pemindahan gagal.');
        }
        done++;
      }
    }catch(error){errorMessage=error.message||'Move outcome could not be confirmed.';}
    finally{
      if(attempted&&(done||errorMessage)){
        try{await refreshAfterFolderMove(destinationId);}
        catch{errorMessage+=(errorMessage?' ':'')+'Refresh the Workspace to check the latest location.';}
      }
      workspacePasteBusy=false;setWorkspaceUploadControls(mainContent?.querySelector('.workspace-page'),false);
    }
    if(errorMessage)reportWorkspaceMove(done+' of '+moves.length+' moves confirmed. '+errorMessage+' The queue stopped; refresh and check locations before retrying.',true);
    else if(done===moves.length)reportWorkspaceMove(batch?done+' items berjaya dipindahkan.':moves[0].entry.type==='flowchart'?'Flowchart berjaya dipindahkan.':moves[0].entry.type==='folder'?'Folder berjaya dipindahkan.':'Item berjaya dipindahkan.');
    return {done,attempted,cancelled,error: Boolean(errorMessage)};
  }

  function attachWorkspaceDropTarget(element, folderId) {
    if (!element || element.dataset.dropReady === 'true') return;
    element.dataset.dropReady = 'true';
    const highlight=element.classList.contains('custom-menu-row')?element.parentElement:element;
    const internal=event=>Array.from(event.dataTransfer?.types||[]).includes('application/x-luqtech-workspace-item');
    const accepts=()=>{try{return !workspaceMoveBusy()&&activeWorkspaceDrag&&validateWorkspaceMove(activeWorkspaceDrag,folderId).length>0;}catch{return false;}};
    element.addEventListener('dragover', event => {
      if(!internal(event))return;
      event.stopPropagation();
      if(!accepts())return;
      event.preventDefault();
      event.dataTransfer.dropEffect='move';
      highlight.classList.add('is-drop-target');
    });
    element.addEventListener('dragleave', event => {
      if (!element.contains(event.relatedTarget)) highlight.classList.remove('is-drop-target');
    });
    element.addEventListener('drop', event => {
      if(!internal(event))return; // external file uploads use the existing upload handler
      event.preventDefault();
      event.stopPropagation();
      highlight.classList.remove('is-drop-target');
      const payload=readWorkspaceDrag(event);
      if(payload)void performWorkspaceMove(payload,folderId);
    });
  }

  function createWorkspaceDragPreview(element, payload) {
    // Gunakan drag preview kecil supaya snapshot native seluruh row/subtree
    // tidak menjadi kotak putih besar yang menutup highlight drop target.
    const preview = document.createElement('div');
    preview.className = 'luqtech-drag-ghost';
    const icon = document.createElement('span');
    icon.className = 'luqtech-drag-ghost-icon';
    icon.textContent = payload.type === 'selection' ? '▣' : payload.type === 'folder' ? '📁' : (payload.type === 'flowchart' ? '⌘' : payload.type === 'note' ? '📝' : '📄');
    const label = document.createElement('span');
    label.className = 'luqtech-drag-ghost-label';
    label.textContent = payload.type==='selection'?payload.entries.length+' items':element.querySelector('.nav-label, strong, .workspace-entry-name')?.textContent?.trim()
      || (payload.type === 'folder' ? 'Folder' : payload.type === 'flowchart' ? 'Flowchart' : payload.type === 'note' ? 'Note' : 'File');
    preview.append(icon, label);
    Object.assign(preview.style, {
      position: 'fixed', top: '0', left: '0', zIndex: '2147483647',
      display: 'inline-flex', alignItems: 'center', gap: '9px',
      maxWidth: '260px', padding: '9px 13px', borderRadius: '9px',
      background: 'rgba(32, 56, 100, .96)', color: '#fff',
      border: '1px solid rgba(255,255,255,.25)',
      boxShadow: '0 8px 22px rgba(20,35,60,.24)',
      font: '600 12px Segoe UI, sans-serif', whiteSpace: 'nowrap',
      pointerEvents: 'none'
    });
    Object.assign(icon.style, { flex: '0 0 auto', fontSize: '16px' });
    Object.assign(label.style, {
      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'
    });
    document.body.appendChild(preview);
    return preview;
  }

  function attachWorkspaceDraggable(element, payload, getPayload=null) {
    if (!element || element.dataset.dragReady === 'true') return;
    element.dataset.dragReady = 'true';
    element.draggable = true;
    let dragPreview = null;
    element.addEventListener('dragstart', event => {
      event.stopPropagation();
      if(element.classList.contains('custom-menu-item')&&event.target.closest?.('.custom-menu-item')!==element){event.preventDefault();return;}
      const actual=getPayload?getPayload():payload;
      if(!actual||!canWriteWorkspace()||workspaceMoveBusy()||event.target.closest?.('input,textarea,[contenteditable],.workspace-quick-download,.custom-menu-actions,.custom-menu-chevron-btn')){
        event.preventDefault();return;
      }
      activeWorkspaceDrag=actual;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-luqtech-workspace-item', JSON.stringify(actual));
      if (event.dataTransfer.setDragImage) {
        dragPreview = createWorkspaceDragPreview(element, actual);
        const rect = dragPreview.getBoundingClientRect();
        event.dataTransfer.setDragImage(dragPreview, Math.min(24, rect.width / 2), Math.min(20, rect.height / 2));
      }
      element.classList.add('is-dragging');
    });
    element.addEventListener('dragend', () => {
      activeWorkspaceDrag=null;
      element.classList.remove('is-dragging');
      dragPreview?.remove();
      dragPreview = null;
      document.querySelectorAll('.is-drop-target,.is-flowchart-drop-target').forEach(node => node.classList.remove('is-drop-target','is-flowchart-drop-target'));
    });
  }

  installWorkspaceDragStyles();

  // ========================================
  // WORKSPACE CONTENT PANEL
  // ========================================
  let mainContent = document.getElementById('mainContent');
  let routeLifetime = new AbortController();
  window.luqRouteSignal = () => routeLifetime.signal;
  let folderRequest = 0;
  let activeWorkspaceFolderId = null;
  let workspaceUploadBusy = false;
  let workspaceDeleteBusy = false;
  let workspaceDownloadController = null;
  let workspaceSelectionRefresh = null;
  let workspacePdfBinding = null;
  let workspacePdfRefresh = null;

  // Background context menu: only an open Workspace folder can own this menu.
  // Quick folder creation uses the existing checked sidebar API; other actions use the toolbar.
  let workspaceContextMenu = null;
  let workspaceFolderClipboard = null;
  let workspacePasteBusy = false;
  function closeWorkspaceContextMenu() {
    workspaceContextMenu?.remove();
    workspaceContextMenu = null;
  }

  // Shared side flyout for both New menus. Keep pointer transit forgiving and
  // position within the viewport; very narrow windows use a vertical fallback.
  function bindWorkspaceUploadFlyout(trigger, flyout, parent, {valid, absolute=false, preferLeft=()=>false, onEnter=()=>{}, onLeave=()=>{}}) {
    let timer;
    const cancel=()=>{clearTimeout(timer);timer=undefined;};
    const hide=()=>{
      cancel();flyout.hidden=true;trigger.setAttribute('aria-expanded','false');
    };
    const schedule=()=>{cancel();timer=setTimeout(hide,200);};
    const show=(focus=false)=>{
      cancel();
      if(parent.hidden||!valid())return;
      flyout.hidden=false;trigger.setAttribute('aria-expanded','true');
      const rect=parent.getBoundingClientRect(),row=trigger.getBoundingClientRect();
      const margin=8,width=flyout.offsetWidth,height=flyout.offsetHeight;
      const right=rect.right+width+margin<=window.innerWidth;
      const left=rect.left-width>=margin;
      const x=left&&(preferLeft()||!right)?rect.left-width:right?rect.right:rect.left;
      const y=right||left?row.top-5:rect.bottom+height+margin<=window.innerHeight?rect.bottom:rect.top-height;
      const clamp=(v,size,limit)=>Math.max(margin,Math.min(v,limit-size-margin));
      flyout.style.left=(clamp(x,width,window.innerWidth)-(absolute?rect.left+(parent.clientLeft||0):0))+'px';
      flyout.style.top=(clamp(y,height,window.innerHeight)-(absolute?rect.top+(parent.clientTop||0):0))+'px';
      flyout.style.right='auto';
      if(focus)flyout.querySelector('button')?.focus({preventScroll:true});
    };
    trigger.addEventListener('mouseenter',()=>show());
    trigger.addEventListener('mouseleave',schedule);
    flyout.addEventListener('mouseenter',()=>{cancel();onEnter();});
    flyout.addEventListener('mouseleave',()=>{schedule();onLeave();});
    for(const button of parent.querySelectorAll(':scope > button')){
      if(button===trigger)continue;
      button.addEventListener('mouseenter',hide);
      button.addEventListener('focus',hide);
    }
    return {show,hide,cancel};
  }

  function showWorkspaceContextMenu(event, page, folderId, canManage, onNewFolder, onPaste) {
    if (workspaceContextMenu?.contains(event.target)) { event.preventDefault(); return; }
    closeWorkspaceContextMenu();
    if (event.defaultPrevented || !page.isConnected || folderId !== activeWorkspaceFolderId || setupMode()) return;
    if (!(event.target instanceof Element) || event.target.closest(
      '.workspace-entry-row, .workspace-explorer-header, .workspace-toolbar, .workspace-search-wrap, .workspace-sort-wrap, button, a, input, select, textarea, label, [contenteditable]'
    )) return;
    if (window.getSelection()?.toString()) return; // Keep the browser's text-selection menu.
    event.preventDefault();

    const writable = () => canManage && !['setup','read_only'].includes(accessState.mode);
    const menu = document.createElement('div');
    menu.className = 'workspace-background-menu';
    menu.innerHTML = `
      <div class="workspace-context-panel" role="group" aria-label="Workspace actions">
        ${writable() ? '<button type="button" data-context-action="new" aria-expanded="false" aria-controls="workspaceContextNew"><span aria-hidden="true">＋</span>New<span class="workspace-context-arrow" aria-hidden="true">›</span></button>' : ''}
        ${writable() && onPaste ? '<button type="button" data-context-action="paste"><span aria-hidden="true">▣</span>Paste</button>' : ''}
        <button type="button" data-context-action="refresh"><span aria-hidden="true">↻</span>Refresh</button>
      </div>
      ${writable() ? `<div class="workspace-context-panel workspace-context-submenu" id="workspaceContextNew" role="group" aria-label="New" hidden>
        <button type="button" data-context-action="folder"><span aria-hidden="true">📁</span>New Folder</button>
        <button type="button" data-context-action="upload" aria-expanded="false" aria-controls="workspaceContextUpload"><span aria-hidden="true">↑</span>Upload<span class="workspace-context-arrow" aria-hidden="true">›</span></button>
        <button type="button" data-context-action="note"><span aria-hidden="true">📝</span>New Note</button>
      </div>
      <div class="workspace-context-panel workspace-context-upload" id="workspaceContextUpload" role="group" aria-label="Upload" hidden>
        <button type="button" data-context-action="upload-files"><span aria-hidden="true">📄</span>Files</button>
        <button type="button" data-context-action="upload-folder"><span aria-hidden="true">📁</span>Folder</button>
      </div>` : ''}
    `;
    page.appendChild(menu);
    workspaceContextMenu = menu;
    const root = menu.querySelector('.workspace-context-panel');
    const submenu = menu.querySelector('.workspace-context-submenu');
    const newButton = menu.querySelector('[data-context-action="new"]');
    const uploadButton=menu.querySelector('[data-context-action="upload"]');
    const uploadPanel=menu.querySelector('.workspace-context-upload');
    const refreshButton = menu.querySelector('[data-context-action="refresh"]');
    const pasteButton = menu.querySelector('[data-context-action="paste"]');
    const margin = 8;
    const clamp = (value, size, limit) => Math.max(margin, Math.min(value, limit - size - margin));
    const position = (element, x, y) => {
      element.style.left = clamp(x, element.offsetWidth, window.innerWidth) + 'px';
      element.style.top = clamp(y, element.offsetHeight, window.innerHeight) + 'px';
    };
    position(root, event.clientX, event.clientY);

    let submenuCloseTimer;
    function cancelSubmenuClose() {
      if (submenuCloseTimer !== undefined) clearTimeout(submenuCloseTimer);
      submenuCloseTimer = undefined;
    }
    function hideSubmenu() {
      cancelSubmenuClose();
      if (!submenu) return;
      submenu.hidden = true;
      uploadFlyout?.hide();
      newButton.setAttribute('aria-expanded', 'false');
    }
    function scheduleSubmenuClose() {
      cancelSubmenuClose();
      if (!submenu || submenu.hidden) return;
      // Allow a short pointer transit across the panel edges without flicker.
      submenuCloseTimer = setTimeout(hideSubmenu, 160);
    }
    function showSubmenu(focus = false) {
      cancelSubmenuClose();
      if (!submenu || !writable()) return;
      submenu.hidden = false;
      newButton.setAttribute('aria-expanded', 'true');
      const rect = root.getBoundingClientRect();
      const width = submenu.offsetWidth;
      const right = rect.right + width + margin <= window.innerWidth;
      const left = rect.left - width >= margin;
      // Open flush against the parent so the pointer can cross without a gap.
      // On very narrow screens, put the submenu below/above instead.
      const x = right ? rect.right : left ? rect.left - width : rect.left;
      const y = right || left ? rect.top : rect.bottom + submenu.offsetHeight + margin <= window.innerHeight
        ? rect.bottom : rect.top - submenu.offsetHeight;
      position(submenu, x, y);
      if (focus) submenu.querySelector('button')?.focus({preventScroll:true});
    }
    const uploadFlyout=uploadButton&&bindWorkspaceUploadFlyout(uploadButton,uploadPanel,submenu,{
      valid:writable,preferLeft:()=>submenu.getBoundingClientRect().right<=root.getBoundingClientRect().left+1,
      onEnter:cancelSubmenuClose,onLeave:scheduleSubmenuClose
    });
    newButton?.addEventListener('mouseenter', () => showSubmenu());
    newButton?.addEventListener('mouseleave', scheduleSubmenuClose);
    submenu?.addEventListener('mouseenter', cancelSubmenuClose);
    submenu?.addEventListener('mouseleave', scheduleSubmenuClose);
    menu.addEventListener('mouseleave', scheduleSubmenuClose);
    // Paste and Refresh are sibling actions, not destinations in the New flyout.
    for (const button of [pasteButton, refreshButton]) {
      button?.addEventListener('mouseenter', hideSubmenu);
      button?.addEventListener('focus', hideSubmenu);
    }
    menu.addEventListener('click', e => {
      const action = e.target.closest('[data-context-action]')?.dataset.contextAction;
      if (!action) return;
      if (action === 'new') { showSubmenu(true); return; }
      if (action === 'upload') { cancelSubmenuClose();uploadFlyout?.show(true);return; }
      const current = page.isConnected && folderId === activeWorkspaceFolderId && !setupMode();
      closeWorkspaceContextMenu();
      if (!current) return;
      if (action === 'refresh') { loadWorkspaceFolder(folderId); return; }
      if (!writable()) return;
      if (action === 'folder') { onNewFolder?.(); return; }
      if (action === 'paste') { onPaste?.(); return; }
      // Invoke the same permission-checked picker actions as the toolbar,
      // synchronously within this user click; do not open a second dropdown.
      const selector={note:'#workspaceNewNoteBtn','upload-files':'#workspaceUploadMenu [data-upload-choice="files"]','upload-folder':'#workspaceUploadMenu [data-upload-choice="folder"]'}[action];
      const button=selector&&page.querySelector(selector);
      if(button&&!button.disabled)button.click();
    });
    menu.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight' && e.target === newButton) {
        e.preventDefault(); showSubmenu(true);
      } else if(e.key==='ArrowRight'&&e.target===uploadButton){
        e.preventDefault();cancelSubmenuClose();uploadFlyout?.show(true);
      } else if(e.key==='ArrowLeft'&&uploadPanel?.contains(e.target)){
        e.preventDefault();uploadFlyout?.hide();uploadButton.focus({preventScroll:true});
      } else if (e.key === 'ArrowLeft' && submenu?.contains(e.target)) {
        e.preventDefault(); hideSubmenu(); newButton.focus({preventScroll:true});
      } else if (['ArrowDown','ArrowUp'].includes(e.key)) {
        e.preventDefault();
        const buttons = Array.from(e.target.closest('.workspace-context-panel').querySelectorAll('button'));
        const index = buttons.indexOf(e.target);
        buttons[(index + (e.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length].focus({preventScroll:true});
      }
    });
    (newButton || refreshButton).focus({preventScroll:true});
  }

  document.addEventListener('pointerdown', event => {
    if (workspaceContextMenu && !workspaceContextMenu.contains(event.target)) closeWorkspaceContextMenu();
  });
  document.addEventListener('keydown', event => {
    if (workspaceContextMenu?.isConnected && event.key === 'Escape') {
      event.preventDefault();
      closeWorkspaceContextMenu();
    }
  });
  document.addEventListener('scroll', event => {
    if (!workspaceContextMenu?.contains(event.target)) closeWorkspaceContextMenu();
  }, true);
  window.addEventListener('resize', closeWorkspaceContextMenu);
  window.addEventListener('blur', closeWorkspaceContextMenu);

  function showWorkspaceFolderContextMenu(event,page,parentId,folder,actions,current=()=>page.isConnected&&parentId===activeWorkspaceFolderId&&!setupMode()) {
    closeWorkspaceContextMenu();
    if(event.defaultPrevented||!current())return;
    event.preventDefault();
    const writable=()=>canWriteWorkspace()&&folder.can_manage_content===true&&(!actions.writable||actions.writable());
    const canOpenProperties=()=>canWriteWorkspace()&&(folder.can_manage===true||canEditContentFolder(folder))&&(!actions.writable||actions.writable());
    const menu=document.createElement('div');
    menu.className='workspace-background-menu workspace-folder-context';
    const choices=[
      ['open','↗','Open',true],
      ['download','↓','Download',Boolean(actions.download)],
      ['rename','✎','Rename',writable()],
      ['cut','✂','Cut',Boolean(actions.cut&&actions.cutAllowed?.())],
      ['copy','▣','Copy',writable()&&(!actions.copyAllowed||actions.copyAllowed())],
      ['paste','▣','Paste',Boolean(actions.paste&&actions.pasteAllowed?.())],
      ['delete','×','Delete',writable()],
      ['properties','ⓘ','Properties',canOpenProperties()]
    ];
    menu.innerHTML='<div class="workspace-context-panel" role="group" aria-label="Folder actions">'+
      choices.map(([id,icon,label,enabled])=>`<button type="button" data-context-action="${id}" ${enabled?'':'disabled'}><span aria-hidden="true">${icon}</span>${label}</button>`).join('')+'</div>';
    page.appendChild(menu);workspaceContextMenu=menu;
    const panel=menu.firstElementChild;
    panel.style.left=Math.max(8,Math.min(event.clientX,window.innerWidth-panel.offsetWidth-8))+'px';
    panel.style.top=Math.max(8,Math.min(event.clientY,window.innerHeight-panel.offsetHeight-8))+'px';
    menu.addEventListener('click',e=>{
      const button=e.target.closest('[data-context-action]');
      if(!button||button.disabled)return;
      const action=button.dataset.contextAction;
      closeWorkspaceContextMenu();
      if(!current())return;
      if(['rename','copy','delete'].includes(action)&&!writable())return;
      if(action==='copy'&&actions.copyAllowed&&!actions.copyAllowed())return;
      if(action==='cut'&&(!canWriteWorkspace()||!actions.cutAllowed?.()))return;
      if(action==='paste'&&(!canWriteWorkspace()||!actions.pasteAllowed?.()))return;
      if(action==='properties'){
        if(canOpenProperties())showCustomModal(folder);
        return;
      }
      actions[action]?.();
    });
    menu.addEventListener('keydown',e=>{
      if(!['ArrowDown','ArrowUp'].includes(e.key))return;
      e.preventDefault();
      const buttons=[...menu.querySelectorAll('button:not(:disabled)')];
      const offset=e.key==='ArrowDown'?1:buttons.length-1;
      buttons[(buttons.indexOf(document.activeElement)+offset)%buttons.length]?.focus({preventScroll:true});
    });
    panel.querySelector('button')?.focus({preventScroll:true});
  }

  async function requestWorkspaceFolderRename(folderId,name) {
    const response=await fetch('/api/sidebar/rename/'+Number(folderId),{
      method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({menu_name:name})
    });
    let data;
    try{data=await response.json();}
    catch{
      if(response.status===404)throw Error('Rename endpoint unavailable (HTTP 404). Update routes/sidebar.js and restart the Node.js server.');
      if(response.status===401||response.redirected)throw Error('Session expired. Please sign in again.');
      throw Error('Unexpected response from the server (HTTP '+response.status+'). Check the Node.js server and try again.');
    }
    if(!response.ok||data?.success!==true)throw Error(data?.message||'Unable to rename folder.');
    return data;
  }

  function startWorkspaceFolderRename(page, row, folder, parentId) {
    if(!canWriteWorkspace()||!folder.can_manage_content||!page.isConnected||parentId!==activeWorkspaceFolderId)return;
    if(page.querySelector('.workspace-inline-rename'))return;
    const original=row.querySelector('.workspace-entry-open');
    if(!original)return;
    const input=document.createElement('input');
    input.className='workspace-quick-folder-name workspace-inline-rename';
    input.type='text';input.maxLength=100;input.value=folder.menu_name;input.setAttribute('aria-label',isDocumentMenu(folder)?'Rename document':folder.menu_type==='module'&&isFlowchartMenu(folder)?'Rename flowchart':'Rename folder');
    const holder=document.createElement('div');holder.className='workspace-entry-open workspace-quick-folder-copy';
    holder.appendChild(input);original.replaceWith(holder);row.draggable=false;
    let finished=false;
    const current=()=>page.isConnected&&parentId===activeWorkspaceFolderId;
    function restore(){if(holder.isConnected){holder.replaceWith(original);row.draggable=folder.can_manage===true;}}
    async function finish(cancel=false){
      if(finished)return;finished=true;
      const name=input.value.trim();
      if(cancel||!name||name===folder.menu_name||!current()||!canWriteWorkspace()){restore();return;}
      input.disabled=true;
      try{
        await requestWorkspaceFolderRename(folder.id,name);
      }catch(e){restore();if(current())setWorkspaceStatus(e.message,true);return;}
      let sidebarError=false;
      try{await loadCustomMenus();}catch{sidebarError=true;}
      if(current()){
        const panel=mainContent;
        await loadWorkspaceFolder(parentId);
        if(sidebarError&&panel.isConnected&&activeWorkspaceFolderId===parentId)
          setWorkspaceStatus('Folder renamed, but sidebar refresh failed. Refresh the workspace to see the new name there.',true);
      }
    }
    input.addEventListener('keydown',e=>{
      if(e.isComposing)return;
      if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();e.stopPropagation();void finish(e.key==='Escape');}
    });
    input.addEventListener('blur',()=>void finish());
    input.focus({preventScroll:true});input.select();
  }

  function copyWorkspaceEntries(folder,entries,canSelect,selfFolder=false,mode='copy'){
    if(!entries.length||entries.some(entry=>!canSelect(entry)))return;
    workspaceFolderClipboard={
      userId:currentUser?.id,companyId:currentUser?.company_id,
      scope:folder.menu_scope,originId:Number(folder.id),selfFolder,mode,
      entries:entries.map(entry=>({id:Number(entry.id),type:entry.entry_type,expected_name:entry.display_name}))
    };
    setWorkspaceStatus((mode==='cut'?'Cut ':'Copied ')+(entries.length===1?'"'+entries[0].display_name+'"':entries.length+' items')+'. Open a destination and choose Paste (Ctrl+V).');
  }

  function currentCutClipboard(){
    const clip=workspaceFolderClipboard;
    return clip?.mode==='cut'&&clip.userId===currentUser?.id&&clip.companyId===currentUser?.company_id&&canWriteWorkspace()?clip:null;
  }

  function cutMovePayload(clip){
    const members=clip.entries.map(e=>({type:e.type,id:e.id,expected_parent_id:clip.selfFolder?null:clip.originId}));
    return members.length===1?members[0]:{type:'selection',entries:members};
  }

  function isWorkspaceCut(type,id,parentId){
    const clip=currentCutClipboard();
    return Boolean(clip&&(clip.selfFolder?parentId==null:Number(parentId)===clip.originId)&&
      clip.entries.some(e=>e.type===type&&e.id===Number(id)));
  }

  function refreshCutClipboardUI(){
    workspaceSelectionRefresh?.();
    document.querySelectorAll('#customNavItems .custom-menu-item[data-menu-id]').forEach(wrapper=>{
      const menu=workspaceMoveMenu(wrapper.dataset.menuId);
      const row=wrapper.querySelector(':scope > .custom-menu-row');
      if(row)row.classList.toggle('is-workspace-cut',Boolean(menu&&isWorkspaceCut(isNativeMenu(menu)?nativeType(menu):menu.menu_type,menu.id,menu.parent_id)));
    });
  }

  function cutWorkspaceEntries(folder,entries,canMove,selfFolder=false){
    if(workspaceMoveBusy()||!canWriteWorkspace()||!entries.length||!entries.every(canMove))return;
    if(!folder||!currentUser?.id)return;
    copyWorkspaceEntries(folder,entries,canMove,selfFolder,'cut');
    refreshCutClipboardUI();
  }

  function cancelWorkspaceCut(){
    if(!currentCutClipboard()||workspaceMoveBusy())return false;
    workspaceFolderClipboard=null;refreshCutClipboardUI();setWorkspaceStatus('Cut cancelled.');return true;
  }

  function canPasteWorkspaceFolder(destination) {
    const clipboard=workspaceFolderClipboard;
    if(!clipboard||workspacePasteBusy||workspaceDeleteBusy||workspaceUploadBusy||!canWriteWorkspace()||
       clipboard.userId!==currentUser?.id||clipboard.companyId!==currentUser?.company_id)return false;
    if(clipboard.mode==='cut'){
      if(destination&&clipboard.scope!==destination.menu_scope)return false;
      const origin=workspaceMoveMenu(clipboard.originId);
      if(!origin||origin.menu_scope!==clipboard.scope)return false;
      try{
        return validateWorkspaceMove(cutMovePayload(clipboard),destination?Number(destination.id):null).length===clipboard.entries.length;
      }catch{return false;}
    }
    if(!destination||clipboard.scope!==destination.menu_scope||!workspaceWritableUploadFolder(Number(destination.id)))return false;
    const origin=customMenus.find(m=>Number(m.id)===clipboard.originId&&m.menu_scope===clipboard.scope);
    if(!origin)return false;
    if(clipboard.selfFolder)return origin.parent_id==null&&origin.can_manage_content===true&&clipboard.entries.length===1&&clipboard.entries[0].id===Number(origin.id)&&!isDescendantOrSelf(destination,origin.id);
    return clipboard.entries.every(entry=>['flowchart','document'].includes(entry.type)
      ?customMenus.some(m=>isNativeMenu(m)&&nativeType(m)===entry.type&&Number(m.id)===entry.id&&Number(m.parent_id)===clipboard.originId&&m.can_manage_content===true)
      :entry.type==='folder'
      ?customMenus.some(m=>Number(m.id)===entry.id&&Number(m.parent_id)===clipboard.originId&&m.can_manage_content===true)&&!isDescendantOrSelf(destination,entry.id)
      :origin.can_manage_content===true);
  }
  async function pasteWorkspaceFolder(page,destination,{direct=false}={}){
    const parentId=destination?Number(destination.id):null;
    const current=()=>page.isConnected&&!setupMode()&&(direct||parentId===activeWorkspaceFolderId);
    if(!current()||!canPasteWorkspaceFolder(destination))return;
    const source=workspaceFolderClipboard;
    if(source.mode==='cut'){
      closeWorkspaceUploadMenu(mainContent?.querySelector('.workspace-page'));
      const outcome=await performWorkspaceMove(cutMovePayload(source),parentId);
      // Successful or potentially partially executed moves consume the cut
      // snapshot. Never automatically retry ambiguous requests. Cancellation
      // before an actual move leaves the clipboard intact.
      if(workspaceFolderClipboard===source&&(outcome?.done>0||(outcome?.attempted&&outcome?.error&&!outcome?.cancelled))){
        workspaceFolderClipboard=null;refreshCutClipboardUI();
      }
      return;
    }
    const label=source.entries.length===1?'"'+source.entries[0].expected_name+'"':source.entries.length+' selected items';
    if(!window.confirm('Copy '+label+' to "'+destination.menu_name+'"? Folder permissions must be compatible.'))return;
    if(!canPasteWorkspaceFolder(destination)||source!==workspaceFolderClipboard||!current())return;
    workspacePasteBusy=true;setWorkspaceUploadControls(page,true);closeWorkspaceUploadMenu(page);
    setWorkspaceStatus('Copying '+label+'…');
    let confirmed=false;
    try{
      const response=await fetch('/api/workspace/'+parentId+'/copy-entries',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source_folder_id:source.originId,entries:source.entries,...(source.selfFolder?{self_folder:true}:{})})});
      const data=await response.json();
      if(!response.ok||!data.success)throw Error(data.message||'Unable to copy selection. Refresh before retrying.');
      confirmed=true;
      let sidebarFailed=false;
      try{await loadCustomMenus();}catch{sidebarFailed=true;}
      const message='Copy complete: '+data.folders+' folder(s), '+data.items+' file(s)/note(s).'+(data.flowcharts?' '+data.flowcharts+' flowchart(s).':'')+(data.documents?' '+data.documents+' document(s).':'')+(sidebarFailed?' Refresh to update the sidebar.':'');
      if(page.isConnected&&activeWorkspaceFolderId===parentId){
        await loadWorkspaceFolder(parentId);
        if(activeWorkspaceFolderId===parentId)setWorkspaceStatus(message);
      }else if(direct){if(document.getElementById('workspaceStatus'))setWorkspaceStatus(message);else window.alert(message);}
    }catch(e){
      const message=confirmed?'Copy completed, but refresh failed. Refresh the Workspace.':e.message||'Copy outcome could not be confirmed. Refresh before retrying.';
      if(page.isConnected&&(direct||activeWorkspaceFolderId===parentId))reportWorkspaceMove(message,true);
    }finally{workspacePasteBusy=false;setWorkspaceUploadControls(mainContent?.querySelector('.workspace-page'),workspaceDeleteBusy||workspaceUploadBusy);}
  }

  function quickFolderDefaultName(entries) {
    const used = new Set(entries.map(entry => String(entry.display_name || '').trim().toLocaleLowerCase()));
    let name = 'New Folder';
    for (let suffix = 2; used.has(name.toLocaleLowerCase()); suffix++) name = 'New Folder (' + suffix + ')';
    return name;
  }

  // Use the actual parent policy at runtime, rather than copying its current manager/viewer lists.
  // Personal folders are owner-only; the API only supports inheritance for company folders.
  function quickFolderPayload(folder, name) {
    return {
      menu_name: name,
      menu_scope: folder.menu_scope,
      menu_type: 'folder',
      menu_icon: 'folder',
      parent_id: Number(folder.id),
      permission_mode: folder.menu_scope === 'company' ? 'inherit' : 'custom'
    };
  }

  function createWorkspaceQuickFolderEditor({page, folder, entries, list, search, canManage, redraw}) {
    let draft = null;
    let saving = false;
    const folderId = Number(folder.id);
    const current = () => page.isConnected && activeWorkspaceFolderId === folderId;
    const writable = () => canManage && canWriteWorkspace() && current();

    // Search/sort redraws replace the list's children. Restore the pending row, if any.
    function restore() {
      if (!draft) return;
      list.querySelector('.workspace-empty')?.remove();
      list.appendChild(draft.row);
    }

    function start() {
      if (!writable() || !Number.isSafeInteger(folderId) || folderId <= 0 ||
          !['company','personal'].includes(folder.menu_scope)) return;
      if (draft) {
        if (!saving) draft.input.focus({preventScroll:true});
        return;
      }

      const defaultName = quickFolderDefaultName(entries);
      const row = document.createElement('div');
      row.className = 'workspace-entry-row workspace-folder-entry workspace-quick-folder';
      row.innerHTML = `
        <span class="workspace-entry-icon is-folder" aria-hidden="true">📁</span>
        <div class="workspace-entry-open workspace-quick-folder-copy">
          <input type="text" class="workspace-quick-folder-name" aria-label="New folder name" maxlength="100" autocomplete="off" spellcheck="false">
          <small>Folder</small>
        </div>
        <span class="workspace-entry-meta">Folder</span>
      `;
      const input = row.querySelector('input');
      input.value = defaultName;
      draft = {row,input};
      if (search) search.value = '';
      redraw();
      input.focus({preventScroll:true});
      input.select();
      row.scrollIntoView({block:'nearest'});

      async function save(useDefault = false) {
        if (!draft || saving) return;
        if (!writable()) {
          draft = null;
          if (current()) { redraw(); setWorkspaceStatus('Manage permission required for the parent folder.', true); }
          return;
        }
        const name = useDefault ? defaultName : (input.value.trim() || defaultName);
        saving = true; // Set before disabling input: blur and Enter must never submit twice.
        input.value = name;
        input.disabled = true;
        row.setAttribute('aria-busy','true');
        row.querySelector('.workspace-entry-meta').textContent = 'Saving…';
        setWorkspaceStatus('');
        try {
          const response = await fetch('/api/sidebar/add', {
            method:'POST',
            headers:{'Content-Type':'application/json'},
            body:JSON.stringify(quickFolderPayload(folder,name))
          });
          const result = await response.json();
          if (!response.ok || !result.success) throw Error(result.message || 'Gagal menambah folder.');
        } catch (error) {
          draft = null;
          saving = false;
          if (current()) {
            redraw();
            setWorkspaceStatus((error.message || 'Gagal menambah folder.') + ' Refresh untuk semak sebelum cuba semula.', true);
          }
          return;
        }

        // A successful create is never retried, even if refreshing the tree fails.
        let sidebarError = false;
        try { await loadCustomMenus(); } catch { sidebarError = true; }
        draft = null;
        if (!current()) return; // Never reopen the old parent after navigation.
        const wrapper = document.querySelector('.custom-menu-item[data-menu-id="' + folderId + '"]');
        if (wrapper) {
          wrapper.classList.add('is-open');
          wrapper.querySelector(':scope > .custom-menu-row .custom-menu-chevron-btn')?.setAttribute('aria-expanded','true');
          saveExpandedFolders();
        }
        const panel = mainContent;
        await loadWorkspaceFolder(folderId);
        if (panel.isConnected && activeWorkspaceFolderId === folderId && sidebarError) {
          setWorkspaceStatus('Folder berjaya disimpan. Refresh halaman untuk kemas kini sidebar.', true);
        }
      }

      input.addEventListener('keydown', event => {
        if (event.isComposing) return;
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          void save(event.key === 'Escape');
        }
      });
      input.addEventListener('blur', () => { void save(); });
    }

    return {start,restore};
  }

  function cutSidebarFolder(folder){
    const latest=workspaceMoveMenu(folder.id);
    if(!latest||latest.menu_type!=='folder'||latest.can_manage!==true||workspaceMoveBusy()||!canWriteWorkspace())return;
    const root=latest.parent_id==null,source=root?latest:workspaceMoveMenu(latest.parent_id);
    if(!source)return;
    cutWorkspaceEntries(source,[{id:Number(latest.id),entry_type:'folder',display_name:latest.menu_name}],()=>latest.can_manage===true,root);
    if(!document.getElementById('workspaceStatus'))window.alert('Folder cut. Open a destination and choose Paste (Ctrl+V).');
  }

  function showSidebarFolderContextMenu(event,row,folder){
    const latest=()=>workspaceMoveMenu(folder.id);
    const current=()=>row.isConnected&&!setupMode()&&latest()?.menu_type==='folder'&&
      parentValue(latest())===parentValue(folder)&&latest().menu_name===folder.menu_name;
    const writable=()=>current()&&canWriteWorkspace()&&!workspaceMoveBusy()&&latest().can_manage_content===true;
    const root=folder.parent_id==null;
    const origin=root?Number(folder.id):Number(folder.parent_id);
    const entry={id:Number(folder.id),entry_type:'folder',display_name:folder.menu_name};
    const actions={
      writable,
      copyAllowed:()=>!root||latest()?.can_manage===true,
      cutAllowed:()=>current()&&canWriteWorkspace()&&!workspaceMoveBusy()&&latest()?.can_manage===true,
      cut:()=>cutSidebarFolder(folder),
      pasteAllowed:()=>current()&&canPasteWorkspaceFolder(latest()),
      paste:()=>void pasteWorkspaceFolder(document.body,latest(),{direct:true}),
      open:()=>openWorkspaceRoute(folder.id),
      download:workspaceDownloadController?null:()=>void downloadWorkspaceEntries(origin,[entry],root),
      rename:async()=>{
        if(!writable())return;
        const name=window.prompt('Rename folder:',folder.menu_name);
        if(!name||!name.trim()||name.trim()===folder.menu_name||!writable())return;
        if(name.trim().length>100){window.alert('Folder name must not exceed 100 characters.');return;}
        try{await requestWorkspaceFolderRename(folder.id,name.trim());await refreshAfterFolderMove(null);reportWorkspaceMove('Folder renamed.');}
        catch(e){reportWorkspaceMove(e.message,true);}
      },
      copy:()=>{
        if(!writable())return;
        const source=root?folder:workspaceMoveMenu(origin);
        if(!source)return;
        copyWorkspaceEntries(source,[entry],writable,root);
        refreshCutClipboardUI();
        if(!document.getElementById('workspaceStatus'))window.alert('Folder copied. Open a destination folder and choose Paste (Ctrl+V).');
      },
      delete:()=>void deleteWorkspaceEntries(document.body,origin,[entry],()=>current()&&canWriteWorkspace()&&latest().can_manage_content===true,null,{sidebar:true,selfFolder:root})
    };
    showWorkspaceFolderContextMenu(event,document.body,origin,folder,actions,current);
  }

  function handleWorkspaceClipboardKeys(event){
    if(event.defaultPrevented||event.isComposing||event.target.closest?.('input,textarea,select,[contenteditable]')||
       workspaceContextMenu||window.getSelection()?.toString()||
       [...document.querySelectorAll('[aria-modal="true"]')].some(el=>el.getClientRects().length))return;
    if(event.key==='Escape'&&cancelWorkspaceCut()){event.preventDefault();return;}
    const button=event.target.closest?.('.custom-menu-main.custom-menu-folder');
    if(!button||setupMode()||event.altKey||!(event.ctrlKey||event.metaKey))return;
    const folder=workspaceMoveMenu(button.dataset.folderId);
    if(!folder)return;
    if(event.key.toLowerCase()==='x'&&folder.can_manage===true&&canWriteWorkspace()&&!workspaceMoveBusy()){
      event.preventDefault();if(!event.repeat)cutSidebarFolder(folder);
    }else if(event.key.toLowerCase()==='v'&&workspaceFolderClipboard){
      event.preventDefault();if(!event.repeat&&canPasteWorkspaceFolder(folder))void pasteWorkspaceFolder(document.body,folder,{direct:true});
    }
  }

  function showWorkspaceRootPasteMenu(event){
    if(!currentCutClipboard()||setupMode())return;
    event.stopPropagation();
    showWorkspaceEntryMenu(event,document.body,activeWorkspaceFolderId,[
      ['paste','▣','Paste',canPasteWorkspaceFolder(null)]
    ],{paste:()=>void pasteWorkspaceFolder(document.body,null,{direct:true})});
  }

  function escapeWorkspaceHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  function getWorkspacePath(folder) {
    const pathItems = [], seen=new Set();
    let current = folder;
    while (current&&!seen.has(String(current.id))) {
      seen.add(String(current.id));
      pathItems.unshift(current);
      current = customMenus.find(item => Number(item.id) === Number(current.parent_id));
    }
    return pathItems;
  }

  function setWorkspaceActive(folderId) {
    document.querySelectorAll('.custom-menu-main').forEach(button => {
      button.classList.toggle('active', folderId !== null && Number(button.dataset.folderId) === Number(folderId));
    });
  }

  async function loadWorkspaceFolder(folderId) {
    if (!mainContent) return;
    const id = Number(folderId);
    if (!Number.isSafeInteger(id) || id <= 0) return;

    closeWorkspaceContextMenu();
    workspaceDropBinding?.abort();
    workspacePdfBinding?.abort();
    const panel = mainContent;
    const request = ++folderRequest;
    activeWorkspaceFolderId = id;
    mainContent.innerHTML = '<div class="workspace-loading">Memuatkan Workspace...</div>';
    try {
      const response = await fetch(`/api/workspace/${id}`);
      const data = await response.json();
      if (!panel.isConnected || request !== folderRequest) return;
      if (!response.ok || !data.success) throw new Error(data.message || 'Gagal memuatkan folder.');

      activeWorkspaceFolderId = id;
      nav?.querySelectorAll('.sidebar-link').forEach(button => { button.classList.remove('active'); button.removeAttribute('aria-current'); });
      setWorkspaceActive(id);
      // Make the current folder visible in the sidebar after Back/Forward or refresh.
      let parent = document.querySelector('.custom-menu-item[data-menu-id="' + id + '"]')?.parentElement;
      while (parent?.classList.contains('custom-menu-children')) {
        const wrapper = parent.parentElement;
        wrapper.classList.add('is-open');
        wrapper.querySelector(':scope > .custom-menu-row .custom-menu-chevron-btn')
          ?.setAttribute('aria-expanded', 'true');
        parent = wrapper.parentElement;
      }
      saveExpandedFolders();
      renderWorkspace(data);
    } catch (error) {
      if (!panel.isConnected || request !== folderRequest) return;
      mainContent.innerHTML = `
        <section class="workspace-card workspace-error">
          <h2>Workspace tidak dapat dibuka</h2>
          <p>${escapeWorkspaceHtml(error.message)}</p>
          <button type="button" class="workspace-btn workspace-btn-secondary" id="workspaceRetryBtn">Cuba Lagi</button>
        </section>`;
      document.getElementById('workspaceRetryBtn')?.addEventListener('click', () => loadWorkspaceFolder(id));
    }
  }

  function workspaceEntryKey(entry){return entry.entry_type+':'+Number(entry.id);}

  // Only the current visible, manageable entries are eligible for mutations. Folder and item
  // IDs are in different tables; their typed keys must never collide.
  function createWorkspaceSelection(canSelect,canRead=null){
    const selected=new Set();
    let visible=[],visibleByKey=new Map(),anchor=null,viewOnly=null;
    const eligible=entry=>Boolean(entry&&(canRead?canRead(entry):canSelect(entry)));
    const byKey=key=>visibleByKey.get(key);
    const prune=()=>{
      for(const key of selected)if(!eligible(byKey(key)))selected.delete(key);
      if(!eligible(byKey(anchor)))anchor=null;
      if(viewOnly!==null&&(!byKey(viewOnly)||eligible(byKey(viewOnly))))viewOnly=null;
    };
    const clear=()=>{selected.clear();anchor=null;viewOnly=null;};
    return {
      setVisible(entries){visible=entries;visibleByKey=new Map(entries.map(entry=>[workspaceEntryKey(entry),entry]));prune();},
      has(key){prune();return selected.has(key);},
      entries(){
        prune();
        const picked=visible.filter(entry=>selected.has(workspaceEntryKey(entry)));
        // Mutating a mixed read-only/manage selection must never silently
        // operate on only the writable subset.
        return picked.every(canSelect)?picked:[];
      },
      visualEntries(){prune();return viewOnly!==null?[byKey(viewOnly)]:visible.filter(entry=>selected.has(workspaceEntryKey(entry)));},
      eligibleCount(){return visible.filter(eligible).length;},
      clear,
      all(){clear();for(const entry of visible)if(eligible(entry))selected.add(workspaceEntryKey(entry));},
      choose(key,{range=false,add=false,replace=false}={}){
        prune();
        const entry=byKey(key);
        // Legacy manage-only selection can highlight a read-only row; read-enabled
        // selection uses canRead and entries() gates all mutations.
        if(!eligible(entry)){
          if(!canRead&&entry&&replace&&!range&&!add){clear();viewOnly=key;}
          return;
        }
        viewOnly=null;
        if(replace&&!range&&!add){clear();selected.add(key);anchor=key;return;}
        if(range&&!anchor){
          if(!add)selected.clear();
          selected.add(key);anchor=key;return;
        }
        if(range&&anchor){
          const a=visible.findIndex(row=>workspaceEntryKey(row)===anchor);
          const b=visible.findIndex(row=>workspaceEntryKey(row)===key);
          if(!add)selected.clear();
          for(const row of visible.slice(Math.min(a,b),Math.max(a,b)+1))if(eligible(row))selected.add(workspaceEntryKey(row));
        }else{
          if(selected.has(key))selected.delete(key);else selected.add(key);
          anchor=key;
        }
      }
    };
  }

  // Quick download supports files, folders and flowcharts. Notes keep
  // their existing context-menu and selection-toolbar download behaviour.
  function workspaceQuickDownloadMarkup(entry){
    if(!['file','folder','flowchart','document'].includes(entry.entry_type))return '<span class="workspace-quick-download-slot" aria-hidden="true"></span>';
    return `<span class="workspace-quick-download-slot"><button type="button" class="workspace-quick-download" title="Download" aria-label="Download ${escapeWorkspaceHtml(entry.display_name)}" draggable="false" hidden>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg>
    </button></span>`;
  }

  function canWorkspaceQuickDownload(entry,canRead){
    return Boolean(entry&&['file','folder','flowchart','document'].includes(entry.entry_type)&&canRead(entry));
  }

  function syncWorkspaceQuickDownload(row,entry,canRead,archiveBusy,deleteBusy){
    const button=row.querySelector('.workspace-quick-download');
    if(!button)return;
    const allowed=canWorkspaceQuickDownload(entry,canRead);
    button.hidden=!allowed;
    button.disabled=!allowed||deleteBusy||(archiveBusy&&entry.entry_type!=='file');
  }

  // Mouse selection is independent of open actions and of drag/drop handlers.
  // Native buttons still open via keyboard (Enter/Space) and single-tap on touch.
  function bindWorkspaceEntryInteractions({page,list,selection,entryFor,current,isBusy,syncSelection,openEntry,quickDownload}){
    const editor='input,textarea,select,[contenteditable]';
    const modifiers=event=>event.ctrlKey||event.metaKey||event.shiftKey||event.altKey;
    list.addEventListener('change',event=>{
      if(!event.target.matches('.workspace-entry-select')||!current())return;
      const entry=entryFor(event.target);
      if(entry&&!isBusy())selection.choose(workspaceEntryKey(entry));
      syncSelection();
    });
    list.addEventListener('click',event=>{
      if(!current()||isBusy()||event.defaultPrevented||event.button!==0)return;
      const entry=entryFor(event.target);
      if(!entry)return;
      const quickButton=event.target.closest('.workspace-quick-download');
      if(quickButton){
        // Do not select, toggle, focus the name, or open the row. Ignore the
        // second click of a double-click so it cannot start a second download.
        event.preventDefault();event.stopPropagation();
        const row=event.target.closest('[data-workspace-entry-key]');
        if(!quickButton.hidden&&!quickButton.disabled&&!(event.detail>1)&&!row.querySelector('.workspace-inline-rename'))
          quickDownload?.(entry);
        return;
      }
      const key=workspaceEntryKey(entry);
      if(event.target.matches('.workspace-entry-select')){
        if(event.shiftKey&&!event.target.disabled){
          event.preventDefault();
          selection.choose(key,{range:true,add:event.ctrlKey||event.metaKey});
          queueMicrotask(syncSelection);
        }
        return; // Native checkbox change handles the ordinary toggle.
      }
      if(event.target.closest(editor))return;
      const row=event.target.closest('[data-workspace-entry-key]');
      if(row.querySelector('.workspace-inline-rename'))return;
      const openButton=row.querySelector('button.workspace-entry-open');
      if(openButton&&event.target.closest('button.workspace-entry-open')&&
         !modifiers(event)&&(event.detail===0||(event.pointerType==='touch'&&!selection.visualEntries().length))){
        openEntry(entry);return;
      }
      if(event.altKey)return;
      selection.choose(key,{replace:true,range:event.shiftKey,add:event.ctrlKey||event.metaKey});
      syncSelection();
      openButton?.focus({preventScroll:true});
    });
    list.addEventListener('dblclick',event=>{
      if(event.target.closest('.workspace-quick-download')){
        event.preventDefault();event.stopPropagation();return;
      }
      if(!current()||isBusy()||event.defaultPrevented||event.button!==0||modifiers(event)||event.target.closest(editor))return;
      const entry=entryFor(event.target);
      const row=event.target.closest('[data-workspace-entry-key]');
      if(!entry||row.querySelector('.workspace-inline-rename'))return;
      event.preventDefault();
      openEntry(entry);
    });
    page.addEventListener('click',event=>{
      if(!current()||isBusy()||event.defaultPrevented||event.button!==0)return;
      if(event.target.closest('.workspace-entry-row,.workspace-toolbar,.workspace-explorer-header,.workspace-browser-toolbar,.workspace-breadcrumb,.workspace-background-menu,button,a,input,select,textarea,label,[contenteditable]'))return;
      selection.clear();syncSelection();
    });
  }

  function showWorkspaceEntryMenu(event,page,folderId,choices,actions){
    closeWorkspaceContextMenu();
    if(event.defaultPrevented||!page.isConnected||folderId!==activeWorkspaceFolderId||setupMode())return;
    event.preventDefault();
    const menu=document.createElement('div');
    menu.className='workspace-background-menu workspace-folder-context';
    menu.innerHTML='<div class="workspace-context-panel" role="group" aria-label="Workspace item actions">'+
      choices.map(([id,icon,label,enabled])=>`<button type="button" data-context-action="${id}" ${enabled?'':'disabled'}><span aria-hidden="true">${icon}</span>${escapeWorkspaceHtml(label)}</button>`).join('')+'</div>';
    page.appendChild(menu);workspaceContextMenu=menu;
    const panel=menu.firstElementChild;
    panel.style.left=Math.max(8,Math.min(event.clientX,window.innerWidth-panel.offsetWidth-8))+'px';
    panel.style.top=Math.max(8,Math.min(event.clientY,window.innerHeight-panel.offsetHeight-8))+'px';
    menu.addEventListener('click',e=>{
      const button=e.target.closest('[data-context-action]');
      if(!button||button.disabled)return;
      const action=button.dataset.contextAction;
      closeWorkspaceContextMenu();
      if(page.isConnected&&folderId===activeWorkspaceFolderId&&!setupMode())actions[action]?.();
    });
    menu.addEventListener('keydown',e=>{
      if(!['ArrowDown','ArrowUp'].includes(e.key))return;
      e.preventDefault();
      const buttons=[...menu.querySelectorAll('button:not(:disabled)')];
      if(buttons.length)buttons[(buttons.indexOf(document.activeElement)+(e.key==='ArrowDown'?1:buttons.length-1))%buttons.length]?.focus({preventScroll:true});
    });
    panel.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
  }

  function isWorkspaceImage(mime){
    return ['image/png','image/jpeg','image/webp'].includes(mime);
  }

  // Snapshot only the displayed image rows, in the current search/sort order.
  // The existing authenticated preview/download endpoints still authorize each request.
  function workspaceImageGallery(page){
    const images=[],seen=new Set();
    for(const button of page.querySelectorAll('#workspaceEntryList .workspace-entry-open[data-item-type="file"]')){
      const id=Number(button.dataset.itemId);
      if(!Number.isSafeInteger(id)||id<=0||seen.has(id)||!isWorkspaceImage(button.dataset.mimeType))continue;
      seen.add(id);images.push({id,name:button.dataset.itemName||'Image'});
    }
    return images;
  }

  function openWorkspaceEntry(entry){
    if(entry.entry_type==='folder')openWorkspaceRoute(entry.id);
    else if(entry.entry_type==='document')window.location.href='/document.html?id='+encodeURIComponent(entry.id);
    else if(entry.entry_type==='flowchart')window.location.href='/flowchart.html?id='+encodeURIComponent(entry.id);
    else if(entry.entry_type==='note')openWorkspaceNote(entry.id);
    else if(entry.mime_type==='application/vnd.luqtech.form+json')location.href='/luqform.html?id='+Number(entry.id);
    else if(entry.mime_type==='application/pdf')openWorkspacePdf(entry.id,entry.display_name);
    else if(isWorkspaceImage(entry.mime_type))openWorkspaceImage(entry.id,entry.display_name);
    else window.open('/api/workspace/download/'+Number(entry.id),'_blank','noopener');
  }

  function showWorkspaceItemProperties(page,folder,entry,canSelect,rename=false){
    const folderId=Number(folder.id);
    const current=()=>page.isConnected&&activeWorkspaceFolderId===folderId&&!setupMode();
    const writable=()=>current()&&canSelect(entry)&&!workspaceDeleteBusy&&!workspaceUploadBusy&&!workspacePasteBusy;
    if(!current()||(rename&&!writable()))return;
    const date=value=>value&&Number.isFinite(new Date(value).getTime())?new Date(value).toLocaleString():'—';
    const isNote=entry.entry_type==='note';
    const originalName=entry.display_name;
    const dot=originalName.lastIndexOf('.');
    // Match the backend's final-extension rule (a leading dot alone is not an extension).
    const extension=!isNote&&dot>0?originalName.slice(dot):'';
    const originalBase=extension?originalName.slice(0,-extension.length):originalName;
    const dialog=document.createElement('dialog');
    dialog.className='workspace-item-properties';
    dialog.setAttribute('aria-labelledby','workspaceItemPropertiesTitle');
    dialog.setAttribute('aria-modal','true');
    dialog.innerHTML=`<form>
      <header class="workspace-properties-header"><span class="workspace-entry-icon ${isNote?'is-note':'is-file'}">${isNote?'📝':'📄'}</span><h2 id="workspaceItemPropertiesTitle">${isNote?'Note':'File'} properties</h2><button type="button" class="workspace-properties-close" aria-label="Close">×</button></header>
      <label class="workspace-properties-name">Name<span class="workspace-properties-name-field">
      <input name="itemName" maxlength="${isNote?150:180}" required ${writable()?'':'readonly'}>
      ${extension?'<span class="workspace-properties-extension">'+escapeWorkspaceHtml(extension)+'</span>':''}</span></label>
      <dl><dt>Type</dt><dd>${escapeWorkspaceHtml(isNote?'Note':entry.mime_type||'File')}</dd>
      ${isNote?'':'<dt>Size</dt><dd>'+escapeWorkspaceHtml(formatWorkspaceSize(entry.file_size))+'</dd>'}
      <dt>Location</dt><dd>${escapeWorkspaceHtml('Workspace / '+getWorkspacePath(folder).map(f=>f.menu_name).join(' / '))}</dd>
      <dt>Created</dt><dd>${escapeWorkspaceHtml(date(entry.created_at))}</dd>
      <dt>Modified</dt><dd>${escapeWorkspaceHtml(date(entry.updated_at))}</dd>
      <dt>Access</dt><dd>${writable()?'Manage':'View only'}</dd></dl>
      <p class="workspace-properties-error" role="alert" hidden></p>
      <footer><button type="button" class="workspace-btn workspace-btn-secondary" data-close-properties>${writable()?'Cancel':'Close'}</button>
      <button type="submit" class="workspace-btn workspace-btn-primary" ${writable()?'':'hidden'}>Save changes</button></footer>
      </form>`;
    const form=dialog.querySelector('form'),input=form.elements.itemName,save=form.querySelector('[type="submit"]'),error=form.querySelector('[role="alert"]');
    input.value=originalBase;
    let saving=false;
    const close=()=>{if(!saving&&dialog.open)dialog.close();};
    dialog.querySelectorAll('[data-close-properties],.workspace-properties-close').forEach(button=>button.addEventListener('click',close));
    dialog.addEventListener('cancel',e=>{if(saving)e.preventDefault();});
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    form.addEventListener('submit',async e=>{
      e.preventDefault();if(saving||!writable()){error.hidden=false;error.textContent='Manage permission is required.';return;}
      let base=input.value.trim();
      if(!base){error.hidden=false;error.textContent='Enter a name.';return;}
      if(base===originalBase){close();return;}
      // Also accept a pasted/typed full name with the same extension, without doubling it.
      if(extension&&base.toLowerCase().endsWith(extension.toLowerCase()))base=base.slice(0,-extension.length).trim();
      if(!base||base==='.'||base==='..'){error.hidden=false;error.textContent='Enter a valid name.';return;}
      const name=base+extension;
      if(name.length>(isNote?150:180)){error.hidden=false;error.textContent='Name is too long.';return;}
      if(name===originalName){close();return;}
      saving=true;save.disabled=true;error.hidden=true;
      try{
        const response=await fetch('/api/workspace/'+folderId+'/items/'+Number(entry.id)+'/rename',{
          method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({item_name:name,expected_name:entry.display_name})});
        const result=await response.json();
        if(!response.ok||!result.success)throw Error(result.message||'Unable to rename item.');
        saving=false;close();if(current())await loadWorkspaceFolder(folderId);
      }catch(e){error.hidden=false;error.textContent=e.message||'Unable to save changes. Refresh before retrying.';}
      finally{saving=false;save.disabled=!writable();}
    });
    page.appendChild(dialog);dialog.showModal();
    if(rename&&writable()){input.focus();input.select();}
    workspaceDropBinding?.signal.addEventListener('abort',()=>{if(dialog.open)dialog.close();dialog.remove();},{once:true});
  }

  // A batch is deliberately sequential: a confirmed result belongs to exactly one
  // selected entry, and an ambiguous failure is never retried automatically.
  async function runWorkspaceDeletionQueue(entries,{current,canSelect,remove,report}){
    const result={done:0,folders:0,items:0,warnings:0,failed:[],unknown:[],remaining:[]};
    for(let i=0;i<entries.length;i++){
      const entry=entries[i];
      if(!current()){result.remaining=entries.slice(i);break;}
      if(!canSelect(entry)){result.failed.push(entry.display_name+': Manage permission no longer available.');continue;}
      report(result,entry,i);
      try{
        const response=await remove(entry);
        let data;
        try{data=await response.json();}catch{}
        if(response.ok&&data?.success===true){
          result.done++;result.folders+=Number(data.folders)||0;result.items+=Number(data.items)||0;
          if(data.documents)result.documents=(result.documents||0)+Number(data.documents);
          if(data.flowcharts)result.flowcharts=(result.flowcharts||0)+Number(data.flowcharts);
          result.warnings+=Number(data.cleanup_warnings)||0;
        }else if(response.status>=500||!data||response.redirected||response.ok){
          result.unknown.push(entry.display_name);result.remaining=entries.slice(i+1);break;
        }else{
          result.failed.push(entry.display_name+': '+(data.message||'Deletion rejected (HTTP '+response.status+')'));
          if([401,402,429].includes(response.status)){result.remaining=entries.slice(i+1);break;}
        }
      }catch{result.unknown.push(entry.display_name);result.remaining=entries.slice(i+1);break;}
    }
    return result;
  }

  function setWorkspaceDeleteProgress(total,result,active,extra=''){
    const panel=document.getElementById('workspaceDeletePanel');
    if(!panel)return;
    panel.hidden=false;
    panel.querySelector('#workspaceDeleteTitle').textContent=active?'Deleting selected items':result.done===total&&!result.warnings&&!extra?'Delete complete':'Delete finished with issues';
    panel.querySelector('#workspaceDeleteDismiss').hidden=active;
    const meter=panel.querySelector('progress');meter.max=total;meter.value=result.done;
    panel.querySelector('#workspaceDeleteCount').textContent=result.done+' of '+total+' selected entries confirmed';
    const summary=[result.folders+' folder(s), '+result.items+' file(s)/note(s) deleted.'+(result.flowcharts?' '+result.flowcharts+' flowchart(s) deleted.':'')+(result.documents?' '+result.documents+' document(s) deleted.':'')];
    if(result.failed.length)summary.push('Not deleted:\n'+result.failed.join('\n'));
    if(result.unknown.length)summary.push('Unconfirmed — refresh and check before retrying:\n'+result.unknown.join('\n'));
    if(result.remaining.length)summary.push('Not attempted:\n'+result.remaining.map(e=>e.display_name).join('\n'));
    if(result.warnings)summary.push(result.warnings+' stored file(s) could not be cleaned up. Ask an administrator to check storage.');
    if(extra)summary.push(extra);
    panel.querySelector('#workspaceDeleteStatus').textContent=summary.join('\n');
    panel.classList.toggle('is-error',!active&&(result.done!==total||Boolean(result.warnings)||Boolean(extra)));
  }

  async function deleteWorkspaceEntries(page,folderId,entries,canSelect,onChanged,options={}){
    if(workspaceMoveBusy()||!page.isConnected||!canWriteWorkspace()||(!options.sidebar&&folderId!==activeWorkspaceFolderId))return;
    const requested=[...new Map(entries.map(entry=>[workspaceEntryKey(entry),entry])).values()];
    if(!requested.length)return;
    if(requested.some(entry=>!canSelect(entry))){setWorkspaceStatus('Manage permission required for each selected entry. Refresh and try again.',true);return;}
    const folders=requested.filter(entry=>entry.entry_type==='folder').length,charts=requested.filter(entry=>entry.entry_type==='flowchart').length,docs=requested.filter(entry=>entry.entry_type==='document').length;
    const names=requested.slice(0,8).map(entry=>'• '+entry.display_name).join('\n');
    if(!window.confirm('Permanently delete '+requested.length+' selected item(s)?\n\n'+names+
      (requested.length>8?'\n… and '+(requested.length-8)+' more':'')+
      '\n\n'+folders+' folder(s), '+(requested.length-folders-charts-docs)+' file(s)/note(s).'+(charts?' '+charts+' flowchart(s).':'')+(docs?' '+docs+' document(s).':'')+
      (folders?' All contents and subfolders of selected folders will be deleted only if you have permission to manage the entire tree.':'')+
      '\nThis action cannot be undone.'))return;
    const current=()=>page.isConnected&&(options.sidebar||folderId===activeWorkspaceFolderId)&&canWriteWorkspace()&&!setupMode();
    if(!current()||requested.some(entry=>!canSelect(entry)))return;
    workspaceDeleteBusy=true;
    closeWorkspaceUploadMenu(page);setWorkspaceUploadControls(page,true);
    const uploadPanel=document.getElementById('workspaceUploadPanel');if(uploadPanel)uploadPanel.hidden=true;
    onChanged?.();
    try{
      const final=await runWorkspaceDeletionQueue(requested,{
        current,canSelect,
        remove:entry=>fetch('/api/workspace/'+folderId+'/delete-entry',{
          method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({id:Number(entry.id),type:entry.entry_type,expected_name:entry.display_name,confirm_delete:true,...(options.selfFolder?{self_folder:true}:{})})
        }),
        report:(result,entry,index)=>setWorkspaceDeleteProgress(requested.length,result,true,'Deleting '+(index+1)+' of '+requested.length+': '+entry.display_name)
      });
      let refreshWarning='';
      if(final.done||final.unknown.length){
        try{await loadCustomMenus();}catch{refreshWarning='Sidebar refresh failed. Refresh the workspace to check the results.';}
        if(options.sidebar&&activeWorkspaceFolderId){
          try{
            if(customMenus.some(m=>Number(m.id)===activeWorkspaceFolderId))await loadWorkspaceFolder(activeWorkspaceFolderId);
            else if(!refreshWarning){if(!options.selfFolder&&workspaceMoveMenu(folderId))openWorkspaceRoute(folderId,true);else navigate(defaultAction(),true);}
          }catch{refreshWarning='Refresh the workspace to check the results.';}
        }else if(page.isConnected&&activeWorkspaceFolderId===folderId){
          try{await loadWorkspaceFolder(folderId);}catch{refreshWarning='Refresh the workspace to check the results.';}
        }
      }
      setWorkspaceDeleteProgress(requested.length,final,false,refreshWarning);
    }finally{
      workspaceDeleteBusy=false;
      setWorkspaceUploadControls(mainContent?.querySelector('.workspace-page'),false);
      onChanged?.();
      workspaceSelectionRefresh?.();
    }
  }

  // Only one archive at a time per browser. The transfer is independent of the
  // current Workspace route; no modal, no fake percentages, no partial ZIP saved.
  async function downloadWorkspaceEntries(origin,entries,selfFolder=false){
    if(!entries.length||setupMode())return;
    if(entries.length===1&&entries[0].entry_type==='file'){
      window.open('/api/workspace/download/'+Number(entries[0].id),'_blank','noopener');return;
    }
    if(workspaceDownloadController)return;
    const panel=document.getElementById('workspaceDownloadPanel');
    const title=panel.querySelector('#workspaceDownloadTitle'),meter=panel.querySelector('progress');
    const status=panel.querySelector('#workspaceDownloadStatus'),cancel=panel.querySelector('#workspaceDownloadCancel'),dismiss=panel.querySelector('#workspaceDownloadDismiss');
    const controller=new AbortController(),actorId=currentUser?.id,companyId=currentUser?.company_id;
    workspaceDownloadController=controller;workspaceSelectionRefresh?.();
    panel.hidden=false;panel.classList.remove('is-error');title.textContent='Preparing ZIP download';
    meter.hidden=false;meter.removeAttribute('value');
    status.textContent='Checking access and files…';cancel.hidden=false;dismiss.hidden=true;
    cancel.onclick=()=>controller.abort();
    dismiss.onclick=()=>{panel.hidden=true;};
    try{
      const body=JSON.stringify({entries:entries.map(e=>({id:Number(e.id),type:e.entry_type,expected_name:e.display_name})),...(selfFolder?{self_folder:true}:{})});
      // Express's existing JSON body limit is 100 KiB. Keep it unchanged.
      if(new Blob([body]).size>100*1024)throw Error('Too many selected names for one request. Download a smaller selection.');
      const response=await fetch('/api/workspace/'+Number(origin)+'/download-entries',{
        method:'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,body
      });
      if(!response.ok){
        let result;try{result=await response.json();}catch{}
        throw Error(result?.message||'Download request failed (HTTP '+response.status+').');
      }
      const size=Number(response.headers.get('X-Luqtech-Archive-Length')||response.headers.get('Content-Length'));
      const max=260*1024*1024; // Server limits content to 250 MiB plus ZIP metadata.
      if(!response.headers.get('Content-Type')?.startsWith('application/zip')||!response.body||
         !Number.isSafeInteger(size)||size<22||size>max)throw Error('Invalid ZIP response.');
      const filename=decodeURIComponent(response.headers.get('X-Luqtech-Archive-Name')||'');
      if(!filename||!filename.endsWith('.zip')||/[\\/\x00-\x1f]/.test(filename))throw Error('Invalid ZIP filename.');
      title.textContent='Downloading ZIP';meter.max=size;meter.value=0;
      let received=0,lastUpdate=0;const chunks=[];
      const reader=response.body.getReader();
      try{
        while(true){
          const {value,done}=await reader.read();if(done)break;
          received+=value.byteLength;
          if(received>size)throw Error('Unexpected ZIP length.');
          chunks.push(value);
          if(Date.now()-lastUpdate>100||received===size){
            meter.value=received;status.textContent=formatWorkspaceSize(received)+' / '+formatWorkspaceSize(size);lastUpdate=Date.now();
          }
        }
      }finally{reader.releaseLock();}
      if(received!==size)throw Error('ZIP transfer was interrupted.');
      if(controller.signal.aborted||setupMode()||currentUser?.id!==actorId||currentUser?.company_id!==companyId)throw Error('Account access changed.');
      const blob=new Blob(chunks,{type:'application/zip'});
      const url=URL.createObjectURL(blob),link=document.createElement('a');
      link.href=url;link.download=filename;document.body.appendChild(link);
      try{link.click();}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
      meter.value=size;title.textContent='ZIP ready';status.textContent=filename+' — received in full and sent to your browser Downloads.';
    }catch(error){
      // A failed or cancelled fetch must never create a partial local ZIP.
      const cancelled=controller.signal.aborted;
      controller.abort();meter.hidden=true;panel.classList.toggle('is-error',!cancelled);
      title.textContent=cancelled?'Download cancelled':'Download failed';
      status.textContent=cancelled?'No ZIP was saved.':((error.message||'Unable to download ZIP. Please try again.')+' No partial ZIP was saved.');
    }finally{
      workspaceDownloadController=null;cancel.hidden=true;dismiss.hidden=false;workspaceSelectionRefresh?.();
    }
  }

  // Compact, Luqtech-themed Explorer controls. Icons are local, no external assets.
  function workspaceExplorerIcon(name){
    const paths={
      back:'M19 12H5m7-7-7 7 7 7',forward:'M5 12h14m-7-7 7 7-7 7',
      up:'M12 19V5m-7 7 7-7 7 7',refresh:'M20 11a8 8 0 1 0-2 6m2-13v7h-7',
      folder:'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9H3z',
      search:'M21 21l-5-5m2-5a7 7 0 1 1-14 0 7 7 0 0 1 14 0',
      plus:'M12 5v14M5 12h14',chevron:'m6 9 6 6 6-6',note:'M5 3h10l4 4v14H5zM14 3v5h5M8 12h8m-8 4h8',
      upload:'M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4',
      cut:'M5 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM5 13a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM7.5 9.5 20 20M7.5 14.5 20 4',copy:'M8 8h12v12H8zM16 8V4H4v12h4',paste:'M9 5H5v16h14V5h-4M9 3h6v4H9z',
      download:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
      delete:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
      sort:'M7 20V4m-4 4 4-4 4 4M15 5h6m-6 6h4m-4 6h2',
      more:'M4 12h.01M12 12h.01M20 12h.01',
      maximize:'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5',
      minimize:'M3 8h5V3m8 0v5h5M8 21v-5H3m13 5v-5h5'
    };
    return `<svg class="workspace-command-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${name==='more'?3:1.7}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${paths[name]}"/></svg>`;
  }
  function workspaceExplorerButton(id,label,icon){
    return `<button type="button" class="workspace-command-btn" id="${id}" title="${label}" aria-label="${label}" disabled>${workspaceExplorerIcon(icon)}</button>`;
  }

  function bindWorkspaceMoreMenu(page,signal){
    const button=page.querySelector('#workspaceMoreBtn'),menu=page.querySelector('#workspaceMoreMenu');
    const close=()=>{menu.hidden=true;button.setAttribute('aria-expanded','false');};
    button.addEventListener('click',()=>{
      if(!menu.hidden){close();return;}
      closeWorkspaceUploadMenu(page);
      menu.hidden=false;button.setAttribute('aria-expanded','true');
      const rect=button.getBoundingClientRect();
      menu.style.left=(Math.max(8,page.getBoundingClientRect().left,Math.min(rect.right-menu.offsetWidth,window.innerWidth-menu.offsetWidth-8))-rect.left)+'px';
      menu.style.right='auto';
    });
    menu.addEventListener('click',event=>{
      if(event.target.closest('button:not(:disabled)')){close();button.focus({preventScroll:true});}
    });
    document.addEventListener('pointerdown',event=>{
      if(!event.target.closest?.('.workspace-more-wrap'))close();
    },{signal});
    document.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&!menu.hidden){
        event.preventDefault();close();button.focus({preventScroll:true});
      }
    },{signal,capture:true});
  }

  function renderWorkspace(data) {
    if (!mainContent) return;
    const folder = data.folder || {};
    const folders = data.folders || [];
    const items = data.items || [];
    const canManage=data.can_manage===true&&!['setup','read_only'].includes(accessState.mode);
    const pathItems = getWorkspacePath(folder);
    const entries = [
      ...folders.map(child => ({ ...child, entry_type: 'folder', display_name: child.menu_name || '' })),
      ...(data.flowcharts||[]).filter(isFlowchartMenu).map(child=>({...child,entry_type:'flowchart',display_name:child.menu_name||''})),
      ...(data.documents||[]).filter(isDocumentMenu).map(child=>({...child,entry_type:'document',display_name:child.menu_name||''})),
      ...items.map(item => ({ ...item, entry_type: item.item_type === 'note' ? 'note' : 'file', display_name: item.item_name || '' }))
    ];

    mainContent.innerHTML = `
      <section class="workspace-page">
        <header class="workspace-explorer-header" aria-label="Workspace navigation and commands">
          <div class="workspace-navigation-row">
            <div class="workspace-navigation-buttons" role="group" aria-label="Folder navigation">
              ${workspaceExplorerButton('workspaceBack','Back','back')}
              ${workspaceExplorerButton('workspaceForward','Forward','forward')}
              ${workspaceExplorerButton('workspaceUp','Up to parent folder','up')}
              ${workspaceExplorerButton('workspaceRefresh','Refresh folder','refresh')}
            </div>
            <nav class="workspace-breadcrumb" aria-label="Current folder path">
              <span class="workspace-address-root">${workspaceExplorerIcon('folder')}<span>Workspace</span></span>
              ${pathItems.map((item, index) => `
                <span class="workspace-breadcrumb-separator" aria-hidden="true">›</span>
                <button type="button" class="workspace-crumb" title="${escapeWorkspaceHtml(item.menu_name)}" data-crumb-id="${Number(item.id)}" ${index === pathItems.length - 1 ? 'aria-current="page"' : ''}>${escapeWorkspaceHtml(item.menu_name)}</button>
              `).join('')}
            </nav>
            <label class="workspace-search-wrap">
              ${workspaceExplorerIcon('search')}
              <input type="search" id="workspaceSearch" aria-label="Search current folder" placeholder="Search ${escapeWorkspaceHtml(folder.menu_name || 'folder')}" autocomplete="off">
            </label>
          </div>
          <div class="workspace-browser-toolbar" role="group" aria-label="Workspace commands">
            <div class="workspace-toolbar" ${canManage?'':'hidden'}>
              <div class="workspace-upload-wrap workspace-command-menu-wrap">
                <button type="button" class="workspace-command-btn workspace-new-command" id="workspaceUploadBtn" aria-expanded="false" aria-controls="workspaceUploadMenu" ${(workspaceUploadBusy||workspaceDeleteBusy||workspacePasteBusy)?'disabled':''}>${workspaceExplorerIcon('plus')} <span>New</span> ${workspaceExplorerIcon('chevron')}</button>
                <div class="workspace-upload-menu workspace-command-menu" id="workspaceUploadMenu" hidden>
                  <button type="button" id="workspaceNewFolderBtn">${workspaceExplorerIcon('folder')} New Folder</button>
                  <button type="button" id="workspaceNewDocumentBtn">${workspaceExplorerIcon('note')} New Document</button>
                  <button type="button" id="workspaceUploadChoiceBtn" aria-expanded="false" aria-controls="workspaceUploadChoices">${workspaceExplorerIcon('upload')} Upload<span class="workspace-menu-arrow" aria-hidden="true">›</span></button>
                  <div class="workspace-command-menu workspace-upload-flyout" id="workspaceUploadChoices" role="group" aria-label="Upload" hidden>
                    <button type="button" data-upload-choice="files">${workspaceExplorerIcon('note')} Files</button>
                    <button type="button" data-upload-choice="folder">${workspaceExplorerIcon('folder')} Folder</button>
                  </div>
                  <button type="button" id="workspaceNewNoteBtn">${workspaceExplorerIcon('note')} New Note</button>
                </div>
              </div>
              <input type="file" id="workspaceFileInput" hidden multiple ${(workspaceUploadBusy||workspaceDeleteBusy||workspacePasteBusy)?'disabled':''} accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.png,.jpg,.jpeg,.webp">
              <input type="file" id="workspaceFolderInput" hidden multiple webkitdirectory ${(workspaceUploadBusy||workspaceDeleteBusy||workspacePasteBusy)?'disabled':''}>
            </div>
            <div class="workspace-selection-controls" role="group" aria-label="Item actions">
              ${workspaceExplorerButton('workspaceCutSelected','Cut selected (Ctrl+X)','cut')}
              ${workspaceExplorerButton('workspaceCopySelected','Copy selected','copy')}
              ${workspaceExplorerButton('workspacePaste','Paste','paste')}
              ${workspaceExplorerButton('workspaceDownloadSelected','Download selected','download')}
              ${workspaceExplorerButton('workspaceDeleteSelected','Delete selected','delete')}
            </div>
            <label class="workspace-sort-wrap">
              ${workspaceExplorerIcon('sort')} <span>Sort</span>
              <select id="workspaceSort" aria-label="Sort workspace contents">
                <option value="name-asc">Name (A–Z)</option>
                <option value="name-desc">Name (Z–A)</option>
                <option value="type">Type</option>
                <option value="modified">Newest</option>
                <option value="size">Size</option>
              </select>
            </label>
            <div class="workspace-command-menu-wrap workspace-more-wrap">
              <button type="button" class="workspace-command-btn" id="workspaceMoreBtn" title="More options" aria-label="More options" aria-expanded="false" aria-controls="workspaceMoreMenu">${workspaceExplorerIcon('more')}</button>
              <div class="workspace-command-menu" id="workspaceMoreMenu" hidden>
                <button type="button" id="workspaceSelectAll">Select all</button>
                <button type="button" id="workspaceClearSelected">Clear selection</button>
              </div>
            </div>
            <div class="workspace-parent-drop workspace-parent-drop-top" id="workspaceParentDropTop" aria-hidden="true">
              ${workspaceExplorerIcon('upload')}
              <span class="workspace-parent-drop-copy"><strong>Drop into current folder</strong><small>${escapeWorkspaceHtml(folder.menu_name || 'Folder')}</small></span>
            </div>
          </div>
        </header>

        <div class="workspace-section workspace-unified-section" id="workspaceDropZone">
          <div class="workspace-list-scroll" role="region" aria-label="Workspace files and folders" tabindex="0">
            <div class="workspace-entry-list" id="workspaceEntryList"></div>
            <div class="workspace-parent-drop workspace-parent-drop-side" id="workspaceParentDropSide" aria-hidden="true">
              ${workspaceExplorerIcon('upload')}
            </div>
          </div>
          <div class="workspace-drop-overlay" id="workspaceDropOverlay" aria-hidden="true" hidden></div>
        </div>
        <div class="workspace-status" id="workspaceStatus" role="status"></div>
        <footer class="workspace-explorer-status">
          <span class="workspace-entry-count" id="workspaceEntryCount" role="status">${entries.length} items</span>
          <span id="workspaceSelectedCount" role="status" hidden></span>
          <span id="workspaceCutCount" role="status" hidden></span>
          <span class="workspace-drop-message" id="workspaceDropMessage" aria-hidden="true" hidden>↑ Drop files &amp; folders here</span>
        </footer>
      </section>`;

    const page = mainContent.querySelector('.workspace-page');
    const renderedFolderId = Number(folder.id);
    const address=page.querySelector('.workspace-breadcrumb');
    address.scrollLeft=address.scrollWidth; // Keep the current folder visible for long paths.
    const list = document.getElementById('workspaceEntryList');
    const search = document.getElementById('workspaceSearch');
    const sort = document.getElementById('workspaceSort');
    const quickFolder = createWorkspaceQuickFolderEditor({page,folder,entries,list,search,canManage,redraw:drawEntries});

    const current=()=>page.isConnected&&renderedFolderId===activeWorkspaceFolderId&&!setupMode();
    const chartMenu=entry=>customMenus.find(m=>isNativeMenu(m)&&nativeType(m)===entry.entry_type&&Number(m.id)===Number(entry.id)&&Number(m.parent_id)===renderedFolderId);
    const canSelect=entry=>current()&&canWriteWorkspace()&&Boolean(nativeEntry(entry)?chartMenu(entry)?.can_manage_content===true:entry.entry_type==='folder'
      ?customMenus.find(m=>Number(m.id)===Number(entry.id)&&m.menu_type==='folder'&&Number(m.parent_id)===renderedFolderId&&m.can_manage_content===true)
      :canManage&&workspaceWritableUploadFolder(renderedFolderId));
    const canRead=entry=>current()&&Boolean(nativeEntry(entry)?chartMenu(entry):entry.entry_type==='folder'
      ?customMenus.find(m=>Number(m.id)===Number(entry.id)&&Number(m.parent_id)===renderedFolderId&&m.menu_type==='folder')
      :customMenus.find(m=>Number(m.id)===renderedFolderId&&m.menu_type==='folder'));
    const selection=createWorkspaceSelection(canSelect,canRead);
    const entriesByKey=new Map(entries.map(entry=>[workspaceEntryKey(entry),entry]));
    const canDragEntry=entry=>Boolean(entry&&canSelect(entry)&&
      (!moveMenuType(entry.entry_type)||workspaceMoveMenu(entry.id)?.can_manage===true));
    function dragPayload(entry){
      if(!current()||workspaceMoveBusy()||!canDragEntry(entry))return null;
      const chosen=selection.has(workspaceEntryKey(entry))?selection.visualEntries():[entry];
      if(!chosen.length||!chosen.every(canDragEntry)){
        reportWorkspaceMove('Move permission required for every selected item.',true);return null;
      }
      const members=chosen.map(e=>({type:e.entry_type,id:Number(e.id),expected_parent_id:renderedFolderId}));
      return members.length===1?members[0]:{type:'selection',entries:members};
    }
    const selectAll=page.querySelector('#workspaceSelectAll'),selectedCount=page.querySelector('#workspaceSelectedCount');
    const downloadSelected=page.querySelector('#workspaceDownloadSelected');
    const cutSelected=page.querySelector('#workspaceCutSelected');
    const cutCount=page.querySelector('#workspaceCutCount');
    const copySelected=page.querySelector('#workspaceCopySelected'),deleteSelected=page.querySelector('#workspaceDeleteSelected'),clearSelected=page.querySelector('#workspaceClearSelected');
    const pasteSelected=page.querySelector('#workspacePaste');
    const navBack=page.querySelector('#workspaceBack'),navForward=page.querySelector('#workspaceForward');
    const navUp=page.querySelector('#workspaceUp'),navRefresh=page.querySelector('#workspaceRefresh');
    const newButton=page.querySelector('#workspaceUploadBtn');
    const toolbar=page.querySelector('.workspace-toolbar');
    const parentId=Number(folder.parent_id);
    const writeBusy=workspaceMoveBusy;
    const canCreate=()=>current()&&canManage&&Boolean(workspaceWritableUploadFolder(renderedFolderId))&&!writeBusy();
    function syncSelection(){
      const selected=selection.entries(),visual=selection.visualEntries(),count=selected.length,eligible=selection.eligibleCount();
      const keys=new Set(visual.map(workspaceEntryKey));
      page.classList.toggle('has-workspace-selection',visual.length>0);
      list.querySelectorAll('[data-workspace-entry-key]').forEach(row=>{
        const entry=entriesByKey.get(row.dataset.workspaceEntryKey);
        const checked=keys.has(row.dataset.workspaceEntryKey);
        row.classList.toggle('is-workspace-selected',checked);
        row.classList.toggle('is-workspace-cut',Boolean(entry&&isWorkspaceCut(entry.entry_type,entry.id,renderedFolderId)));
        const input=row.querySelector('.workspace-entry-select');
        if(input){input.checked=checked;input.disabled=!entry||!canRead(entry)||workspaceDeleteBusy; }
        syncWorkspaceQuickDownload(row,entry,canRead,Boolean(workspaceDownloadController),workspaceDeleteBusy);
        row.draggable=canDragEntry(entry)&&!workspaceMoveBusy()&&row.dataset.dragReady==='true'&&!row.querySelector('.workspace-inline-rename');
      });
      selectAll.disabled=!eligible||workspaceDeleteBusy;
      selectedCount.hidden=!visual.length;selectedCount.textContent=visual.length+' selected'+(count?'':' (view)');
      downloadSelected.disabled=!visual.length||workspaceDeleteBusy||(Boolean(workspaceDownloadController)&&!(visual.length===1&&visual[0].entry_type==='file'))||!current();
      deleteSelected.disabled=!count||writeBusy();
      copySelected.disabled=!count||writeBusy();
      cutSelected.disabled=!visual.length||writeBusy()||!visual.every(canDragEntry);
      const cutClip=currentCutClipboard();
      cutCount.hidden=!cutClip;cutCount.textContent=cutClip?cutClip.entries.length+' cut · Ctrl+V to move · Esc to cancel':'';
      pasteSelected.disabled=!current()||!canPasteWorkspaceFolder(folder);
      clearSelected.disabled=!visual.length||workspaceDeleteBusy;
      toolbar.hidden=!canManage||!current()||!canWriteWorkspace()||!workspaceWritableUploadFolder(renderedFolderId);
      newButton.disabled=!canCreate();
      if(newButton.disabled)closeWorkspaceUploadMenu(page);
      navBack.disabled=!current()||!workspaceHistoryDestination(-1);
      navForward.disabled=!current()||!workspaceHistoryDestination(1);
      navUp.disabled=!current()||!visibleFolder(parentId);
      navRefresh.disabled=!current()||writeBusy();
    }
    const remove=targets=>deleteWorkspaceEntries(page,renderedFolderId,targets,canSelect,()=>{
      selection.clear();if(current())syncSelection();
    });
    const entryFor=target=>{
      const row=target.closest?.('[data-workspace-entry-key]');
      return row&&list.contains(row)?entriesByKey.get(row.dataset.workspaceEntryKey):null;
    };
    const selectToggle=()=>{selection.all();syncSelection();};
    selectAll.addEventListener('click',selectToggle);
    clearSelected.addEventListener('click',()=>{selection.clear();syncSelection();});
    deleteSelected.addEventListener('click',()=>void remove(selection.entries()));
    const copy=targets=>{if(!workspaceMoveBusy())copyWorkspaceEntries(folder,targets,canSelect);refreshCutClipboardUI();};
    const cut=targets=>cutWorkspaceEntries(folder,targets,canDragEntry);
    cutSelected.addEventListener('click',()=>cut(selection.visualEntries()));
    copySelected.addEventListener('click',()=>copy(selection.entries()));
    pasteSelected.addEventListener('click',()=>{if(current())void pasteWorkspaceFolder(page,folder);});
    const download=targets=>{
      if(current()&&targets.length&&targets.every(canRead))void downloadWorkspaceEntries(renderedFolderId,targets);
    };
    downloadSelected.addEventListener('click',()=>download(selection.visualEntries()));
    bindWorkspaceEntryInteractions({page,list,selection,entryFor,current,
      isBusy:()=>workspaceDeleteBusy,syncSelection,openEntry:openWorkspaceEntry,
      quickDownload:entry=>{
        if(canWorkspaceQuickDownload(entry,canRead)&&!workspaceDeleteBusy&&
           (entry.entry_type==='file'||!workspaceDownloadController))download([entry]);
      }});

    // Right-click on an already selected row retains the entire selection.
    mainContent.oncontextmenu=event=>{
      if(!current())return;
      if(workspaceContextMenu?.contains(event.target)){event.preventDefault();return;}
      closeWorkspaceUploadMenu(page);
      if(event.target.closest?.('input:not(.workspace-entry-select),textarea,[contenteditable]'))return;
      const entry=entryFor(event.target);
      if(entry){
        const key=workspaceEntryKey(entry),selected=selection.visualEntries();
        if(selection.has(key)&&selected.length>1){
          const writable=selection.entries().length===selected.length&&!workspaceDeleteBusy&&!workspaceUploadBusy&&!workspacePasteBusy;
          showWorkspaceEntryMenu(event,page,renderedFolderId,[
            ['download','↓','Download '+selected.length+' selected',!workspaceDownloadController],
            ['cut','✂','Cut '+selected.length+' selected',!writeBusy()&&selected.every(canDragEntry)],
            ['copy','▣','Copy '+selected.length+' selected',writable],
            ['delete','×','Delete '+selected.length+' selected',writable],
            ['clear','↶','Clear selection',true]
          ],{download:()=>download(selected),cut:()=>cut(selected),copy:()=>copy(selected),delete:()=>void remove(selected),clear:()=>{selection.clear();syncSelection();}});
          return;
        }
        if(!selection.has(key)){selection.choose(key,{replace:true});syncSelection();}
        if(entry.entry_type==='folder'){
          const child=customMenus.find(m=>Number(m.id)===Number(entry.id));
          if(child){
            const row=event.target.closest('[data-workspace-entry-key]');
            showWorkspaceFolderContextMenu(event,page,renderedFolderId,child,{
              writable:()=>!writeBusy()&&canSelect(entry),
              open:()=>openWorkspaceRoute(child.id),
              download:workspaceDownloadController?null:()=>download([entry]),
              rename:()=>startWorkspaceFolderRename(page,row,child,renderedFolderId),
              cutAllowed:()=>!writeBusy()&&canDragEntry(entry),
              cut:()=>cut([entry]),
              copy:()=>copy([entry]),
              pasteAllowed:()=>current()&&canPasteWorkspaceFolder(child),
              paste:()=>void pasteWorkspaceFolder(page,child,{direct:true}),
              delete:()=>void remove([entry])
            });
          }else event.preventDefault();
          return;
        }
        if(nativeEntry(entry)){
          const menu=chartMenu(entry),row=event.target.closest('[data-workspace-entry-key]');
          const writable=canSelect(entry)&&!writeBusy();
          showWorkspaceEntryMenu(event,page,renderedFolderId,[
            ['open','↗','Open',true],['edit','✎','Edit',writable],
            ['download','↓','Download',!workspaceDownloadController],
            ['rename','✎','Rename',writable],['cut','✂','Cut',!writeBusy()&&canDragEntry(entry)],['copy','▣','Copy',writable],
            ['delete','×','Delete',writable],['properties','ⓘ','Properties',writable&&menu?.can_manage===true]
          ],{open:()=>openWorkspaceEntry(entry),edit:()=>openWorkspaceEntry(entry),
            download:()=>download([entry]),rename:()=>menu&&startWorkspaceFolderRename(page,row,menu,renderedFolderId),
            cut:()=>cut([entry]),copy:()=>copy([entry]),delete:()=>void remove([entry]),properties:()=>menu&&showCustomModal(menu)});
          return;
        }
        const writable=canSelect(entry)&&!workspaceDeleteBusy&&!workspaceUploadBusy&&!workspacePasteBusy;
        const choices=[['open','↗','Open',true]];
        if(entry.entry_type==='note'&&writable)choices.push(['edit','✎','Edit note',true]);
        choices.push(['download','↓','Download',entry.entry_type==='file'||!workspaceDownloadController]);
        choices.push(['rename','✎','Rename',writable],['cut','✂','Cut',!writeBusy()&&canDragEntry(entry)],['copy','▣','Copy',writable],['delete','×','Delete',writable],['properties','ⓘ','Properties',true]);
        showWorkspaceEntryMenu(event,page,renderedFolderId,choices,{
          open:()=>openWorkspaceEntry(entry),edit:()=>openWorkspaceEntry(entry),
          download:()=>download([entry]),
          rename:()=>showWorkspaceItemProperties(page,folder,entry,canSelect,true),
          cut:()=>cut([entry]),copy:()=>copy([entry]),
          delete:()=>void remove([entry]),properties:()=>showWorkspaceItemProperties(page,folder,entry,canSelect)
        });
        return;
      }
      if(!event.target.closest?.('.workspace-explorer-header,.workspace-toolbar,.workspace-browser-toolbar,button,a,input,select,textarea,label')){
        selection.clear();syncSelection();
      }
      showWorkspaceContextMenu(event,page,renderedFolderId,canManage,quickFolder.start,
        canPasteWorkspaceFolder(folder)?()=>pasteWorkspaceFolder(page,folder):null);
    };

    function handleSelectionKeys(event){
      if(!current()||event.defaultPrevented||event.isComposing||workspaceDeleteBusy)return;
      if(event.target.closest?.('input:not(.workspace-entry-select),textarea,select,[contenteditable]'))return;
      if(event.target!==document.body&&event.target!==document.documentElement&&!page.contains(event.target))return;
      if([...document.querySelectorAll('[aria-modal="true"]')].some(el=>el.getClientRects().length))return;
      if(workspaceContextMenu||window.getSelection()?.toString())return;
      if(event.key==='Escape'&&cancelWorkspaceCut()){event.preventDefault();return;}
      if((event.ctrlKey||event.metaKey)&&!event.altKey&&event.key.toLowerCase()==='x'){
        const visual=selection.visualEntries(),focused=entryFor(event.target);
        const targets=visual.length?visual:focused?[focused]:[];
        if(targets.length&&targets.every(canDragEntry)&&!writeBusy()){event.preventDefault();if(!event.repeat)cut(targets);}return;
      }
      if((event.ctrlKey||event.metaKey)&&!event.altKey&&event.key.toLowerCase()==='c'){
        const picked=selection.entries(),focused=entryFor(event.target);
        const targets=selection.visualEntries().length?picked:focused&&canSelect(focused)?[focused]:[];
        if(targets.length&&!workspacePasteBusy&&!workspaceUploadBusy){event.preventDefault();if(!event.repeat)copy(targets);}return;
      }
      if((event.ctrlKey||event.metaKey)&&!event.altKey&&event.key.toLowerCase()==='v'&&canPasteWorkspaceFolder(folder)){
        event.preventDefault();if(!event.repeat)void pasteWorkspaceFolder(page,folder);return;
      }
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='a'&&selection.eligibleCount()){
        event.preventDefault();selection.all();syncSelection();
      }else if(event.key==='Delete'&&selection.entries().length){
        event.preventDefault();if(!event.repeat)void remove(selection.entries());
      }else if(event.key==='Escape'&&selection.visualEntries().length){
        event.preventDefault();selection.clear();syncSelection();
      }
    }

    function drawEntries() {
      const query = (search?.value || '').trim().toLocaleLowerCase();
      const sortMode = sort?.value || 'name-asc';
      const visible = entries.filter(entry => entry.display_name.toLocaleLowerCase().includes(query));
      visible.sort((a, b) => {
        if (sortMode === 'name-desc') return b.display_name.localeCompare(a.display_name, 'ms');
        if (sortMode === 'type') {
          const typeOrder = { folder: 0, file: 1, note: 2, flowchart: 3, document: 4 };
          return typeOrder[a.entry_type] - typeOrder[b.entry_type] || a.display_name.localeCompare(b.display_name, 'ms');
        }
        if (sortMode === 'modified') {
          const dateA = new Date(a.updated_at || a.created_at || 0).getTime() || 0;
          const dateB = new Date(b.updated_at || b.created_at || 0).getTime() || 0;
          return dateB - dateA || a.display_name.localeCompare(b.display_name, 'ms');
        }
        if (sortMode === 'size') return (Number(b.file_size) || 0) - (Number(a.file_size) || 0) || a.display_name.localeCompare(b.display_name, 'ms');
        return a.display_name.localeCompare(b.display_name, 'ms');
      });

      closeWorkspaceContextMenu();
      entriesByKey.clear();
      for(const entry of entries)entriesByKey.set(workspaceEntryKey(entry),entry);
      selection.setVisible(visible);
      const count = document.getElementById('workspaceEntryCount');
      if (count) count.textContent = query ? `${visible.length} of ${entries.length} items` : `${entries.length} ${entries.length===1?'item':'items'}`;
      if (!list) return;
      if (!visible.length) {
        list.innerHTML = entries.length
          ? '<div class="workspace-empty workspace-filter-empty"><div class="workspace-empty-icon">⌕</div><strong>Tiada hasil carian</strong><p>Cuba kata kunci yang lain.</p></div>'
          : `<div class="workspace-empty"><div class="workspace-empty-icon">📂</div><strong>Folder ini masih kosong</strong><p>${canManage?'Upload atau drag &amp; drop fail dan folder di sini.':'Tiada fail atau folder untuk dipaparkan.'}</p></div>`;
        quickFolder.restore();syncSelection();
        return;
      }

      list.innerHTML = visible.map(entry => {
        const entryKey=workspaceEntryKey(entry);
        const checkbox=`<input type="checkbox" class="workspace-entry-select" aria-label="Select ${escapeWorkspaceHtml(entry.display_name)}" ${canRead(entry)?'':'disabled'}>`;
        if (entry.entry_type === 'folder') {
          return `
            <div class="workspace-entry-row workspace-folder-entry" data-workspace-folder-row="${Number(entry.id)}" data-workspace-entry-key="${entryKey}">
              ${checkbox}
              <span class="workspace-entry-icon is-folder">📁</span>
              <button type="button" class="workspace-entry-open" data-open-folder="${Number(entry.id)}">
                <strong>${escapeWorkspaceHtml(entry.display_name)}</strong>
                <small>Folder</small>
              </button>
              <span class="workspace-entry-meta">Folder</span>
              ${workspaceQuickDownloadMarkup(entry)}
              <span class="workspace-entry-chevron">›</span>
            </div>`;
        }
        if(nativeEntry(entry)){
          return `<div class="workspace-entry-row workspace-flowchart-entry" data-workspace-flowchart-row="${Number(entry.id)}" data-workspace-entry-key="${entryKey}">
            ${checkbox}
            <span class="workspace-entry-icon is-flowchart" aria-hidden="true">${entry.entry_type==='document'?'📄':'⌘'}</span>
            <button type="button" class="workspace-entry-open" data-open-flowchart="${Number(entry.id)}"><strong>${escapeWorkspaceHtml(entry.display_name)}</strong><small>${entry.entry_type==='document'?'Document':'Flowchart'}</small></button>
            <span class="workspace-entry-meta">${entry.entry_type==='document'?'Document':'Flowchart'}</span>
            ${workspaceQuickDownloadMarkup(entry)}
            <span class="workspace-entry-chevron">›</span></div>`;
        }
        const isNote = entry.entry_type === 'note';
        const detail = isNote ? 'Nota' : `${escapeWorkspaceHtml(entry.mime_type==='application/vnd.luqtech.form+json'?'Luqtech Fillable Form':entry.mime_type || 'Fail')} · ${formatWorkspaceSize(entry.file_size)}`;
        return `
          <div class="workspace-entry-row" data-workspace-item-row="${Number(entry.id)}" data-workspace-entry-key="${entryKey}">
            ${checkbox}
            <span class="workspace-entry-icon ${isNote ? 'is-note' : isWorkspaceImage(entry.mime_type) ? 'is-image' : 'is-file'}">${isNote ? '📝' : (entry.mime_type==='application/vnd.luqtech.form+json'?'📋':entry.mime_type === 'application/pdf' ? '📕' : isWorkspaceImage(entry.mime_type) ? '🖼️' : '📄')}</span>
            <button type="button" class="workspace-entry-open" data-item-id="${Number(entry.id)}" data-item-type="${isNote ? 'note' : 'file'}" data-mime-type="${escapeWorkspaceHtml(entry.mime_type || '')}" data-item-name="${escapeWorkspaceHtml(entry.display_name)}">
              <strong>${escapeWorkspaceHtml(entry.display_name)}</strong>
              <small>${detail}</small>
            </button>
            <span class="workspace-entry-meta">${isNote ? 'Nota' : formatWorkspaceSize(entry.file_size)}</span>
            ${workspaceQuickDownloadMarkup(entry)}
            <span class="workspace-entry-chevron" aria-hidden="true"></span>
          </div>`;
      }).join('');

      list.querySelectorAll('[data-workspace-entry-key]').forEach(row=>{
        const entry=entriesByKey.get(row.dataset.workspaceEntryKey);
        if(!entry)return;
        const payload={type:entry.entry_type,id:Number(entry.id),expected_parent_id:renderedFolderId};
        attachWorkspaceDraggable(row,payload,()=>dragPayload(entry));
        if(entry.entry_type==='folder')attachWorkspaceDropTarget(row,Number(entry.id));
      });
      quickFolder.restore();syncSelection();
    }

    mainContent.querySelectorAll('[data-crumb-id]').forEach(button =>
      button.addEventListener('click', () => openWorkspaceRoute(button.dataset.crumbId)));
    page.querySelectorAll('[data-crumb-id]').forEach(button=>{
      attachWorkspaceDropTarget(button,Number(button.dataset.crumbId));
    });
    attachWorkspaceDropTarget(page.querySelector('.workspace-address-root'),null);
    page.querySelector('.workspace-address-root')?.addEventListener('contextmenu',showWorkspaceRootPasteMenu);
    const folderDrop=page.querySelector('.workspace-list-scroll');
    const internalBlank=event=>current()&&!event.target.closest('.workspace-entry-row')&&
      Array.from(event.dataTransfer?.types||[]).includes('application/x-luqtech-workspace-item');
    folderDrop.addEventListener('dragover',event=>{
      if(!internalBlank(event)||workspaceMoveBusy()||!activeWorkspaceDrag)return;
      try{if(!validateWorkspaceMove(activeWorkspaceDrag,renderedFolderId).length)return;}catch{return;}
      event.preventDefault();event.dataTransfer.dropEffect='move';folderDrop.classList.add('is-flowchart-drop-target');
    });
    folderDrop.addEventListener('dragleave',event=>{if(!folderDrop.contains(event.relatedTarget))folderDrop.classList.remove('is-flowchart-drop-target');});
    folderDrop.addEventListener('drop',event=>{
      folderDrop.classList.remove('is-flowchart-drop-target');if(!internalBlank(event))return;
      const payload=readWorkspaceDrag(event);
      if(payload){event.preventDefault();event.stopPropagation();void performWorkspaceMove(payload,renderedFolderId);}
    });

    navBack.addEventListener('click',()=>{if(current()&&workspaceHistoryDestination(-1))history.back();});
    navForward.addEventListener('click',()=>{if(current()&&workspaceHistoryDestination(1))history.forward();});
    navUp.addEventListener('click',()=>{if(current()&&visibleFolder(parentId))openWorkspaceRoute(parentId);});
    navRefresh.addEventListener('click',()=>{if(current()&&!writeBusy())void renderRoute();});
    document.getElementById('workspaceNewFolderBtn')?.addEventListener('click', () => {
      if(!canCreate())return;
      closeWorkspaceUploadMenu(page);
      showCustomModal(null,null,'general',folder);
    });
    document.getElementById('workspaceNewDocumentBtn')?.addEventListener('click',()=>{if(!canCreate())return;closeWorkspaceUploadMenu(page);showCustomModal(null,null,'general',folder,'document');});
    bindWorkspaceUploadMenu(page,renderedFolderId,canManage);
    if(workspaceDropBinding){
      workspaceSelectionRefresh=syncSelection;
      const signal=workspaceDropBinding.signal;
      bindWorkspaceMoreMenu(page,signal);
      document.addEventListener('keydown',handleSelectionKeys,{signal});
      // Clicking the content panel's padding still clears the selection.
      mainContent.addEventListener('click',event=>{
        if(event.target===mainContent&&event.button===0&&!event.defaultPrevented&&current()&&!workspaceDeleteBusy){
          selection.clear();syncSelection();
        }
      },{signal});
      signal.addEventListener('abort',()=>{if(workspaceSelectionRefresh===syncSelection)workspaceSelectionRefresh=null;},{once:true});
    }
    document.getElementById('workspaceNewNoteBtn')?.addEventListener('click',()=>{if(canCreate()){closeWorkspaceUploadMenu(page);createWorkspaceNote(page,renderedFolderId,canCreate);}});
    search?.addEventListener('input', drawEntries);
    sort?.addEventListener('change', drawEntries);
    drawEntries();
  }

  function openWorkspaceImage(itemId,itemName){
    const id=Number(itemId);
    const page=mainContent?.querySelector('.workspace-page');
    if(!page||!Number.isSafeInteger(id)||id<=0||setupMode()||
       mainContent.querySelector('.workspace-image-viewer[open]'))return;
    const gallery=workspaceImageGallery(page);
    let index=gallery.findIndex(entry=>entry.id===id);
    if(index<0)return;
    closeWorkspaceContextMenu();
    const dialog=document.createElement('dialog');
    dialog.className='workspace-image-viewer';
    dialog.setAttribute('aria-modal','true');
    dialog.setAttribute('aria-labelledby','workspaceImageTitle');
    dialog.innerHTML=`
      <header class="workspace-image-toolbar">
        <h2 id="workspaceImageTitle" title="${escapeWorkspaceHtml(itemName)}">🖼️ ${escapeWorkspaceHtml(itemName)}</h2>
        <div class="workspace-image-actions">
          <button type="button" class="workspace-btn workspace-btn-secondary" id="workspaceImageZoom" aria-pressed="false" disabled>Actual size</button>
          <a class="workspace-btn workspace-btn-secondary" id="workspaceImageDownload" href="/api/workspace/download/${id}">↓ Download</a>
          <button type="button" class="workspace-btn workspace-btn-secondary" id="workspaceImageClose" autofocus>× Close</button>
        </div>
      </header>
      <div class="workspace-image-stage" role="region" aria-label="Image preview" tabindex="0">
        <p class="workspace-image-status" role="status">Loading image…</p>
      </div>
      <footer class="workspace-image-navigation" aria-label="Image navigation">
        <button type="button" class="workspace-btn workspace-btn-secondary" id="workspaceImagePrevious" title="Previous image (Left arrow)">‹ Previous</button>
        <span class="workspace-image-position" id="workspaceImagePosition" role="status" aria-live="polite"></span>
        <button type="button" class="workspace-btn workspace-btn-secondary" id="workspaceImageNext" title="Next image (Right arrow)">Next ›</button>
      </footer>`;
    const stage=dialog.querySelector('.workspace-image-stage'),title=dialog.querySelector('#workspaceImageTitle');
    const status=dialog.querySelector('.workspace-image-status'),zoom=dialog.querySelector('#workspaceImageZoom');
    const previous=dialog.querySelector('#workspaceImagePrevious'),next=dialog.querySelector('#workspaceImageNext');
    const position=dialog.querySelector('#workspaceImagePosition'),download=dialog.querySelector('#workspaceImageDownload');
    const closeButton=dialog.querySelector('#workspaceImageClose');
    const signal=workspaceDropBinding?.signal||routeLifetime.signal;
    let image=null;
    const close=()=>{if(dialog.open)dialog.close();};
    const releaseImage=()=>{
      const old=image;image=null;
      if(old){old.removeAttribute('src');old.remove();}
    };
    const cleanup=()=>{
      signal.removeEventListener('abort',close);
      releaseImage();
      dialog.remove();
    };
    dialog.addEventListener('close',cleanup,{once:true});
    dialog.addEventListener('contextmenu',event=>event.stopPropagation());
    closeButton.addEventListener('click',close);

    function showImage(){
      const entry=gallery[index];
      if(!dialog.open||signal.aborted||!entry)return;
      releaseImage();
      title.textContent='🖼️ '+entry.name;title.title=entry.name;
      download.href='/api/workspace/download/'+entry.id;
      position.textContent=(index+1)+' / '+gallery.length;
      const focused=document.activeElement;
      previous.disabled=index===0;next.disabled=index===gallery.length-1;
      if(focused===previous&&previous.disabled)(next.disabled?closeButton:next).focus();
      if(focused===next&&next.disabled)(previous.disabled?closeButton:previous).focus();
      stage.classList.remove('is-actual-size');
      stage.scrollTop=0;stage.scrollLeft=0;
      zoom.disabled=true;zoom.setAttribute('aria-pressed','false');zoom.textContent='Actual size';
      if(focused===zoom)stage.focus({preventScroll:true});
      status.textContent='Loading image…';status.hidden=false;

      // A separate element per request prevents a late load/error from an older
      // image from changing the currently displayed picture or loading status.
      const candidate=document.createElement('img');
      candidate.alt=entry.name;candidate.draggable=false;candidate.hidden=true;
      image=candidate;stage.appendChild(candidate);
      const current=()=>dialog.open&&!signal.aborted&&image===candidate;
      candidate.addEventListener('load',()=>{
        if(!current())return;
        status.hidden=true;candidate.hidden=false;zoom.disabled=false;
      });
      candidate.addEventListener('error',()=>{
        if(!current())return;
        candidate.hidden=true;zoom.disabled=true;status.hidden=false;
        status.textContent='Image preview unavailable. The file may be missing, damaged, or no longer accessible.';
      });
      // An authenticated image request, not a download or public storage URL.
      candidate.src='/api/workspace/preview/'+entry.id;
    }
    function step(delta){
      const target=index+delta;
      if(!dialog.open||signal.aborted||target<0||target>=gallery.length)return;
      index=target;showImage();
    }
    previous.addEventListener('click',()=>step(-1));
    next.addEventListener('click',()=>step(1));
    dialog.addEventListener('keydown',event=>{
      if(event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||
         !['ArrowLeft','ArrowRight'].includes(event.key))return;
      event.preventDefault();event.stopPropagation();
      step(event.key==='ArrowLeft'?-1:1);
    });
    zoom.addEventListener('click',()=>{
      const actual=stage.classList.toggle('is-actual-size');
      zoom.setAttribute('aria-pressed',String(actual));
      zoom.textContent=actual?'Fit to window':'Actual size';
      stage.scrollTop=0;stage.scrollLeft=0;
    });
    mainContent.appendChild(dialog);
    dialog.showModal();
    signal.addEventListener('abort',close,{once:true});
    showImage();
  }

  async function openWorkspacePdf(itemId, itemName) {
    const folderId = Number(activeWorkspaceFolderId);
    const id = Number(itemId);
    if (!mainContent || !Number.isSafeInteger(id) || id<=0 || !visibleFolder(folderId)) return;
    closeWorkspaceContextMenu();
    workspaceDropBinding?.abort();
    workspacePdfBinding?.abort();
    const folder = customMenus.find(m=>Number(m.id)===folderId);
    const pathItems = getWorkspacePath(folder);
    const canManage=()=>visibleFolder(folderId)&&canWriteWorkspace()&&customMenus.some(m=>Number(m.id)===folderId&&m.can_manage_content);

    mainContent.innerHTML = `
      <section class="workspace-pdf-viewer" aria-label="PDF preview">
        <header class="workspace-pdf-header" aria-label="PDF navigation and commands">
          <div class="workspace-navigation-row">
            <button type="button" class="workspace-command-btn" id="pdfBackBtn" title="Back to folder" aria-label="Back to folder">${workspaceExplorerIcon('back')}</button>
            <nav class="workspace-breadcrumb" aria-label="Current folder path">
              <span class="workspace-address-root">${workspaceExplorerIcon('folder')}<span>Workspace</span></span>
              ${pathItems.map(item=>`
                <span class="workspace-breadcrumb-separator" aria-hidden="true">›</span>
                <button type="button" class="workspace-crumb" data-pdf-crumb-id="${Number(item.id)}" title="${escapeWorkspaceHtml(item.menu_name)}">${escapeWorkspaceHtml(item.menu_name)}</button>
              `).join('')}
            </nav>
          </div>
          <div class="workspace-pdf-toolbar">
            <div class="workspace-pdf-title" title="${escapeWorkspaceHtml(itemName)}">
              <span class="workspace-pdf-file-icon" aria-hidden="true">${workspaceExplorerIcon('note')}</span>
              <span class="workspace-pdf-filename">${escapeWorkspaceHtml(itemName)}</span>
            </div>
            <div class="workspace-pdf-actions" role="group" aria-label="PDF actions">
              <a class="workspace-command-btn" id="pdfDownloadBtn" title="Download file" aria-label="Download file" href="/api/workspace/download/${id}">${workspaceExplorerIcon('download')}</a>
              <button type="button" ${canManage()?'':'hidden'} class="workspace-command-btn workspace-pdf-delete" id="pdfDeleteBtn" title="Delete file" aria-label="Delete file">${workspaceExplorerIcon('delete')}</button>
              <button type="button" class="workspace-command-btn workspace-pdf-maximize" id="pdfFullscreenBtn" title="Full screen" aria-label="Full screen" aria-pressed="false">${workspaceExplorerIcon('maximize')}</button>
            </div>
          </div>
        </header>
        <iframe class="workspace-pdf-frame" title="PDF preview: ${escapeWorkspaceHtml(itemName)}" src="/api/workspace/preview/${id}"></iframe>
      </section>`;

    const page=mainContent.querySelector('.workspace-pdf-viewer');
    const back=page.querySelector('#pdfBackBtn');
    const address=page.querySelector('.workspace-breadcrumb');
    const download=page.querySelector('#pdfDownloadBtn');
    const remove=page.querySelector('#pdfDeleteBtn');
    const fullscreen=page.querySelector('#pdfFullscreenBtn');
    const binding=new AbortController();
    workspacePdfBinding=binding;
    const signal=binding.signal;
    const current=()=>!signal.aborted&&page.isConnected&&activeWorkspaceFolderId===folderId;
    const readable=()=>current()&&visibleFolder(folderId);
    let deleting=false;

    // Focus mode enlarges the existing iframe without reloading or changing
    // the user's saved sidebar preference. Keep the global header/session UI.
    function setFullscreen(expanded){
      page.classList.toggle('is-pdf-fullscreen',expanded);
      const label=expanded?'Exit full screen':'Full screen';
      fullscreen.title=label;
      fullscreen.setAttribute('aria-label',label);
      fullscreen.setAttribute('aria-pressed',String(expanded));
      fullscreen.innerHTML=workspaceExplorerIcon(expanded?'minimize':'maximize');
    }
    function syncActions(){
      if(!current())return;
      if(!readable()){
        binding.abort();
        page.remove(); // Stop displaying the preview after known access loss.
        navigate(setupMode()?'access':'workspacehome',true);
        return;
      }
      remove.hidden=!canManage();
      remove.disabled=deleting;
    }
    workspacePdfRefresh=syncActions;
    signal.addEventListener('abort',()=>{
      if(workspacePdfBinding===binding)workspacePdfBinding=null;
      if(workspacePdfRefresh===syncActions)workspacePdfRefresh=null;
      setFullscreen(false);
    },{once:true});
    routeLifetime.signal.addEventListener('abort',()=>binding.abort(),{once:true,signal});
    address.scrollLeft=address.scrollWidth;
    back.addEventListener('click',()=>{if(readable())loadWorkspaceFolder(folderId);},{signal});
    address.addEventListener('click',event=>{
      const crumb=event.target.closest('[data-pdf-crumb-id]');
      if(!crumb||!readable())return;
      const destination=Number(crumb.dataset.pdfCrumbId);
      if(!pathItems.some(item=>Number(item.id)===destination)||!visibleFolder(destination))return;
      if(destination===folderId)loadWorkspaceFolder(folderId);
      else openWorkspaceRoute(destination);
    },{signal});
    download.addEventListener('click',event=>{if(!readable())event.preventDefault();},{signal});
    fullscreen.addEventListener('click',()=>{
      if(readable())setFullscreen(!page.classList.contains('is-pdf-fullscreen'));
    },{signal});
    document.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&current()&&page.classList.contains('is-pdf-fullscreen')&&!event.defaultPrevented){
        setFullscreen(false);
        fullscreen.focus({preventScroll:true});
      }
    },{signal});
    remove.addEventListener('click',async()=>{
      if(!readable()||!canManage()||deleting)return;
      const ok=window.confirm(`Padam "${itemName}"? Tindakan ini tidak boleh dibuat asal.`);
      if(!ok||!readable()||!canManage())return;
      deleting=true;syncActions();
      try{
        const response=await fetch(`/api/workspace/items/${id}`,{method:'DELETE'});
        const result=await response.json();
        if(!current())return;
        if(!response.ok||!result.success)throw new Error(result.message||'Gagal memadam fail.');
        if(readable())await loadWorkspaceFolder(folderId);
      }catch(error){
        if(current())window.alert(error.message||'Gagal memadam fail.');
      }finally{
        deleting=false;
        if(current())syncActions();
      }
    },{signal});
  }

  function formatWorkspaceSize(bytes) {
    const size = Number(bytes || 0);
    if (!size) return 'Saiz tidak diketahui';
    return size < 1024 * 1024 ? `${(size / 1024).toFixed(1)} KB` : `${(size / (1024 * 1024)).toFixed(2)} MB`;
  }

  function setWorkspaceStatus(message, isError = false) {
    const status = document.getElementById('workspaceStatus');
    if (status) {
      status.textContent = message;
      status.classList.toggle('is-error', isError);
    }
  }

  function createWorkspaceNote(page,folderId,canCreate){
    if(!canCreate())return;
    showWorkspaceNoteEditor(page,folderId,null,canCreate);
  }

  async function openWorkspaceNote(itemId) {
    const page=mainContent?.querySelector('.workspace-page'),folderId=activeWorkspaceFolderId;
    const id=Number(itemId);
    const current=()=>page?.isConnected&&folderId===activeWorkspaceFolderId&&!setupMode();
    if(!current()||!Number.isSafeInteger(id)||id<=0||page.querySelector('.workspace-note-dialog[open]'))return;
    try{
      const response=await fetch('/api/workspace/note/'+id,{cache:'no-store'});
      const result=await response.json();
      if(!current())return;
      if(!response.ok||!result.success)throw Error(result.message||'Unable to open note.');
      const note=result.note;
      if(!note||Number(note.id)!==id||Number(note.menu_id)!==folderId)throw Error('Note location changed. Refresh the folder and try again.');
      const canEdit=()=>result.can_manage===true&&typeof result.revision==='string'&&current()&&
        Boolean(workspaceWritableUploadFolder(folderId))&&!workspaceMoveBusy();
      showWorkspaceNoteEditor(page,folderId,{...note,revision:result.revision},canEdit);
    }catch(error){
      if(current())setWorkspaceStatus(error.message,true);
    }
  }

  function showWorkspaceNoteEditor(page,folderId,note,canEdit){
    const current=()=>page.isConnected&&folderId===activeWorkspaceFolderId&&!setupMode();
    if(!current()||page.querySelector('.workspace-note-dialog[open]'))return;
    closeWorkspaceContextMenu();closeWorkspaceUploadMenu(page);
    const dialog=document.createElement('dialog');
    dialog.className='workspace-note-dialog';
    dialog.setAttribute('aria-labelledby','workspaceNoteTitle');
    dialog.setAttribute('aria-modal','true');
    const editable=canEdit();
    dialog.innerHTML=`
      <form class="workspace-note-form">
        <header class="workspace-note-head">
          <span class="workspace-note-icon">${workspaceExplorerIcon('note')}</span>
          <div><h2 id="workspaceNoteTitle">${note?(editable?'Edit note':'View note'):'New note'}</h2><p class="workspace-note-location"></p></div>
          <button type="button" class="workspace-note-close" aria-label="Close note">×</button>
        </header>
        <div class="workspace-note-fields">
          <label for="workspaceNoteName">Note name</label>
          <input id="workspaceNoteName" name="itemName" type="text" maxlength="150" placeholder="Enter a note name" required ${editable?'':'readonly'}>
          <label for="workspaceNoteContent">Content</label>
          <textarea id="workspaceNoteContent" name="noteContent" maxlength="100000" placeholder="Write your note here…" required ${editable?'':'readonly'}></textarea>
          <div class="workspace-note-meta"><span class="workspace-note-state">${editable?'Plain text · line breaks preserved':'Read only'}</span><span class="workspace-note-count"></span></div>
          <p class="workspace-note-error" role="alert" hidden></p>
        </div>
        <footer class="workspace-note-footer">
          <button type="button" class="workspace-btn workspace-btn-secondary" data-note-close>${editable?'Cancel':'Close'}</button>
          <button type="submit" class="workspace-btn workspace-btn-primary" ${editable?'':'hidden'}>${note?'Save changes':'Save note'}</button>
        </footer>
      </form>`;
    const form=dialog.querySelector('form'),name=form.elements.itemName,content=form.elements.noteContent;
    const save=form.querySelector('[type="submit"]'),error=form.querySelector('[role="alert"]');
    const initialName=note?.item_name??'',initialContent=String(note?.note_content??'');
    name.value=initialName;content.value=initialContent;
    // Assign text through DOM properties, never interpret a user's note as HTML.
    dialog.querySelector('.workspace-note-location').textContent=
      ['Workspace',...Array.from(page.querySelectorAll('.workspace-crumb'),crumb=>crumb.textContent.trim())].join(' / ');
    const initialEditorContent=content.value; // Normalized browser newline representation.
    let saving=false,conflict=false;
    const dirty=()=>name.value!==initialName||content.value!==initialEditorContent;
    const feedback=message=>{error.hidden=!message;error.textContent=message||'';};
    const sync=()=>{
      dialog.querySelector('.workspace-note-count').textContent=content.value.length.toLocaleString()+' characters';
      save.disabled=saving||conflict||!canEdit()||(Boolean(note)&&!dirty());
    };
    const close=()=>{
      if(saving)return;
      if(dirty()&&!window.confirm('Discard unsaved changes to this note?'))return;
      dialog.close();
    };
    form.addEventListener('input',sync);
    form.querySelectorAll('.workspace-note-close,[data-note-close]').forEach(button=>button.addEventListener('click',close));
    dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
    const binding=workspaceDropBinding?.signal||routeLifetime.signal;
    const onAbort=()=>{if(dialog.open)dialog.close();dialog.remove();};
    dialog.addEventListener('close',()=>{binding.removeEventListener('abort',onAbort);dialog.remove();},{once:true});
    binding.addEventListener('abort',onAbort,{once:true});
    form.addEventListener('keydown',event=>{
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){
        event.preventDefault();if(!save.hidden&&!save.disabled)form.requestSubmit();
      }
    });
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      if(saving||conflict)return;
      if(!current()||!canEdit()){feedback('Manage permission is required to save this note.');return;}
      const item_name=name.value.trim(),note_content=content.value;
      if(!item_name||item_name.length>150||!note_content.trim()||note_content.length>100000){
        feedback('Enter a note name and content within the allowed limits.');return;
      }
      if(note&&!dirty())return;
      const body=JSON.stringify({item_name,note_content,...(note?{expected_revision:note.revision}:{})});
      // Keep Express's existing 100 KiB JSON request limit; do not alter server-wide settings.
      if(new Blob([body]).size>100*1024){feedback('This note exceeds the request size limit. Shorten the content before saving.');return;}
      saving=true;feedback('');name.readOnly=true;content.readOnly=true;
      const saveLabel=save.textContent;save.textContent='Saving…';sync();
      try{
        const response=await fetch('/api/workspace/'+folderId+'/notes'+(note?'/'+Number(note.id):''),{
          method:note?'PUT':'POST',headers:{'Content-Type':'application/json'},body
        });
        const result=await response.json();
        if(!response.ok||!result.success){
          if(response.status===409)conflict=true;
          throw Error(result.message||'Unable to save note.');
        }
        saving=false;
        if(dialog.open)dialog.close();
        if(current()){await loadWorkspaceFolder(folderId);}
      }catch(error){
        feedback(error.message||'Unable to confirm note save. Check the folder before retrying.');
      }finally{
        saving=false;save.textContent=saveLabel;name.readOnly=!canEdit();content.readOnly=!canEdit();sync();
      }
    });
    page.appendChild(dialog);dialog.showModal();sync();
    if(editable)(note?content:name).focus();
    else form.querySelector('[data-note-close]').focus();
  }

  // Progress survives in-app navigation without a blocking alert.
  function setWorkspaceUploadStatus(page,message,isError=false,progress=null){
    const panel=document.getElementById('workspaceUploadPanel');
    const status=panel?.querySelector('#workspaceUploadStatus');
    if(!panel||!status)return;
    panel.hidden=false;
    if(progress?.active){const deletion=document.getElementById('workspaceDeletePanel');if(deletion)deletion.hidden=true;}
    status.textContent=message;
    panel.classList.toggle('is-error',isError);
    panel.querySelector('#workspaceUploadTitle').textContent=progress?.active
      ? 'Uploading files & folders' : isError?'Upload finished with issues':'Upload complete';
    panel.querySelector('#workspaceUploadDismiss').hidden=Boolean(progress?.active);
    const meter=panel.querySelector('#workspaceUploadProgress');
    const count=panel.querySelector('#workspaceUploadCount');
    meter.hidden=!progress;
    count.hidden=!progress;
    if(progress){
      if(progress.total){
        meter.max=progress.total;
        meter.value=progress.done;
        count.textContent=progress.done+' of '+progress.total+' items confirmed'+(progress.destination?' · '+progress.destination:'');
      }else{
        meter.removeAttribute('value');
        count.textContent='Reading selection…';
      }
    }
  }

  let workspaceDropBinding=null;

  function planWorkspaceUploadEntries(records,existingNames=[],singleRoot=false) {
    const directories=new Map(),documents=[],roots=new Set();
    for(const {file,path} of records){
      const parts=String(path||'').split('/');
      if(parts.some(part=>!part||part==='.'||part==='..'||/[\\\x00-\x1f]/.test(part))||
        (file&&parts.at(-1)!==file.name)|| (singleRoot&&(!file||parts.length<2)))
        throw Error('Invalid folder or file path. No files were uploaded.');
      const depth=file?parts.length-1:parts.length;
      if(depth)roots.add(parts[0]);
      if(singleRoot&&roots.size>1)throw Error('Select one root folder at a time.');
      for(let i=1;i<=depth;i++){
        const name=parts[i-1];
        if(name.length>100||name.trim()!==name)throw Error('Invalid folder name: '+name+'. Folder names must contain 1–100 characters without leading or trailing spaces.');
        const key=parts.slice(0,i).join('/');
        if(!directories.has(key))directories.set(key,{key,name,parentKey:i===1?null:parts.slice(0,i-1).join('/')});
      }
      if(file)documents.push({file,parentKey:depth?parts.slice(0,-1).join('/'):null,label:parts.join('/')});
    }
    const used=new Set(existingNames.map(n=>String(n).trim().toLowerCase()));
    const rootNames=[];
    for(const root of roots){
      let name=root,suffix=2;
      while(used.has(name.toLowerCase())){
        const tail=' ('+(suffix++)+')';
        name=root.slice(0,100-tail.length).trimEnd()+tail;
      }
      used.add(name.toLowerCase());
      directories.get(root).name=name;rootNames.push(name);
    }
    return {rootNames,directories:[...directories.values()],documents};
  }

  // Capture all entries synchronously while the drop event is active. The
  // browser only grants access to the explicitly dropped files/directories.
  function snapshotWorkspaceDrop(transfer) {
    const items=Array.from(transfer.items||[]).filter(item=>item.kind==='file');
    if(!items.length)throw Error('No readable files or folders. Use the Upload menu to select them.');
    const entries=items.map(item=>item.webkitGetAsEntry?.());
    if(entries.some(entry=>!entry))throw Error('This browser cannot read dropped folders. Use Upload Files or Upload Folder instead.');
    const directoryNames=new Set();
    for(const entry of entries)if(entry.isDirectory){
      if(directoryNames.has(entry.name))throw Error('Two dropped folders have the same name. Upload them separately.');
      directoryNames.add(entry.name);
    }
    return entries;
  }

  async function readWorkspaceDrop(entries,isCurrent=()=>true) {
    const records=[];
    // Iterative traversal avoids stack growth; readEntries must be called
    // repeatedly because Chromium can return directory children in batches.
    const queue=entries.map(entry=>({entry,path:entry.name}));
    for(let i=0;i<queue.length;i++){
      if(!isCurrent())throw Error('Workspace changed. Upload cancelled.');
      const {entry,path}=queue[i];
      if(entry.isFile){
        const file=await new Promise((resolve,reject)=>entry.file(resolve,reject));
        records.push({file,path});
      }else if(entry.isDirectory){
        records.push({file:null,path});
        const reader=entry.createReader();
        while(true){
          if(!isCurrent())throw Error('Workspace changed. Upload cancelled.');
          const children=await new Promise((resolve,reject)=>reader.readEntries(resolve,reject));
          if(!children.length)break;
          for(const child of children)queue.push({entry:child,path:path+'/'+child.name});
        }
      }else throw Error('An item could not be read. Use the Upload menu to select it.');
    }
    return records;
  }

  function workspaceExternalDrop(transfer){
    const types=Array.from(transfer?.types||[]);
    return types.includes('Files')&&!types.includes('application/x-luqtech-workspace-item');
  }

  function setWorkspaceUploadControls(page,busy){
    for(const id of ['workspaceFileInput','workspaceFolderInput','workspaceUploadBtn']){
      const control=page?.querySelector('#'+id);if(control)control.disabled=busy;
    }
    workspaceSelectionRefresh?.();
  }

  function closeWorkspaceUploadMenu(page=mainContent?.querySelector('.workspace-page')){
    const menu=page?.querySelector('#workspaceUploadMenu');
    const button=page?.querySelector('#workspaceUploadBtn');
    if(menu)menu.hidden=true;
    const flyout=page?.querySelector('#workspaceUploadChoices');
    if(flyout)flyout.hidden=true;
    page?.querySelector('#workspaceUploadChoiceBtn')?.setAttribute('aria-expanded','false');
    button?.setAttribute('aria-expanded','false');
  }

  function bindWorkspaceUploadMenu(page,folderId,canManage){
    const button=page.querySelector('#workspaceUploadBtn');
    const menu=page.querySelector('#workspaceUploadMenu');
    const wrap=page.querySelector('.workspace-upload-wrap');
    const fileInput=page.querySelector('#workspaceFileInput');
    const folderInput=page.querySelector('#workspaceFolderInput');
    if(!button||!menu||!wrap||!fileInput||!folderInput)return;
    const valid=()=>page.isConnected&&folderId===activeWorkspaceFolderId&&canManage&&Boolean(workspaceWritableUploadFolder(folderId));
    const open=()=>{
      if(!valid()||workspaceUploadBusy||workspaceDeleteBusy||workspacePasteBusy)return;
      menu.hidden=false;
      const rect=wrap.getBoundingClientRect();
      const left=Math.max(8,Math.min(rect.left,window.innerWidth-menu.offsetWidth-8));
      menu.style.left=(left-rect.left)+'px';
      menu.style.right='auto';
      button.setAttribute('aria-expanded','true');
    };
    const uploadButton=page.querySelector('#workspaceUploadChoiceBtn');
    const uploadPanel=page.querySelector('#workspaceUploadChoices');
    const flyout=bindWorkspaceUploadFlyout(uploadButton,uploadPanel,menu,{
      valid:()=>valid()&&!workspaceUploadBusy&&!workspaceDeleteBusy&&!workspacePasteBusy,absolute:true
    });
    uploadButton.addEventListener('click',()=>flyout.show(true));
    menu.addEventListener('keydown',event=>{
      if(event.key==='ArrowRight'&&event.target===uploadButton){event.preventDefault();flyout.show(true);}
      else if(event.key==='ArrowLeft'&&uploadPanel.contains(event.target)){
        event.preventDefault();flyout.hide();uploadButton.focus({preventScroll:true});
      }else if(['ArrowDown','ArrowUp'].includes(event.key)){
        const buttons=[...(uploadPanel.contains(event.target)?uploadPanel:menu).querySelectorAll(':scope > button')];
        const index=buttons.indexOf(event.target);
        if(index!==-1){event.preventDefault();buttons[(index+(event.key==='ArrowDown'?1:buttons.length-1))%buttons.length].focus({preventScroll:true});}
      }
    });
    button.addEventListener('click',()=>{if(menu.hidden)open();else closeWorkspaceUploadMenu(page);});
    menu.querySelector('[data-upload-choice="files"]').addEventListener('click',()=>{
      if(!valid()||workspaceUploadBusy||workspaceDeleteBusy||workspacePasteBusy)return;
      closeWorkspaceUploadMenu(page);fileInput.click();
    });
    menu.querySelector('[data-upload-choice="folder"]').addEventListener('click',()=>{
      if(!valid()||workspaceUploadBusy||workspaceDeleteBusy||workspacePasteBusy)return;
      closeWorkspaceUploadMenu(page);
      if(!('webkitdirectory' in folderInput)){window.alert('Folder selection is not supported in this browser. Use Microsoft Edge or Chrome.');return;}
      folderInput.click();
    });
    fileInput.addEventListener('change',event=>uploadWorkspaceFiles(event,page,folderId,canManage));
    folderInput.addEventListener('change',event=>uploadWorkspaceFiles(event,page,folderId,canManage,true));
    bindWorkspaceContentDrop(page,folderId,canManage);
  }

  // Only content management permission authorizes uploads. Tree/settings
  // management alone is not sufficient, and cached permissions are advisory:
  // both existing write endpoints independently recheck ownership and access.
  function workspaceWritableUploadFolder(id){
    if(!canWriteWorkspace()||!Number.isSafeInteger(id)||id<=0)return null;
    return customMenus.find(m=>Number(m.id)===id&&m.menu_type==='folder'&&m.can_manage_content===true)||null;
  }

  function resolveWorkspaceUploadDrop(element,zone,originId,parentTargets=[]){
    if(!element)return null;
    const surface=parentTargets.find(target=>target.contains(element));
    if(surface)return {id:originId,row:null,surface};
    if(zone.contains(element)){
      const row=element.closest?.('[data-workspace-folder-row]');
      // A folder row is an explicit destination, even if access is denied.
      // Never redirect a rejected child drop into its writable parent.
      return row?{id:Number(row.dataset.workspaceFolderRow),row}:{id:originId,row:null};
    }
    const sidebarRow=element.closest?.('[data-workspace-upload-folder-id]');
    if(sidebarRow&&!element.closest?.('.custom-menu-actions,.custom-menu-item-dropdown')){
      return {id:Number(sidebarRow.dataset.workspaceUploadFolderId),row:sidebarRow};
    }
    return null;
  }

  function bindWorkspaceContentDrop(page,folderId,canManage){
    workspaceDropBinding?.abort();
    const zone=page.querySelector('#workspaceDropZone');
    const overlay=page.querySelector('#workspaceDropOverlay');
    const message=page.querySelector('#workspaceDropMessage');
    const parentTargets=[page.querySelector('#workspaceParentDropTop'),page.querySelector('#workspaceParentDropSide')].filter(Boolean);
    if(!zone||!overlay)return;
    const binding=new AbortController();
    workspaceDropBinding=binding;
    const options={capture:true,signal:binding.signal};
    let highlighted=null,activeSurface=null;
    const showZones=show=>{
      for(const target of parentTargets)target.classList[show?'add':'remove']('is-parent-drop-ready');
    };
    const clearTarget=()=>{
      overlay.hidden=true;
      if(message)message.hidden=true;
      highlighted?.classList.remove('is-upload-drop-target');
      activeSurface?.classList.remove('is-parent-drop-active');
      highlighted=null;activeSurface=null;
    };
    const clear=()=>{clearTarget();showZones(false);};
    binding.signal.addEventListener('abort',clear,{once:true});
    routeLifetime.signal.addEventListener('abort',()=>binding.abort(),{once:true,signal:binding.signal});
    const current=()=>!binding.signal.aborted&&page.isConnected&&folderId===activeWorkspaceFolderId&&!setupMode();
    const allowed=destination=>Boolean(destination&&current()&&!workspaceUploadBusy&&!workspaceDeleteBusy&&!workspacePasteBusy&&
      (destination.id!==folderId||canManage)&&workspaceWritableUploadFolder(destination.id));
    const resolve=element=>resolveWorkspaceUploadDrop(element,zone,folderId,parentTargets);
    const showDestination=destination=>{
      const target=workspaceWritableUploadFolder(destination.id);
      if(highlighted!==destination.row){
        highlighted?.classList.remove('is-upload-drop-target');
        highlighted=destination.row;
        highlighted?.classList.add('is-upload-drop-target');
      }
      if(activeSurface!==(destination.surface||null)){
        activeSurface?.classList.remove('is-parent-drop-active');
        activeSurface=destination.surface||null;
        activeSurface?.classList.add('is-parent-drop-active');
      }
      overlay.hidden=Boolean(destination.row);
      if(message){
        const name=target.menu_name||'Current folder';
        message.textContent='↑ Drop into: '+name;
        message.title=name;
        message.hidden=false;
      }
    };
    // Capture external drops before internal Luqtech folder-row move handlers.
    // Keep both invisible parent targets active during writable external drags.
    // Only the main overlay or specific destination row provides visual feedback.
    document.addEventListener('dragover',event=>{
      if(!current()||!workspaceExternalDrop(event.dataTransfer)){clear();return;}
      event.preventDefault();
      showZones(allowed({id:folderId}));
      const destination=resolve(event.target);
      const accept=allowed(destination);
      event.dataTransfer.dropEffect=accept?'copy':'none';
      if(!accept){clearTarget();return;}
      closeWorkspaceUploadMenu(page);
      showDestination(destination);
    },options);
    document.addEventListener('dragleave',event=>{
      if(!event.relatedTarget||!current()){clear();return;}
      const next=resolve(event.relatedTarget);
      if(!allowed(next)||next.row!==highlighted||(next.surface||null)!==activeSurface)clearTarget();
    },options);
    document.addEventListener('dragend',clear,options);
    document.addEventListener('keydown',event=>{if(event.key==='Escape')clear();},options);
    window.addEventListener('blur',clear,{signal:binding.signal});
    window.addEventListener('pagehide',clear,{signal:binding.signal});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)clear();},options);
    document.addEventListener('drop',async event=>{
      clear();
      if(!current()||!workspaceExternalDrop(event.dataTransfer))return;
      event.preventDefault();event.stopPropagation();
      // Resolve again at drop time, not from a stale hover or another row.
      const destination=resolve(event.target);
      if(!allowed(destination))return;
      const destinationId=destination.id;
      const target=workspaceWritableUploadFolder(destinationId);
      // Freeze the exact target while traversing directories asynchronously.
      const valid=()=>current()&&Boolean(workspaceWritableUploadFolder(destinationId));
      closeWorkspaceUploadMenu(page);
      let records;
      workspaceUploadBusy=true;setWorkspaceUploadControls(page,true);
      setWorkspaceUploadStatus(page,'Reading selected files and folders for '+target.menu_name+'…',false,{active:true,total:0,done:0});
      try{
        const entries=snapshotWorkspaceDrop(event.dataTransfer);
        records=await readWorkspaceDrop(entries,valid);
        if(!valid())throw Error('Workspace changed or destination is no longer writable. No items were uploaded.');
      }catch(error){
        records=null;
        setWorkspaceUploadStatus(page,error.message||'Unable to read dropped items.',true);
      }finally{
        workspaceUploadBusy=false;
        setWorkspaceUploadControls(mainContent?.querySelector('.workspace-page'),false);
      }
      if(records?.length&&valid())await uploadWorkspaceSelection(records,page,destinationId,true,false,folderId);
      else if(records&&!records.length)setWorkspaceUploadStatus(page,'No readable files or folders. Nothing was uploaded.',true);
    },options);
  }

  async function createImportedWorkspaceFolder(parentId,scope,name) {
    const response=await fetch('/api/sidebar/add',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(quickFolderPayload({id:parentId,menu_scope:scope},name))
    });
    let result;
    try{result=await response.json();}catch{}
    if(!response.ok||result?.success!==true)throw Error(result?.message||'Unexpected folder creation response (HTTP '+response.status+').');
    const id=Number(result.menu_id);
    if(!Number.isSafeInteger(id)||id<=0)throw Error('Folder creation ID unavailable. Update routes/sidebar.js and restart Node.js. Check for a created folder before retrying.');
    return id;
  }

  async function uploadWorkspaceFiles(event,page,folderId,canManage,directory=false) {
    const input=event.target;
    const files=Array.from(input.files||[]);
    input.value='';
    if(!files.length)return;
    const records=files.map(file=>({file,path:directory?file.webkitRelativePath:file.name}));
    return uploadWorkspaceSelection(records,page,folderId,canManage,directory);
  }

  async function uploadWorkspaceSelection(records,page,folderId,canManage,singleRoot=false,originFolderId=folderId){
    const panel=mainContent;
    const current=()=>panel===mainContent&&panel.isConnected&&page.isConnected&&
      originFolderId===activeWorkspaceFolderId&&!setupMode();
    if(!records.length||workspaceUploadBusy||workspaceDeleteBusy||workspacePasteBusy||!canManage||!current()||!canWriteWorkspace())return;

    const target=workspaceWritableUploadFolder(folderId);
    if(!target)return;
    let plan;
    try{
      plan=planWorkspaceUploadEntries(records,customMenus.filter(m=>Number(m.parent_id)===folderId).map(m=>m.menu_name),singleRoot);
      if(plan.directories.length&&!['company','personal'].includes(target.menu_scope))throw Error('Invalid folder ownership.');
    }catch(error){setWorkspaceUploadStatus(page,error.message,true);return;}
    const documents=plan.documents;
    workspaceUploadBusy=true;
    closeWorkspaceUploadMenu(page);
    setWorkspaceUploadControls(page,true);
    const failed=[],unconfirmed=[];
    const folderIds=new Map(),createdIds=new Set();
    let uploaded=0,attempted=0,stopReason='',folderCreationStarted=false;
    const total=documents.length;
    const writable=()=>Boolean(workspaceWritableUploadFolder(folderId));
    const progress=(active=true)=>({active,total:total+plan.directories.length,done:uploaded+folderIds.size,destination:target.menu_name});
    const report=message=>setWorkspaceUploadStatus(page,message,false,progress());
    try{
      if(plan.directories.length){
        for(const dir of plan.directories){
          if(!current()){stopReason='Workspace changed. Remaining folders and files were not uploaded.';break;}
          if(!writable()){stopReason='Folder is no longer writable.';break;}
          const parentId=dir.parentKey===null?folderId:folderIds.get(dir.parentKey);
          if(!parentId){stopReason='Parent folder could not be created.';break;}
          report(`Creating folder ${folderIds.size+1} of ${plan.directories.length}: ${dir.key}`);
          folderCreationStarted=true;
          try{
            const createdId=await createImportedWorkspaceFolder(parentId,target.menu_scope,dir.name);
            if(createdId===folderId||createdIds.has(createdId))throw Error('Invalid folder ID returned by server.');
            folderIds.set(dir.key,createdId);createdIds.add(createdId);
            report(`Created ${folderIds.size} of ${plan.directories.length} folder(s).`);
          }catch(error){
            stopReason='Folder creation stopped at "'+dir.key+'": '+error.message+' Check the folder before retrying.';
            break;
          }
        }
      }
      for(const {file,parentKey,label} of documents){
        if(stopReason)break;
        // Never redirect pending files to a different folder or continue
        // submitting requests after navigation/permission downgrade.
        if(!current()){stopReason='Workspace changed. Remaining files were not uploaded.';break;}
        if(!writable()){stopReason='Folder is no longer writable.';break;}
        const uploadId=parentKey===null?folderId:folderIds.get(parentKey);
        if(!uploadId){stopReason='Destination folder could not be created.';break;}
        attempted++;
        report(`Uploading ${attempted} of ${total}: ${label}`);
        if(file.size>25*1024*1024){
          failed.push(`${label}: Exceeds the 25 MB per-file limit.`);
          continue;
        }
        // Keep the existing single-file endpoint and all server-side checks.
        // Only one request is in flight, so large batches do not flood Railway.
        try{
          const formData=new FormData();
          formData.append('workspace_file',file);
          const response=await fetch(`/api/workspace/${uploadId}/upload`,{method:'POST',body:formData});
          let result;
          try{result=await response.json();}catch{}
          if(response.ok&&result?.success===true){uploaded++;report(`Uploaded ${uploaded} of ${total} file(s).`);continue;}
          const message=typeof result?.message==='string'?result.message:`HTTP ${response.status}: unexpected server response.`;
          if(response.ok||(!result&&response.status>=500)){
            unconfirmed.push(`${label}: ${message}`);
          }else{
            failed.push(`${label}: ${message}`);
          }
          // File-specific validation errors do not block other selected files.
          // Stop on auth, billing, server or unknown failures; never retry
          // an ambiguous request that might already have saved a document.
          if(![400,413,415,422].includes(response.status)){
            stopReason='Upload queue stopped after a server or access error.';break;
          }
        }catch{
          unconfirmed.push(`${label}: Connection interrupted; check the folder before retrying.`);
          stopReason='Upload queue stopped after a connection error.';break;
        }
      }
      const remaining=total-attempted;
      const lines=[`Uploaded ${uploaded} of ${total} file(s).`];
      if(failed.length)lines.push(`Failed (${failed.length}):`,...failed);
      if(unconfirmed.length)lines.push(`Unconfirmed (${unconfirmed.length}) — check the folder before retrying:`,...unconfirmed);
      if(remaining)lines.push(`Not uploaded (${remaining}):`,...documents.slice(attempted).map(doc=>doc.label));
      if(plan.directories.length)lines.unshift(`${plan.rootNames.length===1?'Folder':'Folders'}: ${plan.rootNames.join(', ')} — created ${folderIds.size} of ${plan.directories.length} folder(s).`);
      if(stopReason)lines.push(stopReason);
      let sidebarError=false;
      if(folderCreationStarted){
        try{await loadCustomMenus();}catch{sidebarError=true;lines.push('Folder tree refresh failed. Refresh the page to update the sidebar.');}
      }
      const isError=uploaded!==total||sidebarError||Boolean(stopReason);
      // Reload once, only if the original page is still open.
      if(current()&&folderId===originFolderId&&(uploaded||unconfirmed.length||folderCreationStarted)){
        try{await loadWorkspaceFolder(folderId);}catch{
          lines.push('Workspace refresh failed. Refresh the page to see saved items.');
          sidebarError=true;
        }
      }
      setWorkspaceUploadStatus(page,lines.join('\n'),isError||sidebarError,progress(false));
    }finally{
      workspaceUploadBusy=false;
      // Rendering during a batch can replace the original controls.
      // Unlock the current controls, without changing their permission checks.
      setWorkspaceUploadControls(mainContent?.querySelector('.workspace-page'),false);
    }
  }

  document.getElementById('workspaceDeleteDismiss')?.addEventListener('click',()=>{
    if(!workspaceDeleteBusy)document.getElementById('workspaceDeletePanel').hidden=true;
  });

  document.getElementById('workspaceUploadDismiss')?.addEventListener('click',()=>{
    if(!workspaceUploadBusy)document.getElementById('workspaceUploadPanel').hidden=true;
  });
  document.addEventListener('pointerdown',event=>{
    if(!event.target.closest?.('.workspace-upload-wrap'))closeWorkspaceUploadMenu();
  });
  document.addEventListener('keydown',event=>{
    const page=mainContent?.querySelector('.workspace-page');
    const menu=page?.querySelector('#workspaceUploadMenu');
    if(event.key==='Escape'&&menu&&!menu.hidden){
      event.preventDefault();closeWorkspaceUploadMenu(page);page.querySelector('#workspaceUploadBtn')?.focus();
    }
  });

  function expandedFoldersKey() {
    return 'luqtech-expanded-folders:' + currentUser?.id + ':' + (currentUser?.company_id || 'personal');
  }
  function saveExpandedFolders() {
    try {
      const ids = Array.from(document.querySelectorAll('#customNavItems .custom-menu-item.is-open'), wrapper => Number(wrapper.dataset.menuId));
      sessionStorage.setItem(expandedFoldersKey(), JSON.stringify(ids.filter(Number.isSafeInteger)));
    } catch { /* Navigation still works without browser storage. */ }
  }
  function renderCustomMenus() {
    const host = document.getElementById('customNavItems');
    const heading = document.getElementById('customMenuHeading');
    if (!host) return;

    // Simpan folder yang sedang expanded sebelum sidebar dibina semula.
    // loadCustomMenus() dipanggil selepas drag & drop; tanpa langkah ini,
    // semua submenu kembali tertutup setiap kali DOM dirender semula.
    const expandedFolderIds = new Set(
      Array.from(host.querySelectorAll('.custom-menu-item.is-open'))
        .map(wrapper => wrapper.querySelector(':scope > .custom-menu-row .custom-menu-folder')?.dataset.folderId)
        .filter(Boolean)
        .map(Number)
    );

    // Native document navigation also restores this tab's expanded sidebar folders.
    try {
      const saved = JSON.parse(sessionStorage.getItem(expandedFoldersKey()) || '[]');
      if (Array.isArray(saved)) saved.filter(Number.isSafeInteger).forEach(id => expandedFolderIds.add(id));
    } catch { /* Use the existing DOM state when storage is unavailable. */ }

    closeWorkspaceContextMenu();
    host.replaceChildren();
    // Kekalkan tajuk WORKSPACE dan menu tiga titik walaupun belum ada folder.
    if (heading) heading.hidden = false;

    const byParent = parentId => customMenus.filter(menu =>
      (menu.parent_id == null ? null : Number(menu.parent_id)) === parentId
    );
    const iconFor = menu => ({
      folder: '📁', link: '↗', module: '▤', flowchart: '⌘', briefcase: '💼',
      'file-text': '📄', wrench: '🔧', globe: '🌐', book: '📚', layers: '▤'
    })[menu.menu_icon] || (menu.menu_type === 'folder' ? '📁' : '↗');

    function build(items, parent, depth = 0) {
      items.forEach(menu => {
        const wrapper = document.createElement('div');
        wrapper.className = 'custom-menu-item';
        wrapper.dataset.menuId = String(menu.id);
        if(isNativeMenu(menu)&&canWriteWorkspace()&&menu.can_manage===true)attachWorkspaceDraggable(wrapper,{type:nativeType(menu),id:Number(menu.id),expected_parent_id:menu.parent_id??null});
        const row = document.createElement('div');
        row.className = 'custom-menu-row';
        row.classList.toggle('is-workspace-cut',isWorkspaceCut(isNativeMenu(menu)?nativeType(menu):menu.menu_type,menu.id,menu.parent_id));
        if(menu.menu_type==='folder')row.dataset.workspaceUploadFolderId=String(menu.id);

        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'sidebar-link custom-menu-main';
        button.style.paddingLeft = `${11 + depth * 10}px`;
        button.title = menu.menu_name;
        const icon = document.createElement('span');
        icon.className = 'nav-icon';
        icon.textContent = iconFor(menu);
        const label = document.createElement('span');
        label.className = 'nav-label';
        label.textContent = menu.menu_name;
        button.append(icon, label);

        const children = byParent(Number(menu.id));

        // Folder expand/collapse di kiri ikon; klik nama folder membuka Workspace.
        if (menu.menu_type === 'folder') {
          button.classList.add('custom-menu-folder');
          button.dataset.folderId = menu.id;
          button.addEventListener('click', () => openWorkspaceRoute(menu.id));

          if (children.length) {
            const chevron = document.createElement('button');
            chevron.type = 'button';
            chevron.className = 'custom-menu-chevron-btn';
            chevron.textContent = '›';
            chevron.title = 'Expand / collapse submenu';
            chevron.setAttribute('aria-label', `Expand / collapse ${menu.menu_name}`);
            chevron.setAttribute('aria-expanded', 'false');
            chevron.addEventListener('click', event => {
              event.stopPropagation();
              const isOpen = wrapper.classList.toggle('is-open');
              chevron.setAttribute('aria-expanded', String(isOpen));
              saveExpandedFolders();
            });
            row.appendChild(chevron);
          }
        } else {
          button.addEventListener('click', () => {
            if (!menu.target_url) return;
            if(isDocumentMenu(menu)){window.location.href='/document.html?id='+encodeURIComponent(menu.id);return;}
            if(menu.menu_type==='module'&&menu.target_url==='/flowchart.html'){window.location.href='/flowchart.html?id='+encodeURIComponent(menu.id);return;}
            if (/^https?:\/\//i.test(menu.target_url)) window.open(menu.target_url, '_blank', 'noopener,noreferrer');
            else window.location.href = menu.target_url;
          });
        }

        row.appendChild(button);

        // Menu tiga titik dengan pilihan Edit dan Delete.
        const actions = document.createElement('div');
        actions.className = 'custom-menu-actions';

        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'custom-menu-more-item-btn';
        more.textContent = '⋯';
        more.title = `Pilihan ${menu.menu_name}`;
        more.setAttribute('aria-label', `Pilihan ${menu.menu_name}`);
        more.setAttribute('aria-haspopup', 'true');
        more.setAttribute('aria-expanded', 'false');

        const dropdown = document.createElement('div');
        dropdown.className = 'custom-menu-item-dropdown';
        dropdown.hidden = true;

        const edit = document.createElement('button');
        edit.type = 'button';
        edit.className = 'custom-menu-item-option';
        edit.textContent = isNativeMenu(menu)?'ⓘ  Properties':'✎  Edit';
        edit.addEventListener('click', event => {
          event.stopPropagation();
          dropdown.hidden = true;
          more.setAttribute('aria-expanded', 'false');
          showCustomModal(menu);
        });

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'custom-menu-item-option is-delete';
        remove.textContent = '×  Delete';
        remove.addEventListener('click', event => {
          event.stopPropagation();
          dropdown.hidden = true;
          more.setAttribute('aria-expanded', 'false');
          deleteCustomMenu(menu);
        });

        more.addEventListener('click', event => {
          event.stopPropagation();
          const willOpen = dropdown.hidden;
          closeCustomMenuDropdown();
          document.querySelectorAll('.custom-menu-item-dropdown').forEach(menuDropdown => {
            menuDropdown.hidden = true;
          });
          document.querySelectorAll('.custom-menu-more-item-btn').forEach(moreButton => {
            moreButton.setAttribute('aria-expanded', 'false');
          });
          dropdown.hidden = !willOpen;
          more.setAttribute('aria-expanded', String(willOpen));
          if (willOpen) positionSidebarDropdown(more, dropdown);
        });
        dropdown.addEventListener('click', event => event.stopPropagation());
        dropdown.append(edit);
        dropdown.append(remove);
        actions.append(more, dropdown);
        if(canWriteWorkspace()&&(menu.can_manage||canEditContentFolder(menu))) row.appendChild(actions);
        wrapper.appendChild(row);
        if(menu.menu_type==='folder'){
          if(menu.can_manage===true&&canWriteWorkspace())attachWorkspaceDraggable(row,{type:'folder',id:Number(menu.id),expected_parent_id:menu.parent_id??null});
          attachWorkspaceDropTarget(row,Number(menu.id));
          row.addEventListener('contextmenu',event=>showSidebarFolderContextMenu(event,row,menu));
        }


        if (children.length) {
          const childBox = document.createElement('div');
          childBox.className = 'custom-menu-children';
          build(children, childBox, depth + 1);
          wrapper.appendChild(childBox);
        }
        parent.appendChild(wrapper);
      });
    }
    build(byParent(null), host, 0);

    // Pulihkan keadaan expanded selepas DOM folder selesai dibina.
    host.querySelectorAll('.custom-menu-item[data-menu-id]').forEach(wrapper => {
      const menuId = Number(wrapper.dataset.menuId);
      if (!expandedFolderIds.has(menuId)) return;
      wrapper.classList.add('is-open');
      wrapper.querySelector(':scope > .custom-menu-row .custom-menu-chevron-btn')
        ?.setAttribute('aria-expanded', 'true');
    });

    if(heading){heading.title='Drop a folder, flowchart or document here to move to Workspace root';attachWorkspaceDropTarget(heading,null);if(!heading.dataset.rootPasteReady){heading.dataset.rootPasteReady='true';heading.addEventListener('contextmenu',event=>{if(!event.target.closest('button'))showWorkspaceRootPasteMenu(event);});}}
    if (host.dataset.rootDropReady !== 'true') {
      host.dataset.rootDropReady = 'true';
      host.addEventListener('dragover', event => {
        const types = Array.from(event.dataTransfer?.types || []);
        if (!types.includes('application/x-luqtech-workspace-item')||event.target.closest('.custom-menu-item')) return;
        try{if(!activeWorkspaceDrag||!validateWorkspaceMove(activeWorkspaceDrag,null).length)return;}catch{return;}
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
      });
      host.addEventListener('drop', async event => {
        const payload = readWorkspaceDrag(event);
        if (!payload) return;
        // Only treat a drop on the empty/root area as moving the folder to the sidebar root.
        if (event.target.closest('.custom-menu-item')) return;
        event.preventDefault();
        event.stopPropagation();
        await performWorkspaceMove(payload,null);
      });
    }
  }

  async function deleteCustomMenu(menu, folderOnly = false) {
    if(!canWriteWorkspace())return;
    const panel = mainContent;
    const hasChildren = customMenus.some(
      item => Number(item.parent_id) === Number(menu.id)
    );

    if (hasChildren) {
      window.alert(
        `Folder "${menu.menu_name}" masih mempunyai submenu. Padam atau pindahkan submenu dahulu.`
      );
      return;
    }

    if (!window.confirm(
      `Padam menu "${menu.menu_name}"? Tindakan ini tidak boleh dibuat asal.`
    )) return;

    // Semak sama ada folder yang sedang dibuka ialah folder yang dipadam.
    const wasActiveWorkspaceFolder =
      Number(activeWorkspaceFolderId) === Number(menu.id);

    const parentFolderId =
      menu.parent_id == null ? null : Number(menu.parent_id);

    try {
      const response = await fetch(
        `/api/sidebar/${folderOnly?'folder-delete':'delete'}/${menu.id}`,
        { method: 'DELETE' }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.message || 'Gagal memadam menu.');
      }

      await loadCustomMenus();

      // Jika folder yang sedang dibuka dipadam,
      // kembali ke folder induknya.
      if (wasActiveWorkspaceFolder && panel.isConnected) {
        if (
          parentFolderId &&
          customMenus.some(item =>
            Number(item.id) === parentFolderId &&
            item.menu_type === 'folder'
          )
        ) {
          openWorkspaceRoute(parentFolderId, true);
        } else {
          activeWorkspaceFolderId = null;

          document.querySelectorAll('.custom-menu-main')
            .forEach(button => button.classList.remove('active'));

          navigate(defaultAction(), true);
        }
      }else if(panel.isConnected&&parentFolderId&&Number(activeWorkspaceFolderId)===parentFolderId){
        await loadWorkspaceFolder(parentFolderId);
      }
    } catch (error) {
      window.alert(error.message);
    }
  }

  // Position menus against the viewport, so the new scroll container cannot
  // clip options near its edges (or inside the compact sidebar).
  let sidebarDropdownScrollTop = 0;
  function positionSidebarDropdown(trigger, dropdown) {
    sidebarDropdownScrollTop = sidebarNavigationScroll?.scrollTop || 0;
    const margin = 8;
    const anchor = trigger.getBoundingClientRect();
    dropdown.style.maxHeight = Math.max(0, window.innerHeight - margin * 2) + 'px';
    const width = dropdown.offsetWidth;
    const height = dropdown.offsetHeight;
    const preferredLeft = layout.classList.contains('sidebar-collapsed')
      ? anchor.right + 5 : anchor.right - width;
    const left = Math.max(margin, Math.min(preferredLeft, window.innerWidth - width - margin));
    const below = anchor.bottom + 5;
    const top = below + height <= window.innerHeight - margin
      ? below : Math.max(margin, anchor.top - height - 5);
    dropdown.style.left = left + 'px';
    dropdown.style.top = top + 'px';
  }

  function closeSidebarDropdowns() {
    closeCustomMenuDropdown();
    document.querySelectorAll('.custom-menu-item-dropdown').forEach(menu => { menu.hidden = true; });
    document.querySelectorAll('.custom-menu-more-item-btn').forEach(button => button.setAttribute('aria-expanded', 'false'));
  }
  sidebarNavigationScroll?.addEventListener('scroll', () => {
    if (sidebarNavigationScroll.scrollTop !== sidebarDropdownScrollTop) closeSidebarDropdowns();
  });
  document.querySelector('.sidebar-account')?.addEventListener('scroll', closeSidebarDropdowns);
  toggle?.addEventListener('click', closeSidebarDropdowns);
  resizeHandle?.addEventListener('pointerdown', closeSidebarDropdowns);
  window.addEventListener('resize', closeSidebarDropdowns);

  function closeCustomMenuDropdown() {
    if (!customMenuDropdown || !customMenuMoreBtn) return;
    customMenuDropdown.hidden = true;
    customMenuMoreBtn.setAttribute('aria-expanded', 'false');
  }

  customMenuMoreBtn?.addEventListener('click', event => {
    event.stopPropagation();
    if (!customMenuDropdown) return;
    const willOpen = customMenuDropdown.hidden;
    closeSidebarDropdowns();
    customMenuDropdown.hidden = !willOpen;
    customMenuMoreBtn.setAttribute('aria-expanded', String(willOpen));
    if (willOpen) positionSidebarDropdown(customMenuMoreBtn, customMenuDropdown);
  });

  const manageButton=document.createElement('button');manageButton.type='button';manageButton.className='add-custom-menu';manageButton.textContent='⚙ Manage Workspace';customMenuDropdown.append(manageButton);
  manageButton.addEventListener('click', async () => {
    const routePanel = mainContent;
    const signal = routeLifetime.signal;
    closeCustomMenuDropdown();
    try {
      await getManageData();
      if (!routePanel.isConnected || document.querySelector('.workspace-manager-backdrop')) return;
      const el = (tag, cls, value) => { const n = document.createElement(tag); if(cls) n.className=cls; if(value != null) n.textContent=value; return n; };
      const overlay=el('div','custom-menu-backdrop workspace-manager-backdrop');
      const panel=el('section','custom-menu-modal workspace-manager');
      panel.setAttribute('role','dialog'); panel.setAttribute('aria-modal','true'); panel.setAttribute('aria-labelledby','workspace-manager-title');
      const head=el('div','wm-head'), heading=el('div');
      const title=el('h2',null,'Manage Workspace'); title.id='workspace-manager-title';
      heading.append(title,el('p',null,'Manage your folders, ownership and visibility.'));
      const close=el('button','custom-menu-close','×'); close.type='button'; close.setAttribute('aria-label','Close'); head.append(heading,close);
      const records=managedMenus.filter(m=>Number(m.is_active)===1);
      const map=new Map(records.map(m=>[String(m.id),m]));
      const path=m=>{const names=[], seen=new Set([String(m.id)]); let p=m; while(p.parent_id!=null){const id=String(p.parent_id); if(seen.has(id))break; seen.add(id); p=map.get(id); if(!p)break; names.unshift(p.menu_name);} return names;};
      const hidden=m=>(m.permission_mode!=='inherit'&&m.access_visibility==='hidden')||(()=>{let p=m;const seen=new Set();while(p.parent_id!=null){const id=String(p.parent_id);if(seen.has(id))break;seen.add(id);p=map.get(id);if(!p)break;if(p.permission_mode!=='inherit'&&p.access_visibility==='hidden')return true;}return false;})();
      const stats=el('div','wm-stats');
      for(const [label,count] of [['Total menus',records.length],['Not hidden',records.filter(m=>!hidden(m)).length],['Hidden',records.filter(hidden).length]]){const tile=el('div','wm-stat');tile.append(el('span',null,label),el('strong',null,count));stats.append(tile);}
      const controls=el('div','wm-controls'); const search=el('input','wm-search');search.type='search';search.placeholder='Search name or folder path...';search.setAttribute('aria-label','Search workspace');
      const filter=el('select','wm-filter');filter.setAttribute('aria-label','Filter visibility');for(const [v,t] of [['all','All menus'],['visible','Not hidden'],['hidden','Hidden']]){const o=el('option',null,t);o.value=v;filter.append(o);}
      controls.append(search,filter);const count=el('div','wm-count');count.setAttribute('aria-live','polite');const list=el('div','wm-list');
      const labels={all:'All members',admin:'Administrators only',members:'Selected members',departments:'Selected departments',hidden:'Hidden'};
      const onAbort=()=>dismiss(false);
      const dismiss=(restoreFocus=true)=>{signal.removeEventListener('abort',onAbort);document.removeEventListener('keydown',key);overlay.remove();if(restoreFocus)customMenuMoreBtn?.focus();};
      signal.addEventListener('abort',onAbort,{once:true});
      function key(e){if(e.key==='Escape'){e.preventDefault();dismiss();}else if(e.key==='Tab'){const nodes=[...panel.querySelectorAll('button,input,select')].filter(n=>!n.disabled);const first=nodes[0],last=nodes[nodes.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}}
      function render(){list.replaceChildren();const q=search.value.trim().toLowerCase();const rows=records.filter(m=>(filter.value==='all'||(filter.value==='hidden'?hidden(m):!hidden(m)))&&[m.menu_name,...path(m)].join(' / ').toLowerCase().includes(q)).sort((a,b)=>[...path(a),a.menu_name].join('/').localeCompare([...path(b),b.menu_name].join('/')));count.textContent=`${rows.length} of ${records.length} menus`;
        if(!rows.length){list.append(el('div','wm-empty','No matching workspace menus.'));return;}
        for(const m of rows){const row=el('div','wm-row'), icon=el('span','wm-icon',m.menu_type==='folder'?'📁':'↗');icon.setAttribute('aria-hidden','true');const info=el('div','wm-info');const ancestors=path(m);info.append(el('strong',null,m.menu_name),el('small',null,ancestors.length?ancestors.join(' / '):'Workspace root'));const badges=el('div','wm-badges');badges.append(el('span','wm-tag',m.menu_scope==='company'?'Company':'Personal'));const status=m.permission_mode!=='inherit'&&m.access_visibility==='hidden'?'Hidden':hidden(m)?'Hidden by parent':m.menu_scope==='personal'?'Only me':labels[m.access_visibility]||m.access_visibility;badges.append(el('span',hidden(m)?'wm-tag wm-hidden':'wm-tag wm-access',m.permission_mode==='inherit'?(hidden(m)?'Inherits parent · Hidden':'Inherits parent'):status));const edit=el('button','wm-edit',m.permission_mode!=='inherit'&&m.access_visibility==='hidden'?'Restore / Edit':'Edit');edit.type='button';edit.onclick=()=>{dismiss(false);showCustomModal(m);};row.append(icon,info,badges,edit);list.append(row);}
      }
      search.addEventListener('input',render);filter.addEventListener('change',render);close.onclick=()=>dismiss();overlay.addEventListener('click',e=>{if(e.target===overlay)dismiss();});
      const foot=el('div','wm-foot','To restore a hidden menu, select Restore / Edit and choose its visibility. Hidden parent folders must also be restored.');
      panel.append(head,stats,controls,count,list,foot);overlay.append(panel);document.body.append(overlay);document.addEventListener('keydown',key);render();search.focus();
    } catch(e){alert(e.message);}
  });
  document.getElementById('addDocumentBtn')?.addEventListener('click',()=>{closeCustomMenuDropdown();showCustomModal(null,null,'general',null,'document');});
  document.getElementById('addFlowchartBtn')?.addEventListener('click', () => {
    closeCustomMenuDropdown();
    showCustomModal(null,null,'general',null,true);
  });
  document.getElementById('addCustomMenuBtn')?.addEventListener('click', () => {
    closeCustomMenuDropdown();
    showCustomModal();
  });

  document.addEventListener('click', event => {
    if (!event.target.closest('.custom-menu-more-wrap')) closeCustomMenuDropdown();
    if (!event.target.closest('.custom-menu-actions')) {
      document.querySelectorAll('.custom-menu-item-dropdown').forEach(menuDropdown => {
        menuDropdown.hidden = true;
      });
      document.querySelectorAll('.custom-menu-more-item-btn').forEach(moreButton => {
        moreButton.setAttribute('aria-expanded', 'false');
      });
    }
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      closeCustomMenuDropdown();
      document.querySelectorAll('.custom-menu-item-dropdown').forEach(menuDropdown => {
        menuDropdown.hidden = true;
      });
      document.querySelectorAll('.custom-menu-more-item-btn').forEach(moreButton => {
        moreButton.setAttribute('aria-expanded', 'false');
      });
    }
  });

  ['closeCustomMenuBtn', 'cancelCustomMenuBtn'].forEach(id =>
    document.getElementById(id)?.addEventListener('click', hideCustomModal)
  );
  customBackdrop?.addEventListener('keydown', event=>{
    if(document.querySelector('.workspace-transfer-dialog[open]'))return;
    if(event.key==='Escape'){event.preventDefault();hideCustomModal();return;}
    if(event.key!=='Tab')return;
    const nodes=[...customBackdrop.querySelectorAll('button,input,select,[tabindex]')].filter(n=>!n.disabled&&n.tabIndex>=0&&n.getClientRects().length);
    const first=nodes[0],last=nodes[nodes.length-1];
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
  });
  customBackdrop?.addEventListener('click', event => {
    if (event.target === customBackdrop) hideCustomModal();
  });
  customType?.addEventListener('change', updateCustomForm);
  customScope?.addEventListener('change', updateCustomForm);

  function confirmWorkspaceChange(old,payload,transfer){
    return new Promise(resolve=>{
      const dialog=document.createElement('dialog');dialog.className='workspace-transfer-dialog';
      const heading=document.createElement('h2');heading.textContent=transfer?'Transfer Ownership':'Change Folder Permissions';
      const detail=document.createElement('p');detail.textContent=old.menu_name+' · '+old.menu_scope+' → '+payload.menu_scope+' · '+(payload.permission_mode==='inherit'?'Inherit parent permissions':payload.access_visibility);
      const warning=document.createElement('p');warning.textContent=transfer&&payload.menu_scope==='company'?'All files, notes, flowcharts, documents and subfolders will become company property. Existing files are retained. Hidden subfolders remain hidden. Other members may gain access according to visibility. Transfer back to Personal is restricted.':'This change may immediately grant or revoke access for other users and inherited subfolders. Switching to Custom uses the custom settings shown in this form. Existing files are retained.';
      const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';label.append(check,document.createTextNode(' I understand the implications of this change.'));
      const actions=document.createElement('div');actions.className='workspace-transfer-actions';
      const cancel=document.createElement('button'),ok=document.createElement('button');cancel.textContent='Cancel';ok.textContent=transfer?'Transfer Ownership':'Confirm Change';ok.disabled=true;check.onchange=()=>{ok.disabled=!check.checked;};
      actions.append(cancel,ok);dialog.append(heading,detail,warning,label,actions);document.body.append(dialog);
      const signal=routeLifetime.signal;
      const abort=()=>{accepted=false;dialog.close();};
      let accepted=false;signal.addEventListener('abort',abort,{once:true});cancel.onclick=()=>dialog.close();ok.onclick=()=>{accepted=true;dialog.close();};dialog.addEventListener('close',()=>{signal.removeEventListener('abort',abort);dialog.remove();resolve(accepted);},{once:true});dialog.showModal();
    });
  }

  async function refreshWorkspaceAfterPropertiesSave(panel, page, folderId) {
    if(!panel.isConnected||panel!==mainContent||setupMode()||folderId==null||folderId!==activeWorkspaceFolderId)return;
    if(!customMenus.some(m=>Number(m.id)===Number(folderId))){
      activeWorkspaceFolderId=null;
      mainContent.textContent='Folder is no longer visible.';
      return;
    }
    if(page?.isConnected)await loadWorkspaceFolder(folderId);
  }

  customForm?.addEventListener('submit', async event => {
    event.preventDefault();
    const panel=mainContent;
    const savedMenuId=editingMenuId;
    const savedWorkspacePage=panel.querySelector('.workspace-page');
    const savedWorkspaceFolderId=activeWorkspaceFolderId;
    customMessage.textContent = '';
    const formData = new FormData(customForm);
    const payload = Object.fromEntries(formData.entries());
    if(!canWriteWorkspace()||movingFolder)return;
    if(movePending()){
      const record=editingRecord;
      const onSave=afterFolderSave;
      const destinationId=customParent.value===''?null:Number(customParent.value);
      movingFolder=true;
      customSaveButton.disabled=true;
      setParentDisabled(true);
      try{
        if(await requestFolderMove(record,destinationId,true)){
          if(editingRecord===record&&editingMenuId===savedMenuId)hideCustomModal();
          await refreshAfterFolderMove(destinationId);
          if(panel.isConnected&&onSave)onSave();
          setWorkspaceStatus(isDocumentMenu(record)?'Document berjaya dipindahkan.':isFlowchartMenu(record)?'Flowchart berjaya dipindahkan.':'Folder berjaya dipindahkan.');
        }
      }catch(error){
        if(panel.isConnected)customMessage.textContent=error.message;
        if(customBackdrop.hidden)window.alert(error.message);
      }finally{
        movingFolder=false;
        customSaveButton.disabled=false;
        setParentDisabled(Boolean(creationParent||(editingMenuId&&!canChooseMove())));
      }
      return;
    }
    // Location is changed only through the checked move operation above.
    if(editingMenuId)delete payload.parent_id;
    if(editingContentOnly){
      if(customSaveButton?.disabled)return;
      const details={menu_name:payload.menu_name};
      if(payload.menu_icon)details.menu_icon=payload.menu_icon;
      try{
        if(customSaveButton)customSaveButton.disabled=true;
        const response=await fetch(`/api/sidebar/update/${savedMenuId}`,{
          method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(details)
        });
        const result=await response.json();
        if(!response.ok||!result.success)throw Error(result.message||'Gagal mengemaskini folder.');
        await loadCustomMenus(()=>panel.isConnected);
        if(!panel.isConnected)return;
        if(editingContentOnly&&editingMenuId===savedMenuId)hideCustomModal();
        await refreshWorkspaceAfterPropertiesSave(panel,savedWorkspacePage,savedWorkspaceFolderId);
      }catch(error){
        if(panel.isConnected)customMessage.textContent=error.message;
      }finally{
        if(customSaveButton)customSaveButton.disabled=false;
      }
      return;
    }
    // Disabled selects in contextual New Folder are not present in FormData.
    if(creationParent){
      payload.menu_scope=creationParent.menu_scope;
      payload.parent_id=String(creationParent.id);
      payload.menu_type=creatingDocument?'document':'folder';
    }
    if(delegatedCreation()){
      payload.menu_type=creatingDocument?'document':'folder';
      payload.permission_mode='inherit';
      if(!payload.parent_id){customMessage.textContent='Pilih folder induk yang anda boleh manage.';return;}
    }
    if(creatingDocument)payload.menu_type='document';
    const isEditing = editingMenuId !== null;
    if (isEditing) {
      const existingMenu = editingRecord;
      payload.menu_type = existingMenu?.menu_type || 'folder';
      if(existingMenu?.menu_type==='module'&&isNativeMenu(existingMenu))payload.menu_scope=existingMenu.menu_scope;
      payload.target_url = payload.menu_type === 'link' ? (payload.target_url || '').trim() : null;
    } else {
      payload.target_url = payload.menu_type === 'link' ? (payload.target_url || '').trim() : null;
    }
    payload.manage_targets=Array.from(managerBox.querySelectorAll("input:checked"),x=>x.value);
    payload.access_targets=Array.from(targetBox.querySelectorAll('input:checked'),x=>x).filter(x=>!x.disabled||x.dataset.manual==='true').map(x=>x.value);
    if(payload.menu_scope==='company'&&payload.permission_mode!=='inherit'&&payload.manage_mode==='selected'&&!managerEntries().some(m=>Number(m.is_admin)===1&&payload.manage_targets.includes(String(m.id)))){setWorkspaceEditTab('management');customMessage.textContent='Select at least one administrator for folder configuration.';return;}
    if(isEditing){
      const old=editingRecord;
      const transfer=payload.menu_scope!==old.menu_scope;
      const sortedJson=value=>{try{return JSON.stringify(JSON.parse(value||'[]').map(String).sort());}catch{return '[]';}};
      const changed=transfer||payload.permission_mode!==(old.permission_mode||'custom')||
        (payload.permission_mode!=='inherit'&&(payload.manage_mode!==(old.manage_mode||'all')||
          JSON.stringify(payload.manage_targets.map(String).sort())!==sortedJson(old.manage_targets)||
          payload.access_visibility!==old.access_visibility||
          JSON.stringify(payload.access_targets.map(String).sort())!==sortedJson(old.access_targets)));
      if(changed){
        if(!await confirmWorkspaceChange(old,payload,transfer) || !panel.isConnected)return;
        if(transfer)payload.confirm_ownership_transfer=true;
      }
    }
    const addingDocument=!isEditing&&payload.menu_type==='document';
    const addingFlowchart=!isEditing&&payload.menu_type==='flowchart';
    if((addingFlowchart||addingDocument)&&customSaveButton.disabled)return;
    if(addingFlowchart||addingDocument)customSaveButton.disabled=true;
    try {
      const response = await fetch(isEditing ? `/api/sidebar/update/${savedMenuId}` : '/api/sidebar/add', {
        method: isEditing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || 'Gagal menyimpan menu.');
      await loadCustomMenus();
      if (!panel.isConnected) return;
      const onSave=afterFolderSave;hideCustomModal();
      if(onSave)onSave();
      if(!isEditing&&payload.parent_id){
        const parentId=Number(payload.parent_id);
        const wrapper=document.querySelector('.custom-menu-item[data-menu-id="'+parentId+'"]');
        if(wrapper){wrapper.classList.add('is-open');wrapper.querySelector(':scope > .custom-menu-row .custom-menu-chevron-btn')?.setAttribute('aria-expanded','true');saveExpandedFolders();}
        if(Number(activeWorkspaceFolderId)===parentId)await loadWorkspaceFolder(parentId);
      }
      if(isEditing)await refreshWorkspaceAfterPropertiesSave(panel,savedWorkspacePage,savedWorkspaceFolderId);
      if(addingDocument&&result.menu_id)window.location.href='/document.html?id='+encodeURIComponent(result.menu_id);
      if(addingFlowchart&&result.menu_id)window.location.href='/flowchart.html?id='+encodeURIComponent(result.menu_id);
    } catch (error) {
      customMessage.textContent = error.message;
    } finally {
      if(addingFlowchart||addingDocument)customSaveButton.disabled=false;
    }
  });

  const nav = document.getElementById('sidebarNav');
  const companyActions = new Set(['overview','companyinfo','orgchart','joinrequests','members','departments','roles']);
  const adminActions = new Set(['joinrequests','members','departments','billing']);
  function setCentre(companyMode) {
    const changed = document.getElementById('workspaceSystemNav').hidden !== companyMode;
    document.getElementById('workspaceSystemNav').hidden = companyMode;
    document.getElementById('companyCentreNav').hidden = !companyMode;
    setWorkspaceSectionVisibility();
    document.querySelector('.sidebar-footer-label').textContent = companyMode ? 'LUQTECH Company Centre' : 'LUQTECH Workspace';
    sidebar.setAttribute('aria-label', companyMode ? 'Company Management navigation' : 'Navigasi utama');
    if (changed && sidebarNavigationScroll) sidebarNavigationScroll.scrollTop = 0;
  }
  function showCompanyOverview() {
    const links = [ ['companyinfo','Maklumat Syarikat','Profil dan maklumat syarikat.','▦'], ['orgchart','Carta Organisasi','Struktur organisasi syarikat.','⌘'], ['roles','Access Management','Roles and module permissions.','▣'] ];
    if (currentUser.is_admin) links.push(['departments','Jabatan','Urus jabatan dan identiti warna.','▱'],['members','Ahli Syarikat','Urus ahli syarikat.','♧'],['joinrequests','Permintaan Sertai','Semak permohonan menyertai syarikat.','⇩']);
    mainContent.innerHTML = `<section class="cc-page"><header><div class="cc-eyebrow">COMPANY MANAGEMENT / GENERAL</div><h1>Company Overview</h1><p>Urus organisasi dan maklumat syarikat anda.</p></header><div class="cc-company"><span class="cc-icon" aria-hidden="true">▦</span><div><small>COMPANY WORKSPACE</small><h2>${escapeWorkspaceHtml(currentUser.company_name || 'Syarikat')}</h2><p>${roleLabel(currentUser)}</p></div></div><h2 class="cc-heading">Quick access</h2><div class="cc-grid">${links.map(([action,label,description,icon])=>`<button type="button" class="cc-tile" data-centre-action="${action}"><span class="cc-icon" aria-hidden="true">${icon}</span><strong>${label}</strong><span>${description}</span><span class="cc-arrow" aria-hidden="true">→</span></button>`).join('')}</div></section>`;
    mainContent.querySelectorAll('[data-centre-action]').forEach(button => button.addEventListener('click',()=>navigate(button.dataset.centreAction)));
  }
  const actions = {
    access: showAccessLanding,
    overview: showCompanyOverview,
    roles: () => window.loadAccessManagement?.(),
    workspacehome: () => { mainContent.innerHTML='<section class="workspace-card"><h2>Workspace</h2><p>Select an accessible folder from the sidebar.</p></section>'; },
    planning: () => window.loadPlanningCalendar?.(),
    orgchart: () => window.loadOrgChart?.(),
    joinrequests: () => window.loadJoinRequestsPanel?.(),
    members: () => window.loadCompanyMembers?.(),
    departments: () => window.loadDepartmentPanel?.(),
    searchcompany: () => window.loadSearchCompanyModule?.(),
    companyinfo: () => window.loadSyarikatInfo?.(),
    profile: () => window.openProfile?.(),
    billing: () => window.loadStripeBilling?.()
  };

  function defaultAction() {
    return setupMode()
      ? (currentUser.company_id ? (canManageBilling() ? 'billing' : 'access') : 'searchcompany')
      : (['planning'].find(key=>moduleLevel(key)!=='none') || (currentUser.company_id?'workspacehome':'searchcompany'));
  }

  function authorizedAction(action) {
    if (action === 'companycentre') action = 'overview';
    if (action === 'backworkspace') action = defaultAction();
    if (['forms','procedure'].includes(action)) return currentUser.company_id&&!setupMode()?'workspacehome':defaultAction();
    if (!Object.hasOwn(actions, action)) return defaultAction();
    if (action === 'planning' && (setupMode()||moduleLevel(action)==='none')) return defaultAction();
    if (companyActions.has(action) && !currentUser.company_id) return defaultAction();
    if (adminActions.has(action) && !currentUser.is_admin) return defaultAction();
    if (action === 'billing' && !canManageBilling()) return defaultAction();
    return action;
  }

  function dashboardUrl(action, folderId) {
    const url = new URL('/dashboard.html', location.origin);
    url.searchParams.set('page', action);
    if (action === 'workspace') url.searchParams.set('folder', String(folderId));
    return url;
  }

  // Track only routes created in this dashboard document. Do not guess the
  // previous browser page or traverse outside the authenticated dashboard.
  const workspaceHistoryRoutes=new Map();
  const workspaceHistoryToken=Date.now().toString(36)+Math.random().toString(36).slice(2);
  function workspaceHistoryIndex(){
    const state=history.state;
    return state?.luqtechHistoryToken===workspaceHistoryToken&&Number.isSafeInteger(state.luqtechHistoryIndex)
      ?state.luqtechHistoryIndex:null;
  }
  function recordWorkspaceHistory(url,replace){
    const index=workspaceHistoryIndex();
    const next=index===null?0:replace?index:index+1;
    if(!replace||index===null)for(const key of workspaceHistoryRoutes.keys())if(key>=next)workspaceHistoryRoutes.delete(key);
    workspaceHistoryRoutes.set(next,url.href);
    const state={...history.state,luqtechHistoryToken:workspaceHistoryToken,luqtechHistoryIndex:next};
    if(replace||index===null)history.replaceState(state,'',url.href);
    else history.pushState(state,'',url.href);
  }
  function workspaceHistoryDestination(direction){
    const index=workspaceHistoryIndex();
    if(index===null)return null;
    const href=workspaceHistoryRoutes.get(index+direction);
    if(!href)return null;
    const url=new URL(href);
    const id=Number(url.searchParams.get('folder'));
    return url.searchParams.get('page')==='workspace'&&visibleFolder(id)?id:null;
  }

  // Same-document routes keep the header, sidebar and session monitor alive.
  // Each route owns a fresh panel and lifetime; old asynchronous UI work is isolated.
  function goTo(url, replace = false) {
    if (url.href !== location.href) {
      if(workspaceHistoryIndex()===null)recordWorkspaceHistory(new URL(location.href),true);
      recordWorkspaceHistory(url,replace);
    }
    renderRoute();
  }

  function resolveRoute() {
    const query = new URLSearchParams(location.search);
    const isBillingReturn = query.has('checkout') || query.get('page') === 'billing';
    const folderId = Number(query.get('folder'));
    const isWorkspace = !isBillingReturn && query.get('page') === 'workspace' && visibleFolder(folderId);
    const action = isWorkspace ? 'workspace' :
      authorizedAction(isBillingReturn && canManageBilling() ? 'billing' : query.get('page') || defaultAction());
    const url = dashboardUrl(action, folderId);
    if (isBillingReturn && action === 'billing') {
      for (const [key, value] of query) {
        if (key !== 'page' && key !== 'folder') url.searchParams.append(key, value);
      }
    }
    if (url.href !== location.href || workspaceHistoryIndex()===null) recordWorkspaceHistory(url,true);
    if (isWorkspace) {
      setCentre(false);
      nav.querySelectorAll('.sidebar-link').forEach(button => {
        button.classList.remove('active'); button.removeAttribute('aria-current');
      });
      setWorkspaceActive(folderId);
      loadWorkspaceFolder(folderId);
    } else renderAction(action);
  }

  async function renderRoute(initial = false) {
    closeWorkspaceContextMenu();
    const oldPanel = mainContent;
    mainContent = oldPanel.cloneNode(false);
    oldPanel.replaceWith(mainContent);
    routeLifetime.abort();
    hideCustomModal();
    closeCustomMenuDropdown();
    routeLifetime = new AbortController();
    const panel = mainContent;
    const signal = routeLifetime.signal;
    activeWorkspaceFolderId = null;
    if (initial) { resolveRoute(); return; }
    panel.innerHTML = '<div class="workspace-loading">Memuatkan...</div>';
    try {
      // Start policy verification in parallel to avoid an extra network round trip.
      const pendingAccess = fetch('/api/access/status', {cache:'no-store', signal}).catch(()=>null);
      const response = await fetch('/api/check-user', {cache:'no-store', signal});
      if (!panel.isConnected) return;
      if (response.status === 401) {
        const query = new URLSearchParams(location.search);
        const portal = new URLSearchParams({session:'expired'});
        if(query.has('checkout') || query.get('page')==='billing')portal.set('returnTo',location.pathname+location.search);
        location.replace('/?'+portal); return;
      }
      if (!response.ok) throw Error('Tidak dapat menyemak sesi.');
      const data = await response.json();
      if (!panel.isConnected) return;
      if (!data.user?.id) { location.replace('/'); return; }
      // Membership/role/session changes require a new trusted dashboard shell.
      if (['id','company_id','is_admin','is_primary','can_manage_billing'].some(key => data.user[key] !== currentUser[key]) ||
          data.session?.sessionMarker !== sessionMarker) { location.reload(); return; }
      // Keep sidebar identity current without recreating it.
      if(data.user.department_name !== currentUser.department_name) {
        const department=document.getElementById('user-department');
        if(department)department.textContent='Jabatan: '+(data.user.department_name||'Tiada');
      }
      if(data.user.company_name !== currentUser.company_name) {
        const company=document.getElementById('user-company');
        if(company && data.user.company_id){company.textContent=data.user.company_name||'Syarikat';company.title=company.textContent;}
      }
      currentUser=data.user;
      syncModuleVisibility();
      await window.refreshSubscriptionAccess(() => panel.isConnected, pendingAccess);
      if (!panel.isConnected) return;
      if (!setupMode()) {
        try { await loadCustomMenus(() => panel.isConnected, true); } catch(error) { console.warn(error); }
      }
      if (panel.isConnected) resolveRoute();
    } catch (error) {
      if (!panel.isConnected) return;
      const retry = document.createElement('button');
      retry.type = 'button'; retry.textContent = 'Cuba Lagi';
      retry.onclick = () => renderRoute();
      panel.textContent = 'Tidak dapat memuatkan halaman. ';
      panel.append(retry);
    }
  }
  window.addEventListener('popstate', () => { if (navigationReady) renderRoute(); });

  function navigate(action, replace = false) {
    if (!navigationReady) return;
    goTo(dashboardUrl(authorizedAction(action)), replace);
  }

  function visibleFolder(id) {
    return Number.isSafeInteger(id) && id > 0 && !setupMode() &&
      customMenus.some(menu => Number(menu.id) === id && menu.menu_type === 'folder');
  }

  function openWorkspaceRoute(folderId, replace = false) {
    if (!navigationReady) return;
    const id = Number(folderId);
    if (!visibleFolder(id)) return;
    goTo(dashboardUrl('workspace', id), replace);
  }

  function renderAction(action) {
    setCentre(companyActions.has(action));
    activeWorkspaceFolderId = null;
    setWorkspaceActive(null);
    nav.querySelectorAll('.sidebar-link').forEach(item => {
      const active = item.dataset.action === action;
      item.classList.toggle('active', active);
      if (active) item.setAttribute('aria-current','page'); else item.removeAttribute('aria-current');
    });
    mainContent.scrollTop = 0;
    actions[action]();
  }
  nav?.addEventListener('click', event => {
    const button = event.target.closest('[data-action]');
    if (button) navigate(button.dataset.action);
  });
  window.openDashboardProfile = () => {
    const menu = document.getElementById('dropdownMenu');
    if (menu) menu.style.display = 'none';
    navigate('profile');
  };

  function addNavItem(containerId, label, icon, action) {
    const container = document.getElementById(containerId);
    if (!container) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sidebar-link';
    button.dataset.action = action;
    button.title = label;
    button.innerHTML = `<span class="nav-icon">${icon}</span><span class="nav-label"></span>`;
    button.querySelector('.nav-label').textContent = label;
    container.appendChild(button);
  }

  document.addEventListener('keydown',handleWorkspaceClipboardKeys);

  window.addEventListener('DOMContentLoaded', () => {
    fetch('/api/check-user', { cache: 'no-store' })
      .then(res => {
        if (res.status === 401) {
          window.location.replace('/');
          return null;
        }
        if (!res.ok) throw new Error('Tidak dapat menyemak sesi');
        return res.json();
      })
      .then(async data => {
        if (!data) return;
        if (!data.user?.id) throw new Error('Maklumat sesi tidak sah');
        const user = data.user;
        currentUser = user;
        sessionMarker = data.session?.sessionMarker;
        window.luqSessionMonitor.start(data.session);
        syncCreationScopes();
        const name = user.fullname || 'Pengguna';
        const nameEl = document.getElementById('user-name');
        const roleEl = document.getElementById('user-role');
        const avatar = document.getElementById('sidebarAvatar');
        const company = document.getElementById('user-company');
        const department = document.getElementById('user-department');

        if (nameEl) nameEl.textContent = name;
        if (roleEl) roleEl.textContent = roleLabel(user);
        if (avatar) {
          const initial = name.trim().charAt(0).toUpperCase() || 'U';
          avatar.textContent = initial;
          if (user.profile_picture) {
            const image = document.createElement('img');
            image.alt = name;
            image.addEventListener('load', () => avatar.replaceChildren(image), { once: true });
            image.src = user.profile_picture;
          }
        }
        window.isAdmin = user.is_admin;
        window.isPrimaryAdmin = user.is_primary === true;
        window.canManageBilling = canManageBilling();
        window.companyId = user.company_id;

        if (user.company_id) {
          if (company) {
            company.textContent = user.company_name || 'Syarikat';
            company.title = user.company_name || 'Syarikat';
          }
          if (department) department.textContent = `Jabatan: ${user.department_name || 'Tiada'}`;
          addNavItem('companyEntryItems', 'Company Management', '▦', 'companycentre');
          if (canManageBilling()) addNavItem('companyEntryItems', 'Subscription & Billing', '▤', 'billing');
          addNavItem('companyNavItems', 'Overview', '⌂', 'overview');
          addNavItem('companyNavItems', 'Maklumat Syarikat', '▦', 'companyinfo');
          addNavItem('companyNavItems', 'Carta Organisasi', '⌘', 'orgchart');
          addNavItem('companyNavItems', 'Access Management', '▣', 'roles');
          if (user.is_admin) {
            const label = document.createElement('div');
            label.className = 'nav-group-label';
            label.textContent = 'ADMINISTRATION';
            document.getElementById('adminNavItems')?.appendChild(label);
            addNavItem('adminNavItems', 'Permintaan Sertai', '⇩', 'joinrequests');
            addNavItem('adminNavItems', 'Ahli Syarikat', '♧', 'members');
            addNavItem('adminNavItems', 'Jabatan', '▱', 'departments');
          }
        } else {
          if (company) company.textContent = 'Belum menyertai syarikat';
          if (department) department.textContent = 'Jabatan: -';
          addNavItem('companyEntryItems', 'Cari Syarikat', '⌕', 'searchcompany');
        }

        // Query the server policy; UI is informational, backend checks every request.
        await window.refreshSubscriptionAccess();
        syncModuleVisibility();
        if (!setupMode()) try { await loadCustomMenus(); } catch (error) { console.warn(error); }

        navigationReady = true;
        renderRoute(true);
      })
      .catch(error => {
        // Don't bounce between login and dashboard when a temporary server error
        // occurs while the signed-in account is still valid.
        console.warn('Dashboard initialization failed:', error);
        const message = document.createElement('p');
        message.textContent = 'Tidak dapat memuatkan dashboard. Sila cuba lagi.';
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.textContent = 'Cuba Lagi';
        retry.addEventListener('click', () => location.reload());
        mainContent.replaceChildren(message, retry);
      });
  });
})();

function toggleDropdown() {
  const menu = document.getElementById('dropdownMenu');
  if (menu) menu.style.display = menu.style.display === 'block' ? 'none' : 'block';
}

async function logout() {
  try {
    const response = await fetch('/api/logout', { method: 'POST' });
    if (!response.ok) throw Error('Logout failed');
    window.location.replace('/');
  } catch {
    window.alert('Tidak dapat log keluar. Sila cuba lagi.');
  }
}
