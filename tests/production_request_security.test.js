'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const {createRequestSecurity,securityHeaders}=require('../middleware/request_security');
const {createPlanningRouter}=require('../routes/planning');
const {createOrgChartRouter}=require('../routes/org_chart');
const {createAccessMiddleware}=require('../middleware/subscription_access');
const origin='http://localhost:3000';
async function serve(t,setup){
  const app=express();setup(app);
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  t.after(()=>new Promise(r=>server.close(r)));
  return (path,method='GET',body,headers={})=>fetch('http://127.0.0.1:'+server.address().port+path,{method,headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},body:body===undefined?undefined:JSON.stringify(body)});
}
function session(req,_res,next){
  req.user=req.get('X-Test-Role')?{id:1,company_id:1,is_admin:req.get('X-Test-Role')==='admin'?1:0}:null;
  next();
}
test('OFF still rejects guests and cross-origin mutations; webhook raw body and public auth remain available',async t=>{
  const guard=createRequestSecurity({APP_BASE_URL:origin});
  const call=await serve(t,app=>{
    app.disable('x-powered-by');app.use(securityHeaders);
    app.post('/api/stripe/webhook',express.raw({type:'application/json'}),(req,res)=>res.json({raw:Buffer.isBuffer(req.body)}));
    app.use('/api',guard.originGuard);app.use(express.json());app.use(session);
    app.use('/api',guard.sessionGuard);
    app.use('/api',createAccessMiddleware({enabled:false,pool:{}}).guard);
    app.all('/api/*',(_req,res)=>res.json({ok:true}));
  });
  assert.equal((await call('/api/search-company')).status,401);
  assert.equal((await call('/api/login','POST',{}, {Origin:origin})).status,200);
  assert.equal((await call('/api/login','POST',{}, {Origin:'https://example.com'})).status,403);
  assert.equal((await call('/api/login','POST',{}, {Origin:'null',Referer:origin+'/login'})).status,403);
  assert.equal((await call('/api/login','POST',{}, {Referer:origin+'/login'})).status,200);
  assert.equal((await call('/api/login','POST',{}, {Referer:origin+'.example.com/x'})).status,403);
  assert.equal((await call('/api/login','POST',{}, {Origin:origin,'Sec-Fetch-Site':'cross-site'})).status,403);
  assert.equal((await call('/api/anything','DELETE',undefined,{'X-Test-Role':'admin'})).status,403);
  assert.equal((await call('/api/register-company','POST',{}, {Origin:origin,'X-Test-Role':'admin'})).status,409);
  const good=await call('/api/anything','GET',undefined,{'X-Test-Role':'member'});
  assert.equal(good.status,200);assert.match(good.headers.get('cache-control'),/no-store/);
  assert.equal(good.headers.get('x-content-type-options'),'nosniff');
  assert.deepEqual(await (await call('/api/stripe/webhook','POST',{})).json(),{raw:true});
});
test('planning mutations require admins; foreign and malformed project references are rejected before writes',async t=>{
  const queries=[];
  const pool={query:async(sql,args)=>{queries.push([sql,args]);
    if(sql.includes('FROM planning_projects WHERE'))return [args[0]===7?[{id:7}]:[]];
    if(sql.includes('FROM planning_tasks t'))return [[]];
    if(sql.includes('SELECT project_id, sort_order'))return [[]];
    throw Error('unexpected query '+sql);
  }};
  const call=await serve(t,app=>{app.use(express.json());app.use(session);app.use('/api',createPlanningRouter(pool));});
  const task={title:'Dummy',start:'2026-12-22',end:'2026-12-22',duration_value:1,project_id:99};
  for(const [method,path] of [['POST','/api/planning-tasks'],['PATCH','/api/planning-tasks/1']]){
    assert.equal((await call(path,method,task,{'X-Test-Role':'member'})).status,403);
  }
  assert.equal(queries.length,0);
  for(const [method,path] of [['POST','/api/planning-tasks'],['PATCH','/api/planning-tasks/1']]){
    assert.equal((await call(path,method,task,{'X-Test-Role':'admin'})).status,404);
    assert.equal((await call(path,method,{...task,project_id:[99]},{'X-Test-Role':'admin'})).status,400);
  }
  assert.equal((await call('/api/planning-tasks','GET',undefined,{'X-Test-Role':'member'})).status,200);
  assert.match(queries.at(-1)[0],/p\.company_id=t\.company_id/);
  assert.equal(queries.some(([sql])=>/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)),false);
});
test('org chart checks administrator, same-company targets, department, manager and reporting cycles inside transaction',async t=>{
  let writes=0,rollbacks=0,commits=0,connections=0;
  const conn={
    beginTransaction:async()=>{},commit:async()=>{commits++;},rollback:async()=>{rollbacks++;},release(){},
    query:async(sql,args)=>{
      assert.ok(sql.includes('FOR UPDATE')||/^(UPDATE|INSERT|DELETE)/.test(sql));
      if(sql.includes('FROM companies'))return [[{id:1}]];
      if(sql.includes('FROM users'))return [[1,2,3].includes(Number(args[0]))?[{id:args[0]}]:[]];
      if(sql.includes('FROM departments'))return [Number(args[0])===5?[{id:5}]:[]];
      if(sql.startsWith('SELECT')&&sql.includes('FROM org_chart'))return [[{user_id:'3',parent_user_id:'2'}]];
      if(/^(UPDATE|INSERT|DELETE)/.test(sql)){writes++;return [{affectedRows:1}];}
      throw Error('unexpected query '+sql);
    }
  };
  const call=await serve(t,app=>{app.use(express.json());app.use(session);app.use('/api/org-chart',createOrgChartRouter({getConnection:async()=>{connections++;return conn;}}));});
  const path='/api/org-chart/save-org-info',admin={'X-Test-Role':'admin'};
  const valid={user_id:2,position:'Test',department_id:5,parent_user_id:null};
  assert.equal((await call(path,'POST',valid,{'X-Test-Role':'member'})).status,403);
  assert.equal((await call('/api/org-chart/delete','POST',{user_id:2},{'X-Test-Role':'member'})).status,403);
  assert.equal(connections,0);
  assert.equal((await call(path,'POST',{...valid,user_id:[2]},admin)).status,400);
  assert.equal((await call(path,'POST',{...valid,user_id:99},admin)).status,404);
  assert.equal((await call(path,'POST',{...valid,department_id:99},admin)).status,404);
  assert.equal((await call(path,'POST',{...valid,parent_user_id:99},admin)).status,404);
  assert.equal((await call(path,'POST',{...valid,parent_user_id:3},admin)).status,400);
  assert.equal((await call(path,'POST',{...valid,parent_user_id:2},admin)).status,400);
  assert.equal(writes,0);
  assert.equal((await call(path,'POST',valid,admin)).status,200);
  assert.equal((await call('/api/org-chart/delete','POST',{user_id:2},admin)).status,200);
  assert.equal(writes,2);assert.equal(commits,2);assert.equal(rollbacks,4);
});
