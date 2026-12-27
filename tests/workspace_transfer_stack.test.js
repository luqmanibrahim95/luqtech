'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../public');
const html=fs.readFileSync(path.join(root,'dashboard.html'),'utf8');
const css=fs.readFileSync(path.join(root,'css/dashboard_v2.css'),'utf8');
test('Upload, delete and download status panels share a persistent bottom-right stack',()=>{
  const stack=html.match(/<div class="workspace-transfer-stack">([\s\S]*?)\n  <\/div>/)?.[1];
  assert.ok(stack);
  for(const id of ['workspaceUploadPanel','workspaceDeletePanel','workspaceDownloadPanel']){
    assert.match(stack,new RegExp('<aside[^>]*id="'+id+'"[^>]*hidden>'));
    assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1);
  }
  assert.match(css,/\.workspace-transfer-stack\{[^}]*position:fixed;right:24px;bottom:24px;[^}]*flex-direction:column-reverse;gap:10px;[^}]*pointer-events:none;/);
  assert.match(css,/\.workspace-upload-panel\{[^}]*position:static;flex:0 1 auto;min-height:0;[^}]*overflow:auto;pointer-events:auto;/);
  assert.match(css,/@media\(max-width:800px\)\{\s*\.workspace-transfer-stack\{right:16px;bottom:16px\}/);
  assert.doesNotMatch(css,/\.workspace-download-panel\{[^}]*left:/);
});
