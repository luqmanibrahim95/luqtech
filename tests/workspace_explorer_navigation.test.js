'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../public/js/dashboard.js'),'utf8');
const historySource=source.slice(source.indexOf('  const workspaceHistoryRoutes='),source.indexOf('  // Same-document routes keep'));
function fixture(){
  const stack=[{url:'http://test/dashboard.html?page=workspace&folder=1',state:null}];
  let index=0;
  const visible=new Set([1,2,3]);
  const history={
    get state(){return stack[index].state;},
    pushState(state,_,url){stack.splice(++index);stack.push({state,url});},
    replaceState(state,_,url){stack[index]={state,url};},
    back(){index--;},forward(){index++;}
  };
  const ctx={history,URL,visibleFolder:id=>visible.has(id)};
  vm.createContext(ctx);vm.runInContext(historySource,ctx);
  const route=(id,replace=false)=>ctx.recordWorkspaceHistory(new URL('http://test/dashboard.html?page=workspace&folder='+id),replace);
  return {history,visible,ctx,route,stack};
}
test('Explorer back/forward uses actual same-document history, without duplicate entries on replacement',()=>{
  const f=fixture(),dest=f.ctx.workspaceHistoryDestination;
  f.route(1,true);assert.equal(dest(-1),null);assert.equal(dest(1),null);
  f.route(2);assert.equal(dest(-1),1);assert.equal(dest(1),null);
  f.route(3);assert.equal(dest(-1),2);
  f.history.back();assert.equal(dest(-1),1);assert.equal(dest(1),3);
  f.history.forward();assert.equal(dest(-1),2);
  f.history.back();f.route(1);assert.equal(dest(1),null);assert.equal(dest(-1),2);
  f.route(3,true);assert.equal(f.stack.length,3);assert.equal(dest(-1),2);
});
test('Explorer cannot navigate to unknown, inaccessible or non-workspace routes',()=>{
  const f=fixture(),dest=f.ctx.workspaceHistoryDestination;
  f.route(1,true);f.route(2);
  f.visible.delete(1);assert.equal(dest(-1),null);
  f.ctx.recordWorkspaceHistory(new URL('http://test/dashboard.html?page=billing'),false);
  f.route(3);assert.equal(dest(-1),null);
  f.history.back();assert.equal(dest(1),3);
});
test('Compact Explorer keeps real actions, address/search adjacency and status outside command bar',()=>{
  const render=source.slice(source.indexOf('  function renderWorkspace(data)'),source.indexOf('  async function openWorkspacePdf'));
  const markup=render.slice(0,render.indexOf('    const page ='));
  assert.doesNotMatch(markup,/workspace-heading|LUQTECH WORKSPACE|Urus folder, dokumen/);
  assert.match(markup,/workspace-navigation-row[\s\S]*workspace-breadcrumb[\s\S]*workspaceSearch/);
  for(const id of ['workspaceNewFolderBtn','workspaceNewNoteBtn','workspaceSelectAll','workspaceClearSelected','workspacePaste','workspaceDownloadSelected','workspaceCopySelected','workspaceDeleteSelected'])assert.ok(markup.includes(id),id);
  assert.match(markup,/workspaceUploadMenu[\s\S]*workspaceNewFolderBtn[\s\S]*data-upload-choice="files"[\s\S]*data-upload-choice="folder"[\s\S]*workspaceNewNoteBtn/);
  assert.match(markup,/workspaceDropZone[\s\S]*workspace-explorer-status[\s\S]*workspaceEntryCount[\s\S]*workspaceSelectedCount/);
  assert.match(render,/pasteSelected.disabled=!current\(\)\|\|!canPasteWorkspaceFolder\(folder\)/);
  assert.match(render,/deleteSelected.disabled=!count\|\|writeBusy\(\)/);
  assert.match(render,/downloadSelected.addEventListener\('click',\(\)=>download\(selection.visualEntries\(\)\)\)/);
});

test('Explorer V1.1 keeps the list scroll and drop overlay separate from header/footer and scopes account layering',()=>{
  const css=fs.readFileSync(path.join(__dirname,'../public/css/dashboard_v2.css'),'utf8');
  const render=source.slice(source.indexOf('  function renderWorkspace(data)'),source.indexOf('  async function openWorkspacePdf'));
  assert.match(render,/id="workspaceDropZone">\s*<div class="workspace-list-scroll"[^>]*>\s*<div class="workspace-entry-list" id="workspaceEntryList"><\/div>\s*<div class="workspace-parent-drop workspace-parent-drop-side"[^>]*>[\s\S]*?<\/div>\s*<\/div>\s*<div class="workspace-drop-overlay"/);
  assert.match(render,/id="workspaceDropOverlay"[^>]*><\/div>\s*<\/div>\s*<div class="workspace-status"[^>]*><\/div>\s*<footer class="workspace-explorer-status"/);
  assert.match(css,/\.center-panel:has\(> \.workspace-page\)\{\s*overflow:hidden;\s*overflow:clip;/);
  assert.match(css,/\.center-panel > \.workspace-page\{\s*height:100%;\s*min-height:0;/);
  assert.match(css,/\.workspace-page > \.workspace-unified-section\{[^}]*flex:1 1 0;[^}]*min-height:0;[^}]*isolation:isolate;/);
  assert.match(css,/\.workspace-list-scroll\{[^}]*min-height:0;[^}]*overflow:auto;/);
  assert.match(css,/\.workspace-explorer-status\{position:static;[^}]*flex:none;/);
  assert.match(css,/body:has\(#mainContent > \.workspace-page\) > \.header\{z-index:50\}/);
});

test('Explorer V1.3 keeps explicit parent drop surfaces invisible and the sticky rail inside the scroll viewport',()=>{
  const css=fs.readFileSync(path.join(__dirname,'../public/css/dashboard_v2.css'),'utf8');
  assert.match(css,/\.workspace-list-scroll\{[^}]*display:flex;[^}]*scrollbar-gutter:stable;/);
  assert.match(css,/\.workspace-parent-drop-side\{[^}]*height:100%;[^}]*position:sticky;[^}]*top:0;/);
  assert.match(css,/\.workspace-parent-drop\.is-parent-drop-ready,\s*\.workspace-parent-drop\.is-parent-drop-active\{\s*opacity:0;/);
});
