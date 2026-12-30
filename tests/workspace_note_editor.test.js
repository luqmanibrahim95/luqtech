'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../public/js/dashboard.js'),'utf8');
const code=source.slice(source.indexOf('  function createWorkspaceNote('),source.indexOf('  // Progress survives'));
const note={id:20,menu_id:9,item_name:'Original',note_content:'First line\n\nSecond line <img src=x>',revision:'a'.repeat(64)};
function fixture({editable=true,mode='full',replies=[],serverNote=note}={}){
  const calls=[],loads=[],statuses=[],confirmations=[];
  const field=()=>({value:'',readOnly:false,focus(){this.focused=true;}});
  const name=field(),content=field(),save={textContent:'Save changes',hidden:!editable,disabled:false},error={hidden:true};
  const count={},location={},closeButton={handlers:{},addEventListener(e,fn){this.handlers[e]=fn;},focus(){}};
  const form={elements:{itemName:name,noteContent:content},handlers:{},
    querySelector:s=>s==='[type="submit"]'?save:s==='[role="alert"]'?error:closeButton,
    querySelectorAll:()=>[closeButton],addEventListener(e,fn){this.handlers[e]=fn;},
    requestSubmit(){return this.handlers.submit({preventDefault(){}});}};
  const dialog={open:false,handlers:{},querySelector:s=>s==='form'?form:s==='.workspace-note-location'?location:count,
    setAttribute(){},addEventListener(e,fn){this.handlers[e]=fn;},showModal(){this.open=true;},
    close(){this.open=false;this.handlers.close?.();},remove(){this.removed=true;}};
  const page={isConnected:true,querySelector:s=>s.includes('dialog')&&dialog.open?dialog:null,querySelectorAll:()=>[{textContent:'Type Test'}],appendChild(){}};
  const binding=new AbortController();
  const ctx={
    activeWorkspaceFolderId:9,mode,editable,Blob,document:{createElement:()=>dialog},
    mainContent:{querySelector:()=>page},
    routeLifetime:binding,workspaceDropBinding:binding,
    setupMode:()=>ctx.mode==='setup',workspaceWritableUploadFolder:()=>ctx.mode==='full'&&ctx.editable,
    workspaceMoveBusy:()=>false,closeWorkspaceContextMenu(){},closeWorkspaceUploadMenu(){},
    workspaceExplorerIcon:()=>'<svg></svg>',
    setWorkspaceStatus:(...args)=>statuses.push(args),
    loadWorkspaceFolder:async id=>loads.push(id),
    window:{confirm(msg){confirmations.push(msg);return ctx.discard;}},
    fetch:async(url,opts)=>{
      if(!opts?.method)return {ok:true,json:async()=>({success:true,note:serverNote,revision:serverNote.revision,can_manage:editable})};
      calls.push({url,method:opts.method,body:JSON.parse(opts.body)});
      const reply=replies.shift()||{ok:true,status:200,json:async()=>({success:true})};
      if(reply instanceof Error)throw reply;
      return reply;
    }
  };
  vm.createContext(ctx);vm.runInContext(code,ctx);
  return {ctx,page,dialog,name,content,save,error,count,location,calls,loads,statuses,confirmations,binding,
    create(){ctx.createWorkspaceNote(page,9,()=>ctx.editable&&ctx.mode==='full');},
    open(){return ctx.openWorkspaceNote(20);},
    change(n,c){name.value=n;content.value=c;form.handlers.input();},
    submit(){return form.requestSubmit();},
    close(){closeButton.handlers.click();}};
}
test('New note uses one multiline form, saves via existing POST and refreshes only origin folder',async()=>{
  const f=fixture();f.create();
  assert.match(f.dialog.innerHTML,/<textarea[^>]+name="noteContent"/);
  assert.ok(f.name.focused);
  const text='One\n\nTwo <script>literal</script>  ';
  f.change(' Meeting ',text);await f.submit();
  assert.deepEqual(f.calls,[{url:'/api/workspace/9/notes',method:'POST',body:{item_name:'Meeting',note_content:text}}]);
  assert.deepEqual(f.loads,[9]);assert.ok(f.dialog.removed);
});
test('Old note opens with safe literal multiline values; edit updates original note with revision',async()=>{
  const f=fixture();await f.open();
  assert.equal(f.name.value,note.item_name);assert.equal(f.content.value,note.note_content);
  assert.doesNotMatch(f.dialog.innerHTML,/<img src=x>/);assert.equal(f.save.disabled,true);
  f.change('New title','First\n\nThird');await f.submit();
  assert.deepEqual(f.calls,[{url:'/api/workspace/9/notes/20',method:'PUT',body:{item_name:'New title',note_content:'First\n\nThird',expected_revision:note.revision}}]);
});
test('Read-only and revoked permissions cannot write; stale location cannot open',async()=>{
  for(const options of [{editable:false},{mode:'read_only'}]){
    const f=fixture(options);await f.open();assert.match(f.dialog.innerHTML,/readonly/);assert.match(f.dialog.innerHTML,/type="submit"[^>]*hidden/);
    f.change('Name','Content');await f.submit();assert.equal(f.calls.length,0);
  }
  const f=fixture();await f.open();f.ctx.mode='read_only';f.change('Name','Draft');await f.submit();assert.equal(f.calls.length,0);
  const moved=fixture({serverNote:{...note,menu_id:10}});await moved.open();assert.equal(moved.dialog.open,false);assert.match(moved.statuses[0][0],/location changed/);
});
test('Invalid/oversized content and stale revision preserve the draft; discard is confirmed',async()=>{
  const f=fixture({replies:[{ok:false,status:409,json:async()=>({success:false,message:'Note changed'})}]});
  await f.open();f.change('','draft');await f.submit();assert.equal(f.calls.length,0);
  f.change('Title','é'.repeat(60000));await f.submit();assert.equal(f.calls.length,0);assert.match(f.error.textContent,/size limit/);
  f.change('Title','New draft');await f.submit();assert.equal(f.calls.length,1);assert.equal(f.content.value,'New draft');assert.equal(f.save.disabled,true);assert.equal(f.dialog.open,true);
  await f.submit();assert.equal(f.calls.length,1);
  f.ctx.discard=false;f.close();assert.equal(f.dialog.open,true);f.ctx.discard=true;f.close();assert.ok(f.dialog.removed);assert.equal(f.confirmations.length,2);
});
test('Route integration preserves authorization gate and contains a dedicated location-bound PUT',()=>{
  const route=fs.readFileSync(path.join(__dirname,'../routes/workspace.js'),'utf8');
  const subscription=fs.readFileSync(path.join(__dirname,'../middleware/subscription_access.js'),'utf8');
  assert.match(route,/router\.put\('\/:menuId\/notes\/:itemId'[\s\S]*?entryMutations\.updateNote\(pool,user,Number\(req\.params\.menuId\),Number\(req\.params\.itemId\),req\.body\)/);
  assert.match(route,/revision: entryMutations\.noteRevision\(rows\[0\]\)/);
  assert.match(route,/can_manage: await access\.contentManageable\(pool,user,rows\[0\]\.menu_id\)/);
  assert.match(subscription,/state\.mode==='read_only'&&method==='GET'&&readPaths\.some/);
  assert.doesNotMatch(subscription,/PUT \/workspace/);
});
