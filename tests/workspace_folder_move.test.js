'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const access = require('../routes/workspace_access');
const {createAccessMiddleware} = require('../middleware/subscription_access');

test('folder moves preserve identity, contents and policies, enforce access and support returning to root', async t => {
    const users = [
        {id:1,company_id:5,is_admin:1}, {id:2,company_id:5,is_admin:0},
        {id:3,company_id:5,is_admin:1}, {id:4,company_id:6,is_admin:1}
    ].map(u=>({...u,status:'active',email_verified:1}));
    const base = {menu_scope:'company',company_id:5,user_id:null,parent_id:null,menu_type:'folder',menu_icon:'folder',
        is_active:1,permission_mode:'custom',access_visibility:'all',access_targets:'[]',manage_mode:'all',manage_targets:'[]',sort_order:1};
    const rows = [
        {...base,id:5,menu_name:'Drawing'},
        {...base,id:7,menu_name:'SGP',parent_id:5,sort_order:2},
        {...base,id:8,menu_name:'Obsolete SGP',parent_id:7,permission_mode:'inherit'},
        {...base,id:9,menu_name:'Technical Specs',sort_order:9},
        {...base,id:10,menu_name:'Restricted',access_visibility:'members',access_targets:'[2]',manage_mode:'selected',manage_targets:'[1,2]'},
        {...base,id:11,menu_name:'Inherited',parent_id:10,permission_mode:'inherit'},
        {...base,id:12,menu_name:'Other company',company_id:6},
        {...base,id:13,menu_name:'Personal',menu_scope:'personal',company_id:null,user_id:1},
        {...base,id:14,menu_name:'Personal nested',menu_scope:'personal',company_id:null,user_id:1,parent_id:13},
        {...base,id:15,menu_name:'Someone else personal',menu_scope:'personal',company_id:null,user_id:2},
        {...base,id:16,menu_name:'Inactive',is_active:0},
        {...base,id:17,menu_name:'Link',menu_type:'link'},
        {...base,id:18,menu_name:'Other admin child',parent_id:7,manage_mode:'selected',manage_targets:'[3]'},
        {...base,id:19,menu_name:'Broken',parent_id:999},
        {...base,id:20,menu_name:'Hidden',access_visibility:'hidden'},
        {...base,id:21,menu_name:'Flowchart',menu_type:'module',target_url:'/flowchart.html'},
        {...base,id:22,menu_name:'Inherited flowchart',menu_type:'module',target_url:'/flowchart.html',parent_id:10,permission_mode:'inherit'},
        {...base,id:23,menu_name:'Other module',menu_type:'module',target_url:'/some-module.html'},
        {...base,id:24,menu_name:'Personal chart',menu_type:'module',target_url:'/flowchart.html',menu_scope:'personal',company_id:null,user_id:1},
        {...base,id:25,menu_name:'Foreign chart',menu_type:'module',target_url:'/flowchart.html',company_id:6,parent_id:5},
        {...base,id:26,menu_name:'Hidden chart',menu_type:'module',target_url:'/flowchart.html',parent_id:5,access_visibility:'hidden'}
    ];
    const items = [{id:101,menu_id:7,item_name:'Certificate.pdf'}, {id:102,menu_id:8,item_name:'Old.pdf'}];
    const originalItems=structuredClone(items), beforeChild={...rows.find(m=>m.id===8)};
    const audits=[];
    let updates=0,commits=0,rollbacks=0,mode='active',revokeActor=false,transaction=false;
    const now=1800000000, find=id=>rows.find(m=>m.id===Number(id));
    const db={
        async getConnection(){return this},
        async beginTransaction(){assert.equal(transaction,false);transaction=true},
        async commit(){assert.equal(transaction,true);transaction=false;commits++},
        async rollback(){transaction=false;rollbacks++},
        release(){},
        async query(sql,args){
            if(sql.includes('luqtech_company_billing'))return [[{provider_mode:'sandbox',status:mode,stripe_subscription_id:'sub_fixture',synced_at:now,period_start:now-100,period_end:now+100,access_ever_active:1}]];
            if(sql.includes('FROM companies'))return [[{id:args[0]}]];
            if(sql.includes('FROM users')&&sql.includes('WHERE id = ?'))return [users.filter(u=>u.id===args[0])];
            if(sql.includes('FROM users')&&sql.includes('WHERE id=?')){
                const actor=users.find(u=>u.id===args[0]&&(args.length===1||u.company_id===args[1]));
                return [actor?[{...actor,...(revokeActor?{is_admin:0}:{})}]:[]];
            }
            if(sql.includes('FROM users')&&sql.includes("is_admin='1'"))return [users.filter(u=>u.company_id===args[0]&&u.is_admin===1)];
            if(sql.includes('MAX(sort_order)')){
                const [scope,parent,owner]=args;
                return [[{next_order:Math.max(0,...rows.filter(m=>m.menu_scope===scope&&m.parent_id===parent&&(scope==='company'?m.company_id:m.user_id)===owner).map(m=>m.sort_order))+1}]];
            }
            if(sql.includes('FROM org_chart'))return [[]];
            if(sql.includes('FROM workspace_items WHERE menu_id'))return [items.filter(i=>i.menu_id===args[0])];
            if(sql.includes("WHERE parent_id = ? AND menu_type = 'folder'"))return [rows.filter(m=>m.parent_id===args[0]&&m.menu_type==='folder'&&m.is_active===1)];
            if(sql.includes('FROM sidebar_menus WHERE id = ?'))return [[find(args[0])].filter(Boolean)];
            if(sql.includes('FROM sidebar_menus WHERE menu_scope = ?')&&sql.includes('FOR UPDATE')){
                assert.ok(transaction);
                return [rows.filter(m=>m.menu_scope===args[0]&&(m.menu_scope==='company'?m.company_id:m.user_id)===args[1])];
            }
            if(sql.includes('FROM sidebar_menus')&&sql.includes('ORDER BY sort_order'))return [rows.filter(m=>m.menu_scope==='company'&&m.company_id===args[0]||m.menu_scope==='personal'&&m.user_id===args[1])];
            if(sql.startsWith('UPDATE sidebar_menus SET parent_id = ?')){
                assert.ok(transaction);
                if(sql.includes('permission_mode = ?')){
                    const [parent,order,permission,visibility,targets,manage,managers,id,scope,owner]=args;
                    const m=find(id);assert.equal(m.menu_scope,scope);assert.equal(m.company_id,owner);
                    Object.assign(m,{parent_id:parent,sort_order:order,permission_mode:permission,access_visibility:visibility,access_targets:targets,manage_mode:manage,manage_targets:managers});
                }else{
                    const [parent,order,id,scope,owner]=args;
                    const m=find(id);assert.equal(m.menu_scope,scope);assert.equal(scope==='company'?m.company_id:m.user_id,owner);
                    Object.assign(m,{parent_id:parent,sort_order:order});
                }
                updates++;return [{affectedRows:1}];
            }
            if(sql.startsWith('INSERT INTO luqtech_role_audit')){assert.ok(transaction);audits.push(args);return [{}]}
            throw Error('Unexpected query: '+sql);
        }
    };
    const key=require.resolve('../db/db');require.cache[key]={id:key,filename:key,loaded:true,exports:db};
    const app=express();
    app.use(express.json(),(req,res,next)=>{req.user=users.find(u=>String(u.id)===req.get('x-test-user'));next()});
    app.use('/api',createAccessMiddleware({pool:db,enabled:true,providerMode:'sandbox',clock:()=>now}).guard);
    app.use('/api/sidebar',require('../routes/sidebar'));
    app.use('/api/workspace',require('../routes/workspace'));
    const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
    t.after(()=>{server.closeAllConnections();return new Promise(r=>server.close(r));});
    async function move(actor,id,body,status){
        const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/sidebar/move/'+id,{
            method:'PUT',headers:{'x-test-user':String(actor),'content-type':'application/json'},body:JSON.stringify(body)
        });
        const result=await response.json();
        assert.equal(response.status,status,JSON.stringify(result));
        return result;
    }
    const confirm=(parent,expected)=>({parent_id:parent,expected_parent_id:expected,confirm_move:true});
    // Reproduce SGP's original bug and verify the entire record except its location/order.
    const original={...find(7)};
    await move(1,7,{parent_id:null},409);
    assert.equal(updates,0);
    await move(1,7,confirm(null,5),200);
    assert.deepEqual(find(7),{...original,parent_id:null,sort_order:10});
    assert.deepEqual(find(8),beforeChild);
    assert.deepEqual(items,originalItems);
    assert.ok(audits.some(a=>a[3]==='workspace_folder_moved'&&JSON.parse(a[4]).previous_parent_id===5));
    await move(1,7,confirm(null,null),200);assert.equal(updates,1);
    await move(1,7,confirm(9,null),200);
    await move(1,7,confirm(5,9),200);
    await move(1,7,confirm(null,9),409); // stale UI
    assert.equal(find(7).parent_id,5);
    const count=updates;
    for(const [actor,id,body,status] of [
        [2,7,confirm(null,5),403],[4,7,confirm(null,5),403],[99,7,confirm(null,5),401],
        [1,7,confirm(7,5),400],[1,7,confirm(8,5),400],[1,7,confirm(12,5),403],
        [1,7,confirm(13,5),403],[1,7,confirm(16,5),403],[1,7,confirm(17,5),403],
        [1,7,confirm(19,5),403],[1,7,confirm(10,5),409], // would strand descendant's selected admin
        [1,15,confirm(null,null),403],[1,16,confirm(null,null),404],[1,17,confirm(null,null),400],
        [1,7,{confirm_move:true},400],[1,7,confirm(true,5),400],[1,7,confirm([],5),400],
        [1,7,confirm(0,5),400]
    ]) await move(actor,id,body,status);
    assert.equal(updates,count);
    // Moving an inherited company folder out must copy effective policy, not dormant public defaults.
    await move(3,11,confirm(null,10),403);
    await move(1,11,confirm(null,10),200);
    const inherited=find(11);
    assert.deepEqual([inherited.parent_id,inherited.permission_mode,inherited.access_visibility,inherited.access_targets,inherited.manage_mode,inherited.manage_targets],
        [null,'custom','members','[2]','selected','[1,2]']);
    const map=new Map(rows.map(m=>[String(m.id),m]));
    assert.equal(access.treeVisible({...users[1],departments:[]},inherited,map),true);
    assert.equal(access.treeVisible({...users[2],departments:[]},inherited,map),false);
    await move(1,14,confirm(null,13),200);
    assert.equal(find(14).parent_id,null);
    await move(1,14,confirm(5,null),403);
    revokeActor=true;await move(1,7,confirm(null,5),403);revokeActor=false;
    mode='canceled';await move(1,7,confirm(null,5),402);mode='active';
    assert.deepEqual(items,originalItems);
    assert.equal(find(7).parent_id,5);
    // Flowcharts are existing sidebar records; no diagram write or recreation is permitted.
    const originalChart={...find(21)};
    await move(1,21,{parent_id:5,confirm_move:true},400);
    await move(1,21,{parent_id:5,expected_parent_id:null},409);
    await move(1,21,confirm(5,null),200);
    assert.deepEqual(find(21),{...originalChart,parent_id:5,sort_order:find(21).sort_order});
    const list=async(actor,id)=>{
        const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/workspace/'+id,{headers:{'x-test-user':String(actor)}});
        assert.equal(response.status,200);return response.json();
    };
    const contents=await list(1,5);
    assert.deepEqual(contents.flowcharts.map(m=>m.id),[21]);
    assert.equal(contents.flowcharts[0].can_manage,true);
    assert.equal((await list(2,5)).flowcharts[0].can_manage,false);
    assert.ok(!Object.hasOwn(contents.flowcharts[0],'diagram_json'));
    await move(1,21,confirm(9,null),409);
    await move(1,21,confirm(12,5),403);
    await move(1,21,confirm(13,5),403);
    await move(1,21,confirm(22,5),403);
    await move(2,21,confirm(null,5),403);
    await move(4,21,confirm(null,5),403);
    await move(1,23,confirm(5,null),400);
    mode='canceled';await move(1,21,confirm(null,5),402);mode='active';
    await move(1,21,confirm(9,5),200);
    assert.equal((await list(1,5)).flowcharts.length,0);
    assert.equal((await list(1,9)).flowcharts[0].id,21);
    await move(1,21,confirm(null,9),200);
    assert.equal(find(21).parent_id,null);
    assert.ok(audits.some(a=>a[3]==='workspace_flowchart_moved'&&JSON.parse(a[4]).flowchart_id===21));
    await move(3,22,confirm(null,10),403);
    await move(1,22,confirm(null,10),200);
    assert.deepEqual([find(22).permission_mode,find(22).access_visibility,find(22).access_targets,find(22).manage_mode,find(22).manage_targets],['custom','members','[2]','selected','[1,2]']);
    await move(1,24,confirm(13,null),200);
    await move(1,24,confirm(5,13),403);
    await move(2,24,confirm(null,13),403);
    await move(1,24,confirm(null,13),200);
    assert.deepEqual(items,originalItems);
    assert.ok(commits>=5&&rollbacks>0);
});
