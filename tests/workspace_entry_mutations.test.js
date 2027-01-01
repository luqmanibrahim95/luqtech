'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {planDeleteTree,deleteEntry,renameEntry,noteRevision,updateNote}=require('../utils/workspace_entry_mutations');
const base={menu_scope:'company',company_id:5,user_id:null,menu_type:'folder',is_active:1,permission_mode:'custom',access_visibility:'all',access_targets:'[]',manage_mode:'all',manage_targets:'[]'};
const admin={id:1,company_id:5,is_admin:1,status:'active',email_verified:1};
const staff={...admin,id:2,is_admin:0};
function tree(){return [
  {...base,id:9,parent_id:null,menu_name:'Origin',manage_mode:'selected',manage_targets:'[1,2]'},
  {...base,id:10,parent_id:9,menu_name:'Project',permission_mode:'inherit'},
  {...base,id:11,parent_id:10,menu_name:'Nested',permission_mode:'inherit'},
  {...base,id:12,parent_id:9,menu_name:'Keep',permission_mode:'inherit'},
  {...base,id:20,parent_id:null,menu_name:'Foreign',company_id:6}
];}
function files(){return [
  {id:10,menu_id:9,company_id:5,user_id:null,item_type:'file',item_name:'Loose.pdf',file_name:'Loose.pdf',storage_path:'loose.pdf'},
  {id:101,menu_id:10,company_id:5,user_id:null,item_type:'file',item_name:'A.pdf',storage_path:'a.pdf'},
  {id:102,menu_id:11,company_id:5,user_id:null,item_type:'note',item_name:'Note',storage_path:null},
  {id:103,menu_id:12,company_id:5,user_id:null,item_type:'file',item_name:'Keep.pdf',storage_path:'keep.pdf'}
];}
function fixture(options={}){
  let rows=options.rows||tree(),items=options.items||files(),snapshot,commits=0,rollbacks=0;
  let diagrams=new Set(options.diagrams||[]),documents=new Set(options.documents||[]);
  const queries=[];
  const actor=options.actor||admin;
  const db={
    async getConnection(){return this;},
    async beginTransaction(){snapshot=structuredClone({rows,items,diagrams,documents});},
    async commit(){if(options.failCommit)throw Error('commit unavailable');commits++;snapshot=null;},
    async rollback(){rollbacks++;if(snapshot){rows=snapshot.rows;items=snapshot.items;diagrams=snapshot.diagrams;documents=snapshot.documents;snapshot=null;}},
    release(){},
    async query(sql,args){
      queries.push({sql,args});
      if(sql.includes('FROM companies'))return [[{id:args[0]}]];
      if(sql.includes('FROM users'))return [[actor]];
      if(sql.includes('FROM org_chart'))return [[]];
      if(sql.startsWith('SELECT * FROM sidebar_menus WHERE id='))return [rows.filter(r=>r.id===args[0])];
      if(sql.startsWith('SELECT * FROM sidebar_menus WHERE menu_scope='))return [rows.filter(r=>r.menu_scope===args[0]&&(r.menu_scope==='company'?r.company_id:r.user_id)===args[1])];
      if(sql.includes('FROM sidebar_menus WHERE parent_id IN'))return [rows.filter(r=>args[0].includes(r.parent_id))];
      if(sql.startsWith('SELECT * FROM workspace_items WHERE id='))return [items.filter(r=>r.id===args[0]&&r.menu_id===args[1])];
      if(sql.includes('FROM workspace_items WHERE menu_id IN'))return [items.filter(r=>args[0].includes(r.menu_id))];
      if(sql.includes('FROM workspace_items WHERE storage_path=')){
        assert.equal(commits,1,'storage check must follow successful commit');
        return [items.filter(r=>r.storage_path===args[0])];
      }
      if(sql.startsWith('DELETE FROM workspace_documents'))return [{affectedRows:documents.delete(args[0])?1:0}];
      if(sql.startsWith('DELETE FROM workspace_flowcharts'))return [{affectedRows:diagrams.delete(args[0])?1:0}];
      if(sql.startsWith('DELETE FROM workspace_items')){
        const old=items.length;items=items.filter(r=>!args[0].includes(r.id));return [{affectedRows:old-items.length}];
      }
      if(sql.startsWith('DELETE sm FROM sidebar_menus')){
        if(options.failFolder===args[0]||rows.some(r=>r.parent_id===args[0])||items.some(r=>r.menu_id===args[0]))return [{affectedRows:0}];
        const old=rows.length;rows=rows.filter(r=>r.id!==args[0]);return [{affectedRows:old-rows.length}];
      }
      if(sql.startsWith('UPDATE workspace_items SET item_name=')){
        const file=sql.includes('file_name='),note=sql.includes('note_content='),id=args[file||note?2:1],item=items.find(r=>r.id===id);
        item.item_name=args[0];if(file)item.file_name=args[1];if(note)item.note_content=args[1];return [{affectedRows:1}];
      }
      if(sql.startsWith('INSERT INTO luqtech_role_audit'))return [{}];
      throw Error('Unexpected SQL: '+sql);
    }
  };
  return {db,queries,rows:()=>rows,items:()=>items,diagrams:()=>diagrams,documents:()=>documents,commits:()=>commits,rollbacks:()=>rollbacks};
}
async function storage(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'luq-delete-'));
  for(const file of ['a.pdf','loose.pdf','keep.pdf'])await fs.writeFile(path.join(dir,file),file);
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));return dir;
}
const request=(id,type,name)=>({id,type,expected_name:name,confirm_delete:true});
const project=request(10,'folder','Project');
test('Plan checks every descendant, including hidden or non-folder entries',()=>{
  assert.deepEqual(planDeleteTree(staff,tree().filter(r=>r.company_id===5),9,10,'Project').map(r=>r.id),[10,11]);
  for(const change of [{access_visibility:'hidden',permission_mode:'custom'},{menu_type:'link'},{is_active:0},{permission_mode:'custom',manage_mode:'selected',manage_targets:'[1]'}]){
    const rows=tree().map(r=>r.id===11?{...r,...change}:r);
    assert.throws(()=>planDeleteTree(staff,rows,9,10,'Project'),{status:403});
  }
  assert.throws(()=>planDeleteTree(staff,tree(),9,10,'old name'),{status:409});
  assert.throws(()=>planDeleteTree(staff,tree(),12,10,'Project'),{status:409});
});
test('Recursive deletion removes only chosen subtree and its storage after commit, with explicit counts',async t=>{
  const dir=await storage(t),f=fixture({actor:staff});
  const result=await deleteEntry(f.db,staff,9,project,dir);
  assert.deepEqual(result,{success:true,folders:2,items:2,cleanup_warnings:0});
  assert.deepEqual(f.rows().map(r=>r.id),[9,12,20]);
  assert.deepEqual(f.items().map(r=>r.id),[10,103]); // same numeric item ID is NOT folder ID
  assert.equal(f.commits(),1);
  await assert.rejects(fs.stat(path.join(dir,'a.pdf')),{code:'ENOENT'});
  assert.equal(await fs.readFile(path.join(dir,'keep.pdf'),'utf8'),'keep.pdf');
  assert.deepEqual(f.queries.filter(x=>x.sql.startsWith('DELETE sm')).map(x=>x.args[0]),[11,10]);
});
test('Restricted descendants and cross-owner descendants block all writes and physical deletion',async t=>{
  const dir=await storage(t);
  for(const rows of [
    tree().map(r=>r.id===11?{...r,permission_mode:'custom',manage_mode:'selected',manage_targets:'[1]'}:r),
    [...tree(),{...base,id:99,parent_id:10,company_id:6,menu_name:'Foreign child'}],
    tree().map(r=>r.id===11?{...r,menu_type:'link'}:r)
  ]){
    const f=fixture({rows,actor:staff});
    await assert.rejects(deleteEntry(f.db,staff,9,project,dir),e=>[403,409].includes(e.status));
    assert.equal(f.commits(),0);assert.equal(f.items().length,4);assert.equal(f.rows().length,rows.length);
    assert.ok(!f.queries.some(q=>q.sql.startsWith('DELETE')));
  }
  assert.equal(await fs.readFile(path.join(dir,'a.pdf'),'utf8'),'a.pdf');
});
test('Rollback after a write conflict or failed commit preserves all metadata and physical files',async t=>{
  const dir=await storage(t);
  for(const options of [{failFolder:10},{failCommit:true}]){
    const f=fixture(options);
    await assert.rejects(deleteEntry(f.db,admin,9,project,dir));
    assert.deepEqual(f.items(),files());assert.deepEqual(f.rows(),tree());
    assert.equal(f.rollbacks(),1);assert.equal(f.commits(),0);
    assert.equal(await fs.readFile(path.join(dir,'a.pdf'),'utf8'),'a.pdf');
  }
});
test('Location and name binding, confirmation, access downgrade, invalid storage and ownership fail closed',async t=>{
  const dir=await storage(t);
  const scenarios=[
    [fixture(),admin,12,request(10,'file','Loose.pdf')],
    [fixture(),admin,9,request(10,'file','Stale.pdf')],
    [fixture(),admin,9,{...project,confirm_delete:false}],
    [fixture({actor:{...staff,email_verified:0}}),staff,9,project],
    [fixture({actor:{...staff,id:3}}),{...staff,id:3},9,project],
    [fixture({items:files().map(x=>x.id===101?{...x,company_id:6}:x)}),admin,9,project],
    [fixture({items:files().map(x=>x.id===101?{...x,storage_path:'../keep.pdf'}:x)}),admin,9,project],
    [fixture(),{...admin,company_id:6},9,project]
  ];
  for(const [f,user,origin,body] of scenarios){
    await assert.rejects(deleteEntry(f.db,user,origin,body,dir),e=>[400,403,409].includes(e.status));
    assert.equal(f.items().length,4);assert.equal(f.commits(),0);
    assert.ok(!f.queries.some(q=>q.sql.startsWith('DELETE')));
  }
});
test('Single file and note delete use exact parent, leave other roots and shared storage intact',async t=>{
  const dir=await storage(t);
  const items=files();items.push({...items[0],id:999,menu_id:12});
  const f=fixture({items});
  const result=await deleteEntry(f.db,admin,9,request(10,'file','Loose.pdf'),dir);
  assert.equal(result.items,1);assert.equal(result.folders,0);
  assert.ok(f.rows().some(r=>r.id===10));
  assert.equal(await fs.readFile(path.join(dir,'loose.pdf'),'utf8'),'loose.pdf');
  const g=fixture();assert.equal((await deleteEntry(g.db,admin,11,request(102,'note','Note'),dir)).items,1);
});
test('Rename changes display/download name only, validates extension and denies stale or unauthorized changes',async()=>{
  const f=fixture();
  assert.deepEqual(await renameEntry(f.db,admin,9,10,{item_name:'Renamed.pdf',expected_name:'Loose.pdf'}),{success:true});
  assert.equal(f.items()[0].item_name,'Renamed.pdf');assert.equal(f.items()[0].file_name,'Renamed.pdf');assert.equal(f.items()[0].storage_path,'loose.pdf');
  for(const body of [{item_name:'bad.exe',expected_name:'Loose.pdf'},{item_name:'../bad.pdf',expected_name:'Loose.pdf'},{item_name:'ok.pdf',expected_name:'stale.pdf'}]){
    const g=fixture();await assert.rejects(renameEntry(g.db,admin,9,10,body));assert.equal(g.items()[0].item_name,'Loose.pdf');
  }
  const g=fixture({actor:{...staff,id:3}});
  await assert.rejects(renameEntry(g.db,{...staff,id:3},9,10,{item_name:'New.pdf',expected_name:'Loose.pdf'}),{status:403});
});
test('Personal folder is owner-only and is not affected by company scope',async t=>{
  const dir=await storage(t),rows=[{...base,menu_scope:'personal',company_id:null,user_id:2,id:9,parent_id:null,menu_name:'Personal'},{...base,menu_scope:'personal',company_id:null,user_id:2,id:10,parent_id:9,menu_name:'Project'}];
  const items=[{...files()[1],company_id:null,user_id:2}];
  const f=fixture({rows,items,actor:staff});
  await assert.rejects(deleteEntry(f.db,admin,9,project,dir),{status:403});
  assert.equal((await deleteEntry(f.db,staff,9,project,dir)).folders,1);
});
test('Existing subscription guard rejects the new mutations for setup/read-only; allows active or grace',async()=>{
  const {createAccessMiddleware}=require('../middleware/subscription_access');
  const now=1800000000;
  const row={provider_mode:'sandbox',status:'active',stripe_subscription_id:'sub_fixture',synced_at:now,period_start:now-50,period_end:now+100,access_ever_active:1};
  for(const [billing,allowed] of [[row,true],[{...row,status:'past_due',access_past_due_since:now-1},true],[{...row,status:'canceled'},false],[null,false]]){
    const guard=createAccessMiddleware({pool:{async query(){return [billing?[billing]:[]];}},enabled:true,providerMode:'sandbox',clock:()=>now}).guard;
    for(const [method,path] of [['POST','/workspace/9/delete-entry'],['PUT','/workspace/9/items/10/rename']]){
      let next=false;
      const res={code:200,status(code){this.code=code;return this;},json(data){this.data=data;}};
      await guard({method,path,user:admin},res,()=>{next=true;});
      assert.equal(next,allowed);assert.equal(res.code,allowed?200:402);
    }
  }
});

test('Flowchart deletion is location-bound and cannot delete a same-ID uploaded file; nested flowcharts are deleted atomically',async t=>{
 const dir=await storage(t);
 const rows=tree();rows.push({...base,id:101,parent_id:9,menu_name:'Chart',menu_type:'module',target_url:'/flowchart.html',permission_mode:'inherit'});
 rows.push({...base,id:104,parent_id:11,menu_name:'Nested chart',menu_type:'module',target_url:'/flowchart.html',permission_mode:'inherit'});
 const f=fixture({rows,diagrams:[101,104]});
 await assert.rejects(deleteEntry(f.db,admin,9,{id:101,type:'flowchart',expected_name:'Old',confirm_delete:true},dir),{status:409});
 const result=await deleteEntry(f.db,admin,9,{id:101,type:'flowchart',expected_name:'Chart',confirm_delete:true},dir);
 assert.equal(result.flowcharts,1);assert.equal(f.items().some(i=>i.id===101),true);assert.equal(f.diagrams().has(101),false);
 const f2=fixture({rows:f.rows(),items:f.items(),diagrams:[104]});
 const nested=await deleteEntry(f2.db,admin,9,{id:10,type:'folder',expected_name:'Project',confirm_delete:true},dir);
 assert.equal(nested.flowcharts,1);assert.equal(f2.diagrams().has(104),false);
});

test('Sidebar root delete requires explicit self selection and permission over every descendant',async t=>{
  const dir=await storage(t);
  const body={...request(9,'folder','Origin'),self_folder:true};
  const blocked=fixture({actor:staff,rows:tree().map(r=>r.id===11?{...r,permission_mode:'custom',manage_targets:'[1]',manage_mode:'selected'}:r)});
  await assert.rejects(deleteEntry(blocked.db,staff,9,body,dir),{status:403});
  assert.equal(blocked.commits(),0);
  const f=fixture({actor:staff});
  await assert.rejects(deleteEntry(f.db,staff,10,{...project,self_folder:true},dir),{status:409});
  await assert.rejects(deleteEntry(f.db,staff,9,{...project,self_folder:true},dir),{status:400});
  const result=await deleteEntry(f.db,staff,9,body,dir);
  assert.equal(result.folders,4);assert.equal(result.items,4);
  assert.deepEqual(f.rows().map(r=>r.id),[20]);
  assert.equal(f.items().length,0);
});

test('Note update preserves identity and ownership, multiline content and other entries; stale revision conflicts',async()=>{
  const f=fixture({actor:staff}),before=structuredClone(f.items());
  const old=before.find(r=>r.id===102),revision=noteRevision(old);
  const text='Line 1\n\nLine 3: <script>plain text</script>  ';
  const body={item_name:'Updated note',note_content:text,expected_revision:revision};
  assert.deepEqual(await updateNote(f.db,staff,11,102,body),{success:true});
  assert.deepEqual(f.items().find(r=>r.id===102),{...old,item_name:'Updated note',note_content:text});
  assert.deepEqual(f.items().filter(r=>r.id!==102),before.filter(r=>r.id!==102));
  await assert.rejects(updateNote(f.db,staff,11,102,body),{status:409});
  assert.equal(f.items().find(r=>r.id===102).note_content,text);
  assert.equal(f.commits(),1);
});
test('Note update rejects foreign, moved, file-type, view-only, invalid and oversized requests without modifying rows',async()=>{
  const original=files(),old=original.find(r=>r.id===102),body={item_name:'Updated',note_content:'One\nTwo',expected_revision:noteRevision(old)};
  for(const [opts,user,folder,id,payload,status] of [
    [{},staff,20,102,body,403],
    [{},staff,10,102,body,409],
    [{},staff,10,101,body,409],
    [{rows:tree().map(r=>r.id===9?{...r,manage_targets:'[1]'}:r),actor:staff},staff,11,102,body,403],
    [{},staff,11,102,{...body,note_content:'  '},400],
    [{},staff,11,102,{...body,note_content:'x'.repeat(100001)},400],
    [{},staff,11,102,{...body,expected_revision:''},400]
  ]){
    const f=fixture(opts);
    await assert.rejects(updateNote(f.db,user,folder,id,payload),{status});
    assert.deepEqual(f.items(),original);
  }
});

test('Document deletion is location-bound, retains same-ID file and deletes nested document data',async t=>{
 const dir=await storage(t),rows=tree();
 rows.push({...base,id:101,parent_id:9,menu_name:'Report',menu_type:'module',target_url:'/document.html',permission_mode:'inherit'});
 rows.push({...base,id:104,parent_id:11,menu_name:'Nested report',menu_type:'module',target_url:'/document.html',permission_mode:'inherit'});
 const f=fixture({rows,documents:[101,104]});
 await assert.rejects(deleteEntry(f.db,admin,9,{id:101,type:'flowchart',expected_name:'Report',confirm_delete:true},dir),{status:409});
 const result=await deleteEntry(f.db,admin,9,{id:101,type:'document',expected_name:'Report',confirm_delete:true},dir);
 assert.equal(result.documents,1);assert.equal(f.items().some(i=>i.id===101),true);assert.equal(f.documents().has(101),false);
 const f2=fixture({rows:f.rows(),items:f.items(),documents:[104]});
 const nested=await deleteEntry(f2.db,admin,9,{id:10,type:'folder',expected_name:'Project',confirm_delete:true},dir);
 assert.equal(nested.documents,1);assert.equal(f2.documents().has(104),false);
});

test('Numbered files cannot be renamed; unnumbered item behaviour is unchanged',async()=>{
 const rows=files();rows[0].document_number_id=77;rows[0].document_number_role='record';
 const f=fixture({items:rows});
 await assert.rejects(renameEntry(f.db,admin,9,10,{item_name:'Altered.pdf',expected_name:'Loose.pdf'}),{status:409});
 assert.equal(f.items()[0].item_name,'Loose.pdf');
});
