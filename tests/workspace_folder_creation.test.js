'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const access=require('../routes/workspace_access');
const {createAccessMiddleware}=require('../middleware/subscription_access');

test('company folder creation, metadata editing and empty deletion delegate content only, without administrator or cross-tenant access',async t=>{
  const users=[
    {id:1,company_id:5,is_admin:1},
    {id:2,company_id:5,is_admin:0}, // selected content manager
    {id:3,company_id:5,is_admin:0}, // view only
    {id:4,company_id:5,is_admin:1}, // another admin
    {id:8,company_id:6,is_admin:1}
  ].map(u=>({...u,status:'active',email_verified:1,first_name:'Test',last_name:String(u.id)}));
  const base={menu_scope:'company',company_id:5,user_id:null,parent_id:null,menu_type:'folder',menu_icon:'folder',target_url:null,is_active:1,permission_mode:'custom',access_visibility:'all',access_targets:'[]',manage_mode:'selected',manage_targets:'[1,2,4]'};
  const rows=[
    {...base,id:10,menu_name:'Drawing'},
    {...base,id:11,menu_name:'Inherited',parent_id:10,permission_mode:'inherit',manage_mode:'all',manage_targets:'[]'},
    {...base,id:12,menu_name:'Restricted',parent_id:10,manage_targets:'[1,4]'},
    {...base,id:13,menu_name:'Hidden',access_visibility:'hidden'},
    {...base,id:14,menu_name:'Inactive',is_active:0},
    {...base,id:15,menu_name:'Link',menu_type:'link',target_url:'/dashboard.html'},
    {...base,id:16,menu_name:'Foreign',company_id:6,manage_mode:'all',manage_targets:'[]'},
    {...base,id:17,menu_name:'Personal',menu_scope:'personal',company_id:null,user_id:2,manage_mode:'all',manage_targets:'[]'},
    {...base,id:18,menu_name:'Other personal',menu_scope:'personal',company_id:null,user_id:3},
    {...base,id:19,menu_name:'Orphan',parent_id:999,permission_mode:'inherit'},
    {...base,id:20,menu_name:'View only',manage_mode:'all',manage_targets:'[]'},
    {...base,id:21,menu_name:'Hidden parent child',parent_id:13,permission_mode:'inherit'},
    {...base,id:22,menu_name:'Protected children'},
    {...base,id:23,menu_name:'Hidden child',parent_id:22,access_visibility:'hidden'},
    {...base,id:24,menu_name:'Folder with file'},
    {...base,id:25,menu_name:'Empty root'},
    {...base,id:26,menu_name:'Concurrent child check'}
  ];
  const audits=[];
  const items=[
    {id:900,menu_id:10,company_id:5,user_id:null,item_type:'file',item_name:'Drawing.pdf',storage_path:null},
    {id:901,menu_id:12,company_id:5,user_id:null,item_type:'file',item_name:'Restricted.pdf',storage_path:null},
    {id:902,menu_id:24,company_id:5,user_id:null,item_type:'file',item_name:'Keep.pdf',storage_path:null}
  ];
  let nextItem=1000;
  let nextId=100,mode='active',pendingActorPatch=null,commits=0,rollbacks=0,insertions=0,edits=0,deletes=0,simulateNonemptyAtDelete=false;
  const scopeRows=(company,user)=>rows.filter(m=>(m.menu_scope==='company'&&m.company_id===company)||(m.menu_scope==='personal'&&m.user_id===user));
  const now=1800000000;
  const db={async getConnection(){return this},async beginTransaction(){},async commit(){commits++},async rollback(){rollbacks++},release(){},
    async query(sql,args){
      if(sql.includes('luqtech_company_billing'))return [[{provider_mode:'sandbox',status:mode,stripe_subscription_id:'sub_fixture',synced_at:now,period_start:now-100,period_end:now+100,access_ever_active:1}]];
      if(sql.includes('FROM companies'))return [[{id:args[0]}]];
      if(sql.includes('FROM users')&&sql.includes('WHERE id = ?'))return [users.filter(u=>String(u.id)===String(args[0])).map(u=>({...u}))];
      if(sql.includes('FROM users')&&sql.includes('WHERE id=? AND company_id=?')){
        let found=users.find(u=>u.id===args[0]&&u.company_id===args[1]);
        if(found&&pendingActorPatch){Object.assign(found,pendingActorPatch);pendingActorPatch=null;}
        return [found?[{...found}]:[]];
      }
      if(sql.includes('FROM users')&&sql.includes("is_admin='1'"))return [users.filter(u=>u.company_id===args[0]&&u.is_admin===1&&u.status==='active'&&u.email_verified===1)];
      if(sql.includes('FROM users')&&sql.includes('SELECT id,is_admin'))return [users.filter(u=>u.company_id===args[0]&&args[1].includes(String(u.id)))];
      if(sql.includes('FROM users')&&sql.includes('WHERE company_id=?'))return [users.filter(u=>u.company_id===args[0])];
      if(sql.includes('FROM org_chart')||sql.includes('FROM departments'))return [[]];
      if(sql.includes('MAX(sort_order)'))return [[{next_order:nextId}]];
      if(sql.includes('FROM sidebar_menus')&&sql.includes("menu_type = 'folder'")&&sql.includes('FOR UPDATE')){
        return [rows.filter(m=>m.id===args[0]&&m.menu_type==='folder'&&m.menu_scope===args[1]&&m.is_active===1&&
          (m.menu_scope==='company'?m.company_id:m.user_id)===args[2])];
      }
      if(sql.includes('FROM sidebar_menus')&&sql.includes('WHERE id'))return [rows.filter(m=>m.id===Number(args[0]))];
      if(sql.includes('FROM sidebar_menus WHERE parent_id=?'))return [rows.filter(m=>m.parent_id===args[0]).slice(0,1)];
      if(sql.includes('FROM workspace_items WHERE menu_id=?'))return [items.filter(i=>i.menu_id===args[0]).slice(0,1)];
      if(sql.startsWith('UPDATE sidebar_menus SET menu_name=?,menu_icon=? WHERE')){
        const m=rows.find(r=>r.id===args[2]&&r.company_id===args[3]&&r.menu_scope==='company');assert.ok(m);
        [m.menu_name,m.menu_icon]=args;edits++;return [{affectedRows:1}];
      }
      if(sql.startsWith('DELETE sm FROM sidebar_menus')){
        const i=rows.findIndex(m=>m.id===args[0]&&m.company_id===args[1]&&m.menu_scope==='company');
        if(simulateNonemptyAtDelete){simulateNonemptyAtDelete=false;return [{affectedRows:0}];}
        if(i<0||rows.some(m=>m.parent_id===args[0])||items.some(m=>m.menu_id===args[0]))return [{affectedRows:0}];
        rows.splice(i,1);deletes++;return [{affectedRows:1}];
      }
      if(sql.includes('FROM workspace_items wi')&&sql.includes('JOIN sidebar_menus')){
        return [items.filter(i=>i.id===Number(args[0])).map(i=>{
          const folder=rows.find(m=>m.id===i.menu_id);
          return {...i,menu_scope:folder.menu_scope,source_scope:folder.menu_scope,source_company_id:folder.company_id,source_user_id:folder.user_id};
        })];
      }
      if(sql.startsWith('UPDATE workspace_items SET menu_id = ?')){
        const item=items.find(i=>i.id===args[3]&&i.menu_id===args[4]);if(!item)return [{affectedRows:0}];[item.menu_id,item.company_id,item.user_id]=args;return [{affectedRows:1}];
      }
      if(sql.startsWith('DELETE FROM workspace_items WHERE id = ?')){
        const index=items.findIndex(i=>i.id===args[0]);assert.ok(index>=0);items.splice(index,1);return [{affectedRows:1}];
      }
      if(sql.includes('INSERT INTO workspace_items')&&sql.includes("'note'")){
        items.push({id:nextItem++,menu_id:args[0],company_id:args[1],user_id:args[2],item_type:'note',item_name:args[3],note_content:args[4]});return [{affectedRows:1}];
      }
      if(sql.includes('FROM sidebar_menus')&&sql.includes('ORDER BY sort_order'))return [scopeRows(args[0],args[1])];
      if(sql.startsWith('INSERT INTO sidebar_menus')){
        const keys=['company_id','user_id','parent_id','menu_scope','menu_name','menu_icon','menu_type','target_url','sort_order','access_visibility','access_targets','manage_mode','manage_targets','permission_mode'];
        const row={id:nextId++,is_active:1};keys.forEach((k,i)=>row[k]=args[i]);rows.push(row);insertions++;return [{insertId:row.id}];
      }
      if(sql.startsWith('INSERT INTO luqtech_role_audit')){audits.push(args);return [{}];}
      throw Error('Unexpected query: '+sql);
    }
  };
  const key=require.resolve('../db/db');require.cache[key]={id:key,filename:key,loaded:true,exports:db};
  const router=require('../routes/sidebar');
  const app=express();app.use(express.json(),(req,res,next)=>{req.user=users.find(u=>String(u.id)===req.get('x-test-user'));next()});
  app.use('/api',createAccessMiddleware({pool:db,enabled:true,providerMode:'sandbox',clock:()=>now}).guard);
  app.use('/api/sidebar',router);
  app.use('/api/workspace',require('../routes/workspace'));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>{server.closeAllConnections();return new Promise(r=>server.close(r));});
  const req=(id,path,method='GET',body)=>fetch('http://127.0.0.1:'+server.address().port+'/api/sidebar'+path,{method,headers:{'x-test-user':String(id),'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  const workspaceReq=(id,path,method='GET',body)=>fetch('http://127.0.0.1:'+server.address().port+'/api/workspace'+path,{method,headers:{'x-test-user':String(id),'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  const payload={menu_scope:'company',menu_type:'folder',menu_name:'New folder',parent_id:10,permission_mode:'inherit'};
  const add=(id,patch={})=>req(id,'/add','POST',{...payload,...patch});
  async function expectStatus(response,status){assert.equal(response.status,status,await response.text());}
  // Existing content manager has no settings rights but can create children.
  const before=await (await req(2,'/')).json();
  assert.equal(before.menus.find(m=>m.id===10).can_manage_content,true);
  assert.equal(before.menus.find(m=>m.id===10).can_manage,false);
  const created=await add(2,{access_visibility:'hidden',manage_mode:'selected',manage_targets:['2'],company_id:6,user_id:8});
  assert.equal(created.status,200);
  const creationResult=await created.json();
  const child=rows.at(-1);
  assert.equal(creationResult.success,true);
  assert.equal(creationResult.menu_id,child.id);
  assert.deepEqual([child.parent_id,child.menu_scope,child.company_id,child.user_id,child.permission_mode],[10,'company',5,null,'inherit']);
  assert.equal(child.manage_mode,'all');assert.equal(child.manage_targets,'[]');assert.equal(child.access_visibility,'all');
  assert.equal(audits[0][1],2);
  const list=await (await req(2,'/')).json();
  assert.equal(list.menus.find(m=>m.id===child.id).can_manage_content,true);
  assert.equal(list.menus.find(m=>m.id===child.id).can_manage,false);
  await expectStatus(await add(2,{parent_id:child.id,menu_name:'Nested child',permission_mode:undefined}),200);
  assert.equal(rows.at(-1).permission_mode,'inherit');
  // Direct request attempts, including spoofed scope and ownership.
  // The existing file and note APIs use effective content permission too.
  await expectStatus(await workspaceReq(2,'/'+child.id+'/notes','POST',{item_name:'Note',note_content:'Allowed'}),200);
  await expectStatus(await workspaceReq(2,'/12/notes','POST',{item_name:'Note',note_content:'Denied'}),403);
  await expectStatus(await workspaceReq(3,'/'+child.id+'/notes','POST',{item_name:'Note',note_content:'Denied'}),403);
  await expectStatus(await workspaceReq(2,'/12/upload','POST',{}),403);
  // Direct drop targets still enforce destination ownership and effective permissions
  // on the actual upload endpoint, before accepting multipart file bytes.
  await expectStatus(await workspaceReq(3,'/10/upload','POST',{}),403);
  await expectStatus(await workspaceReq(2,'/13/upload','POST',{}),404);
  await expectStatus(await workspaceReq(2,'/16/upload','POST',{}),404);
  await expectStatus(await workspaceReq(2,'/18/upload','POST',{}),404);
  await expectStatus(await workspaceReq(8,'/10/upload','POST',{}),404);
  // Manage-permitted company and own personal folders pass access checks,
  // but this deliberately empty request is rejected as missing a file.
  await expectStatus(await workspaceReq(2,'/10/upload','POST',{}),400);
  await expectStatus(await workspaceReq(2,'/17/upload','POST',{}),400);

  await expectStatus(await workspaceReq(2,'/items/900/move','PUT',{menu_id:12}),403);
  await expectStatus(await workspaceReq(2,'/items/901/move','PUT',{menu_id:child.id}),403);
  await expectStatus(await workspaceReq(2,'/items/900/move','PUT',{menu_id:child.id}),200);
  assert.equal(items.find(i=>i.id===900).menu_id,child.id);
  await expectStatus(await workspaceReq(2,'/items/900/move','PUT',{menu_id:10,expected_menu_id:10}),409);
  await expectStatus(await workspaceReq(2,'/items/900/move','PUT',{menu_id:10,expected_menu_id:true}),400);
  assert.equal(items.find(i=>i.id===900).menu_id,child.id);
  await expectStatus(await workspaceReq(2,'/items/900/move','PUT',{menu_id:10,expected_menu_id:child.id}),200);
  assert.equal(items.find(i=>i.id===900).menu_id,10);
  await expectStatus(await workspaceReq(2,'/items/901','DELETE'),403);
  await expectStatus(await workspaceReq(2,'/items/900','DELETE'),200);
  assert.ok(items.some(i=>i.id===901));assert.ok(!items.some(i=>i.id===900));
  const rowCount=rows.length;
  for(const [id,patch,status] of [
    [3,{},403],[2,{parent_id:null},403],[2,{parent_id:''},403],
    [2,{parent_id:12},403],[2,{parent_id:13},403],[2,{parent_id:14},403],
    [2,{parent_id:15},403],[2,{parent_id:16},403],[2,{parent_id:17},403],
    [2,{parent_id:19},403],[2,{parent_id:20},403],[2,{parent_id:21},403],
    [2,{parent_id:10,menu_scope:'personal',permission_mode:'custom'},403],
    [2,{parent_id:18,menu_scope:'personal',permission_mode:'custom'},403],
    [2,{permission_mode:'custom',manage_mode:'selected',manage_targets:['2']},403],
    [2,{menu_type:'link',target_url:'https://example.com'},403],[2,{menu_type:'module'},403],
    [2,{parent_id:0},400],[2,{parent_id:true},400],[2,{menu_name:123},400],
    [8,{},403],[99,{},401]
  ])await expectStatus(await add(id,patch),status);
  assert.equal(rows.length,rowCount);
  // Manage grants permit safe metadata edits, including on the Drawing root.
  const edit=(id,folder,body={menu_name:'Renamed'})=>req(id,'/update/'+folder,'PUT',body);
  const remove=(id,folder)=>req(id,'/delete/'+folder,'DELETE');
  const original={...rows.find(m=>m.id===10)};
  await expectStatus(await edit(2,10,{menu_name:'Drawing Updated',menu_icon:'wrench'}),200);
  assert.deepEqual(rows.find(m=>m.id===10),{...original,menu_name:'Drawing Updated',menu_icon:'wrench'});
  assert.ok(audits.some(a=>a[3]==='workspace_folder_edited'&&JSON.parse(a[4]).previous.name==='Drawing'));
  const childBefore={...child};
  await expectStatus(await edit(2,child.id,{menu_name:'Inherited renamed'}),200);
  assert.deepEqual(child,{...childBefore,menu_name:'Inherited renamed'});
  // Direct settings requests, type/scope changes, and attempts outside the grant fail.
  await expectStatus(await req(2,'/permissions/'+child.id),403);
  for(const patch of [
    {permission_mode:'custom'},{access_visibility:'all'},{access_targets:['2']},
    {manage_mode:'all'},{manage_targets:['2']},{menu_scope:'personal'},
    {company_id:6},{user_id:2},{parent_id:null},{menu_type:'link'},{target_url:'/x'}
  ])await expectStatus(await edit(2,child.id,{menu_name:'Unauthorized',...patch}),403);
  await expectStatus(await edit(2,child.id,{menu_name:''}),400);
  await expectStatus(await edit(2,child.id,{menu_name:'Valid',menu_icon:{bad:true}}),400);
  for(const folder of [12,13,14,15,16,18,19,20,21]){
    await expectStatus(await edit(2,folder),403);
    await expectStatus(await remove(2,folder),403);
  }
  await expectStatus(await edit(3,10),403);await expectStatus(await remove(3,10),403);
  await expectStatus(await edit(8,10),403);await expectStatus(await remove(8,10),403);
  // No recursive delete: visible, hidden, and file/note contents all block deletion.
  await expectStatus(await remove(2,10),409);
  await expectStatus(await remove(2,child.id),409);
  await expectStatus(await remove(2,22),409);
  await expectStatus(await remove(2,24),409);
  assert.ok(rows.some(m=>m.id===23));assert.ok(items.some(m=>m.id===902));
  simulateNonemptyAtDelete=true;
  await expectStatus(await remove(2,26),409);assert.ok(rows.some(m=>m.id===26));
  await expectStatus(await remove(2,25),200);assert.ok(!rows.some(m=>m.id===25));
  const nested=rows.find(m=>m.parent_id===child.id);
  await expectStatus(await remove(2,nested.id),200);assert.ok(!rows.some(m=>m.id===nested.id));
  assert.ok(audits.some(a=>a[3]==='workspace_folder_deleted'&&JSON.parse(a[4]).folder_id===nested.id));
  await expectStatus(await req(2,'/move/'+child.id,'PUT',{parent_id:null}),403);
  await expectStatus(await req(2,'/reorder','PUT',{menu_scope:'company',menu_ids:[child.id]}),403);
  // Revoking Manage takes effect in every inherited descendant.
  rows[0].manage_targets='[1,4]';
  await expectStatus(await add(2,{parent_id:child.id}),403);
  await expectStatus(await edit(2,child.id),403);
  await expectStatus(await remove(2,child.id),403);
  const revoked=await (await req(2,'/')).json();
  assert.equal(revoked.menus.find(m=>m.id===child.id).can_manage_content,false);
  await expectStatus(await workspaceReq(2,'/'+child.id+'/notes','POST',{item_name:'Revoked',note_content:'Denied'}),403);
  await expectStatus(await workspaceReq(2,'/items/1000','DELETE'),403);
  rows[0].manage_targets='[1,2,4]';
  // Recheck live actor membership rather than trusting initial or cached user role.
  pendingActorPatch={email_verified:0};
  await expectStatus(await add(2),403);
  users.find(u=>u.id===2).email_verified=1;
  // Subscription middleware continues to block writes, regardless of folder grant.
  mode='canceled';await expectStatus(await add(2),402);
  await expectStatus(await edit(2,10),402);await expectStatus(await remove(2,26),402);mode='active';
  // Existing administrator and personal creation flows.
  await expectStatus(await add(1,{parent_id:null,permission_mode:'custom',menu_name:'Admin root'}),200);
  await expectStatus(await add(4,{parent_id:10,permission_mode:'custom',menu_name:'Admin custom child'}),200);
  await expectStatus(await add(1,{menu_type:'link',target_url:'https://example.com'}),200);
  await expectStatus(await add(2,{menu_scope:'personal',parent_id:null,permission_mode:'custom'}),200);
  await expectStatus(await add(2,{menu_scope:'personal',parent_id:17,permission_mode:'custom'}),200);
  const last=rows.at(-1);assert.equal(last.user_id,2);assert.equal(last.company_id,null);
  assert.equal(commits,insertions+edits+deletes);
  assert.ok(rollbacks>0);
  const map=new Map(rows.map(m=>[String(m.id),m]));
  assert.equal(access.treeManage(users[1],child,map),false);
});
