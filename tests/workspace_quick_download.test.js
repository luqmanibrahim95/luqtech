'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const source=read('public/js/dashboard.js'),css=read('public/css/dashboard_v2.css'),html=read('public/dashboard.html');
const ctx={};
vm.createContext(ctx);
vm.runInContext(source.slice(source.indexOf('  function escapeWorkspaceHtml('),source.indexOf('  function getWorkspacePath('))+
  source.slice(source.indexOf('  function workspaceEntryKey('),source.indexOf('  function showWorkspaceEntryMenu(')),ctx);
const folder={id:1,entry_type:'folder',display_name:'Folder'};
const file={id:1,entry_type:'file',display_name:'Report "&<>.pdf'};
const note={id:2,entry_type:'note',display_name:'Note'};
const chart={id:2,entry_type:'flowchart',display_name:'Flowchart'};

test('Quick download markup provides one accessible action per file/folder/flowchart; notes reserve space but do not get a new action',()=>{
  for(const entry of [folder,file,chart]){
    const markup=ctx.workspaceQuickDownloadMarkup(entry);
    assert.match(markup,/class="workspace-quick-download" title="Download" aria-label="Download /);
    assert.match(markup,/draggable="false" hidden/);
    assert.match(markup,/aria-hidden="true" focusable="false"/);
  }
  assert.match(ctx.workspaceQuickDownloadMarkup(file),/Report &quot;&amp;&lt;&gt;\.pdf/);
  assert.doesNotMatch(ctx.workspaceQuickDownloadMarkup(note),/<button/);
  assert.equal((source.match(/\$\{workspaceQuickDownloadMarkup\(entry\)\}/g)||[]).length,3);
});

test('Quick action is hidden on lost read access, disabled during deletion or another folder ZIP, and re-enabled on recovery',()=>{
  let readable=true;
  const canRead=()=>readable;
  const button={},row={querySelector:()=>button};
  function state(entry,archive=false,deleting=false){ctx.syncWorkspaceQuickDownload(row,entry,canRead,archive,deleting);return [button.hidden,button.disabled];}
  assert.deepEqual(state(folder),[false,false]);
  assert.deepEqual(state(folder,true),[false,true]);
  assert.deepEqual(state(chart,true),[false,true]);
  assert.deepEqual(state(file,true),[false,false]);
  assert.deepEqual(state(file,false,true),[false,true]);
  readable=false;assert.deepEqual(state(folder),[true,true]);
  readable=true;assert.deepEqual(state(folder),[false,false]);
  assert.deepEqual(state(note),[true,true]);
  assert.deepEqual(state(null),[true,true]);
  // Existing read-only subscriptions/users may download; there is no manage requirement.
  assert.equal(ctx.canWorkspaceQuickDownload(file,()=>true),true);
  assert.equal(ctx.canWorkspaceQuickDownload(file,()=>false),false);
});

test('Clicking the nested icon downloads just that row without changing selection or triggering open, even with modifiers and keyboard activation',()=>{
  const selection=ctx.createWorkspaceSelection(()=>true,()=>true);
  selection.setVisible([folder,file,note]);selection.choose('file:1');selection.choose('note:2');
  const handlers={},pageHandlers={},downloads=[],opens=[];
  let current=true,busy=false,rename=false,sync=0;
  const button={hidden:false,disabled:false};
  const row={querySelector:q=>q==='.workspace-inline-rename'&&rename?{}:null};
  const iconTarget={closest(q){if(q==='.workspace-quick-download')return button;if(q==='[data-workspace-entry-key]')return row;return null;}};
  const list={addEventListener:(name,fn)=>handlers[name]=fn};
  const page={addEventListener:(name,fn)=>pageHandlers[name]=fn};
  ctx.bindWorkspaceEntryInteractions({page,list,selection,entryFor:()=>folder,current:()=>current,isBusy:()=>busy,
    syncSelection:()=>sync++,openEntry:e=>opens.push(e),quickDownload:e=>downloads.push(e)});
  function fire(type,options={}){
    const e={target:iconTarget,button:0,detail:1,preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.stopped=true;},...options};
    handlers[type](e);return e;
  }
  const event=fire('click',{ctrlKey:true,shiftKey:true});
  assert.ok(event.defaultPrevented&&event.stopped);
  fire('click',{detail:2});fire('dblclick',{detail:2});
  assert.deepEqual(downloads,[folder]);assert.deepEqual(opens,[]);
  fire('click',{detail:0});assert.deepEqual(downloads,[folder,folder]);
  fire('click',{pointerType:'touch'});assert.equal(downloads.length,3);
  for(const flag of ['hidden','disabled']){button[flag]=true;fire('click');button[flag]=false;}
  rename=true;fire('click');rename=false;
  busy=true;fire('click');busy=false;
  current=false;fire('click');
  assert.equal(downloads.length,3);assert.deepEqual(opens,[]);assert.equal(sync,0);
  assert.deepEqual(Array.from(selection.visualEntries(),ctx.workspaceEntryKey),['file:1','note:2']);
  assert.match(source,/quickDownload:entry=>\{[\s\S]*?canWorkspaceQuickDownload\(entry,canRead\)[\s\S]*?download\(\[entry\]\);/);
});

test('Workspace-only fluid width, responsive padding, fixed action slot, hover/keyboard/touch styles and cache version are present',()=>{
  assert.match(css,/\.workspace-page\{width:100%;min-width:0;max-width:none;margin:0;/);
  assert.match(css,/\.center-panel:has\(> \.workspace-page\)\{padding-inline:24px\}/);
  assert.match(css,/@media\(max-width:760px\)\{\.center-panel:has\(> \.workspace-page\)\{padding-inline:16px\}\}/);
  assert.match(css,/\.workspace-quick-download-slot\{[^}]*flex:0 0 36px/);
  assert.match(css,/\.workspace-quick-download\{[^}]*opacity:0;pointer-events:none/);
  assert.match(css,/\.workspace-entry-row:hover \.workspace-quick-download,\.workspace-quick-download:focus-visible\{opacity:1;pointer-events:auto\}/);
  assert.match(css,/@media\(hover:none\),\(pointer:coarse\)\{[\s\S]*?\.workspace-quick-download\{[^}]*opacity:1;pointer-events:auto/);
  assert.match(html,/css\/dashboard_v2\.css\?v=workspace-notes-upload-1\.0/);
  assert.match(html,/js\/dashboard\.js\?v=workspace-notes-upload-1\.0/);
});
