'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {blankDocument}=require('../utils/document');
const {copyName,sourceFileStat}=require('../utils/workspace_folder_copy');
const {copyEntries,validateRequest}=require('../utils/workspace_entries_copy');
const admin={id:1,company_id:5,is_admin:1,status:'active',email_verified:1};
const staff={...admin,id:2,is_admin:0};
const base={menu_scope:'company',company_id:5,user_id:null,menu_type:'folder',is_active:1,permission_mode:'custom',access_visibility:'all',access_targets:'[]',manage_mode:'selected',manage_targets:'[1,2]'};
const folder=(id,parent_id,menu_name,extra={})=>({...base,id,parent_id,menu_name,...extra});
const file=(id,menu_id,item_name,storage_path)=>({id,menu_id,company_id:5,user_id:null,item_type:'file',item_name,file_name:item_name,mime_type:'application/pdf',file_size:3,storage_path});
const note=(id,menu_id,item_name)=>({id,menu_id,company_id:5,user_id:null,item_type:'note',item_name,note_content:'note content',storage_path:null});
const req=(id,type,expected_name)=>({id,type,expected_name});
const body={source_folder_id:10,entries:[req(11,'folder','CLOU'),req(11,'file','Report.pdf'),req(12,'note','Note')]};
async function fixture(t,opts={}){
  const storage=await fs.mkdtemp(path.join(os.tmpdir(),'luq-copy-'));
  t.after(()=>fs.rm(storage,{recursive:true,force:true}));
  await fs.writeFile(path.join(storage,'original.pdf'),'abc');
  if(!opts.missing)await fs.writeFile(path.join(storage,'nested.pdf'),'def');
  let rows=[folder(10,null,'Origin'),folder(11,10,'CLOU',{permission_mode:'inherit'}),folder(12,11,'Nested',{permission_mode:'inherit'}),folder(20,null,'Target'),folder(30,null,'Restricted',{manage_targets:'[1]'}),folder(40,null,'Other company',{company_id:6})];
  if(opts.restricted)rows[2]={...rows[2],permission_mode:'custom',manage_targets:'[1]'};
  if(opts.foreignChild)rows.push(folder(41,11,'Foreign',{company_id:6}));
  let items=[file(11,10,'Report.pdf','original.pdf'),note(12,10,'Note'),file(13,12,'Nested.pdf','nested.pdf')];
  let diagrams=new Map(),documents=new Map();
  if(opts.charts){
    rows.push(folder(51,10,'Inspection',{menu_type:'module',target_url:'/flowchart.html',menu_icon:'flowchart',permission_mode:'inherit'}));
    rows.push(folder(52,12,'Nested diagram',{menu_type:'module',target_url:'/flowchart.html',menu_icon:'flowchart',permission_mode:'inherit'}));
    diagrams.set(51,{diagram_json:Buffer.from(JSON.stringify({version:1,nodes:[],edges:[]})),revision:7});
    diagrams.set(52,{diagram_json:{version:1,nodes:[],edges:[]},revision:3});
  }
  if(opts.documents){
    rows.push(folder(61,10,'Inspection document',{menu_type:'module',target_url:'/document.html',menu_icon:'file-text',permission_mode:'inherit'}));
    rows.push(folder(62,12,'Nested document',{menu_type:'module',target_url:'/document.html',menu_icon:'file-text',permission_mode:'inherit'}));
    documents.set(61,{document_json:{...blankDocument(),body:'private text'},revision:7});
    documents.set(62,{document_json:blankDocument(),revision:2});
  }
  let snapshot,next=100,commits=0,rollbacks=0;
  const db={async getConnection(){return this;},async beginTransaction(){snapshot=structuredClone({rows,items,diagrams,documents});},async commit(){if(opts.commitFail)throw Error('uncertain');commits++;},async rollback(){rollbacks++;rows=snapshot.rows;items=snapshot.items;diagrams=snapshot.diagrams;documents=snapshot.documents;},release(){},
    async query(sql,a){
      if(sql.includes('FROM companies'))return [[{id:5}]];
      if(sql.includes("FROM users WHERE company_id"))return [[admin]];
      if(sql.includes('FROM users'))return [[opts.actor||staff]];
      if(sql.includes('FROM org_chart'))return [[]];
      if(sql.includes('FROM sidebar_menus WHERE id='))return [rows.filter(r=>r.id===a[0])];
      if(sql.includes('FROM sidebar_menus WHERE menu_scope='))return [rows.filter(r=>r.menu_scope===a[0]&&r.company_id===a[1])];
      if(sql.includes('FROM sidebar_menus WHERE (menu_scope='))return [rows.filter(r=>r.company_id===a[0])];
      if(sql.includes('FROM sidebar_menus WHERE parent_id IN'))return [rows.filter(r=>a[0].includes(r.parent_id))];
      if(sql.includes('FROM workspace_items WHERE id='))return [items.filter(r=>r.id===a[0]&&r.menu_id===a[1])];
      if(sql.includes('FROM workspace_items WHERE menu_id IN'))return [items.filter(r=>a[0].includes(r.menu_id))];
      if(sql.includes('SELECT item_name FROM workspace_items'))return [items.filter(r=>r.menu_id===a[0])];
      if(sql.startsWith('INSERT INTO sidebar_menus')){
        const fields=['company_id','user_id','parent_id','menu_scope','menu_name','menu_icon','menu_type','target_url','sort_order','access_visibility','access_targets','manage_mode','manage_targets','permission_mode'];
        const row={id:next++,is_active:1};fields.forEach((k,i)=>row[k]=a[i]);rows.push(row);return [{insertId:row.id}];
      }
      if(sql.startsWith('SELECT document_json FROM workspace_documents'))return [[documents.get(a[0])].filter(Boolean)];
      if(sql.startsWith('INSERT INTO workspace_documents')){documents.set(a[0],{document_json:JSON.parse(a[1]),revision:0});return [{affectedRows:1}];}
      if(sql.startsWith('SELECT diagram_json FROM workspace_flowcharts'))return [[diagrams.get(a[0])].filter(Boolean)];
      if(sql.startsWith('INSERT INTO workspace_flowcharts')){diagrams.set(a[0],{diagram_json:JSON.parse(a[1]),revision:0});return [{affectedRows:1}];}
      if(sql.startsWith('INSERT INTO workspace_items')){
        if(opts.insertFail)throw Error('insert failed');
        const isNote=sql.includes("'note'"),fields=isNote?['menu_id','company_id','user_id','item_name','note_content']:['menu_id','company_id','user_id','item_name','file_name','mime_type','file_size','storage_path'];
        const row={id:next++,item_type:isNote?'note':'file'};fields.forEach((k,i)=>row[k]=a[i]);items.push(row);return [{insertId:row.id}];
      }
      if(sql.startsWith('INSERT INTO luqtech_role_audit'))return [{}];
      throw Error('Unexpected SQL '+sql);
    }};
  return {storage,db,rows:()=>rows,items:()=>items,diagrams:()=>diagrams,documents:()=>documents,commits:()=>commits,rollbacks:()=>rollbacks};
}
test('Copy naming preserves extension and avoids stacked Copy suffixes, including case-insensitive collisions',()=>{
  const used=new Set(['clou','clou (copy)','clou (copy 2)']);
  assert.equal(copyName('CLOU (Copy)',used),'CLOU (Copy 3)');
  assert.equal(copyName('CLOU (Copy) (Copy)',new Set([...used,'clou (copy) (copy)'])),'CLOU (Copy 3)');
  assert.equal(copyName('Report.PDF',new Set(['report.pdf','report (copy).pdf']),180,true),'Report (Copy 2).PDF');
  assert.equal(copyName('Report.pdf',new Set(),180,true),'Report.pdf');
  assert.equal(copyName('a'.repeat(176)+'.pdf',new Set(['a'.repeat(176)+'.pdf']),180,true).length,180);
});
test('Typed selections reject invalid or repeated IDs, but allow same folder and item ID',()=>{
  assert.equal(validateRequest(20,body).entries.length,3);
  assert.throws(()=>validateRequest(20,{...body,entries:[req(11,'file','A'),req(11,'note','B')]}),{status:400});
});
test('Mixed copy is atomic, retains nested notes/files, and creates independent physical files',async t=>{
  const f=await fixture(t);
  const result=await copyEntries(f.db,staff,10,body,f.storage);
  assert.deepEqual(result,{success:true,folders:2,items:3,names:['CLOU (Copy)','Report (Copy).pdf','Note (Copy)']});
  const root=f.rows().find(r=>r.menu_name==='CLOU (Copy)'),nested=f.rows().find(r=>r.parent_id===root.id);
  assert.equal(nested.permission_mode,'inherit');
  const copied=f.items().find(r=>r.item_name==='Report (Copy).pdf');
  assert.equal(copied.file_name,copied.item_name);
  assert.notEqual(copied.storage_path,'original.pdf');
  assert.equal(await fs.readFile(path.join(f.storage,copied.storage_path),'utf8'),'abc');
  assert.equal(f.items().find(r=>r.menu_id===nested.id).item_name,'Nested.pdf');
  assert.equal(f.items().find(r=>r.item_name==='Note (Copy)').note_content,'note content');
  await fs.unlink(path.join(f.storage,copied.storage_path));
  assert.equal(await fs.readFile(path.join(f.storage,'original.pdf'),'utf8'),'abc');
  assert.equal(f.commits(),1);
});
test('Copy to different compatible destination keeps names; repeat copy increments suffixes',async t=>{
  const f=await fixture(t);
  assert.deepEqual((await copyEntries(f.db,staff,20,body,f.storage)).names,['CLOU','Report.pdf','Note']);
  assert.deepEqual((await copyEntries(f.db,staff,20,body,f.storage)).names,['CLOU (Copy)','Report (Copy).pdf','Note (Copy)']);
});
test('Missing storage, stale source, denied destination, restricted descendants and cross-owner trees produce no writes',async t=>{
  for(const [opts,target,request,status] of [
    [{missing:true},20,body,409],[{},30,body,403],[{},40,body,403],[{},12,body,409],
    [{restricted:true},20,body,403],[{foreignChild:true},20,body,409],
    [{},20,{...body,entries:[req(11,'file','Old.pdf')]},409],
    [{actor:{...staff,email_verified:0}},20,body,403]
  ]){
    const f=await fixture(t,opts),before=await fs.readdir(f.storage),rows=f.rows().length;
    await assert.rejects(copyEntries(f.db,staff,target,request,f.storage),{status});
    assert.equal(f.rows().length,rows);assert.equal(f.items().length,3);assert.equal(f.commits(),0);
    assert.deepEqual(await fs.readdir(f.storage),before);
  }
});
test('Rollback removes new files, uncertain commit preserves files, never deletes originals',async t=>{
  for(const opts of [{insertFail:true},{commitFail:true}]){
    const f=await fixture(t,opts);
    await assert.rejects(copyEntries(f.db,staff,20,body,f.storage));
    const files=await fs.readdir(f.storage);
    assert.equal(files.length,opts.commitFail?4:2);
    assert.equal(await fs.readFile(path.join(f.storage,'original.pdf'),'utf8'),'abc');
  }
});
test('Storage rejects missing files, symlinks, traversal and directories',async t=>{
  const f=await fixture(t);
  await fs.symlink(path.join(f.storage,'original.pdf'),path.join(f.storage,'link.pdf'));
  for(const storage_path of ['missing.pdf','link.pdf','../original.pdf','..','a\\b.pdf']){
    await assert.rejects(sourceFileStat(f.storage,{storage_path}),{status:409});
  }
});
test('Frontend clipboard carries typed snapshot, is tied to user and scope, and rejects unauthorized destinations',async()=>{
  const vm=require('node:vm');
  const source=await fs.readFile(path.join(__dirname,'../public/js/dashboard.js'),'utf8');
  const menu=[{id:10,menu_scope:'company',can_manage_content:true},{id:11,parent_id:10,menu_scope:'company',can_manage_content:true},{id:20,menu_scope:'company',can_manage_content:true}];
  const ctx={currentUser:{id:2,company_id:5},customMenus:menu,workspaceFolderClipboard:null,workspacePasteBusy:false,workspaceDeleteBusy:false,workspaceUploadBusy:false,
    canWriteWorkspace:()=>true,workspaceWritableUploadFolder:id=>menu.find(m=>m.id===id&&m.can_manage_content),isDescendantOrSelf:(m,id)=>m.id===id,setWorkspaceStatus(){}};
  vm.createContext(ctx);
  vm.runInContext(source.slice(source.indexOf('  function copyWorkspaceEntries('),source.indexOf('  function quickFolderDefaultName(')),ctx);
  const entries=[{id:11,entry_type:'folder',display_name:'CLOU'},{id:11,entry_type:'file',display_name:'Report.pdf'}];
  ctx.copyWorkspaceEntries(menu[0],entries,()=>true);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.workspaceFolderClipboard.entries)),body.entries.slice(0,2));
  assert.equal(ctx.canPasteWorkspaceFolder(menu[2]),true);
  assert.equal(ctx.canPasteWorkspaceFolder(menu[1]),false);
  menu[2].can_manage_content=false;assert.equal(ctx.canPasteWorkspaceFolder(menu[2]),false);
  menu[2].can_manage_content=true;ctx.currentUser.company_id=6;assert.equal(ctx.canPasteWorkspaceFolder(menu[2]),false);
  ctx.currentUser.company_id=5;ctx.workspaceDeleteBusy=true;assert.equal(ctx.canPasteWorkspaceFolder(menu[2]),false);
  assert.match(source,/dialog.showModal\(\)/);assert.match(source,/event.key.toLowerCase\(\)==='c'/);assert.match(source,/event.key.toLowerCase\(\)==='v'/);
});
test('Existing subscription middleware blocks copy writes in read-only/setup modes',async()=>{
  const {createAccessMiddleware}=require('../middleware/subscription_access');
  const time=1800000000;
  for(const [status,ever,allowed] of [['active',1,true],['canceled',1,false],['none',0,false]]){
    const pool={async query(sql){assert.match(sql,/SELECT.*luqtech_company_billing/);return [[{status,provider_mode:'sandbox',access_ever_active:ever,stripe_subscription_id:'sub_mock',synced_at:time,period_start:time-10,period_end:time+10}]];}};
    const guard=createAccessMiddleware({pool,enabled:true,providerMode:'sandbox',clock:()=>time}).guard;
    let next=false,responseCode=null;
    await guard({path:'/workspace/20/copy-entries',method:'POST',user:staff},{status(code){responseCode=code;return this;},json(){}},()=>{next=true;});
    assert.equal(next,allowed);assert.equal(responseCode,allowed?null:402);
  }
});

test('Flowchart copy creates independent menu and diagram, preserves inherited policy and refuses incompatible destination',async t=>{
 const f=await fixture(t,{charts:true});
 const selected={source_folder_id:10,entries:[req(51,'flowchart','Inspection'),req(11,'folder','CLOU')]};
 const result=await copyEntries(f.db,staff,10,selected,f.storage);
 assert.equal(result.flowcharts,2);assert.equal(result.folders,2);
 const created=f.rows().find(r=>r.menu_name==='Inspection (Copy)');
 assert.equal(created.target_url,'/flowchart.html');assert.equal(created.permission_mode,'inherit');
 assert.notEqual(created.id,51);assert.deepEqual(f.diagrams().get(created.id),{diagram_json:{version:1,nodes:[],edges:[]},revision:0});
 assert.equal(f.diagrams().get(51).revision,7);
 await assert.rejects(copyEntries(f.db,staff,30,selected,f.storage),{status:403});
 await assert.rejects(copyEntries(f.db,staff,10,{source_folder_id:10,entries:[req(51,'folder','Inspection')]},f.storage),{status:409});
});

test('Sidebar root copy is location-bound, keeps policies and copies independent files',async t=>{
  const f=await fixture(t,{actor:admin});
  const rootBody={source_folder_id:10,self_folder:true,entries:[req(10,'folder','Origin')]};
  const delegated=await fixture(t);
  await assert.rejects(copyEntries(delegated.db,staff,20,rootBody,delegated.storage),{status:403});
  await assert.rejects(copyEntries(f.db,admin,12,rootBody,f.storage),{status:409});
  await assert.rejects(copyEntries(f.db,admin,30,rootBody,f.storage),{status:409});
  await assert.rejects(copyEntries(f.db,admin,20,{...rootBody,source_folder_id:11,entries:[req(11,'folder','CLOU')]},f.storage),{status:403});
  const r=await copyEntries(f.db,admin,20,rootBody,f.storage);
  assert.equal(r.folders,3);assert.equal(r.items,3);
  const root=f.rows().find(m=>m.id!==10&&m.menu_name==='Origin');
  assert.equal(root.parent_id,20);assert.equal(root.permission_mode,'custom');
  assert.equal(root.manage_targets,'[1,2]');
  assert.ok(f.items().filter(i=>i.item_name==='Report.pdf').every(i=>i.storage_path));
  assert.equal(new Set(f.items().filter(i=>i.item_name==='Report.pdf').map(i=>i.storage_path)).size,2);
});

test('Document copy preserves content and inherited permission, with independent revision and no type confusion',async t=>{
 const f=await fixture(t,{documents:true});
 const selected={source_folder_id:10,entries:[req(61,'document','Inspection document'),req(11,'folder','CLOU')]};
 const result=await copyEntries(f.db,staff,10,selected,f.storage);
 assert.equal(result.documents,2);assert.equal(result.folders,2);
 const created=f.rows().find(r=>r.menu_name==='Inspection document (Copy)');
 assert.equal(created.target_url,'/document.html');assert.equal(created.permission_mode,'inherit');
 assert.notEqual(created.id,61);assert.deepEqual(f.documents().get(created.id),{document_json:{...blankDocument(),body:'private text'},revision:0});
 assert.equal(f.documents().get(61).revision,7);
 await assert.rejects(copyEntries(f.db,staff,30,selected,f.storage),{status:403});
 await assert.rejects(copyEntries(f.db,staff,10,{source_folder_id:10,entries:[req(61,'flowchart','Inspection document')]},f.storage),{status:409});
});

test('Document with embedded image survives Workspace copy without an external file reference',async t=>{
 const f=await fixture(t,{documents:true});
 const C=require('../public/js/document_content'),{picture}=require('./document_image_fixture.cjs');
 const old=f.documents().get(61).document_json;
 const rich=C.serialize(old,C.insertImage(C.fromDocument(old),'body',0,3,picture()));
 f.documents().get(61).document_json=rich;
 const result=await copyEntries(f.db,staff,10,{source_folder_id:10,entries:[req(61,'document','Inspection document')]},f.storage);
 assert.equal(result.documents,1);
 const created=f.rows().find(r=>r.menu_name==='Inspection document (Copy)');
 assert.deepEqual(f.documents().get(created.id).document_json,rich);
 assert.equal(f.documents().get(created.id).revision,0);
 assert.equal(f.documents().get(61).revision,7);
});

test('V1.2 rich text, table and existing image survive Workspace copy',async t=>{
 const f=await fixture(t,{documents:true});
 const R=require('../public/js/document_rich'),{picture}=require('./document_image_fixture.cjs');
 const d=R.convert(f.documents().get(61).document_json);
 const table=R.makeTable(1,2);
 table.rows[0][0]=[{type:'paragraph',align:'center',runs:[{text:'Voltage',size:18,font:'Cambria',bold:true}]}];
 table.rows[0][1]=[picture()];d.header=[table];d.headerMode='fixed';d.headerHeight=30;
 f.documents().get(61).document_json=d;
 const result=await copyEntries(f.db,staff,10,{source_folder_id:10,entries:[req(61,'document','Inspection document')]},f.storage);
 assert.equal(result.documents,1);
 const created=f.rows().find(r=>r.menu_name==='Inspection document (Copy)');
 assert.deepEqual(f.documents().get(created.id).document_json,d);
 assert.equal(f.documents().get(created.id).revision,0);
 assert.equal(f.documents().get(61).revision,7);
});

test('Luqform copy is an independent file with the same MIME and exact contents',async t=>{
 const f=await fixture(t),R=require('../public/js/document_rich'),F=require('../utils/luqform');
 const d=R.convert(blankDocument());d.version=4;
 d.body=[{type:'field',id:'f_title',name:'Title',placeholder:'',required:false}];
 const bytes=Buffer.from(JSON.stringify(F.updateAnswers(F.snapshot(d),{f_title:'Before copy'})));
 await fs.writeFile(path.join(f.storage,'original.lqform'),bytes);
 f.items().push({...file(71,10,'Inspection.lqform','original.lqform'),mime_type:F.MIME,file_size:bytes.length});
 await copyEntries(f.db,staff,20,{source_folder_id:10,entries:[req(71,'file','Inspection.lqform')]},f.storage);
 const copied=f.items().find(i=>i.menu_id===20&&i.item_name==='Inspection.lqform');
 assert.equal(copied.mime_type,F.MIME);assert.notEqual(copied.storage_path,'original.lqform');
 assert.deepEqual(await fs.readFile(path.join(f.storage,copied.storage_path)),bytes);
});

test('Officially numbered files and folders containing them cannot create duplicate official identities',async t=>{
 const f=await fixture(t);f.items()[0].document_number_id=77;f.items()[0].document_number_role='record';
 await assert.rejects(copyEntries(f.db,staff,20,{source_folder_id:10,entries:[req(11,'file','Report.pdf')]},f.storage),{status:409});
 delete f.items()[0].document_number_id;f.items().find(i=>i.id===13).document_number_id=78;
 await assert.rejects(copyEntries(f.db,staff,20,{source_folder_id:10,entries:[req(11,'folder','CLOU')]},f.storage),{status:409});
 assert.equal(f.items().length,3);
});
