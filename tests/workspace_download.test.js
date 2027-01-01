'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {randomUUID}=require('node:crypto');
const {planDownload,verifyPlanAccess,zipChunks,archiveName,validateSelection,safeName}=require('../utils/workspace_download');
const actor={id:7,company_id:5,is_admin:0,status:'active'};
const base={menu_scope:'company',company_id:5,user_id:null,menu_type:'folder',is_active:1,permission_mode:'custom',access_visibility:'all',access_targets:'[]',manage_mode:'all',manage_targets:'[]'};
const folder=(id,parent_id,menu_name,extra={})=>({...base,id,parent_id,menu_name,...extra});
const file=(id,menu_id,item_name,storage_path,extra={})=>({id,menu_id,item_name,item_type:'file',company_id:5,user_id:null,storage_path,...extra});
const note=(id,menu_id,item_name,note_content)=>({id,menu_id,item_name,item_type:'note',company_id:5,user_id:null,storage_path:null,note_content,note_bytes:Buffer.byteLength(note_content)});
const entry=(id,type,expected_name)=>({id,type,expected_name});
const root=entry(11,'folder','RMU'),second=entry(14,'folder','Empty'),loose=entry(11,'file','Report.pdf');
const request=(...entries)=>({entries});
function fixture(storageName='test.pdf'){
  const rows=[folder(10,null,'Origin'),folder(11,10,'RMU'),folder(12,11,'Drawing',{permission_mode:'inherit'}),folder(13,12,'Empty nested'),folder(14,10,'Empty'),folder(15,11,'Restricted',{access_visibility:'members',access_targets:'[99]'}),folder(16,15,'Public under hidden'),folder(17,11,'Foreign',{company_id:6}),folder(18,11,'Inactive',{is_active:0}),folder(19,10,'Other personal',{menu_scope:'personal',company_id:null,user_id:99}),folder(20,null,'My private',{menu_scope:'personal',company_id:null,user_id:7})];
  const items=[file(11,10,'Report.pdf',storageName),file(12,12,'Drawing.pdf',storageName),note(13,12,'Note','Hello 世界'),file(14,15,'SECRET.pdf','missing.pdf'),file(15,16,'SECRET2.pdf','missing.pdf'),file(16,17,'FOREIGN.pdf','missing.pdf'),file(17,18,'INACTIVE.pdf','missing.pdf')];
  const queries=[];
  const db={async query(sql,args){
    queries.push(sql);
    if(sql.includes('FROM users'))return [[actor]];
    if(sql.includes('FROM org_chart'))return [[]];
    if(sql.includes('FROM sidebar_menus WHERE (menu_scope='))return [rows.filter(r=>r.menu_scope==='company'?r.company_id===args[0]:r.user_id===args[1])];
    if(sql.includes('FROM workspace_items WHERE menu_id=? AND id IN'))return [items.filter(i=>i.menu_id===args[0]&&args[1].includes(i.id))];
    if(sql.includes('FROM workspace_items WHERE menu_id IN'))return [items.filter(i=>args[0].includes(i.menu_id))];
    if(sql.includes('FROM workspace_items WHERE id=? AND menu_id=?'))return [items.filter(i=>i.id===args[0]&&i.menu_id===args[1])];
    if(sql.includes('FROM workspace_items WHERE id IN'))return [items.filter(i=>args[0].includes(i.id))];
    if(sql.includes('JOIN sidebar_menus')&&sql.includes("wi.item_type = 'file'"))return [items.filter(i=>i.id===args[0]&&i.item_type==='file')];
    throw Error('Unexpected query: '+sql);
  }};
  return {db,rows,items,queries};
}
async function storage(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'luq-download-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  await fs.writeFile(path.join(dir,'test.pdf'),'123456789');
  return dir;
}
async function zip(plan){
  const chunks=[];for await(const part of zipChunks(plan.entries))chunks.push(part);
  const buffer=Buffer.concat(chunks);assert.equal(buffer.length,plan.length);return buffer;
}
// Inspect the actual central directory, local offsets, data and descriptors,
// independently of the production writer. Known CRC-32 test vector: 123456789.
function unpack(buffer){
  const end=buffer.length-22;assert.equal(buffer.readUInt32LE(end),0x06054b50);
  const count=buffer.readUInt16LE(end+10),out=new Map();
  let p=buffer.readUInt32LE(end+16);
  for(let i=0;i<count;i++){
    assert.equal(buffer.readUInt32LE(p),0x02014b50);
    const crc=buffer.readUInt32LE(p+16),size=buffer.readUInt32LE(p+24),len=buffer.readUInt16LE(p+28),offset=buffer.readUInt32LE(p+42);
    const name=buffer.subarray(p+46,p+46+len).toString();
    assert.equal(buffer.readUInt32LE(offset),0x04034b50);
    const dataStart=offset+30+buffer.readUInt16LE(offset+26);
    const data=buffer.subarray(dataStart,dataStart+size);
    assert.equal(buffer.subarray(offset+30,dataStart).toString(),name);
    if(!name.endsWith('/')){
      assert.equal(buffer.readUInt32LE(dataStart+size),0x08074b50);
      assert.equal(buffer.readUInt32LE(dataStart+size+4),crc);
      assert.equal(buffer.readUInt32LE(dataStart+size+8),size);
    }
    assert.ok(!out.has(name));out.set(name,{data:data.toString(),crc});
    p+=46+len;
  }
  assert.equal(p,end);return out;
}
test('Single folder archive preserves visible hierarchy, files, notes and empty folders; excludes inaccessible descendants',async t=>{
  const dir=await storage(t),f=fixture();
  const plan=await planDownload(f.db,actor,10,request(root),dir);
  assert.equal(plan.filename,'RMU.zip');await verifyPlanAccess(f.db,actor,plan);
  const entries=unpack(await zip(plan));
  assert.deepEqual([...entries.keys()],['RMU/','RMU/Drawing/','RMU/Drawing/Empty nested/','RMU/Drawing/Drawing.pdf','RMU/Drawing/Note.txt']);
  assert.deepEqual(entries.get('RMU/Drawing/Drawing.pdf'),{data:'123456789',crc:0xcbf43926});
  assert.equal(entries.get('RMU/Drawing/Note.txt').data,'Hello 世界');
  assert.ok(f.queries.every(q=>q.startsWith('SELECT')));
  assert.deepEqual(await fs.readdir(dir),['test.pdf']);
});
test('Multiple files, multiple folders and mixed selection give timestamp ZIPs; typed IDs do not collide',async t=>{
  const dir=await storage(t),f=fixture();
  f.items.push(file(21,10,'report.PDF','test.pdf'),file(22,10,'RMU','test.pdf'));
  for(const [picked,expected] of [
    [[loose,entry(21,'file','report.PDF')],['Report.pdf','report (2).PDF']],
    [[root,second],['RMU/','RMU/Drawing/','RMU/Drawing/Empty nested/','Empty/','RMU/Drawing/Drawing.pdf','RMU/Drawing/Note.txt']],
    [[root,loose,entry(22,'file','RMU')],['RMU/','RMU/Drawing/','RMU/Drawing/Empty nested/','Report.pdf','RMU (2)','RMU/Drawing/Drawing.pdf','RMU/Drawing/Note.txt']]
  ]){
    const plan=await planDownload(f.db,actor,10,request(...picked),dir);
    assert.match(plan.filename,/^Luqtech_Download_\d{8}_\d{6}\.zip$/);
    assert.deepEqual([...unpack(await zip(plan)).keys()],expected);
  }
  assert.equal(archiveName([root,loose],new Date('2026-12-25T16:00:01Z')),'Luqtech_Download_20261226_000001.zip');
});
test('Explicit invisible, cross-tenant, moved, stale, duplicate or forged item selection is rejected',async t=>{
  const dir=await storage(t),f=fixture();
  for(const [origin,body,status] of [
    [10,request(entry(15,'folder','Restricted')),404],[10,request(entry(17,'folder','Foreign')),404],
    [10,request(entry(19,'folder','Other personal')),404],[10,request(entry(12,'folder','Drawing')),404],
    [10,request(entry(12,'file','Drawing.pdf')),404],[10,request(entry(11,'folder','Old name')),409],
    [10,request(loose,loose),400],[999,request(loose),404],[10,request(entry(11,'note','Report.pdf')),404],
    [10,request(entry(-1,'file','Invalid')),400]
  ])await assert.rejects(planDownload(f.db,actor,origin,body,dir),{status});
  f.items.push(file(90,11,'Forged.pdf','test.pdf',{company_id:6}));
  await assert.rejects(planDownload(f.db,actor,10,request(root),dir),{status:409});
});
test('Private folder download is owner-only and does not include company data',async t=>{
  const dir=await storage(t),f=fixture();
  f.items.push(file(30,20,'Private.pdf','test.pdf',{company_id:null,user_id:7}));
  const plan=await planDownload(f.db,actor,20,request(entry(30,'file','Private.pdf')),dir);
  assert.deepEqual([...unpack(await zip(plan)).keys()],['Private.pdf']);
  await assert.rejects(planDownload(f.db,{...actor,id:8},20,request(entry(30,'file','Private.pdf')),dir),{status:404});
});
test('Windows-safe archive paths prevent traversal, reserved names and collisions',async t=>{
  const dir=await storage(t),f=fixture();
  assert.equal(safeName('../x\\evil:foo'),'.._x_evil_foo');assert.equal(safeName('CON.txt'),'_CON.txt');
  f.rows.push(folder(30,10,'../unsafe'),folder(31,30,'CON'));
  f.items.push(file(30,31,'a/b\\c.pdf','test.pdf'),file(31,31,'a_b_c.pdf','test.pdf'));
  const plan=await planDownload(f.db,actor,10,request(entry(30,'folder','../unsafe')),dir);
  assert.deepEqual([...unpack(await zip(plan)).keys()],['.._unsafe/','.._unsafe/_CON/','.._unsafe/_CON/a_b_c.pdf','.._unsafe/_CON/a_b_c (2).pdf']);
});
test('Missing or unsafe files fail preflight, and changed storage or revoked permissions fail verification',async t=>{
  const dir=await storage(t),f=fixture();
  for(const name of ['missing.pdf','../test.pdf','test.pdf/','.', 'file:stream']){
    f.items[0].storage_path=name;await assert.rejects(planDownload(f.db,actor,10,request(loose),dir),{status:409});
  }
  f.items[0].storage_path='test.pdf';
  const plan=await planDownload(f.db,actor,10,request(root,loose),dir);
  f.rows.find(r=>r.id===12).permission_mode='custom';f.rows.find(r=>r.id===12).access_visibility='hidden';
  await assert.rejects(verifyPlanAccess(f.db,actor,plan),{status:409});
  f.rows.find(r=>r.id===12).access_visibility='all';
  f.items[0].menu_id=14;await assert.rejects(verifyPlanAccess(f.db,actor,plan),{status:409});f.items[0].menu_id=10;
  await fs.writeFile(path.join(dir,'test.pdf'),'changed');
  await assert.rejects(zip(plan),/Stored file changed/);
});
test('Oversized selection, folder count and bytes are bounded before archive response',async t=>{
  const dir=await storage(t),f=fixture();
  assert.throws(()=>validateSelection(10,request(...Array.from({length:1001},(_,i)=>entry(i+1,'file','x')))),{status:400});
  for(let i=100;i<351;i++)f.rows.push(folder(i,11,'Folder '+i));
  await assert.rejects(planDownload(f.db,actor,10,request(root),dir),{status:413});
  const large=await fs.open(path.join(dir,'large.pdf'),'w');await large.truncate(250*1024*1024+1);await large.close();
  f.items[0].storage_path='large.pdf';
  await assert.rejects(planDownload(f.db,actor,10,request(loose),dir),{status:413});
});
test('HTTP route streams exact ZIP with headers; original single-file download remains original; unauthorized and stale requests fail',async t=>{
  const express=require('express');
  const storageDir=path.join(__dirname,'../storage/workspace'),name='download-test-'+randomUUID()+'.pdf';
  await fs.mkdir(storageDir,{recursive:true});await fs.writeFile(path.join(storageDir,name),'123456789');
  t.after(()=>fs.unlink(path.join(storageDir,name)));
  const f=fixture(name),dbPath=require.resolve('../db/db'),routePath=require.resolve('../routes/workspace');
  const oldDb=require.cache[dbPath],oldRoute=require.cache[routePath];
  require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:f.db};
  delete require.cache[routePath];const router=require(routePath);
  t.after(()=>{if(oldDb)require.cache[dbPath]=oldDb;else delete require.cache[dbPath];if(oldRoute)require.cache[routePath]=oldRoute;else delete require.cache[routePath];});
  const app=express();app.use(express.json());app.use((req,res,next)=>{req.user=req.get('x-test-user')==='guest'?null:actor;next();});
  app.use('/api/workspace',router);
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>new Promise(r=>server.close(r)));
  const baseUrl='http://127.0.0.1:'+server.address().port+'/api/workspace';
  const post=(body,user='member')=>fetch(baseUrl+'/10/download-entries',{method:'POST',headers:{'Content-Type':'application/json','x-test-user':user},body:JSON.stringify(body)});
  const res=await post(request(root,loose));assert.equal(res.status,200);assert.match(res.headers.get('content-type'),/application\/zip/);
  const buffer=Buffer.from(await res.arrayBuffer());assert.equal(buffer.length,Number(res.headers.get('content-length')));
  assert.equal(buffer.length,Number(res.headers.get('x-luqtech-archive-length')));assert.equal(unpack(buffer).get('Report.pdf').data,'123456789');
  assert.equal((await post(request(root),'guest')).status,401);
  assert.equal((await post(request(entry(15,'folder','Restricted')))).status,404);
  assert.equal((await post(request(entry(11,'folder','Old')))).status,409);
  const original=await fetch(baseUrl+'/download/11');assert.equal(original.status,200);assert.equal(await original.text(),'123456789');
});

test('Browser download controller keeps original single-file path, reports actual transfer, and never saves incomplete/cancelled/error ZIPs',async()=>{
  const vm=require('node:vm'),source=await fs.readFile(path.join(__dirname,'../public/js/dashboard.js'),'utf8');
  const body=source.slice(source.indexOf('  async function downloadWorkspaceEntries('),source.indexOf('  function renderWorkspace(data)'));
  const nodes=new Map();
  const node=()=>({hidden:true,value:0,textContent:'',classList:{remove(){},toggle(){}},removeAttribute(){},remove(){}});
  const panel=node();panel.querySelector=q=>{if(!nodes.has(q))nodes.set(q,node());return nodes.get(q);};
  const saved=[],opened=[],requests=[];
  let response,refreshes=0;
  const ctx={workspaceDownloadController:null,workspaceSelectionRefresh:()=>refreshes++,setupMode:()=>false,currentUser:{id:7,company_id:5},AbortController,Blob,Date,
    URL:{createObjectURL(blob){saved.push({size:blob.size});return 'blob:fake';},revokeObjectURL(){}},
    setTimeout(){},formatWorkspaceSize:n=>n+' bytes',
    document:{getElementById:()=>panel,body:{appendChild(){}},createElement(){return {click(){saved.at(-1).filename=this.download;},remove(){}}}},
    window:{open:(...args)=>opened.push(args)},fetch:async(url,options)=>{requests.push([url,options]);return response(options);}};
  vm.createContext(ctx);vm.runInContext(body,ctx);
  const item={id:11,entry_type:'folder',display_name:'RMU'},single={id:1,entry_type:'file',display_name:'A.pdf'};
  await ctx.downloadWorkspaceEntries(10,[single]);assert.deepEqual(opened,[['/api/workspace/download/1','_blank','noopener']]);assert.equal(requests.length,0);
  const payload=new Uint8Array(22);
  function stream(data,{size=22,options,abort=false}={}){
    let i=0;
    return {ok:true,headers:{get(k){return {'Content-Type':'application/zip','X-Luqtech-Archive-Length':String(size),'X-Luqtech-Archive-Name':'RMU.zip'}[k];}},body:{getReader(){return {async read(){if(abort){options.signal.throwIfAborted();panel.querySelector('#workspaceDownloadCancel').onclick();options.signal.throwIfAborted();}
      return i++===0?{value:data,done:false}:{done:true};},releaseLock(){}};}}};
  }
  response=()=>stream(payload);
  await ctx.downloadWorkspaceEntries(10,[item]);
  assert.deepEqual(saved,[{size:22,filename:'RMU.zip'}]);
  assert.equal(requests[0][0],'/api/workspace/10/download-entries');
  assert.equal(JSON.parse(requests[0][1].body).entries[0].type,'folder');
  assert.equal(nodes.get('progress').value,22);assert.equal(ctx.workspaceDownloadController,null);
  response=()=>stream(payload.slice(0,10));await ctx.downloadWorkspaceEntries(10,[item]);assert.equal(saved.length,1);assert.match(nodes.get('#workspaceDownloadStatus').textContent,/interrupted/);
  response=()=>({ok:false,status:403,json:async()=>({message:'Access denied'})});await ctx.downloadWorkspaceEntries(10,[item]);assert.equal(saved.length,1);assert.match(nodes.get('#workspaceDownloadStatus').textContent,/Access denied/);
  response=options=>stream(payload,{options,abort:true});await ctx.downloadWorkspaceEntries(10,[item]);assert.equal(saved.length,1);assert.equal(nodes.get('#workspaceDownloadTitle').textContent,'Download cancelled');
  assert.equal(refreshes,8);
});

test('A single empty folder produces a valid named ZIP, and cancelled stream cannot finish',async t=>{
  const dir=await storage(t),f=fixture();
  const plan=await planDownload(f.db,actor,10,request(second),dir);
  assert.equal(plan.filename,'Empty.zip');assert.deepEqual([...unpack(await zip(plan)).keys()],['Empty/']);
  const controller=new AbortController(),iterator=zipChunks(plan.entries,controller.signal);
  await iterator.next();controller.abort();
  await assert.rejects(async()=>{for await(const _part of iterator){}},{name:'AbortError'});
});

test('Flowchart ZIP download includes visible diagrams only and verifies latest revision; same numeric file ID stays separate',async t=>{
 const dir=await storage(t),f=fixture();
 const chart=folder(11+100,10,'Inspection',{menu_type:'module',target_url:'/flowchart.html'});
 const nested=folder(112,12,'Nested flow',{menu_type:'module',target_url:'/flowchart.html'});
 const hidden=folder(113,15,'Hidden flow',{menu_type:'module',target_url:'/flowchart.html'});
 f.rows.push(chart,nested,hidden);
 f.items.push(file(111,10,'Same ID.pdf','test.pdf'));
 let revision=2;const old=f.db.query;
 f.db.query=async(sql,args)=>sql.includes('FROM workspace_flowcharts')?[[{diagram_json:JSON.stringify({version:1,nodes:[],edges:[]}),revision}]]:old(sql,args);
 const plan=await planDownload(f.db,actor,10,request(root,entry(111,'flowchart','Inspection'),entry(111,'file','Same ID.pdf'),loose),dir);
 const output=unpack(await zip(plan));
 assert.deepEqual(JSON.parse(output.get('Inspection.flowchart.json').data),{version:1,nodes:[],edges:[]});
 assert.ok(output.has('RMU/Drawing/Nested flow.flowchart.json'));assert.ok(output.has('Report.pdf'));assert.ok(output.has('Same ID.pdf'));
 assert.ok(![...output.keys()].some(x=>x.includes('Hidden flow')));
 await verifyPlanAccess(f.db,actor,plan);revision++;
 await assert.rejects(verifyPlanAccess(f.db,actor,plan),{status:409});
});

test('Sidebar root download uses normal ZIP permission and stale-location checks',async t=>{
  const dir=await storage(t),f=fixture();
  const body={entries:[entry(10,'folder','Origin')],self_folder:true};
  const plan=await planDownload(f.db,actor,10,body,dir);
  const files=unpack(await zip(plan));
  assert.ok(files.has('Origin/Report.pdf'));
  assert.ok(files.has('Origin/RMU/Drawing/Note.txt'));
  assert.ok(![...files.keys()].some(n=>/SECRET|FOREIGN|INACTIVE/.test(n)));
  await verifyPlanAccess(f.db,actor,plan);
  await assert.rejects(planDownload(f.db,actor,11,{entries:[root],self_folder:true},dir),{status:404});
  await assert.rejects(planDownload(f.db,actor,10,{...body,entries:[root]},dir),{status:400});
  await assert.rejects(planDownload(f.db,actor,17,{entries:[entry(17,'folder','Foreign')],self_folder:true},dir),{status:404});
});

test('Document ZIP download includes visible diagrams only and verifies latest revision; same numeric file ID stays separate',async t=>{
 const dir=await storage(t),f=fixture();
 const chart=folder(11+100,10,'Inspection',{menu_type:'module',target_url:'/document.html'});
 const nested=folder(112,12,'Nested flow',{menu_type:'module',target_url:'/document.html'});
 const hidden=folder(113,15,'Hidden flow',{menu_type:'module',target_url:'/document.html'});
 f.rows.push(chart,nested,hidden);
 f.items.push(file(111,10,'Same ID.pdf','test.pdf'));
 let revision=2;const old=f.db.query;
 f.db.query=async(sql,args)=>sql.includes('FROM workspace_documents')?[[{document_json:JSON.stringify(require('../utils/document').blankDocument()),revision}]]:old(sql,args);
 const plan=await planDownload(f.db,actor,10,request(root,entry(111,'document','Inspection'),entry(111,'file','Same ID.pdf'),loose),dir);
 const output=unpack(await zip(plan));
 assert.deepEqual(JSON.parse(output.get('Inspection.document.json').data),require('../utils/document').blankDocument());
 assert.ok(output.has('RMU/Drawing/Nested flow.document.json'));assert.ok(output.has('Report.pdf'));assert.ok(output.has('Same ID.pdf'));
 assert.ok(![...output.keys()].some(x=>x.includes('Hidden flow')));
 await verifyPlanAccess(f.db,actor,plan);revision++;
 await assert.rejects(verifyPlanAccess(f.db,actor,plan),{status:409});
});

test('Picture-bearing document ZIP contains the complete embedded picture and text',async t=>{
 const dir=await storage(t),f=fixture();
 const C=require('../public/js/document_content'),{picture}=require('./document_image_fixture.cjs'),{blankDocument}=require('../utils/document');
 const old={...blankDocument(),header:'Company logo',body:'Preserve this body'};
 const rich=C.serialize(old,C.insertImage(C.fromDocument(old),'header',0,7,picture()));
 f.rows.push(folder(111,10,'Photo Report',{menu_type:'module',target_url:'/document.html'}));
 const query=f.db.query;
 f.db.query=async(sql,args)=>sql.includes('FROM workspace_documents')?[[{document_json:JSON.stringify(rich),revision:5}]]:query(sql,args);
 const plan=await planDownload(f.db,actor,10,request(entry(111,'document','Photo Report')),dir);
 const output=unpack(await zip(plan));
 assert.deepEqual(JSON.parse(output.get('Photo Report.document.json').data),rich);
 await verifyPlanAccess(f.db,actor,plan);
});

test('V1.2 document archive preserves rich text, tables and original picture bytes',async t=>{
 const dir=await storage(t),f=fixture(),R=require('../public/js/document_rich'),{picture}=require('./document_image_fixture.cjs'),{blankDocument}=require('../utils/document');
 const rich=R.convert(blankDocument()),table=R.makeTable(2,2);
 table.rows[0][0]=[picture()];table.rows[0][1]=[{type:'paragraph',align:'right',runs:[{text:'Revision',font:'Cambria',size:14,italic:true}]}];rich.header=[table];
 f.rows.push(folder(111,10,'Rich Report',{menu_type:'module',target_url:'/document.html'}));
 const query=f.db.query;
 f.db.query=async(sql,args)=>sql.includes('FROM workspace_documents')?[[{document_json:JSON.stringify(rich),revision:5}]]:query(sql,args);
 const plan=await planDownload(f.db,actor,10,request(entry(111,'document','Rich Report')),dir);
 assert.deepEqual(JSON.parse(unpack(await zip(plan)).get('Rich Report.document.json').data),rich);
 await verifyPlanAccess(f.db,actor,plan);
});

test('Luqform downloads as its own file including form design and answers',async t=>{
 const dir=await storage(t),f=fixture(),R=require('../public/js/document_rich'),F=require('../utils/luqform');
 const d=R.convert(require('../utils/document').blankDocument());d.version=4;
 d.body=[{type:'field',id:'f_title',name:'Title',placeholder:'',required:false}];
 const form=F.updateAnswers(F.snapshot(d),{f_title:'Saved answer'});
 await fs.writeFile(path.join(dir,'custom.lqform'),JSON.stringify(form));
 f.items.push(file(71,10,'Inspection.lqform','custom.lqform',{mime_type:F.MIME}));
 const plan=await planDownload(f.db,actor,10,request(entry(71,'file','Inspection.lqform'),loose),dir);
 const output=unpack(await zip(plan));
 assert.deepEqual(JSON.parse(output.get('Inspection.lqform').data),form);
});
