'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Exercise the context-menu UI logic without a real account, database or Stripe.
// These lightweight DOM doubles do not replace manual browser layout testing.
const source = fs.readFileSync(path.join(__dirname, '../public/js/dashboard.js'), 'utf8');
const block = source.slice(source.indexOf('  let workspaceContextMenu = null;'), source.indexOf('  function quickFolderDefaultName(entries)'));
function fixture({manage=true, mode='full', x=980, y=680}={}) {
  class Element {
    constructor(action='') { this.action=action; this.dataset={contextAction:action}; this.style={}; this.handlers={}; this.children=[]; this.isConnected=true; this.offsetWidth=176; this.offsetHeight=action==='sub'?108:75; this.hidden=false; }
    appendChild(el){this.children.push(el);el.parent=this;return el}
    remove(){this.isConnected=false;if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this)}
    contains(el){return el===this||this.children.some(c=>c.contains(el))}
    closest(selector){if(selector==='[data-context-action]')return this.action?this:null;if(selector==='[hidden]')return this.hidden?this:null;return this.excluded?this:null}
    addEventListener(event,fn){this.handlers[event]=fn}
    setAttribute(k,v){this[k]=v}
    focus(){this.focused=true}
    click(){this.clicked=true}
    getBoundingClientRect(){const left=parseFloat(this.style.left)||0,top=parseFloat(this.style.top)||0;return {left,top,right:left+this.offsetWidth,bottom:top+this.offsetHeight}}
    set innerHTML(markup){
      this.markup=markup;
      this.root=this.appendChild(new Element('root'));
      this.refresh=this.root.appendChild(new Element('refresh'));
      if(markup.includes('data-context-action="paste"'))this.paste=this.root.appendChild(new Element('paste'));
      if(markup.includes('data-context-action="new"')){
        this.newButton=this.root.appendChild(new Element('new'));
        this.sub=this.appendChild(new Element('sub'));this.sub.hidden=true;
        for(const action of ['folder','upload','note'])this.sub.appendChild(new Element(action));
        this.uploadButton=this.sub.children[1];
        this.upload=this.appendChild(new Element('upload-panel'));this.upload.hidden=true;
        for(const action of ['upload-files','upload-folder'])this.upload.appendChild(new Element(action));
      }
    }
    querySelectorAll(sel){return sel===':scope > button'?this.children:[];}
    querySelector(sel){
      if(sel==='.workspace-context-panel')return this.root;
      if(sel==='.workspace-context-submenu')return this.sub;
      if(sel==='.workspace-context-upload')return this.upload;
      if(sel==='[data-context-action="upload"]')return this.uploadButton;
      if(sel==='[data-context-action="new"]')return this.newButton;
      if(sel==='[data-context-action="refresh"]')return this.refresh;
      if(sel==='[data-context-action="paste"]')return this.paste;
      if(sel==='button')return this.children[0];
      return this.buttons?.[sel];
    }
  }
  const page=new Element();page.buttons={};
  for(const id of ['workspaceNewFolderBtn','workspaceNewNoteBtn','workspaceUploadBtn'])page.buttons['#'+id]=new Element();
  for(const choice of ['files','folder'])page.buttons['#workspaceUploadMenu [data-upload-choice="'+choice+'"]']=new Element();
  const doc=new Element(),win=new Element();win.innerWidth=1000;win.innerHeight=700;win.getSelection=()=>({toString:()=>''});
  doc.createElement=()=>new Element();
  const loads=[], quickCreates=[];
  const timers=new Map();let nextTimer=0;
  const context={setTimeout:fn=>{timers.set(++nextTimer,fn);return nextTimer;},clearTimeout:id=>timers.delete(id),document:doc,window:win,Element,activeWorkspaceFolderId:9,accessState:{mode},setupMode:()=>context.accessState.mode==='setup',loadWorkspaceFolder:id=>loads.push(id)};
  vm.createContext(context);vm.runInContext(block,context);
  function open(target=page){
    const e={target,clientX:x,clientY:y,preventDefault(){this.defaultPrevented=true}};
    context.showWorkspaceContextMenu(e,page,9,manage,()=>quickCreates.push(9),()=>{});return e;
  }
  const menu=()=>page.children[0];
  return {page,doc,win,context,loads,quickCreates,open,menu,Element,tick(){const pending=[...timers.values()];timers.clear();pending.forEach(fn=>fn());}};
}
test('Folder opens the inline editor; Note opens the note editor; Upload opens the chosen picker directly; Refresh reloads',()=>{
  const f=fixture();
  for(const [action,id] of [['folder','#workspaceNewFolderBtn'],['note','#workspaceNewNoteBtn'],['upload-files','#workspaceUploadMenu [data-upload-choice="files"]'],['upload-folder','#workspaceUploadMenu [data-upload-choice="folder"]']]){
    assert.equal(f.open().defaultPrevented,true);
    const m=f.menu();m.newButton.handlers.mouseenter();
    assert.equal(m.sub.hidden,false);
    assert.ok(m.root.getBoundingClientRect().right<=1000);
    assert.ok(m.sub.getBoundingClientRect().bottom<=700);
    let panel=m.sub;
    if(action.startsWith('upload-')){
      assert.equal(m.upload.hidden,true);
      m.uploadButton.handlers.mouseenter();
      assert.equal(m.upload.hidden,false);panel=m.upload;
      assert.ok(panel.getBoundingClientRect().left>=0);
      assert.ok(panel.getBoundingClientRect().right<=1000);
      assert.ok(panel.getBoundingClientRect().bottom<=700);
    }
    m.handlers.click({target:panel.children.find(e=>e.action===action)});
    if(action==='folder'){assert.deepEqual(f.quickCreates,[9]);assert.equal(f.page.buttons[id].clicked,undefined);}
    else assert.equal(f.page.buttons[id].clicked,true);
    assert.equal(f.menu(),undefined);
  }
  assert.equal(f.page.buttons['#workspaceUploadBtn'].clicked,undefined);
  f.open();const m=f.menu();m.handlers.click({target:m.refresh});assert.deepEqual(f.loads,[9]);
});
test('view-only and read-only folders show Refresh only',()=>{
  for(const options of [{manage:false},{mode:'read_only'}]){
    const f=fixture(options);f.open();assert.ok(f.menu().refresh);assert.equal(f.menu().newButton,undefined);
  }
});
test('no interception on entry/input controls, setup or stale folder; escape and outside clicks dismiss',()=>{
  const f=fixture();const target=new f.Element();target.excluded=true;
  assert.equal(f.open(target).defaultPrevented,undefined);
  f.context.activeWorkspaceFolderId=10;assert.equal(f.open().defaultPrevented,undefined);
  f.context.activeWorkspaceFolderId=9;f.context.accessState.mode='setup';assert.equal(f.open().defaultPrevented,undefined);
  f.context.accessState.mode='full';f.open();f.doc.handlers.keydown({key:'Escape',preventDefault(){}});assert.equal(f.menu(),undefined);
  f.open();f.doc.handlers.pointerdown({target:new f.Element()});assert.equal(f.menu(),undefined);
});
test('a permission downgrade or navigation while menu is open blocks actions',()=>{
  for(const change of [f=>{f.context.accessState.mode='read_only'},f=>{f.context.activeWorkspaceFolderId=10},f=>{f.page.isConnected=false}]){
    const f=fixture();f.open();const m=f.menu();change(f);m.handlers.click({target:m.sub.children[0]});assert.equal(f.page.buttons['#workspaceNewFolderBtn'].clicked,undefined);assert.deepEqual(f.quickCreates,[]);
  }
});

function folderMenuFixture({configure=true,manage=true,admin=true,mode='full'}={}){
  const dispatched=[];
  let created;
  const folder={id:42,menu_name:'Wowowowo',menu_type:'folder',menu_scope:'company',can_manage:configure,can_manage_content:manage};
  const page={isConnected:true,appendChild(menu){created=menu;}};
  const context={
    activeWorkspaceFolderId:9,setupMode:()=>context.mode==='setup',canWriteWorkspace:()=>!['setup','read_only'].includes(context.mode),mode,workspaceContextMenu:null,
    isCompanyAdmin:()=>admin,
    window:{innerWidth:1000,innerHeight:700},
    closeWorkspaceContextMenu(){context.workspaceContextMenu=null;},
    showCustomModal(...args){assert.equal(context.workspaceContextMenu,null);dispatched.push('properties');assert.deepEqual(args,[folder]);},
    document:{createElement(){
      return {handlers:{},addEventListener(e,fn){this.handlers[e]=fn;},firstElementChild:{offsetWidth:176,offsetHeight:180,style:{},querySelector(){return {focus(){}}}}};
    }}
  };
  const sourceBlock=source.slice(source.indexOf('  function showWorkspaceFolderContextMenu('),source.indexOf('  function startWorkspaceFolderRename('));
  const permissionCheck=source.slice(source.indexOf('  const canEditContentFolder='),source.indexOf('  const canWriteWorkspace='));
  vm.createContext(context);vm.runInContext(permissionCheck+sourceBlock,context);
  const actions=Object.fromEntries(['open','rename','copy','delete'].map(action=>[action,()=>dispatched.push(action)]));
  return {context,folder,page,dispatched,open(){
    context.showWorkspaceFolderContextMenu({clientX:950,clientY:680,preventDefault(){this.prevented=true;}},page,9,folder,actions);
    return created;
  },click(menu,action,disabled=false){
    menu.handlers.click({target:{closest(){return {disabled,dataset:{contextAction:action}};}}});
  }};
}

test('Folder Properties opens the existing settings editor directly for administrators and delegated content managers',()=>{
  for(const options of [
    {configure:true,manage:true,admin:true},
    {configure:false,manage:true,admin:false},
    {configure:true,manage:true,admin:false,mode:'grace'}
  ]){
    const f=folderMenuFixture(options);
    for(const action of ['open','rename','copy','delete','properties']){
      const menu=f.open();
      assert.doesNotMatch(menu.innerHTML,new RegExp('data-context-action="'+action+'" disabled'));
      f.click(menu,action);
    }
    assert.deepEqual(f.dispatched,['open','rename','copy','delete','properties']);
  }
});
test('Folder Properties and mutations are disabled for view-only or subscription read-only users',()=>{
  for(const options of [{configure:false,manage:false,admin:false},{mode:'read_only'}]){
    const f=folderMenuFixture(options);
    for(const action of ['open','rename','copy','delete','properties']){
      const menu=f.open();
      if(action!=='open')assert.match(menu.innerHTML,new RegExp('data-context-action="'+action+'" disabled'));
      // Force a click to exercise the independent dispatch-time guard.
      f.click(menu,action);
    }
    assert.deepEqual(f.dispatched,['open']);
  }
});
test('Folder Properties cannot open after a subscription downgrade, permission loss or stale navigation',()=>{
  for(const change of [
    f=>{f.context.mode='read_only';},
    f=>{f.folder.can_manage=false;f.folder.can_manage_content=false;},
    f=>{f.context.activeWorkspaceFolderId=10;},
    f=>{f.page.isConnected=false;}
  ]){
    const f=folderMenuFixture();const menu=f.open();change(f);
    f.click(menu,'properties');
    assert.deepEqual(f.dispatched,[]);
  }
});
test('The shared editor uses the folder name in its heading and preserves other menu headings',()=>{
  const heading=source.slice(source.indexOf('    const editingFolder=menu?.menu_type'),source.indexOf('    if (customSaveButton) customSaveButton.textContent = menu'));
  assert.ok(heading.length>0);
  const subtitle={},customTitle={};
  const context={customTitle,isFlowchartMenu:m=>m?.menu_type==='module'&&m.target_url==='/flowchart.html',isDocumentMenu:m=>m?.menu_type==='module'&&m.target_url==='/document.html',document:{getElementById(id){assert.equal(id,'customMenuSubtitle');return subtitle;}}};
  vm.createContext(context);
  for(const [menu,parentFolder,expected,hidden,flowchart=false] of [
    [{menu_type:'folder',menu_name:'RMU & Cable'},null,'RMU & Cable Properties',true],
    [{menu_type:'folder',menu_name:'<Folder>'},null,'<Folder> Properties',true],
    [{menu_type:'link',menu_name:'Link'},null,'Link Settings',false],
    [{menu_type:'module',menu_name:'Module'},null,'Menu Settings',false],
    [{menu_type:'module',menu_name:'Flowchart',target_url:'/flowchart.html'},null,'Flowchart Properties',true],
    [null,{menu_name:'Drawing'},'New Folder',false],
    [null,null,'Add Custom Menu',false],
    [null,null,'Add Flowchart',false,true],
    [{menu_type:'module',menu_name:'Report',target_url:'/document.html'},null,'Report Properties',true],
    [null,null,'Add Document',false,'document']
  ]){
    Object.assign(context,{menu,parentFolder,flowchart,creatingDocument:flowchart==='document'});
    vm.runInContext('{'+heading+'}',context);
    assert.equal(customTitle.textContent,expected);
    assert.equal(subtitle.hidden,hidden);
    if(hidden)assert.equal(subtitle.textContent,'');
  }
  assert.doesNotMatch(source,/showWorkspaceFolderProperties|workspace-folder-properties/);
});

test('New flyout allows pointer transit, closes on sibling hover/focus and closes after leaving both panels',()=>{
  const f=fixture();f.open();const m=f.menu();
  m.newButton.handlers.mouseenter();assert.equal(m.sub.hidden,false);
  m.newButton.handlers.mouseleave();m.sub.handlers.mouseenter();f.tick();
  assert.equal(m.sub.hidden,false,'Moving into flyout cancels delayed close');
  m.paste.handlers.mouseenter();assert.equal(m.sub.hidden,true);assert.equal(m.newButton['aria-expanded'],'false');
  m.newButton.handlers.mouseenter();m.refresh.handlers.mouseenter();assert.equal(m.sub.hidden,true);
  m.newButton.handlers.mouseenter();m.sub.handlers.mouseenter();m.sub.handlers.mouseleave();m.handlers.mouseleave();
  assert.equal(m.sub.hidden,false);f.tick();assert.equal(m.sub.hidden,true);
  m.newButton.handlers.mouseenter();m.newButton.handlers.mouseleave();m.newButton.handlers.mouseenter();f.tick();
  assert.equal(m.sub.hidden,false,'Returning to New cancels delayed close');
  m.paste.handlers.focus();assert.equal(m.sub.hidden,true);
});

test('Upload third level opens on hover and click, preserves pointer transit and hides on sibling hover',()=>{
  const f=fixture();f.open();const m=f.menu();
  m.newButton.handlers.mouseenter();
  m.uploadButton.handlers.mouseenter();assert.equal(m.upload.hidden,false);
  m.uploadButton.handlers.mouseleave();m.sub.handlers.mouseleave();m.upload.handlers.mouseenter();f.tick();
  assert.equal(m.upload.hidden,false);assert.equal(m.sub.hidden,false);
  m.sub.children.find(e=>e.action==='note').handlers.mouseenter();assert.equal(m.upload.hidden,true);
  m.handlers.click({target:m.uploadButton});assert.equal(m.upload.hidden,false);
  m.refresh.handlers.mouseenter();assert.equal(m.sub.hidden,true);assert.equal(m.upload.hidden,true);
});
