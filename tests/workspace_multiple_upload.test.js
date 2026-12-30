'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../public/js/dashboard.js'),'utf8');
const block=source.slice(source.indexOf('  function setWorkspaceUploadStatus('),source.indexOf("  document.getElementById('workspaceDeleteDismiss')"));
const flyoutSource=source.slice(source.indexOf('  function bindWorkspaceUploadFlyout('),source.indexOf('  function showWorkspaceContextMenu('));
const payloadSource=source.slice(source.indexOf('  function quickFolderPayload('),source.indexOf('  function createWorkspaceQuickFolderEditor('));
const good=()=>({ok:true,status:200,json:async()=>({success:true})});
const error=(status,message)=>({ok:false,status,json:async()=>({success:false,message})});
const file=(name,size=128)=>({name,size});

function fixture({responses=[],canManage=true,writable=true,onFetch,scope='company',existing=[]}={}){
  const calls=[],alerts=[],progress=[];
  const status={hidden:true,classList:{toggle(_name,value){this.error=value;}}};
  Object.defineProperty(status,'textContent',{set(value){this.value=value;progress.push(value);},get(){return this.value;}});
  const meter={removeAttribute(name){delete this[name];}}, count={}, title={}, dismiss={};
  const progressPanel={hidden:true,classList:status.classList,querySelector:selector=>({
    '#workspaceUploadStatus':status,'#workspaceUploadProgress':meter,'#workspaceUploadCount':count,
    '#workspaceUploadTitle':title,'#workspaceUploadDismiss':dismiss
  }[selector])};
  const document={handlers:{},getElementById:id=>id==='workspaceUploadPanel'?progressPanel:null,
    addEventListener(event,fn,options){this.handlers[event]=fn;this.options=options;}};
  function makePage(){
    const input={disabled:false,value:'selected',files:[]};
    const button={disabled:false,textContent:'＋ Upload ▾',setAttribute(){}};
    const folderInput={disabled:false,files:[],value:'selected'};
    const lookup={'#workspaceFileInput':input,'#workspaceUploadBtn':button,'#workspaceUploadStatus':status,'#workspaceFolderInput':folderInput};
    return {isConnected:true,input,button,status,folderInput,querySelector:selector=>lookup[selector]};
  }
  const page=makePage();
  let activePage=page,inFlight=0,maxInFlight=0;
  const panel={isConnected:true,querySelector:selector=>selector==='.workspace-page'?activePage:null};
  const ctx={
    mainContent:panel,activeWorkspaceFolderId:9,workspaceUploadBusy:false,workspaceDeleteBusy:false,workspacePasteBusy:false,workspaceSelectionRefresh:null,customMenus:[{id:9,menu_type:'folder',menu_scope:scope,can_manage_content:canManage},...existing],
    mode:writable?'full':'read_only',
    setupMode:()=>ctx.mode==='setup',canWriteWorkspace:()=>!['read_only','setup'].includes(ctx.mode),
    document,AbortController,routeLifetime:new AbortController(),
    window:{handlers:{},alert:message=>alerts.push(message),addEventListener(event,fn){this.handlers[event]=fn;}},
    setTimeout,clearTimeout,FormData:class{constructor(){this.fields=[];}append(key,value){this.fields.push([key,value]);}},
    fetch:async(url,options)=>{
      const call=url==='/api/sidebar/add'?{url,method:options.method,payload:JSON.parse(options.body)}:{url,method:options.method,fields:options.body.fields};
      calls.push(call);inFlight++;maxInFlight=Math.max(inFlight,maxInFlight);
      try{
        const index=calls.filter(x=>typeof x==='object').length-1;
        await onFetch?.(ctx,index,page);
        const res=responses[index]||(url==='/api/sidebar/add'?{ok:true,status:200,json:async()=>({success:true,menu_id:100+index})}:good());
        if(res instanceof Error)throw res;
        return res;
      }finally{inFlight--;}
    },
    loadCustomMenus:async()=>calls.push('sidebar'),
    loadWorkspaceFolder:async id=>{
      calls.push('refresh:'+id);
      activePage.isConnected=false;
      activePage=makePage();activePage.button.disabled=ctx.workspaceUploadBusy;activePage.input.disabled=ctx.workspaceUploadBusy;
    }
  };
  vm.createContext(ctx);vm.runInContext(payloadSource+flyoutSource+block,ctx);
  return {ctx,page,calls,alerts,progress,meter,count,title,dismiss,progressPanel,activePage:()=>activePage,maxInFlight:()=>maxInFlight,run:(files,permission=canManage)=>{
    page.input.files=files;return ctx.uploadWorkspaceFiles({target:page.input},page,9,permission);
  },runFolder(files,permission=canManage){
    page.folderInput.files=files;return ctx.uploadWorkspaceFiles({target:page.folderInput},page,9,permission,true);
  },runMixed(records,permission=canManage){
    return ctx.uploadWorkspaceSelection(records,page,9,permission);
  }};
}

test('Workspace picker supports selecting multiple files and retains existing accepted extensions',()=>{
  const input=source.match(/<input type="file" id="workspaceFileInput"[^>]*>/)[0];
  assert.match(input,/\bmultiple\b/);
  assert.match(input,/accept="\.pdf,\.doc,\.docx,\.xls,\.xlsx,\.ppt,\.pptx,\.txt,\.csv,\.png,\.jpg,\.jpeg,\.webp"/);
  assert.match(source,/uploadWorkspaceFiles\(event,page,folderId,canManage\)/);
});
test('Multiple files are uploaded sequentially via the old API and only one folder refresh occurs',async()=>{
  const f=fixture();
  const files=[file('A.pdf'),file('B.docx'),file('C.xlsx')];
  await f.run(files);
  assert.equal(f.maxInFlight(),1);
  assert.equal(f.calls.length,4);
  for(let i=0;i<files.length;i++){
    assert.deepEqual(f.calls[i],{url:'/api/workspace/9/upload',method:'POST',fields:[['workspace_file',files[i]]]});
  }
  assert.equal(f.calls[3],'refresh:9');
  assert.match(f.progress[0],/Uploading 1 of 3: A.pdf/);
  assert.equal(f.activePage().status.textContent,'Uploaded 3 of 3 file(s).');
  assert.equal(f.activePage().button.disabled,false);
  assert.equal(f.activePage().input.disabled,false);
  assert.equal(f.page.input.value,'');
});
test('One file and the exact 25 MiB limit remain supported',async()=>{
  const f=fixture();await f.run([file('Max.pdf',25*1024*1024)]);
  assert.equal(f.calls.length,2);
  assert.equal(f.activePage().status.textContent,'Uploaded 1 of 1 file(s).');
});
test('Size and unsupported-type failures are listed and remaining files continue',async()=>{
  const f=fixture({responses:[error(400,'Jenis fail ini belum disokong.'),good()]});
  await f.run([file('Large.pdf',25*1024*1024+1),file('Bad.bin'),file('Okay.pdf')]);
  assert.equal(f.calls.length,3);
  const summary=f.activePage().status.textContent;
  assert.match(summary,/Uploaded 1 of 3/);
  assert.match(summary,/Large.pdf: Exceeds the 25 MB per-file limit/);
  assert.match(summary,/Bad.bin: Jenis fail ini belum disokong/);
  assert.equal(f.activePage().status.classList.error,true);
});
test('401/402/403/404/429 errors stop queue, report unattempted names and do not retry',async()=>{
  for(const status of [401,402,403,404,429]){
    const f=fixture({responses:[good(),error(status,'Access error')]});
    await f.run([file('A.pdf'),file('B.pdf'),file('C.pdf')]);
    assert.equal(f.calls.length,3);
    assert.match(f.activePage().status.textContent,/Uploaded 1 of 3/);
    assert.match(f.activePage().status.textContent,/B.pdf: Access error/);
    assert.match(f.activePage().status.textContent,/Not uploaded \(1\):\nC.pdf/);
  }
});
test('A connection failure is unconfirmed; refresh once and never retry ambiguous uploads',async()=>{
  const f=fixture({responses:[new Error('connection lost')]});
  await f.run([file('A.pdf'),file('B.pdf')]);
  assert.equal(f.calls.length,2);
  assert.match(f.activePage().status.textContent,/Unconfirmed \(1\)/);
  assert.match(f.activePage().status.textContent,/check the folder before retrying/i);
  assert.match(f.activePage().status.textContent,/Not uploaded \(1\):\nB.pdf/);
});
test('Navigation stops pending requests, never redirects selected files or reopens the old folder',async()=>{
  const f=fixture({onFetch(ctx,index,page){
    if(index===0){page.isConnected=false;ctx.activeWorkspaceFolderId=10;}
  }});
  await f.run([file('A.pdf'),file('B.pdf')]);
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].url,'/api/workspace/9/upload');
  assert.match(f.page.status.textContent,/Uploaded 1 of 2/);
  assert.match(f.page.status.textContent,/Not uploaded \(1\):\nB.pdf/);
  assert.equal(f.ctx.workspaceUploadBusy,false);
});
test('Subscription or content permission loss mid-batch stops further writes',async()=>{
  for(const downgrade of [ctx=>{ctx.mode='read_only';},ctx=>{ctx.customMenus[0].can_manage_content=false;}]){
    const f=fixture({onFetch(ctx,index){if(index===0)downgrade(ctx);}});
    await f.run([file('A.pdf'),file('B.pdf')]);
    assert.equal(f.calls.length,2);
    assert.match(f.activePage().status.textContent,/Folder is no longer writable/);
  }
});
test('Cancel, view-only, read-only and concurrent selection do not start requests',async()=>{
  for(const config of [{canManage:false},{writable:false}]){
    const f=fixture(config);await f.run([file('A.pdf')]);assert.deepEqual(f.calls,[]);
  }
  const f=fixture();await f.run([]);assert.deepEqual(f.calls,[]);
  f.ctx.workspaceUploadBusy=true;await f.run([file('A.pdf')]);assert.deepEqual(f.calls,[]);
});

const relativeFile=(webkitRelativePath,size=128)=>({name:webkitRelativePath.split('/').at(-1),size,webkitRelativePath});
test('Directory picker is explicit and dispatches to folder import',()=>{
  assert.match(source,/<input type="file" id="workspaceFolderInput"[^>]*webkitdirectory/);
  assert.match(source,/uploadWorkspaceFiles\(event,page,folderId,canManage,true\)/);
});
test('Folder upload rebuilds nested paths once and routes duplicate filenames to their OWN new folders',async()=>{
  const f=fixture({existing:[{id:55,parent_id:9,menu_name:'Project'}]});
  const files=['Project/A.pdf','Project/Drawings/A.pdf','Project/Drawings/RMU/B.pdf','Project/Reports/A.pdf'].map(x=>relativeFile(x));
  await f.runFolder(files);
  const creates=f.calls.filter(c=>c.url==='/api/sidebar/add').map(c=>c.payload);
  assert.deepEqual(creates.map(p=>[p.menu_name,p.parent_id,p.permission_mode,p.menu_scope]),[
    ['Project (2)',9,'inherit','company'],['Drawings',100,'inherit','company'],['RMU',101,'inherit','company'],['Reports',100,'inherit','company']
  ]);
  assert.ok(creates.every(p=>p.menu_type==='folder'&&!('access_targets' in p)&&!('manage_targets' in p)));
  assert.deepEqual(f.calls.filter(c=>c.fields).map(c=>c.url),[
    '/api/workspace/100/upload','/api/workspace/101/upload','/api/workspace/102/upload','/api/workspace/103/upload'
  ]);
  assert.equal(f.maxInFlight(),1);
  assert.deepEqual(f.calls.slice(-2),['sidebar','refresh:9']);
  assert.match(f.activePage().status.textContent,/Folder: Project \(2\) — created 4 of 4 folder\(s\)/);
  assert.match(f.activePage().status.textContent,/Uploaded 4 of 4/);
  assert.equal(f.activePage().button.disabled,false);
});
test('Personal folder upload keeps owner-only scope and custom permission mode',async()=>{
  const f=fixture({scope:'personal'});
  await f.runFolder([relativeFile('Private/Sub/A.pdf')]);
  const creates=f.calls.filter(c=>c.payload);
  assert.ok(creates.every(c=>c.payload.permission_mode==='custom'&&c.payload.menu_scope==='personal'));
  assert.equal(f.calls[2].url,'/api/workspace/101/upload');
});
test('Invalid paths, mixed roots, and overlong folder names fail before writes',async()=>{
  for(const paths of [
    ['Root/../A.pdf'],['Root//A.pdf'],['Root/Bad\\Name/A.pdf'],['Root/A.pdf','Other/B.pdf'],
    ['Root/'+ 'x'.repeat(101)+'/A.pdf']
  ]){
    const f=fixture();await f.runFolder(paths.map(x=>relativeFile(x)));
    assert.deepEqual(f.calls,[]);
    assert.equal(f.page.status.classList.error,true);
  }
});
test('Missing new folder ID stops import without guessing destination or retrying',async()=>{
  const f=fixture({responses:[good()]});
  await f.runFolder([relativeFile('Root/A.pdf')]);
  assert.equal(f.calls.filter(x=>x.url==='/api/sidebar/add').length,1);
  assert.equal(f.calls.filter(x=>x.fields).length,0);
  assert.match(f.activePage().status.textContent,/restart Node.js/);
  assert.match(f.activePage().status.textContent,/Not uploaded \(1\):\nRoot\/A.pdf/);
});
test('A folder-create permission error prevents all subsequent folder and file requests',async()=>{
  const f=fixture({responses:[{ok:true,status:200,json:async()=>({success:true,menu_id:100})},error(403,'Manage permission required')]});
  await f.runFolder([relativeFile('Root/Sub/A.pdf'),relativeFile('Root/B.pdf')]);
  assert.equal(f.calls.filter(x=>x.url==='/api/sidebar/add').length,2);
  assert.equal(f.calls.filter(x=>x.fields).length,0);
  assert.match(f.activePage().status.textContent,/Manage permission required/);
});
test('Navigation during folder creation stops the remaining tree and file imports',async()=>{
  const f=fixture({onFetch(ctx,index,page){if(index===0){page.isConnected=false;ctx.activeWorkspaceFolderId=10;}}});
  await f.runFolder([relativeFile('Root/Sub/A.pdf')]);
  assert.equal(f.calls.filter(x=>x.url==='/api/sidebar/add').length,1);
  assert.equal(f.calls.filter(x=>x.fields).length,0);
  assert.equal(f.calls.includes('refresh:9'),false);
  assert.match(f.page.status.textContent,/Not uploaded \(1\)/);
});
test('Read-only users cannot start directory imports',async()=>{
  for(const options of [{canManage:false},{writable:false}]){
    const f=fixture(options);await f.runFolder([relativeFile('Root/A.pdf')]);assert.deepEqual(f.calls,[]);
  }
});

test('Actual add handler returns the inserted ID only after transaction commit',async()=>{
  const route=fs.readFileSync(path.join(__dirname,'../routes/sidebar.js'),'utf8');
  const code=route.slice(route.indexOf("router.post('/add'"),route.indexOf('// Helper: Semak pemilikan menu'));
  const roles=require('../utils/company_roles');
  for(const failCommit of [false,true]){
    let handler,committed=false,rolledBack=false,inserted=false;
    const user={id:2,company_id:5,is_admin:0};
    const c={
      beginTransaction:async()=>{},commit:async()=>{if(failCommit)throw Error('Commit failed');committed=true;},
      rollback:async()=>{rolledBack=true;},release(){},query:async(sql,args)=>{
        if(sql.includes('SELECT * FROM sidebar_menus'))return [[{id:9}]];
        if(sql.includes('COALESCE(MAX(sort_order)'))return [[{next_order:1}]];
        if(sql.includes('INSERT INTO sidebar_menus')){
          assert.equal(args[2],9);assert.equal(args[13],'inherit');inserted=true;
          return [{insertId:123}];
        }
        throw Error('Unexpected query');
      }
    };
    const ctx={router:{post(url,fn){assert.equal(url,'/add');handler=fn;}},
      pool:{getConnection:async()=>c},roles:{...roles,audit:async()=>{}},isRetiredTarget:require('../utils/retired_workspace').isRetiredTarget,
      getCurrentUser:async()=>user,lockCompanyActor:async()=>user,
      access:{contentManageable:async()=>true,config:async()=>['all','[]'],management:async()=>['all','[]'],validateManagers:async()=>{}},
      console:{error(){}}
    };
    vm.createContext(ctx);vm.runInContext(code,ctx);
    const res={statusCode:200,status(n){this.statusCode=n;return this;},json(body){this.body=body;}};
    await handler({body:{menu_name:'Imported',menu_scope:'company',menu_type:'folder',parent_id:9,permission_mode:'inherit'}},res);
    assert.ok(inserted);
    if(failCommit){assert.equal(res.statusCode,500);assert.equal(res.body.menu_id,undefined);assert.equal(rolledBack,true);}
    else{assert.equal(committed,true);assert.equal(res.body.success,true);assert.equal(res.body.menu_id,123);}
  }
});

test('One toolbar Upload button replaces the old separate folder button',()=>{
  assert.equal((source.match(/id="workspaceUploadBtn"/g)||[]).length,1);
  assert.doesNotMatch(source,/id="workspaceUploadFolderBtn"/);
  assert.match(source,/data-upload-choice="files"/);
  assert.match(source,/data-upload-choice="folder"/);
  const menu=source.slice(source.indexOf('id="workspaceUploadMenu"'),source.indexOf('id="workspaceNewNoteBtn"'));
  assert.doesNotMatch(menu,/Drop files|workspace-upload-drop/);
  assert.match(source,/id="workspaceDropMessage"[^>]*hidden>↑ Drop files &amp; folders here/);
  assert.match(source,/id="workspaceDropZone"[\s\S]*id="workspaceDropOverlay"[^>]*hidden><\/div>/);
});
test('Mixed drop imports multiple roots, loose files and empty subfolders into separate correct destinations',async()=>{
  const f=fixture({existing:[{id:55,parent_id:9,menu_name:'Drawings'}]});
  const records=[
    {file:file('Loose.pdf'),path:'Loose.pdf'},
    {file:null,path:'Drawings'},
    {file:null,path:'Drawings/Empty'},
    {file:file('A.pdf'),path:'Drawings/RMU/A.pdf'},
    {file:null,path:'Reports'},
    {file:file('A.pdf'),path:'Reports/A.pdf'}
  ];
  await f.runMixed(records);
  const creates=f.calls.filter(c=>c.payload).map(c=>c.payload);
  assert.deepEqual(creates.map(p=>[p.menu_name,p.parent_id,p.permission_mode]),[
    ['Drawings (2)',9,'inherit'],['Empty',100,'inherit'],['RMU',100,'inherit'],['Reports',9,'inherit']
  ]);
  assert.deepEqual(f.calls.filter(c=>c.fields).map(c=>c.url),[
    '/api/workspace/9/upload','/api/workspace/102/upload','/api/workspace/103/upload'
  ]);
  assert.deepEqual(f.calls.slice(-2),['sidebar','refresh:9']);
  assert.match(f.activePage().status.textContent,/Folders: Drawings \(2\), Reports — created 4 of 4/);
  assert.match(f.activePage().status.textContent,/Uploaded 3 of 3/);
});
test('Empty directory dragged from Explorer can be imported without file requests',async()=>{
  const f=fixture();
  await f.runMixed([{file:null,path:'Empty'},{file:null,path:'Empty/Sub'}]);
  assert.equal(f.calls.filter(c=>c.payload).length,2);
  assert.equal(f.calls.filter(c=>c.fields).length,0);
  assert.match(f.activePage().status.textContent,/created 2 of 2/);
  assert.equal(f.activePage().status.classList.error,false);
});
const entryFile=name=>({name,isFile:true,file(resolve){resolve(file(name));}});
const entryFolder=(name,batches)=>({name,isDirectory:true,createReader(){
  let index=0;
  return {readEntries(resolve){resolve(batches[index++]||[]);}};
}});
function transfer(entries){return {types:['Files'],items:entries.map(entry=>({kind:'file',webkitGetAsEntry:()=>entry}))};}
test('Explorer traversal snapshots before await and reads all directory batches including empty folders',async()=>{
  const f=fixture();
  const entries=[
    entryFile('Loose.pdf'),
    entryFolder('Project',[[entryFile('A.pdf')],[entryFolder('Sub',[[entryFile('B.pdf')]]),entryFolder('Empty',[])]])
  ];
  const t=transfer(entries);
  const snapshot=f.ctx.snapshotWorkspaceDrop(t);t.items=[];
  const records=await f.ctx.readWorkspaceDrop(snapshot);
  assert.deepEqual(Array.from(records,r=>[r.path,r.file?.name||null]),[
    ['Loose.pdf','Loose.pdf'],['Project',null],['Project/A.pdf','A.pdf'],['Project/Sub',null],['Project/Empty',null],['Project/Sub/B.pdf','B.pdf']
  ]);
  assert.equal(f.ctx.workspaceExternalDrop({types:['application/x-luqtech-workspace-item','Files']}),false);
  assert.equal(f.ctx.workspaceExternalDrop(t),true);
});
test('Unreadable or duplicate dropped roots are rejected before any writes',async()=>{
  const f=fixture();
  assert.throws(()=>f.ctx.snapshotWorkspaceDrop(transfer([entryFolder('Same',[]),entryFolder('Same',[])])),/same name/);
  assert.throws(()=>f.ctx.snapshotWorkspaceDrop(transfer([null])),/cannot read dropped folders/);
  await assert.rejects(f.ctx.readWorkspaceDrop([entryFile('A.pdf')],()=>false),/cancelled/);
  assert.deepEqual(f.calls,[]);
});
test('Mixed queue stops on permission loss without uploading the remaining loose files',async()=>{
  const f=fixture({onFetch(ctx,index){if(index===0)ctx.mode='read_only';}});
  await f.runMixed([{file:null,path:'Project'},{file:file('Loose.pdf'),path:'Loose.pdf'}]);
  assert.equal(f.calls.filter(c=>c.payload).length,1);
  assert.equal(f.calls.filter(c=>c.fields).length,0);
  assert.match(f.activePage().status.textContent,/Not uploaded \(1\)/);
});

test('Native picker choices remain; mixed Explorer drop belongs to workspace content',async()=>{
  const f=fixture();
  const control=()=>({
    handlers:{},hidden:true,disabled:false,style:{},offsetWidth:210,attributes:{},
    classList:{add(){},remove(){}},setAttribute(k,v){this.attributes[k]=v;},
    addEventListener(event,fn){this.handlers[event]=fn;},click(){this.clicked=true;},
    contains(){return false;},querySelectorAll(){return [];},getBoundingClientRect(){return {left:700,right:815,top:100,bottom:180};}
  });
  const button=control(),menu=control(),wrap=control(),fileChoice=control(),folderChoice=control();
  const uploadButton=control(),uploadPanel=control();uploadPanel.offsetHeight=75;uploadPanel.querySelector=()=>({focus(){}});
  const zone=control(),overlay=control(),message=control(),row=control(),blank=control();
  zone.contains=target=>[zone,row,blank].includes(target);
  const fileInput=control(),folderInput=Object.assign(control(),{webkitdirectory:true});
  menu.querySelector=selector=>selector.includes('files')?fileChoice:folderChoice;
  const page=f.page,original=page.querySelector;
  page.querySelector=selector=>({
    '#workspaceUploadBtn':button,'#workspaceUploadMenu':menu,'.workspace-upload-wrap':wrap,
    '#workspaceUploadChoiceBtn':uploadButton,'#workspaceUploadChoices':uploadPanel,
    '#workspaceFileInput':fileInput,'#workspaceFolderInput':folderInput,
    '#workspaceDropZone':zone,'#workspaceDropOverlay':overlay,'#workspaceDropMessage':message
  }[selector]||original(selector));
  f.ctx.window.innerWidth=1000;f.ctx.window.innerHeight=700;
  f.ctx.bindWorkspaceUploadMenu(page,9,true);
  button.handlers.click();
  assert.equal(menu.hidden,false);assert.equal(button.attributes['aria-expanded'],'true');
  assert.equal(uploadPanel.hidden,true);uploadButton.handlers.mouseenter();assert.equal(uploadPanel.hidden,false);
  fileChoice.handlers.click();
  assert.equal(fileInput.clicked,true);assert.equal(menu.hidden,true);
  button.handlers.click();uploadButton.handlers.click();folderChoice.handlers.click();assert.equal(folderInput.clicked,true);
  const dataTransfer=transfer([entryFile('Loose.pdf'),entryFolder('Folder',[[entryFile('X.pdf')]])]);
  const event={target:row,dataTransfer,preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;}};
  const handlers=f.ctx.document.handlers;
  assert.equal(wrap.handlers.dragover,undefined);
  handlers.dragover(event);assert.equal(menu.hidden,true);assert.equal(event.prevented,true);
  assert.equal(overlay.hidden,false);assert.equal(message.hidden,false);
  assert.equal(dataTransfer.dropEffect,'copy');
  handlers.dragleave({relatedTarget:blank});assert.equal(overlay.hidden,false);
  handlers.dragleave({relatedTarget:wrap});assert.equal(overlay.hidden,true);assert.equal(message.hidden,true);
  handlers.dragover({...event,target:blank});assert.equal(overlay.hidden,false);
  handlers.keydown({key:'Escape'});assert.equal(overlay.hidden,true);
  handlers.dragover({...event,target:wrap});assert.equal(dataTransfer.dropEffect,'none');
  await handlers.drop({...event,target:wrap});assert.equal(f.calls.length,0);
  const internal={...event,prevented:false,dataTransfer:{types:['application/x-luqtech-workspace-item','Files']}};
  handlers.dragover(internal);assert.equal(internal.prevented,false);
  await handlers.drop(internal);assert.equal(f.calls.length,0);
  f.ctx.mode='read_only';
  handlers.dragover(event);assert.equal(overlay.hidden,true);assert.equal(dataTransfer.dropEffect,'none');
  await handlers.drop(event);assert.equal(f.calls.length,0);
  f.ctx.mode='full';f.ctx.workspaceUploadBusy=true;
  handlers.dragover(event);assert.equal(overlay.hidden,true);
  await handlers.drop(event);assert.equal(f.calls.length,0);
  f.ctx.workspaceUploadBusy=false;
  handlers.dragover(event);
  await handlers.drop(event);
  assert.equal(event.stopped,true);assert.equal(overlay.hidden,true);
  assert.deepEqual(f.calls.filter(c=>c.fields).map(c=>c.url),['/api/workspace/9/upload','/api/workspace/100/upload']);
  assert.equal(f.ctx.workspaceUploadBusy,false);
  assert.match(f.activePage().status.textContent,/Uploaded 2 of 2/);
});

test('Progress counts confirmed folder/file operations and reports partial failure without a modal',async()=>{
  const f=fixture({responses:[{ok:true,status:200,json:async()=>({success:true,menu_id:100})},good(),error(400,'Unsupported')]});
  await f.runMixed([{file:null,path:'Project'},{file:file('A.pdf'),path:'Project/A.pdf'},{file:file('B.bin'),path:'B.bin'}]);
  assert.equal(f.progressPanel.hidden,false);
  assert.equal(f.meter.max,3);
  assert.equal(f.meter.value,2);
  assert.equal(f.count.textContent,'2 of 3 items confirmed');
  assert.equal(f.title.textContent,'Upload finished with issues');
  assert.equal(f.dismiss.hidden,false);
  assert.match(f.page.status.textContent,/B.bin: Unsupported/);
  assert.deepEqual(f.alerts,[]);
});
test('Navigation summary is retained in persistent progress panel instead of blocking alert',async()=>{
  const f=fixture({onFetch(ctx,index,page){if(index===0){page.isConnected=false;ctx.activeWorkspaceFolderId=10;}}});
  await f.run([file('A.pdf'),file('B.pdf')]);
  assert.equal(f.progressPanel.hidden,false);
  assert.equal(f.meter.value,1);
  assert.equal(f.dismiss.hidden,false);
  assert.deepEqual(f.alerts,[]);
});

function directDropFixture(options={}){
  const menus=[
    {id:12,parent_id:9,menu_type:'folder',menu_scope:'company',menu_name:'RMU',can_manage_content:true},
    {id:13,parent_id:9,menu_type:'folder',menu_scope:'company',menu_name:'Restricted',can_manage:true,can_manage_content:false},
    {id:14,parent_id:null,menu_type:'folder',menu_scope:'personal',menu_name:'Private',can_manage_content:true},
    {id:15,menu_type:'link',menu_scope:'company',menu_name:'Link',can_manage_content:true}
  ];
  const f=fixture({...options,existing:menus});
  f.ctx.customMenus[0].menu_name='Current folder';
  const makeRow=(id,sidebar=false)=>{
    const row={dataset:sidebar?{workspaceUploadFolderId:String(id)}:{workspaceFolderRow:String(id)},classes:new Set()};
    row.classList={add:name=>row.classes.add(name),remove:name=>row.classes.delete(name)};
    row.closest=selector=>selector===(sidebar?'[data-workspace-upload-folder-id]':'[data-workspace-folder-row]')?row:null;
    return row;
  };
  const row=makeRow(12),locked=makeRow(13),sidebar=makeRow(14,true),unknown=makeRow(999,true),
    link=makeRow(15,true),lockedSidebar=makeRow(13,true),blank={},fileRow={},overlay={hidden:true},message={hidden:true},header={};
  const makeSurface=()=>{
    const surface={classes:new Set(),child:{}};
    surface.contains=element=>element===surface||element===surface.child;
    surface.classList={add:name=>surface.classes.add(name),remove:name=>surface.classes.delete(name)};
    return surface;
  };
  const top=makeSurface(),side=makeSurface();
  const zone={contains:element=>[row,locked,blank,fileRow,zone].includes(element)||side.contains(element)};
  const lookup={'#workspaceDropZone':zone,'#workspaceDropOverlay':overlay,'#workspaceDropMessage':message,'#workspaceParentDropTop':top,'#workspaceParentDropSide':side};
  const original=f.page.querySelector;
  f.page.querySelector=selector=>lookup[selector]||original(selector);
  f.ctx.bindWorkspaceContentDrop(f.page,9,options.canManage!==false);
  const handlers=f.ctx.document.handlers;
  const makeEvent=(target,dataTransfer=transfer([entryFile('Loose.pdf')]))=>({
    target,dataTransfer,preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;}
  });
  return {...f,row,locked,sidebar,lockedSidebar,unknown,link,blank,fileRow,overlay,message,header,top,side,handlers,makeEvent};
}

test('Folder-row hover highlights only its destination, and drop creates files and nested folders under that folder',async()=>{
  const f=directDropFixture();
  const e=f.makeEvent(f.row,transfer([entryFile('Loose.pdf'),entryFolder('Import',[[entryFile('A.pdf'),entryFolder('Empty',[])]])]));
  f.handlers.dragover(e);
  assert.equal(f.overlay.hidden,true);
  assert.equal(f.row.classes.has('is-upload-drop-target'),true);
  f.handlers.dragover(f.makeEvent(f.blank));assert.equal(f.overlay.hidden,false);
  assert.equal(f.row.classes.size,0);
  f.handlers.dragover(e);
  await f.handlers.drop(e);
  assert.equal(e.stopped,true);assert.equal(f.row.classes.size,0);
  const creates=f.calls.filter(c=>c.payload);
  assert.deepEqual(creates.map(c=>[c.payload.parent_id,c.payload.menu_name,c.payload.permission_mode]),[[12,'Import','inherit'],[100,'Empty','inherit']]);
  assert.deepEqual(f.calls.filter(c=>c.fields).map(c=>c.url),['/api/workspace/12/upload','/api/workspace/100/upload']);
  assert.equal(f.calls.includes('refresh:12'),false);
  assert.equal(f.ctx.activeWorkspaceFolderId,9);
  assert.match(f.count.textContent,/RMU/);
});

test('Sidebar targets the exact writable folder even when current workspace is view-only',async()=>{
  const f=directDropFixture({canManage:false});
  const e=f.makeEvent(f.sidebar);
  f.handlers.dragover(e);assert.equal(e.dataTransfer.dropEffect,'copy');
  assert.equal(f.sidebar.classes.has('is-upload-drop-target'),true);
  assert.equal(f.overlay.hidden,true);
  await f.handlers.drop(e);
  assert.deepEqual(f.calls.map(c=>c.url),['/api/workspace/14/upload']);
  assert.equal(f.ctx.activeWorkspaceFolderId,9);
  assert.equal(f.sidebar.classes.size,0);
  assert.match(f.count.textContent,/Private/);
});

test('View-only, unknown, non-folder and outside targets are rejected without fallback or any API write',async()=>{
  const f=directDropFixture();
  for(const element of [f.locked,f.lockedSidebar,f.unknown,f.link,f.header]){
    const e=f.makeEvent(element);
    f.handlers.dragover(e);assert.equal(e.dataTransfer.dropEffect,'none');assert.equal(f.overlay.hidden,true);
    await f.handlers.drop(e);assert.equal(e.stopped,true);
  }
  assert.deepEqual(f.calls,[]);
  const view=directDropFixture({canManage:false});
  await view.handlers.drop(view.makeEvent(view.blank));assert.deepEqual(view.calls,[]);
  const readOnly=directDropFixture({writable:false});
  await readOnly.handlers.drop(readOnly.makeEvent(readOnly.sidebar));assert.deepEqual(readOnly.calls,[]);
});

test('Drop re-resolves exact target, never stale hover; direct targets clear on drag leave and cancellation',async()=>{
  const f=directDropFixture();
  f.handlers.dragover(f.makeEvent(f.row));
  f.handlers.dragleave({relatedTarget:f.header});assert.equal(f.row.classes.size,0);
  f.handlers.dragover(f.makeEvent(f.sidebar));
  f.handlers.keydown({key:'Escape'});assert.equal(f.sidebar.classes.size,0);
  f.handlers.dragover(f.makeEvent(f.row));
  await f.handlers.drop(f.makeEvent(f.locked));assert.deepEqual(f.calls,[]);
  f.handlers.dragover(f.makeEvent(f.row));await f.handlers.drop(f.makeEvent(f.sidebar));
  assert.deepEqual(f.calls.map(c=>c.url),['/api/workspace/14/upload']);
});

test('Permission revoked after hover or during asynchronous folder reading blocks writes',async()=>{
  const f=directDropFixture();
  f.handlers.dragover(f.makeEvent(f.row));f.ctx.customMenus.find(m=>m.id===12).can_manage_content=false;
  await f.handlers.drop(f.makeEvent(f.row));assert.deepEqual(f.calls,[]);
  const g=directDropFixture();
  const delayed={name:'A.pdf',isFile:true,file(resolve){g.ctx.customMenus.find(m=>m.id===12).can_manage_content=false;resolve(file('A.pdf'));}};
  await g.handlers.drop(g.makeEvent(g.row,transfer([delayed])));
  assert.deepEqual(g.calls,[]);assert.equal(g.progressPanel.hidden,false);
  assert.match(g.page.status.textContent,/no longer writable/i);
});

test('Server rejection and permission downgrade mid-queue stop remaining direct uploads without redirection',async()=>{
  for(const options of [
    {responses:[good(),error(403,'Manage permission required')]},
    {onFetch(ctx,index){if(index===0)ctx.customMenus.find(m=>m.id===12).can_manage_content=false;}}
  ]){
    const f=directDropFixture(options);
    await f.handlers.drop(f.makeEvent(f.row,transfer([entryFile('A.pdf'),entryFile('B.pdf'),entryFile('C.pdf')])));
    const urls=f.calls.filter(c=>c.fields).map(c=>c.url);
    assert.equal(urls.length,options.responses?2:1);assert.ok(urls.every(url=>url==='/api/workspace/12/upload'));
    assert.equal(f.page.status.classList.error,true);
    assert.match(f.page.status.textContent,/Not uploaded/);
    assert.equal(f.ctx.workspaceUploadBusy,false);
  }
});

test('Direct workspace navigation stops remaining writes without opening the destination',async()=>{
  const f=directDropFixture({onFetch(ctx,index,page){if(index===0){page.isConnected=false;ctx.activeWorkspaceFolderId=99;}}});
  await f.handlers.drop(f.makeEvent(f.sidebar,transfer([entryFile('A.pdf'),entryFile('B.pdf')])));
  assert.deepEqual(f.calls.map(c=>c.url),['/api/workspace/14/upload']);
  assert.equal(f.ctx.activeWorkspaceFolderId,99);
  assert.match(f.page.status.textContent,/Not uploaded/);
});

test('File rows and blank area preserve current-folder upload; internal drag is not consumed',async()=>{
  const f=directDropFixture();
  const internal=f.makeEvent(f.row,{types:['Files','application/x-luqtech-workspace-item']});
  f.handlers.dragover(internal);await f.handlers.drop(internal);
  assert.equal(internal.prevented,undefined);assert.deepEqual(f.calls,[]);
  await f.handlers.drop(f.makeEvent(f.fileRow));
  assert.equal(f.calls[0].url,'/api/workspace/9/upload');
});

test('Background and folder highlights are mutually exclusive; exact destination badge and all highlights clear on cancellation, departure and route abort',()=>{
  const f=directDropFixture();
  const show=target=>f.handlers.dragover(f.makeEvent(target));
  const noIndicators=()=>{
    assert.equal(f.overlay.hidden,true);assert.equal(f.message.hidden,true);
    assert.equal(f.row.classes.size,0);assert.equal(f.sidebar.classes.size,0);
  };
  show(f.blank);assert.equal(f.overlay.hidden,false);assert.equal(f.message.hidden,false);
  show(f.row);assert.equal(f.row.classes.has('is-upload-drop-target'),true);
  assert.equal(f.overlay.hidden,true);assert.equal(f.message.hidden,false);assert.equal(f.message.textContent,'↑ Drop into: RMU');
  show(f.sidebar);assert.equal(f.row.classes.size,0);assert.equal(f.sidebar.classes.has('is-upload-drop-target'),true);
  show(f.locked);noIndicators();
  show(f.blank);f.handlers.dragleave({relatedTarget:f.fileRow});assert.equal(f.message.hidden,false);
  f.handlers.dragleave({relatedTarget:null});noIndicators();
  show(f.sidebar);f.ctx.window.handlers.blur();noIndicators();
  show(f.blank);f.ctx.document.hidden=true;f.handlers.visibilitychange();noIndicators();
  f.ctx.document.hidden=false;
  show(f.row);f.ctx.window.handlers.pagehide();noIndicators();
  show(f.sidebar);f.handlers.dragend();noIndicators();
  show(f.blank);f.handlers.keydown({key:'Escape'});noIndicators();
  show(f.row);f.ctx.routeLifetime.abort();noIndicators();
  show(f.blank);noIndicators();
});

test('Sidebar controls and a forbidden folder descendant never resolve to a writable parent',async()=>{
  const f=directDropFixture();
  const actions={closest:selector=>selector==='[data-workspace-upload-folder-id]'?f.sidebar:
    selector==='.custom-menu-actions,.custom-menu-item-dropdown'?actions:null};
  const lockedChild={closest:selector=>selector==='[data-workspace-folder-row]'?f.locked:null};
  // Put a child button inside the explicit unauthorized content row.
  const zone=f.page.querySelector('#workspaceDropZone');
  const originalContains=zone.contains;
  zone.contains=el=>el===lockedChild||originalContains(el);
  for(const target of [actions,lockedChild]){
    const e=f.makeEvent(target);
    f.handlers.dragover(e);assert.equal(e.dataTransfer.dropEffect,'none');
    assert.equal(f.message.hidden,true);assert.equal(f.overlay.hidden,true);
    await f.handlers.drop(e);
  }
  assert.deepEqual(f.calls,[]);
});

test('External indicators use a transparent non-interactive overlay and top-layer solid folder borders',()=>{
  const css=fs.readFileSync(path.join(__dirname,'../public/css/dashboard_v2.css'),'utf8');
  const overlay=css.match(/\.workspace-drop-overlay\{position:absolute;[^}]+}/)[0];
  assert.match(overlay,/border:2px dashed/);
  assert.match(overlay,/background:rgba\(65,125,210,\.04\)/);
  assert.match(overlay,/pointer-events:none/);
  assert.match(css,/\.workspace-folder-entry\.is-upload-drop-target::after,\.custom-menu-row\.is-upload-drop-target::after\{[^}]*border:1\.5px solid[^}]*pointer-events:none/);
  assert.match(css,/\.workspace-entry-chevron::after,[\s\S]*?\.custom-menu-main::after\{[^}]*content:"↑"/);
  assert.match(css,/\.workspace-page \.workspace-drop-message\[hidden\]\{display:block!important;visibility:hidden\}/);
});

test('Active deletion prevents new external uploads and leaves unauthorized targets unchanged',async()=>{
  const f=directDropFixture();
  f.ctx.workspaceDeleteBusy=true;
  for(const target of [f.blank,f.row,f.sidebar]){
    const e=f.makeEvent(target);
    f.handlers.dragover(e);assert.equal(e.dataTransfer.dropEffect,'none');
    assert.equal(f.overlay.hidden,true);assert.equal(f.message.hidden,true);
    await f.handlers.drop(e);
  }
  assert.deepEqual(f.calls,[]);
});

test('Both dedicated drop surfaces upload files and nested folders to the current folder, including icon/label descendants',async()=>{
  for(const which of ['top','side']){
    const f=directDropFixture();
    const e=f.makeEvent(f[which].child,transfer([entryFile('Loose.pdf'),entryFolder('Import',[[entryFile('Inside.pdf')]])]));
    f.handlers.dragover(e);
    assert.equal(e.dataTransfer.dropEffect,'copy');
    assert.equal(f.top.classes.has('is-parent-drop-ready'),true);
    assert.equal(f.side.classes.has('is-parent-drop-ready'),true);
    assert.equal(f[which].classes.has('is-parent-drop-active'),true);
    assert.equal(f.message.textContent,'↑ Drop into: Current folder');
    assert.equal(f.overlay.hidden,false);
    await f.handlers.drop(e);
    assert.deepEqual(f.calls.filter(c=>c.payload).map(c=>c.payload.parent_id),[9]);
    assert.deepEqual(f.calls.filter(c=>c.fields).map(c=>c.url),['/api/workspace/9/upload','/api/workspace/100/upload']);
    assert.equal(f.top.classes.size,0);assert.equal(f.side.classes.size,0);
  }
});

test('Parent zones are never a fallback for a rejected child; switching hover or drop resolves the exact destination',async()=>{
  const f=directDropFixture();
  f.handlers.dragover(f.makeEvent(f.top));
  f.handlers.dragover(f.makeEvent(f.locked));
  assert.equal(f.top.classes.has('is-parent-drop-ready'),true);
  assert.equal(f.top.classes.has('is-parent-drop-active'),false);
  assert.equal(f.message.hidden,true);
  await f.handlers.drop(f.makeEvent(f.locked));assert.deepEqual(f.calls,[]);
  f.handlers.dragover(f.makeEvent(f.row));assert.equal(f.message.textContent,'↑ Drop into: RMU');
  f.handlers.dragover(f.makeEvent(f.side));
  assert.equal(f.row.classes.size,0);assert.equal(f.side.classes.has('is-parent-drop-active'),true);
  await f.handlers.drop(f.makeEvent(f.top));assert.equal(f.calls[0].url,'/api/workspace/9/upload');
});

test('Parent zones reject view-only, subscription read-only, busy, stale permission and internal drags; cancellation resets both zones',async()=>{
  for(const opts of [{canManage:false},{writable:false},{}]){
    const f=directDropFixture(opts);
    if(!Object.keys(opts).length)f.ctx.workspacePasteBusy=true;
    for(const target of [f.top,f.side]){
      const e=f.makeEvent(target);f.handlers.dragover(e);
      assert.equal(e.dataTransfer.dropEffect,'none');
      assert.equal(target.classes.size,0);await f.handlers.drop(e);
    }
    assert.deepEqual(f.calls,[]);
  }
  const f=directDropFixture();
  const internal=f.makeEvent(f.top,{types:['Files','application/x-luqtech-workspace-item']});
  f.handlers.dragover(internal);await f.handlers.drop(internal);assert.equal(internal.prevented,undefined);assert.equal(f.top.classes.size,0);
  f.handlers.dragover(f.makeEvent(f.side));f.ctx.customMenus[0].can_manage_content=false;
  await f.handlers.drop(f.makeEvent(f.side));assert.deepEqual(f.calls,[]);
  f.ctx.customMenus[0].can_manage_content=true;f.handlers.dragover(f.makeEvent(f.top));
  f.handlers.keydown({key:'Escape'});assert.equal(f.top.classes.size,0);assert.equal(f.side.classes.size,0);
  f.handlers.dragover(f.makeEvent(f.side));f.ctx.routeLifetime.abort();assert.equal(f.side.classes.size,0);
});
