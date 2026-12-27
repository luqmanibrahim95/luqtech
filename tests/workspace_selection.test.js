'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../public/js/dashboard.js'),'utf8');
const code=source.slice(source.indexOf('  function workspaceEntryKey('),source.indexOf('  function renderWorkspace(data)'));
const ctx={};vm.createContext(ctx);vm.runInContext(code,ctx);
const rows=[
  {id:1,entry_type:'folder',display_name:'Folder'},
  {id:1,entry_type:'file',display_name:'File'},
  {id:2,entry_type:'folder',display_name:'Locked'},
  {id:2,entry_type:'note',display_name:'Note'}
];
const keys=selection=>Array.from(selection.entries(),ctx.workspaceEntryKey);
test('Typed selection supports toggle, Shift range, Ctrl add, and excludes unmanageable rows',()=>{
  const s=ctx.createWorkspaceSelection(e=>e.display_name!=='Locked');s.setVisible(rows);
  s.choose('folder:1');s.choose('note:2',{range:true});assert.deepEqual(keys(s),['folder:1','file:1','note:2']);
  s.choose('file:1',{add:true});assert.deepEqual(keys(s),['folder:1','note:2']);
  s.choose('folder:2');assert.deepEqual(keys(s),['folder:1','note:2']);
  s.clear();s.all();assert.deepEqual(keys(s),['folder:1','file:1','note:2']);
  s.clear();assert.deepEqual(keys(s),[]);
});
test('Filter or permission change removes selected entries instead of deleting hidden items',()=>{
  let allowed=true;
  const s=ctx.createWorkspaceSelection(e=>allowed&&e.display_name!=='Locked');s.setVisible(rows);s.all();
  s.setVisible(rows.slice(1));assert.deepEqual(keys(s),['file:1','note:2']);
  allowed=false;assert.deepEqual(keys(s),[]);
});
const good=()=>({ok:true,status:200,json:async()=>({success:true,folders:1,items:2,cleanup_warnings:0})});
const denied=()=>({ok:false,status:403,json:async()=>({success:false,message:'Manage required'})});
test('Queue reports exact successes and denied entries, does not retry or overlap',async()=>{
  const calls=[];let active=0;
  const result=await ctx.runWorkspaceDeletionQueue(rows,{current:()=>true,canSelect:()=>true,
    report(){},async remove(e){
      calls.push(e.display_name);active++;assert.equal(active,1);await Promise.resolve();active--;
      return e.id===2&&e.entry_type==='folder'?denied():good();
    }});
  assert.deepEqual(calls,rows.map(e=>e.display_name));assert.equal(result.done,3);assert.equal(result.folders,3);assert.equal(result.items,6);
  assert.match(result.failed[0],/Locked/);
});
test('Queue stops on navigation, permission downgrade, subscription rejection and ambiguous result',async()=>{
  for(const mode of ['route','permission','billing','network','server']){
    let n=0,valid=true;
    const result=await ctx.runWorkspaceDeletionQueue(rows,{current:()=>valid,canSelect:()=>true,report(){},
      async remove(){n++;if(mode==='route'||mode==='permission'){valid=false;return good();}
        if(mode==='network')throw Error('lost');
        return {ok:false,status:mode==='billing'?402:500,json:async()=>({success:false,message:'blocked'})};}});
    assert.equal(n,1);assert.equal(result.remaining.length,3);
    assert.equal(result.unknown.length,['network','server'].includes(mode)?1:0);
  }
});
test('Context menus replace the row delete button and existing upload target metadata is retained',()=>{
  assert.doesNotMatch(source,/data-delete-item=/);
  assert.match(source,/class="workspace-entry-select"/);
  assert.match(source,/data-workspace-folder-row="\$\{Number\(entry.id\)\}" data-workspace-entry-key/);
  assert.match(source,/delete-entry/);assert.match(source,/confirm_delete:true/);
  assert.match(source,/selection.has\(key\)&&selected.length>1/);
  assert.match(source,/event.key==='Delete'/);assert.match(source,/event.key.toLowerCase\(\)==='a'/);
  assert.match(source,/workspaceDropBinding.signal/);
});

test('Explorer pointer selection replaces without toggling, Ctrl toggles, and Shift follows displayed order',()=>{
  const s=ctx.createWorkspaceSelection(e=>e.display_name!=='Locked');s.setVisible(rows);
  s.choose('folder:1',{replace:true});s.choose('folder:1',{replace:true});
  assert.deepEqual(keys(s),['folder:1']); // First and second clicks keep the same selection.
  s.choose('file:1',{replace:true});assert.deepEqual(keys(s),['file:1']);
  s.choose('note:2',{replace:true,add:true});assert.deepEqual(keys(s),['file:1','note:2']);
  s.choose('note:2',{replace:true,add:true});assert.deepEqual(keys(s),['file:1']);
  s.choose('folder:1',{replace:true});s.choose('note:2',{replace:true,range:true});
  assert.deepEqual(keys(s),['folder:1','file:1','note:2']);
  s.clear();s.choose('file:1',{replace:true,range:true});assert.deepEqual(keys(s),['file:1']);
  s.choose('note:2',{replace:true,range:true,add:true});assert.deepEqual(keys(s),['file:1','note:2']);
});

test('Read-only highlight never enters mutation selection, and filtering/revocation cannot leave pending mutation targets',()=>{
  let locked=true;
  const s=ctx.createWorkspaceSelection(e=>!locked||e.display_name!=='Locked');
  s.setVisible(rows);s.choose('file:1',{replace:true});
  s.choose('folder:2',{replace:true});
  assert.deepEqual(keys(s),[]);
  assert.deepEqual(Array.from(s.visualEntries(),ctx.workspaceEntryKey),['folder:2']);
  s.choose('note:2',{replace:true,add:true});
  assert.deepEqual(keys(s),['note:2']);
  s.choose('folder:2',{replace:true,add:true});assert.deepEqual(keys(s),['note:2']);
  s.choose('folder:2',{replace:true});s.setVisible(rows.filter(e=>e.display_name!=='Locked'));
  assert.deepEqual(Array.from(s.visualEntries()),[]);
  s.setVisible(rows);s.choose('folder:2',{replace:true});locked=false;
  assert.deepEqual(Array.from(s.visualEntries()),[]);assert.deepEqual(keys(s),[]);
  s.choose('folder:2',{replace:true});locked=true;assert.deepEqual(keys(s),[]);
});

test('Delegated click and double-click are distinct; blank-space clears but controls and inline editors are untouched',()=>{
  const s=ctx.createWorkspaceSelection(()=>true);s.setVisible(rows);
  const listHandlers={},pageHandlers={},opened=[];
  const list={addEventListener:(name,fn)=>listHandlers[name]=fn};
  const page={addEventListener:(name,fn)=>pageHandlers[name]=fn};
  let busy=false,current=true,synced=0,focused=0;
  const button={focus(){focused++;}};
  const row={querySelector:q=>q==='button.workspace-entry-open'?button:null};
  const target=(entry,kind='name')=>({
    entry,
    matches:q=>q==='.workspace-entry-select'&&kind==='check',
    closest(q){
      if(q==='[data-workspace-entry-key]')return entry?row:null;
      if(q==='button.workspace-entry-open')return kind==='name'?button:null;
      if(q==='input,textarea,select,[contenteditable]')return ['input','check'].includes(kind)?this:null;
      if(q.includes('.workspace-entry-row,.workspace-toolbar'))return entry||kind==='toolbar'?this:null;
      return null;
    }
  });
  function fire(handlers,type,t,options={}){
    const event={target:t,button:0,detail:1,preventDefault(){this.defaultPrevented=true;},...options};
    handlers[type](event);return event;
  }
  ctx.bindWorkspaceEntryInteractions({page,list,selection:s,entryFor:t=>t.entry,current:()=>current,isBusy:()=>busy,syncSelection:()=>synced++,openEntry:e=>opened.push(ctx.workspaceEntryKey(e))});
  const folder=target(rows[0]),file=target(rows[1],'icon'),input=target(rows[1],'input');
  fire(listHandlers,'click',folder);assert.deepEqual(keys(s),['folder:1']);assert.deepEqual(opened,[]);
  fire(listHandlers,'click',folder,{detail:2});fire(listHandlers,'dblclick',folder,{detail:2});
  assert.deepEqual(opened,['folder:1']);
  fire(listHandlers,'click',file,{ctrlKey:true});assert.deepEqual(keys(s),['folder:1','file:1']);
  fire(listHandlers,'dblclick',file,{ctrlKey:true});assert.deepEqual(opened,['folder:1']);
  fire(listHandlers,'click',input);fire(listHandlers,'dblclick',input);assert.deepEqual(keys(s),['folder:1','file:1']);
  fire(pageHandlers,'click',target(null,'toolbar'));assert.equal(keys(s).length,2);
  fire(pageHandlers,'click',target(null,'blank'));assert.deepEqual(keys(s),[]);
  fire(listHandlers,'click',folder,{detail:0});assert.equal(opened.length,2); // Keyboard button activation.
  fire(listHandlers,'click',folder,{pointerType:'touch'});assert.equal(opened.length,3);
  busy=true;fire(listHandlers,'dblclick',folder);busy=false;current=false;fire(listHandlers,'dblclick',folder);
  assert.equal(opened.length,3);assert.ok(synced>0&&focused>0);
});


test('Opening a selected entry uses the existing folder, PDF, note and download paths',()=>{
  const calls=[];
  ctx.openWorkspaceRoute=id=>calls.push(['folder',id]);
  ctx.openWorkspaceNote=id=>calls.push(['note',id]);
  ctx.openWorkspacePdf=(id,name)=>calls.push(['pdf',id,name]);
  ctx.openWorkspaceImage=(id,name)=>calls.push(['image',id,name]);
  ctx.window={open:(...args)=>calls.push(['download',...args])};
  ctx.openWorkspaceEntry(rows[0]);ctx.openWorkspaceEntry(rows[3]);
  ctx.openWorkspaceEntry({...rows[1],mime_type:'application/pdf'});
  for(const mime_type of ['image/png','image/jpeg','image/webp'])ctx.openWorkspaceEntry({...rows[1],mime_type});
  ctx.openWorkspaceEntry({...rows[1],mime_type:'image/svg+xml'});
  ctx.openWorkspaceEntry(rows[1]);
  assert.deepEqual(calls,[['folder',1],['note',2],['pdf',1,'File'],...Array(3).fill(['image',1,'File']),...Array(2).fill(['download','/api/workspace/download/1','_blank','noopener'])]);
  assert.match(source,/event.key==='Escape'&&selection.visualEntries\(\).length/);
  assert.doesNotMatch(source,/querySelectorAll\('\[data-open-folder\]'\).forEach\(button/);
});

test('Download-enabled selection includes visible read-only rows, but mixed selections cannot mutate any subset',()=>{
  let allowed=true,readLocked=true;
  const s=ctx.createWorkspaceSelection(e=>allowed&&e.display_name!=='Locked',e=>readLocked||e.display_name!=='Locked');
  s.setVisible(rows);s.choose('folder:1',{replace:true});s.choose('folder:2',{replace:true,add:true});
  assert.deepEqual(Array.from(s.visualEntries(),ctx.workspaceEntryKey),['folder:1','folder:2']);
  assert.deepEqual(keys(s),[]);assert.equal(s.eligibleCount(),4);
  s.choose('folder:2',{replace:true,add:true});assert.deepEqual(keys(s),['folder:1']);
  s.all();assert.equal(s.visualEntries().length,4);assert.deepEqual(keys(s),[]);
  readLocked=false;assert.equal(s.visualEntries().length,3);assert.equal(keys(s).length,3);
  allowed=false;assert.equal(s.visualEntries().length,3);assert.deepEqual(keys(s),[]);
  s.clear();assert.equal(s.visualEntries().length,0);
});

test('Image gallery uses displayed order, supports only raster files, and rejects invalid or duplicate IDs',()=>{
  const button=(itemId,mimeType,itemName)=>({dataset:{itemId,mimeType,itemName}});
  const nodes=[button('32','image/webp','Z.webp'),button('20','application/pdf','PDF.pdf'),
    button('31','image/jpeg','B.jpg'),button('30','image/png','A.png'),button('32','image/png','duplicate'),
    button('33','image/svg+xml','unsafe.svg'),button('0','image/png','bad'),button('no','image/png','bad')];
  const gallery=ctx.workspaceImageGallery({querySelectorAll:selector=>{
    assert.equal(selector,'#workspaceEntryList .workspace-entry-open[data-item-type="file"]');return nodes;
  }});
  assert.deepEqual(Array.from(gallery,e=>[e.id,e.name]),[[32,'Z.webp'],[31,'B.jpg'],[30,'A.png']]);
});
