'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../public/js/dashboard.js'),'utf8');
const between=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b));
const renameSource=between('  async function requestWorkspaceFolderRename(', '  function canPasteWorkspaceFolder(');
const submitSource=between('  async function refreshWorkspaceAfterPropertiesSave(', '  const nav = document.getElementById');
const tick=()=>new Promise(resolve=>setImmediate(resolve));

function renameFixture(response){
  const calls=[],status=[];
  const folder={id:42,menu_name:'Old',can_manage:true,can_manage_content:true};
  const page={isConnected:true,querySelector:()=>null};
  let input,holder;
  const original={replaceWith(node){holder=node;holder.isConnected=true;}};
  const row={draggable:true,querySelector:()=>original};
  const ctx={
    activeWorkspaceFolderId:9,mainContent:page,canWriteWorkspace:()=>true,isDocumentMenu:()=>false,
    document:{createElement(tag){
      const el={handlers:{},setAttribute(){},addEventListener(name,fn){this.handlers[name]=fn;},appendChild(){},focus(){},select(){},replaceWith(){this.isConnected=false;}};
      if(tag==='input')input=el;
      return el;
    }},
    fetch:async(url,opts)=>{calls.push([url,opts.method,JSON.parse(opts.body)]);return response;},
    loadCustomMenus:async()=>{calls.push('sidebar');},
    loadWorkspaceFolder:async id=>{calls.push(['folder',id]);},
    setWorkspaceStatus:(...args)=>status.push(args)
  };
  vm.createContext(ctx);vm.runInContext(renameSource,ctx);
  ctx.startWorkspaceFolderRename(page,row,folder,9);
  return {ctx,folder,page,row,calls,status,input,holder,async commit(){
    input.value='New name';input.handlers.keydown({key:'Enter',preventDefault(){},stopPropagation(){}});input.handlers.blur();await tick();
  }};
}

test('Inline rename sends name only and refreshes both views exactly once on Enter plus blur',async()=>{
  const f=renameFixture({ok:true,status:200,json:async()=>({success:true})});
  await f.commit();
  assert.deepEqual(f.calls,[['/api/sidebar/rename/42','PUT',{menu_name:'New name'}],'sidebar',['folder',9]]);
  assert.deepEqual(f.status,[]);
});
test('Missing rename route reports restart instructions instead of leaking an HTML/JSON parse error',async()=>{
  const f=renameFixture({ok:false,status:404,json:async()=>{throw SyntaxError('Unexpected token <');}});
  await f.commit();
  assert.equal(f.calls.length,1);
  assert.match(f.status[0][0],/HTTP 404.*restart the Node.js server/);
  assert.equal(f.status[0][1],true);
  assert.equal(f.row.draggable,true);
});
test('A JSON permission error remains an error; no retry or alternate write',async()=>{
  const f=renameFixture({ok:false,status:403,json:async()=>({success:false,message:'Manage permission required.'})});
  await f.commit();
  assert.equal(f.calls.length,1);
  assert.deepEqual(f.status,[['Manage permission required.',true]]);
});
test('Inline rename cannot commit after cancellation or loss of active folder',async()=>{
  for(const reason of ['escape','navigation']){
    const f=renameFixture({ok:true,status:200,json:async()=>({success:true})});
    if(reason==='escape'){
      f.input.handlers.keydown({key:'Escape',preventDefault(){},stopPropagation(){}});
      f.input.handlers.blur();await tick();
    }else{f.ctx.activeWorkspaceFolderId=10;await f.commit();}
    assert.deepEqual(f.calls,[]);
  }
});

function propertiesFixture({contentOnly=false,visible=true,pageConnected=true,changeRoute=false}={}){
  const calls=[];
  const page={isConnected:pageConnected};
  const panel={isConnected:true,querySelector:()=>page,textContent:''};
  const old={id:42,menu_type:'folder',menu_name:'Old',menu_scope:'company',permission_mode:'inherit',access_visibility:'all',manage_mode:'all'};
  let submit;
  const ctx={
    mainContent:panel,activeWorkspaceFolderId:9,editingMenuId:42,editingRecord:old,editingContentOnly:contentOnly,
    customForm:{addEventListener(event,fn){submit=fn;}},customMessage:{textContent:''},customSaveButton:{disabled:false},
    FormData:class{entries(){return Object.entries({menu_name:'New name',menu_icon:'folder',menu_scope:'company',permission_mode:'inherit',access_visibility:'all',manage_mode:'all'});}},
    canWriteWorkspace:()=>true,setupMode:()=>false,movingFolder:false,movePending:()=>false,creationParent:null,creatingDocument:false,delegatedCreation:()=>false,
    managerBox:{querySelectorAll:()=>[]},targetBox:{querySelectorAll:()=>[]},
    afterFolderSave:null,customMenus:[{id:9},{id:42}],
    fetch:async(url,opts)=>{calls.push([url,opts.method,JSON.parse(opts.body)]);return {ok:true,json:async()=>({success:true})};},
    loadCustomMenus:async()=>{calls.push('sidebar');ctx.customMenus=visible?[{id:9},{id:42,menu_name:'New name'}]:[];if(changeRoute){panel.isConnected=false;ctx.mainContent={isConnected:true};ctx.activeWorkspaceFolderId=10;}},
    hideCustomModal:()=>calls.push('close'),
    loadWorkspaceFolder:async id=>calls.push(['folder',id])
  };
  vm.createContext(ctx);vm.runInContext(submitSource,ctx);
  return {calls,ctx,panel,submit:()=>submit({preventDefault(){}})};
}
test('Both administrator and delegated Properties save reload the current folder list after sidebar refresh',async()=>{
  for(const contentOnly of [false,true]){
    const f=propertiesFixture({contentOnly});
    await f.submit();
    assert.equal(f.calls[0][0],'/api/sidebar/update/42');
    assert.equal(f.calls[0][2].menu_name,'New name');
    assert.deepEqual(f.calls.slice(1),['sidebar','close',['folder',9]]);
  }
});
test('Properties save does not reopen stale routes or replace a document preview',async()=>{
  for(const options of [{changeRoute:true},{pageConnected:false}]){
    const f=propertiesFixture(options);
    await f.submit();
    assert.equal(f.calls.some(x=>Array.isArray(x)&&x[0]==='folder'),false);
  }
});
test('If current folder becomes inaccessible, clear it instead of reloading its contents',async()=>{
  const f=propertiesFixture({visible:false});
  await f.submit();
  assert.equal(f.ctx.activeWorkspaceFolderId,null);
  assert.equal(f.panel.textContent,'Folder is no longer visible.');
  assert.equal(f.calls.some(x=>Array.isArray(x)&&x[0]==='folder'),false);
});
