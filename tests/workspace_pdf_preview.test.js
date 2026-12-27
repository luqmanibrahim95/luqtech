'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'../public');
const source=fs.readFileSync(path.join(root,'js/dashboard.js'),'utf8');
const css=fs.readFileSync(path.join(root,'css/dashboard_v2.css'),'utf8');
const extract=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
const code=[
  extract('  function escapeWorkspaceHtml(', '  function setWorkspaceActive('),
  extract('  function workspaceExplorerIcon(', '  function workspaceExplorerButton('),
  extract('  async function openWorkspacePdf(', '  function formatWorkspaceSize(')
].join('\n');

function node(){
  const handlers=new Map(),attributes=new Map(),classes=new Set();
  return {hidden:false,disabled:false,isConnected:true,scrollWidth:100,scrollLeft:0,
    classList:{contains:n=>classes.has(n),toggle(n,on){on?classes.add(n):classes.delete(n);}},
    setAttribute:(n,v)=>attributes.set(n,v),getAttribute:n=>attributes.get(n),
    addEventListener(name,fn,{signal}={}){
      handlers.set(name,fn);
      signal?.addEventListener('abort',()=>{if(handlers.get(name)===fn)handlers.delete(name);},{once:true});
    },
    fire(name,event={}){return handlers.get(name)?.(event);},
    focus(){this.focused=true;},
    remove(){this.isConnected=false;}
  };
}

function fixture({writable=true,manage=true,confirm=true,response,folderId=2}={}){
  const page=node(),doc=node(),back=node(),address=node(),download=node(),remove=node(),full=node();
  const calls={loads:[],routes:[],navigations:[],fetches:[],confirms:[],alerts:[]};
  const selectors={'.workspace-breadcrumb':address,'#pdfBackBtn':back,'#pdfDownloadBtn':download,'#pdfDeleteBtn':remove,'#pdfFullscreenBtn':full};
  page.querySelector=n=>selectors[n];
  let html='';
  const panel={
    set innerHTML(markup){html=markup;remove.hidden=/<button type="button" hidden class="workspace-command-btn workspace-pdf-delete"/.test(markup);},
    querySelector:n=>n==='.workspace-pdf-viewer'?page:null
  };
  const routeLifetime=new AbortController();
  const ctx={AbortController,document:doc,mainContent:panel,activeWorkspaceFolderId:folderId,
    routeLifetime,workspacePdfBinding:null,workspacePdfRefresh:null,workspaceDropBinding:null,
    customMenus:[
      {id:1,menu_name:'SGP & documents',menu_type:'folder',parent_id:null,can_manage_content:true},
      {id:2,menu_name:'CLOU',menu_type:'folder',parent_id:1,can_manage_content:manage}
    ],allowed:true,writable,setup:false,
    closeWorkspaceContextMenu(){},
    visibleFolder(id){return ctx.allowed&&ctx.customMenus.some(m=>m.id===id&&m.menu_type==='folder');},
    canWriteWorkspace(){return ctx.writable;},
    setupMode(){return ctx.setup;},
    loadWorkspaceFolder(id){calls.loads.push(id);ctx.workspacePdfBinding?.abort();page.remove();},
    openWorkspaceRoute(id){calls.routes.push(id);routeLifetime.abort();page.remove();},
    navigate(...args){calls.navigations.push(args);routeLifetime.abort();},
    fetch:async(url,options)=>{calls.fetches.push({url,method:options.method});return response?response():{ok:true,json:async()=>({success:true})};},
    window:{confirm(s){calls.confirms.push(s);return confirm;},alert(s){calls.alerts.push(s);}}
  };
  vm.createContext(ctx);vm.runInContext(code,ctx);
  return {ctx,calls,page,doc,back,address,download,remove,full,routeLifetime,
    html:()=>html,open:(id=20,name='Technical & "Drawing".pdf')=>ctx.openWorkspacePdf(id,name),
    crumb:id=>address.fire('click',{target:{closest:()=>({dataset:{pdfCrumbId:String(id)}})}})};
}

test('PDF preview uses native authenticated iframe/download, escaped title and clickable actual folder path with icon-only actions',async()=>{
  const f=fixture();await f.open();
  assert.match(f.html(),/src="\/api\/workspace\/preview\/20"/);
  assert.match(f.html(),/href="\/api\/workspace\/download\/20"/);
  assert.match(f.html(),/Technical &amp; &quot;Drawing&quot;\.pdf/);
  assert.match(f.html(),/data-pdf-crumb-id="1"[^>]*>SGP &amp; documents/);
  assert.match(f.html(),/data-pdf-crumb-id="2"[^>]*>CLOU/);
  for(const [id,title] of [['pdfBackBtn','Back to folder'],['pdfDownloadBtn','Download file'],['pdfDeleteBtn','Delete file'],['pdfFullscreenBtn','Full screen']]){
    const match=f.html().match(new RegExp('id="'+id+'"[^>]*title="'+title+'"[^>]*aria-label="'+title+'"[^>]*>\\s*<svg'));
    assert.ok(match,id+' must have accessible icon, no text');
  }
  assert.equal(f.address.scrollLeft,100);
  assert.equal(f.calls.fetches.length,0);
});

test('Back and current-folder breadcrumb return without extra history; ancestor breadcrumb navigates only to accessible path',async()=>{
  let f=fixture();await f.open();f.back.fire('click');assert.deepEqual(f.calls.loads,[2]);
  f=fixture();await f.open();f.crumb(2);assert.deepEqual(f.calls.loads,[2]);
  f=fixture();await f.open();f.crumb(9);assert.deepEqual(f.calls.routes,[]);
  f.crumb(1);assert.deepEqual(f.calls.routes,[1]);
});

test('Full screen toggles the same page, updates accessible state, Escape restores layout and route abort cleans up',async()=>{
  const f=fixture();await f.open();const html=f.html();
  f.full.fire('click');
  assert.equal(f.page.classList.contains('is-pdf-fullscreen'),true);
  assert.equal(f.full.title,'Exit full screen');assert.equal(f.full.getAttribute('aria-pressed'),'true');
  assert.equal(f.html(),html,'No iframe reconstruction');
  f.doc.fire('keydown',{key:'Escape'});
  assert.equal(f.page.classList.contains('is-pdf-fullscreen'),false);
  assert.equal(f.full.getAttribute('aria-pressed'),'false');assert.equal(f.full.focused,true);
  f.full.fire('click');f.routeLifetime.abort();
  assert.equal(f.page.classList.contains('is-pdf-fullscreen'),false);
  assert.equal(f.ctx.workspacePdfRefresh,null);assert.equal(f.ctx.workspacePdfBinding,null);
});

test('Read-only subscription or folder permission hides delete, download remains available, and live downgrade prevents mutation',async()=>{
  for(const options of [{writable:false},{manage:false}]){
    const f=fixture(options);await f.open();assert.equal(f.remove.hidden,true);
    await f.remove.fire('click');assert.equal(f.calls.fetches.length,0);
    let blocked=false;f.download.fire('click',{preventDefault(){blocked=true;}});assert.equal(blocked,false);
  }
  const f=fixture();await f.open();f.ctx.writable=false;f.ctx.workspacePdfRefresh();
  assert.equal(f.remove.hidden,true);await f.remove.fire('click');assert.equal(f.calls.confirms.length,0);
  f.ctx.writable=true;f.ctx.workspacePdfRefresh();assert.equal(f.remove.hidden,false);
  f.ctx.allowed=false;let blocked=false;f.download.fire('click',{preventDefault(){blocked=true;}});assert.equal(blocked,true);f.ctx.workspacePdfRefresh();
  assert.equal(f.page.isConnected,false);assert.deepEqual(f.calls.navigations,[['workspacehome',true]]);
  const setup=fixture();await setup.open();setup.ctx.allowed=false;setup.ctx.setup=true;setup.ctx.workspacePdfRefresh();
  assert.deepEqual(setup.calls.navigations,[['access',true]]);
});

test('Delete confirmation, exact existing endpoint, server errors and stale navigation remain safe',async()=>{
  let f=fixture({confirm:false});await f.open();await f.remove.fire('click');assert.equal(f.calls.fetches.length,0);assert.equal(f.calls.confirms.length,1);
  f=fixture();await f.open();await f.remove.fire('click');assert.deepEqual(f.calls.fetches,[{url:'/api/workspace/items/20',method:'DELETE'}]);assert.deepEqual(f.calls.loads,[2]);
  f=fixture({response:async()=>({ok:false,json:async()=>({success:false,message:'Denied'})})});
  await f.open();await f.remove.fire('click');assert.deepEqual(f.calls.alerts,['Denied']);assert.equal(f.remove.disabled,false);assert.deepEqual(f.calls.loads,[]);
  let release;const pending=new Promise(r=>release=r);f=fixture({response:()=>pending});await f.open();
  const deletion=f.remove.fire('click');assert.equal(f.remove.disabled,true);
  await f.remove.fire('click');assert.equal(f.calls.fetches.length,1);
  f.routeLifetime.abort();release({ok:true,json:async()=>({success:true})});await deletion;assert.deepEqual(f.calls.loads,[]);
});

test('Adaptive CSS scopes full-width, measured remaining height and sidebar focus mode to PDF only',()=>{
  assert.match(css,/\.center-panel:has\(> \.workspace-pdf-viewer\)\{[^}]*padding-inline:24px;[^}]*overflow:clip;/);
  assert.match(css,/\.workspace-pdf-viewer\{[^}]*max-width:none;[^}]*height:100%;[^}]*min-height:0;/);
  assert.match(css,/\.workspace-pdf-frame\{[^}]*flex:1 1 0;[^}]*min-height:0;/);
  assert.match(css,/#appLayout:has\(> #mainContent > \.workspace-pdf-viewer\.is-pdf-fullscreen\) > #appSidebar\{display:none\}/);
  assert.match(css,/\.workspace-pdf-filename\{[^}]*text-overflow:ellipsis/);
  assert.match(css,/\.workspace-pdf-delete:hover:not\(:disabled\)\{[^}]*color:#b42318/);
  assert.doesNotMatch(css,/\.workspace-pdf-viewer\{[^}]*max-width:1400px/);
});
