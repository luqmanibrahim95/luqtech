'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname,'../public/js/dashboard.js'),'utf8');
const block = source.slice(source.indexOf('  function quickFolderDefaultName(entries)'),source.indexOf('  function escapeWorkspaceHtml(value)'));
const flush = () => new Promise(resolve => setImmediate(resolve));

function fixture({names=[],scope='company',manage=true,response={ok:true,json:async()=>({success:true})},pending=false}={}) {
  const posts=[], loads=[], messages=[], sidebar=[];
  const page={isConnected:true};
  const search={value:'filter'};
  const folder={id:9,menu_scope:scope,menu_name:'Drawing'};
  const entries=names.map(display_name=>({display_name}));
  let release;
  class Node {
    constructor(){this.events={};this.value='';this.disabled=false;}
    set innerHTML(_) {this.input=new Node();this.meta=new Node();}
    querySelector(selector){return selector==='input'?this.input:selector==='.workspace-entry-meta'?this.meta:null;}
    setAttribute(k,v){this[k]=v;}
    addEventListener(k,fn){this.events[k]=fn;}
    focus(){this.focused=true;}
    select(){this.selected=true;}
    scrollIntoView(){}
  }
  const list={row:null,querySelector:()=>null,appendChild(row){this.row=row;}};
  const context={
    document:{createElement:()=>new Node(),querySelector:()=>null},
    activeWorkspaceFolderId:9, mainContent:{isConnected:true}, canWriteWorkspace:()=>context.mode!=='read_only', mode:'full',
    fetch:async(url,options)=>{posts.push({url,method:options.method,body:JSON.parse(options.body)});if(pending)await new Promise(r=>release=r);return response;},
    loadCustomMenus:async()=>sidebar.push(true),
    loadWorkspaceFolder:async id=>{loads.push(id);page.isConnected=false;},
    setWorkspaceStatus:(message,error)=>messages.push({message,error}),
    saveExpandedFolders:()=>{}
  };
  vm.createContext(context);vm.runInContext(block,context);
  const editor=context.createWorkspaceQuickFolderEditor({page,folder,entries,list,search,canManage:manage,redraw(){list.row=null;editor.restore();}});
  function key(k){list.row.input.events.keydown({key:k,preventDefault(){},stopPropagation(){}});}
  return {editor,list,search,page,context,posts,loads,messages,sidebar,key,release:()=>release()};
}
test('Inline draft is selected immediately; Enter commits exactly once with live parent inheritance',async()=>{
  const f=fixture({pending:true});
  f.editor.start();
  assert.equal(f.search.value,'');
  assert.equal(f.list.row.input.value,'New Folder');
  assert.equal(f.list.row.input.selected,true);
  assert.equal(f.posts.length,0);
  const input=f.list.row.input;
  input.value='  Transformer Drawing  ';
  f.key('Enter');
  input.events.blur();
  f.editor.start(); // blocked while the request is pending
  assert.equal(f.posts.length,1);
  assert.deepEqual(f.posts[0],{url:'/api/sidebar/add',method:'POST',body:{menu_name:'Transformer Drawing',menu_scope:'company',menu_type:'folder',menu_icon:'folder',parent_id:9,permission_mode:'inherit'}});
  f.release();await flush();
  assert.deepEqual(f.loads,[9]);assert.equal(f.sidebar.length,1);
});
test('Blank input, Escape, and blur with no changes save a default name; name conflicts get a suffix',async()=>{
  for(const how of ['blank','escape','blur']){
    const f=fixture({names:['NEW FOLDER','New Folder (2)']});
    f.editor.start();
    assert.equal(f.list.row.input.value,'New Folder (3)');
    if(how==='blank'){f.list.row.input.value='   ';f.key('Enter');}
    else if(how==='escape'){f.list.row.input.value='discard this';f.key('Escape');}
    else f.list.row.input.events.blur();
    await flush();
    assert.equal(f.posts.length,1);assert.equal(f.posts[0].body.menu_name,'New Folder (3)');
  }
});
test('Personal scope keeps the existing owner-only mode; no company permission fields are sent',async()=>{
  const f=fixture({scope:'personal'});f.editor.start();f.key('Enter');await flush();
  assert.equal(f.posts[0].body.menu_scope,'personal');assert.equal(f.posts[0].body.permission_mode,'custom');
  assert.equal('manage_targets' in f.posts[0].body,false);
});
test('View-only and permission downgrade block creation; stale folder never receives a write',async()=>{
  const f=fixture({manage:false});f.editor.start();assert.equal(f.list.row,null);
  for(const change of [f=>f.context.mode='read_only',f=>f.context.activeWorkspaceFolderId=10,f=>f.page.isConnected=false]){
    const f=fixture();f.editor.start();change(f);f.key('Enter');await flush();assert.equal(f.posts.length,0);
  }
});
test('Failed request removes draft and reports error; no automatic duplicate request',async()=>{
  const f=fixture({response:{ok:false,json:async()=>({success:false,message:'Denied'})}});f.editor.start();f.key('Enter');await flush();
  assert.equal(f.list.row,null);assert.match(f.messages.at(-1).message,/Denied.*Refresh/);assert.equal(f.posts.length,1);assert.equal(f.loads.length,0);
});
test('Success after navigation refreshes sidebar but does not reopen old folder',async()=>{
  const f=fixture({pending:true});f.editor.start();f.key('Enter');f.page.isConnected=false;f.context.activeWorkspaceFolderId=10;f.release();await flush();
  assert.equal(f.sidebar.length,1);assert.deepEqual(f.loads,[]);
});
