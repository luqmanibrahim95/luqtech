'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),express=require('express');
const {MARKER,validateDiagram,permission}=require('../utils/flowchart');
const G=require('../public/js/flowchart_geometry');
const {createFlowchartRouter}=require('../routes/flowchart');
const {createAccessMiddleware}=require('../middleware/subscription_access');
const {createRequestSecurity}=require('../middleware/request_security');
const blank={version:1,nodes:[],edges:[]};
const shape={id:'n1',type:'process',x:40,y:60,w:160,h:70,text:'<script>not markup</script>',fill:'#ffffff',stroke:'#123456',textColor:'#112233',fontSize:14,strokeWidth:2,align:'center'};
const second={...shape,id:'n2',x:400,y:280};const edge={id:'e1',from:'n1',to:'n2',fromSide:'bottom',toSide:'top',label:'Yes',stroke:'#123456',strokeWidth:2};
const diagram={version:1,nodes:[shape,second],edges:[edge]};
test('validation rejects malformed data, invalid style, duplicate IDs, dangling edges and size abuse',()=>{
 assert.deepEqual(validateDiagram(diagram),diagram);
 for(const d of [{...diagram,nodes:[shape,shape]},{...diagram,nodes:[{...shape,x:-5},second]},{...diagram,nodes:[{...shape,fill:'url(javascript:x)'},second]},{...diagram,edges:[{...edge,to:'other'}]},{...diagram,edges:[{...edge,from:'n2'}]},{...diagram,edges:[{...edge,label:'a'.repeat(121)}]},{...diagram,nodes:Array.from({length:301},(_,i)=>({...shape,id:'n'+i}))}])assert.throws(()=>validateDiagram(d),e=>e.status===400);
 assert.equal(validateDiagram({...diagram,nodes:[{...shape,onclick:'bad'},second]}).nodes[0].onclick,undefined);
});
test('orthogonal connectors update endpoints when moving or resizing and export bounds cover nodes',()=>{
 const a=G.route(shape,second,edge),b=G.route({...shape,x:100,w:200},second,edge);
 assert.notDeepEqual(a.points[0],b.points[0]);assert.deepEqual(a.points.at(-1),G.port(second,'top'));
 for(let i=1;i<a.points.length;i++)assert.ok(a.points[i][0]===a.points[i-1][0]||a.points[i][1]===a.points[i-1][1]);
 const bounds=G.bounds(diagram);assert.ok(bounds.x<shape.x&&bounds.x+bounds.w>second.x+second.w);
});
const actor=(id,company_id,is_admin=0)=>({id,company_id,is_admin,status:'active',email_verified:1});
const own={id:10,menu_scope:'company',company_id:5,user_id:null,menu_type:'module',target_url:MARKER,is_active:1,parent_id:null,access_visibility:'all',manage_mode:'selected',manage_targets:'[1,2]',permission_mode:'custom',menu_name:'Process'};
const parent={...own,id:11,menu_type:'folder',target_url:null};
const child={...own,id:12,parent_id:11,permission_mode:'inherit'};
const personal={...own,id:13,menu_scope:'personal',company_id:null,user_id:1,manage_mode:'all'};
const foreign={...own,id:14,company_id:6,manage_mode:'all'};
test('permission uses existing tree visibility, context and content management',()=>{
 const map=new Map([own,parent,child,personal,foreign].map(m=>[String(m.id),m]));
 assert.equal(permission(actor(1,5,1),own,map),'manage');
 assert.equal(permission(actor(2,5),child,map),'manage');
 assert.equal(permission(actor(3,5),child,map),'view');
 assert.equal(permission(actor(3,5),personal,map),'none');
 assert.equal(permission(actor(1,5,1),foreign,map),'none');
 assert.equal(permission(actor(1,5,1),parent,map),'none');
 map.set('11',{...parent,access_visibility:'hidden'});
 assert.equal(permission(actor(1,5,1),child,map),'none');
});
test('HTTP CRUD diagram protection, revision conflicts, subscription gates and request origin',async t=>{
 const users=[actor(1,5,1),actor(2,5),actor(3,5),actor(4,6,1),{...actor(5,5,1),email_verified:0}];
 let rows=[own,parent,child,personal,foreign],nextId=20;const diagrams=new Map([[10,{diagram_json:blank,revision:0}],[12,{diagram_json:blank,revision:0}],[13,{diagram_json:blank,revision:0}],[14,{diagram_json:blank,revision:0}]]);
 let mode='active',writes=0,rollbacks=0;const now=1800000000;
 const db={async getConnection(){return this;},async beginTransaction(){},async commit(){},async rollback(){rollbacks++;},release(){},async query(sql,args){
  if(sql.includes('luqtech_company_billing'))return [[{provider_mode:'sandbox',status:mode,stripe_subscription_id:'sub_fixture',synced_at:now,period_start:now-100,period_end:now+100,access_ever_active:mode==='none'?0:1}]];
  if(sql.includes('FROM companies'))return [[{id:args[0]}]];
  if(sql.includes('FROM users')&&sql.includes('WHERE id'))return [users.filter(u=>u.id===args[0]&&(!sql.includes('AND company_id')||u.company_id===args[1]))];
  if(sql.includes("is_admin='1'"))return [users.filter(u=>u.company_id===args[0]&&u.is_admin===1&&u.email_verified===1)];
  if(sql.includes('FROM org_chart'))return [[]];
  if(sql.includes('MAX(sort_order)'))return [[{next_order:99}]];
  if(sql.includes('FROM sidebar_menus')&&sql.includes('ORDER BY'))return [rows.filter(m=>m.menu_scope==='company'?m.company_id===args[0]:m.user_id===args[1])];
  if(sql.includes('FROM sidebar_menus')&&sql.includes('WHERE id'))return [rows.filter(m=>m.id===args[0])];
  if(sql.includes('FROM sidebar_menus WHERE parent_id'))return [[]];
  if(sql.includes('FROM workspace_items'))return [[]];
  if(sql.startsWith('INSERT INTO sidebar_menus')){const keys=['company_id','user_id','parent_id','menu_scope','menu_name','menu_icon','menu_type','target_url','sort_order','access_visibility','access_targets','manage_mode','manage_targets','permission_mode'];const m={id:nextId++,is_active:1};keys.forEach((k,i)=>m[k]=args[i]);rows.push(m);return [{insertId:m.id}];}
  if(sql.startsWith('INSERT INTO luqtech_role_audit'))return [{}];
  if(sql.startsWith('INSERT INTO workspace_flowcharts')){diagrams.set(args[0],{diagram_json:JSON.parse(args[1]),revision:0});return [{affectedRows:1}];}
  if(sql.startsWith('SELECT diagram_json'))return [[diagrams.get(args[0])].filter(Boolean)];
  if(sql.startsWith('UPDATE workspace_flowcharts')){const d=diagrams.get(args[1]);if(d?.revision!==args[2])return [{affectedRows:0}];d.diagram_json=JSON.parse(args[0]);d.revision++;writes++;return [{affectedRows:1}];}
  if(sql.startsWith('DELETE FROM workspace_flowcharts')){diagrams.delete(args[0]);return [{affectedRows:1}];}
  if(sql.startsWith('DELETE FROM sidebar_menus')){rows=rows.filter(m=>m.id!==args[0]);return [{affectedRows:1}];}
  throw Error('Unexpected query '+sql);
 }};
 const key=require.resolve('../db/db');require.cache[key]={id:key,filename:key,loaded:true,exports:db};
 const security=createRequestSecurity({APP_BASE_URL:'http://localhost:3000'});
 const app=express();app.use('/api',security.originGuard);app.use(express.json(),(req,res,next)=>{req.user=users.find(u=>u.id===Number(req.get('x-test-user')));next();});app.use('/api',security.sessionGuard,createAccessMiddleware({pool:db,enabled:true,providerMode:'sandbox',clock:()=>now}).guard);
 app.use('/api/sidebar',require('../routes/sidebar'));app.use('/api/flowcharts',createFlowchartRouter(db));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>{server.closeAllConnections();return new Promise(r=>server.close(r));});
 const req=(user,path,method='GET',body,origin='http://localhost:3000')=>fetch('http://127.0.0.1:'+server.address().port+'/api'+path,{method,headers:{'x-test-user':String(user),'content-type':'application/json',origin},...(body?{body:JSON.stringify(body)}:{})});
 const expect=async(response,status)=>{const body=await response.text();assert.equal(response.status,status,body);return JSON.parse(body||'{}');};
 await expect(await req(0,'/flowcharts/10'),401);
 await expect(await req(4,'/flowcharts/10'),404);
 await expect(await req(5,'/flowcharts/10'),403);
 const rootView=await expect(await req(3,'/flowcharts/10'),200);
 assert.equal(rootView.can_edit,false);assert.equal(rootView.parent_folder_id,null);
 const nestedView=await expect(await req(3,'/flowcharts/12'),200);
 assert.equal(nestedView.can_edit,false);assert.equal(nestedView.parent_folder_id,11);
 assert.equal((await expect(await req(1,'/flowcharts/12'),200)).parent_folder_id,11);
 // Parent location follows the current stored tree, not a stale/caller-provided path.
 rows=rows.map(m=>m.id===12?{...m,parent_id:null,permission_mode:'custom'}:m);
 assert.equal((await expect(await req(1,'/flowcharts/12?parent_folder_id=14'),200)).parent_folder_id,null);
 rows=rows.map(m=>m.id===12?{...m,parent_id:14}:m);
 const denied=await expect(await req(1,'/flowcharts/12'),404);
 assert.equal(Object.hasOwn(denied,'parent_folder_id'),false);
 rows=rows.map(m=>m.id===12?{...child}:m);
 rows=rows.map(m=>m.id===11?{...m,access_visibility:'hidden'}:m);
 const hidden=await expect(await req(3,'/flowcharts/12'),404);
 assert.equal(Object.hasOwn(hidden,'parent_folder_id'),false);
 rows=rows.map(m=>m.id===11?{...parent}:m);
 await expect(await req(3,'/flowcharts/10','PUT',{diagram,revision:0}),403);
 await expect(await req(2,'/flowcharts/10','PUT',{diagram,revision:0},'https://foreign.invalid'),403);
 assert.equal((await expect(await req(2,'/flowcharts/10','PUT',{diagram,revision:0}),200)).revision,1);
 await expect(await req(1,'/flowcharts/10','PUT',{diagram,revision:0}),409);
 assert.equal(writes,1);
 assert.deepEqual((await expect(await req(1,'/flowcharts/10'),200)).diagram,diagram);
 await expect(await req(2,'/flowcharts/13'),404);
 const body={menu_scope:'company',menu_name:'New diagram',menu_type:'flowchart'};
 await expect(await req(2,'/sidebar/add','POST',body),403);
 const result=await expect(await req(1,'/sidebar/add','POST',body),200);
 const created=rows.find(r=>r.id===result.menu_id);assert.equal(created.menu_type,'module');assert.equal(created.target_url,MARKER);
 await expect(await req(1,'/flowcharts/'+created.id),200);
 await expect(await req(4,'/sidebar/delete/'+created.id,'DELETE'),403);
 mode='canceled';
 assert.equal((await expect(await req(1,'/flowcharts/10'),200)).can_edit,false);
 assert.equal((await expect(await req(1,'/flowcharts/12'),200)).parent_folder_id,11);
 await expect(await req(1,'/flowcharts/10','PUT',{diagram,revision:1}),402);
 await expect(await req(1,'/sidebar/add','POST',body),402);
 mode='none';await expect(await req(1,'/flowcharts/10'),402);
 mode='active';await expect(await req(1,'/sidebar/delete/'+created.id,'DELETE'),200);assert.equal(diagrams.has(created.id),false);
 await expect(await req(1,'/flowcharts/'+created.id),404);assert.ok(rollbacks>0);
});

test('V1.1: document bottom port touches actual curved outline; centered opposite ports connect straight',()=>{
 const doc={...shape,type:'document',x:100,y:100,w:160,h:64},decision={...second,type:'decision',x:90,y:180,w:180,h:110};
 assert.deepEqual(G.port(doc,'bottom'),[180,153.12]);
 const r=G.route(doc,decision,edge);
 assert.equal(r.points.length,2);assert.equal(r.points[0][0],r.points[1][0]);assert.equal(r.points.at(-1)[1],180);
});
test('V1.1: center-based snap and explicit alignment work for different widths without changing target',()=>{
 const target={...shape,x:100,y:100,w:160,h:64},different={...shape,x:100,y:240,w:180,h:110};
 assert.equal(G.alignPosition(different,target,'x'),90);assert.equal(G.alignPosition(different,target,'y'),77);
 assert.equal(G.centerSnap(100,180)+90,200);assert.equal(G.centerSnap(100,160)+80,180);
 assert.equal(G.alignPosition({...different,w:1500},target,'x'),null);
 assert.equal(target.x,100);
});
test('V1.1: short gaps avoid reversed connector stubs',()=>{
 const a={...shape,x:100,y:100,w:160,h:64},b={...shape,x:112,y:176,w:160,h:64};
 const r=G.route(a,b,edge);assert.deepEqual(r.points[0],G.port(a,'bottom'));assert.deepEqual(r.points.at(-1),G.port(b,'top'));
 assert.ok(r.points.every(p=>p[1]>=164&&p[1]<=176));assert.equal(r.points.at(-2)[0],r.points.at(-1)[0]);
});
test('V1.1: fit text within document wave and all shapes; preserve requested text and font',()=>{
 const input={...shape,type:'document',w:160,h:64,text:'Records into Incoming Inspection Report',fontSize:14};
 const measure=(s,size)=>s.length*size*.53;
 const fit=G.textLayout(input,measure);
 assert.ok(fit.box.y+fit.box.h<input.y+input.h*.74);
 assert.ok(fit.size<=14);assert.ok(fit.lines.length*fit.lineHeight<=fit.box.h);
 assert.ok(fit.lines.every(t=>measure(t,fit.size)<=fit.box.w));assert.equal(fit.lines.join(' '),input.text);
 assert.equal(input.fontSize,14);
 for(const type of ['terminator','process','decision','document','io','predefined','database','connector']){
  const n={...input,type,w:40,h:30,text:'W'.repeat(500),fontSize:48};
  const r=G.textLayout(n,measure);assert.ok(r.truncated);assert.ok(r.lines.length*r.lineHeight<=r.box.h);assert.ok(r.lines.every(t=>measure(t,r.size)<=r.box.w));assert.equal(n.text.length,500);
 }
});
