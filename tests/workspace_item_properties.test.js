'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'../public');
const source=fs.readFileSync(path.join(root,'js/dashboard.js'),'utf8');
const code=source.slice(source.indexOf('  function showWorkspaceItemProperties('),source.indexOf('  // A batch is deliberately sequential:'));
const css=fs.readFileSync(path.join(root,'css/dashboard_v2.css'),'utf8');
function fixture({name='Sample.pdf',type='file',writable=true}={}){
  const writes=[],loads=[],input={focus(){this.focused=true;},select(){this.selected=true;}},save={},error={hidden:true};
  const form={elements:{itemName:input},querySelector:s=>s==='[type="submit"]'?save:error,addEventListener(e,fn){this[e]=fn;}};
  const dialog={
    querySelector:()=>form,querySelectorAll:()=>[],setAttribute(){},addEventListener(){},
    showModal(){this.open=true;},close(){this.open=false;},remove(){}
  };
  const page={isConnected:true,appendChild(){}},folder={id:9,menu_name:'Documents'};
  const ctx={
    activeWorkspaceFolderId:9,workspaceDeleteBusy:false,workspaceUploadBusy:false,workspacePasteBusy:false,
    workspaceDropBinding:null,setupMode:()=>false,document:{createElement:()=>dialog},
    escapeWorkspaceHtml:s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'),
    getWorkspacePath:()=>[folder],formatWorkspaceSize:()=> '1 KB',loadWorkspaceFolder:id=>loads.push(id),
    fetch:async(url,opts)=>{writes.push([url,opts.method,JSON.parse(opts.body)]);return {ok:true,json:async()=>({success:true})};}
  };
  vm.createContext(ctx);vm.runInContext(code,ctx);
  ctx.showWorkspaceItemProperties(page,folder,{entry_type:type,id:20,display_name:name},()=>writable,writable);
  return {ctx,input,save,error,dialog,writes,loads,async submit(value){input.value=value;await form.submit({preventDefault(){}});}};
}
test('File properties shows editable basename and fixed escaped original extension; sends full name and refreshes after success',async()=>{
  for(const [name,base,ext,typed,expected] of [
    ['Sample.pdf','Sample','.pdf','Renamed File','Renamed File.pdf'],
    ['Image.PNG','Image','.PNG','Picture.png','Picture.PNG'],
    ['archive.tar.gz','archive.tar','.gz','archive.v2.tar','archive.v2.tar.gz'],
    ['a.pdf','a','.pdf','a.v2','a.v2.pdf'],
    ['a.pdf','a','.pdf','test.exe','test.exe.pdf'],
    ['x.<tag>','x','.&lt;tag&gt;','new','new.<tag>']
  ]){
    const f=fixture({name});assert.equal(f.input.value,base);assert.equal(f.input.selected,true);
    assert.ok(f.dialog.innerHTML.includes('class="workspace-properties-extension">'+ext+'</span>'));
    await f.submit(typed);
    assert.deepEqual(f.writes,[['/api/workspace/9/items/20/rename','PUT',{item_name:expected,expected_name:name}]]);
    assert.deepEqual(f.loads,[9]);assert.equal(f.dialog.open,false);
  }
});
test('Notes, extensionless names and dotfiles keep their existing name editing behaviour',async()=>{
  for(const [type,name,typed] of [['note','Meeting.notes','New.note'],['file','README','INSTRUCTIONS'],['file','.hidden','.new']]){
    const f=fixture({name,type});assert.equal(f.input.value,name);assert.doesNotMatch(f.dialog.innerHTML,/workspace-properties-extension/);
    await f.submit(typed);assert.equal(f.writes[0][2].item_name,typed);
  }
});
test('No write for unchanged, blank, invalid or oversized name, or permission downgrade',async()=>{
  for(const [value,invalid] of [['Sample',false],['Sample.pdf',false],['',true],['.pdf',true],['..',true],['x'.repeat(177),true]]){
    const f=fixture();await f.submit(value);assert.equal(f.writes.length,0);
    assert.equal(f.dialog.open,invalid);assert.equal(f.error.hidden,!invalid);
  }
  const f=fixture({writable:false});assert.match(f.dialog.innerHTML,/required readonly/);
  await f.submit('New');assert.equal(f.writes.length,0);
  const g=fixture();g.ctx.workspaceUploadBusy=true;await g.submit('New');assert.equal(g.writes.length,0);
});
test('Properties has explicit viewport centering despite global margin reset and bounded overflow',()=>{
  assert.match(css,/\.workspace-item-properties\s*\{[^}]*position:\s*fixed;\s*inset:\s*0;\s*margin:\s*auto;\s*height:\s*fit-content;[^}]*max-height:\s*calc\(100dvh - 32px\);[^}]*overflow:\s*auto/);
});
