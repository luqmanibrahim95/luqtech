'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const express=require('express');
const {planCopy}=require('../utils/workspace_folder_copy');
const {createAccessMiddleware}=require('../middleware/subscription_access');
const base={menu_scope:'company',company_id:5,user_id:null,menu_type:'folder',menu_icon:'folder',target_url:null,is_active:1,permission_mode:'custom',access_visibility:'all',access_targets:'[]',manage_mode:'all',manage_targets:'[]'};
const admin={id:1,company_id:5,is_admin:1,status:'active',email_verified:1};
const staff={...admin,id:2,is_admin:0};
const rowsFixture=()=>[
  {...base,id:10,parent_id:null,menu_name:'Drawing',sort_order:1,manage_mode:'selected',manage_targets:'[1,2]'},
  {...base,id:11,parent_id:10,menu_name:'RMU',sort_order:2,permission_mode:'inherit'},
  {...base,id:12,parent_id:11,menu_name:'Test',sort_order:3,permission_mode:'inherit'},
  {...base,id:13,parent_id:null,menu_name:'Equivalent',sort_order:4,manage_mode:'selected',manage_targets:'[1,2]'},
  {...base,id:14,parent_id:null,menu_name:'Different',sort_order:5},
  {...base,id:15,parent_id:null,menu_name:'Foreign',company_id:6,sort_order:6}
];
test('Copy plan preserves full inherited subtree; same-parent naming and compatible destinations only',()=>{
  const rows=rowsFixture().filter(x=>x.company_id===5);
  assert.equal(planCopy(admin,rows,11,10).name,'RMU (Copy)');
  const p=planCopy(staff,rows,11,13);
  assert.deepEqual(p.folders.map(m=>m.id),[11,12]);
  assert.equal(p.name,'RMU');
  assert.throws(()=>planCopy(admin,rows,11,14),/different access/);
  assert.throws(()=>planCopy(admin,rows,11,12),/itself or its descendants/);
  assert.throws(()=>planCopy(admin,rows,11,15),/Manage permission/);
  assert.throws(()=>planCopy({...staff,id:3},rows,11,13),/Manage permission/);
  const restricted=rows.map(r=>r.id===12?{...r,permission_mode:'custom',access_visibility:'hidden'}:r);
  assert.throws(()=>planCopy(admin,restricted,11,13),/inaccessible/);
  const custom=rows.map(r=>r.id===12?{...r,permission_mode:'custom',manage_mode:'selected',manage_targets:'[1,2]'}:r);
  assert.throws(()=>planCopy(staff,custom,11,13),/Only administrators/);
});
test('HTTP copy creates independent files and notes, checks roles and subscriptions, rename changes only name, delete refuses populated folders',async t=>{
  const storage=path.join(__dirname,'../storage/workspace');
  await fs.mkdir(storage,{recursive:true});
  const original='test-'+crypto.randomUUID()+'.txt';
  await fs.writeFile(path.join(storage,original),'fixture file');
  let rows=rowsFixture(),items=[
    {id:101,menu_id:11,company_id:5,user_id:null,item_type:'file',item_name:'fixture.txt',file_name:'fixture.txt',mime_type:'text/plain',file_size:12,storage_path:original,note_content:null},
    {id:102,menu_id:12,company_id:5,user_id:null,item_type:'note',item_name:'Note',note_content:'fixture note',storage_path:null}
  ];
  const users=[admin,staff,{...staff,id:3},{...admin,id:4,company_id:6}];
  let nextId=1000,nextItem=2000,snapshot,billing='active',failCopyInsert=false;
  const files=new Set([original]);
  const now=1800000000;
  const db={async getConnection(){return this},async beginTransaction(){snapshot=structuredClone({rows,items})},async commit(){snapshot=null},async rollback(){if(snapshot){rows=snapshot.rows;items=snapshot.items;snapshot=null}},release(){},
    async query(sql,a){
      if(sql.includes('luqtech_company_billing'))return [[{provider_mode:'sandbox',status:billing,stripe_subscription_id:'sub_fixture',synced_at:now,period_start:now-100,period_end:now+100,access_ever_active:1}]];
      if(sql.includes('FROM companies'))return [[{id:a[0]}]];
      if(sql.includes('FROM users')&&sql.includes("is_admin='1'"))return [users.filter(u=>u.company_id===a[0]&&u.is_admin)];
      if(sql.includes('FROM users')&&sql.includes('WHERE id'))return [users.filter(u=>u.id===a[0]&&(!sql.includes('AND company_id=?')||u.company_id===a[1]))];
      if(sql.includes('FROM org_chart'))return [[]];
      if(sql.includes('FROM sidebar_menus')&&sql.includes('WHERE (menu_scope='))return [rows.filter(r=>r.company_id===a[0]||r.user_id===a[1])];
      if(sql.includes('FROM sidebar_menus')&&sql.includes('WHERE menu_scope = ?'))return [rows.filter(r=>r.menu_scope===a[0]&&r.company_id===a[1])];
      if(sql.includes('FROM sidebar_menus')&&sql.includes('parent_id IN'))return [rows.filter(r=>a[0].includes(r.parent_id))];
      if(sql.includes('FROM sidebar_menus')&&sql.includes('WHERE parent_id=?'))return [rows.filter(r=>r.parent_id===a[0]).slice(0,1)];
      if(sql.includes('FROM sidebar_menus')&&sql.includes('WHERE id'))return [rows.filter(r=>r.id===Number(a[0]))];
      if(sql.includes('FROM workspace_items')&&sql.includes('menu_id IN'))return [items.filter(r=>a[0].includes(r.menu_id))];
      if(sql.includes('FROM workspace_items')&&sql.includes('menu_id=?'))return [items.filter(r=>r.menu_id===a[0]).slice(0,1)];
      if(sql.startsWith('INSERT INTO sidebar_menus')){
        const keys=['company_id','user_id','parent_id','menu_scope','menu_name','menu_icon','menu_type','target_url','sort_order','access_visibility','access_targets','manage_mode','manage_targets','permission_mode'];
        const row={id:nextId++,is_active:1};keys.forEach((k,i)=>row[k]=a[i]);rows.push(row);return [{insertId:row.id}];
      }
      if(sql.startsWith('INSERT INTO workspace_items')){
        const note=sql.includes("'note'");
        const keys=note?['menu_id','company_id','user_id','item_name','note_content']:['menu_id','company_id','user_id','item_name','file_name','mime_type','file_size','storage_path'];
        const row={id:nextItem++,item_type:note?'note':'file'};keys.forEach((k,i)=>row[k]=a[i]);if(row.storage_path)files.add(row.storage_path);
        if(failCopyInsert)throw Error('fixture insertion failure');
        items.push(row);return [{insertId:row.id}];
      }
      if(sql.startsWith('UPDATE sidebar_menus SET menu_name=? WHERE id=?')){rows.find(r=>r.id===a[1]).menu_name=a[0];return [{affectedRows:1}]}
      if(sql.startsWith('DELETE sm FROM sidebar_menus')){
        const index=rows.findIndex(r=>r.id===a[0]&&r.company_id===a[1]);
        if(index<0||rows.some(r=>r.parent_id===a[0])||items.some(r=>r.menu_id===a[0]))return [{affectedRows:0}];
        rows.splice(index,1);return [{affectedRows:1}];
      }
      if(sql.startsWith('INSERT INTO luqtech_role_audit'))return [{}];
      throw Error('Unexpected SQL: '+sql);
    }
  };
  const key=require.resolve('../db/db');require.cache[key]={id:key,filename:key,loaded:true,exports:db};
  const app=express();app.use(express.json(),(req,res,next)=>{req.user=users.find(u=>String(u.id)===req.get('x-user'));next()});
  app.use('/api',createAccessMiddleware({pool:db,enabled:true,providerMode:'sandbox',clock:()=>now}).guard);
  app.use('/api/sidebar',require('../routes/sidebar'));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await Promise.allSettled([...files].map(f=>fs.unlink(path.join(storage,f))))});
  const req=async (user,route,method,body)=>{const r=await fetch('http://127.0.0.1:'+server.address().port+'/api/sidebar/'+route,{method,headers:{'x-user':String(user),'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()}};
  let r=await req(2,'copy/11','POST',{parent_id:13});assert.equal(r.status,200,JSON.stringify(r.data));
  const newId=r.data.folder_id;
  const copied=rows.find(x=>x.id===newId),child=rows.find(x=>x.parent_id===newId);
  assert.equal(copied.permission_mode,'inherit');assert.equal(child.permission_mode,'inherit');
  const copyFile=items.find(x=>x.menu_id===newId);assert.notEqual(copyFile.storage_path,original);
  assert.equal(await fs.readFile(path.join(storage,copyFile.storage_path),'utf8'),'fixture file');
  assert.equal(items.find(x=>x.menu_id===child.id).note_content,'fixture note');
  await fs.unlink(path.join(storage,copyFile.storage_path));assert.equal(await fs.readFile(path.join(storage,original),'utf8'),'fixture file');
  assert.equal((await req(3,'copy/11','POST',{parent_id:13})).status,403);
  assert.equal((await req(4,'copy/11','POST',{parent_id:15})).status,403);
  assert.equal((await req(1,'copy/11','POST',{parent_id:14})).status,409);
  assert.equal((await req(1,'copy/11','POST',{parent_id:12})).status,409);
  billing='canceled';assert.equal((await req(1,'copy/11','POST',{parent_id:13})).status,402);billing='active';
  const before=structuredClone(rows.find(x=>x.id===11));
  assert.equal((await req(2,'rename/11','PUT',{menu_name:'RMU New'})).status,200);
  assert.deepEqual(rows.find(x=>x.id===11),{...before,menu_name:'RMU New'});
  assert.equal((await req(2,'rename/11','PUT',{menu_name:'No',permission_mode:'custom'})).status,400);
  assert.equal((await req(3,'rename/11','PUT',{menu_name:'No'})).status,403);
  assert.equal((await req(1,'folder-delete/11','DELETE')).status,409);
  assert.ok(rows.some(x=>x.id===11));
  rows.push({...base,id:30,parent_id:10,permission_mode:'inherit',menu_name:'Empty'});
  assert.equal((await req(1,'folder-delete/30','DELETE')).status,200);assert.ok(!rows.some(x=>x.id===30));
  const beforeRows=rows.length,beforeItems=items.length;
  failCopyInsert=true;assert.equal((await req(1,'copy/11','POST',{parent_id:13})).status,500);
  assert.equal(rows.length,beforeRows);assert.equal(items.length,beforeItems);
  for(const f of files)if(f!==original)await assert.rejects(fs.stat(path.join(storage,f)),{code:'ENOENT'});
});
