'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const cookieParser=require('cookie-parser');
const {createParseUser}=require('../middleware/parseUser');
const {createSessionRouter}=require('../routes/session');
const {createRequestSecurity}=require('../middleware/request_security');
const {createSession,readSession,touchSession,revokeSession,deadlines,IDLE_MS,MAX_MS,WARNING_MS}=require('../utils/auth_sessions');
const {hashToken}=require('../utils/auth_tokens');
const base=1700000000000;
function fixture(){
  let time=base;
  let row={status:'active',email_verified:1,auth_version:1,company_id:3,is_admin:1};
  const sessions=new Map();
  const pool={query:async(sql,args)=>{
    if(sql.startsWith('DELETE FROM luqtech_auth_sessions WHERE user_id')){
      for(const [k,s] of sessions)if(s.user_id===args[0]&&(s.created_ms<=args[1]||s.last_activity_ms<=args[2]))sessions.delete(k);
      return [{affectedRows:0}];
    }
    if(sql.startsWith('INSERT INTO')){const [hash,user_id,auth_version,created_ms,last_activity_ms]=args;sessions.set(hash,{user_id,auth_version,created_ms,last_activity_ms});return [{affectedRows:1}];}
    if(sql.startsWith('SELECT s.created_ms')){
      const [hash,id,version]=args;const s=sessions.get(hash);
      return [[...(s&&s.user_id===id&&s.auth_version===version&&row.auth_version===version?[{...s,...row}]:[])]];
    }
    if(sql.startsWith('UPDATE luqtech_auth_sessions')){
      const [now,hash,id,version,maxCutoff,idleCutoff]=args;const s=sessions.get(hash);
      if(s&&s.user_id===id&&s.auth_version===version&&row.auth_version===version&&row.status==='active'&&row.email_verified===1&&s.created_ms>maxCutoff&&s.last_activity_ms>idleCutoff)s.last_activity_ms=Math.max(s.last_activity_ms,now);
      return [{affectedRows:1}];
    }
    if(sql.startsWith('DELETE FROM luqtech_auth_sessions WHERE token_hash')){sessions.delete(args[0]);return [{affectedRows:1}];}
    throw Error('Unexpected SQL: '+sql);
  }};
  return {pool,sessions,row,clock:()=>time,setTime:t=>{time=t;}};
}
test('60m inactivity and 12h absolute limits; strict boundary and 5m warning',()=>{
  assert.equal(IDLE_MS,3600000);assert.equal(MAX_MS,43200000);assert.equal(WARNING_MS,300000);
  const row={created_ms:base,last_activity_ms:base};
  assert.ok(deadlines(row,base+IDLE_MS-1));
  assert.equal(deadlines(row,base+IDLE_MS),null);
  row.last_activity_ms=base+MAX_MS-1000;
  assert.ok(deadlines(row,base+MAX_MS-1));
  assert.equal(deadlines(row,base+MAX_MS),null);
});
test('server-issued opaque token; polling never extends; activity cannot revive expired or logged-out session',async()=>{
  const f=fixture(), token=await createSession(f.pool,1,1,f.clock());
  const row=f.sessions.get(hashToken(token));
  assert.ok(row);assert.ok(!f.sessions.has(token));
  const get=()=>readSession(f.pool,token,1,1,f.clock);
  const initial=await get();
  f.setTime(base+IDLE_MS-1000);
  assert.equal((await get()).times.idleExpiresAt,base+IDLE_MS);
  await touchSession(f.pool,initial,1,1,f.clock());
  assert.equal((await get()).times.idleExpiresAt,base+2*IDLE_MS-1000);
  f.setTime(base+2*IDLE_MS-1000);
  await touchSession(f.pool,initial,1,1,f.clock());
  assert.equal(await get(),null);
  await revokeSession(f.pool,initial);assert.ok(!f.sessions.has(hashToken(token)));
  assert.equal(await get(),null);
});
test('activity cannot extend absolute lifetime, other sessions independent, old auth version invalid',async()=>{
  const f=fixture(), a=await createSession(f.pool,1,1,f.clock()), b=await createSession(f.pool,1,1,f.clock());
  const get=token=>readSession(f.pool,token,1,1,f.clock);
  const sa=await get(a),sb=await get(b);
  for(let i=1;i<24;i++){f.setTime(base+i*30*60000);await touchSession(f.pool,sa,1,1,f.clock());}
  assert.equal((await get(a)).times.absoluteExpiresAt,base+MAX_MS);
  assert.equal(await get(b),null);
  f.setTime(base+MAX_MS);
  await touchSession(f.pool,sa,1,1,f.clock());assert.equal(await get(a),null);
  const c=await createSession(f.pool,1,1,f.clock());assert.ok(await get(c));
  f.row.auth_version=2;assert.equal(await get(c),null);
  await revokeSession(f.pool,sb);
});
test('HTTP middleware and session routes: legacy, revoked, wrong origin, separate markers, expired requests denied',async t=>{
  const f=fixture();const app=express();const secret='fixture-only';const origin='http://localhost:3000';
  const guard=createRequestSecurity({APP_BASE_URL:origin});
  app.use(express.json(),cookieParser(secret));app.use('/api',guard.originGuard);
  app.get('/fixture/login',async(req,res)=>{const token=await createSession(f.pool,1,1,f.clock());res.cookie('user',JSON.stringify({id:1,auth_version:1,session_token:token}),{signed:true});res.end();});
  app.get('/fixture/legacy',(_req,res)=>{res.cookie('user',JSON.stringify({id:1,auth_version:1}),{signed:true});res.end();});
  app.use(createParseUser(f.pool,f.clock));app.use('/api',guard.sessionGuard);
  app.use('/api',createSessionRouter(f.pool,f.clock));
  app.post('/api/logout',async(req,res)=>{await revokeSession(f.pool,req.authSession);res.clearCookie('user');res.json({success:true});});
  app.get('/api/protected',(req,res)=>res.json({ok:true,user:req.user}));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  t.after(()=>{server.closeAllConnections();return new Promise(r=>server.close(r));});
  const url='http://127.0.0.1:'+server.address().port;
  const issue=async(path='/fixture/login')=>(await fetch(url+path)).headers.get('set-cookie').split(';')[0];
  const request=(path,cookie,method='GET',body,source=origin)=>fetch(url+path,{method,headers:{Cookie:cookie,Origin:source,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  const a=await issue(), legacy=await issue('/fixture/legacy');
  assert.equal((await request('/api/protected',legacy)).status,401);
  const state=await (await request('/api/session/status',a)).json();
  assert.equal(state.idleExpiresAt,base+IDLE_MS);
  assert.equal((await request('/api/protected',a)).status,200);
  assert.ok(!(await (await request('/api/protected',a)).json()).user.session_token);
  assert.equal((await request('/api/session/activity',a,'POST',{sessionMarker:state.sessionMarker},'https://foreign.invalid')).status,403);
  assert.equal((await request('/api/session/activity',a,'POST',{sessionMarker:'other'})).status,409);
  f.setTime(base+IDLE_MS-1);
  assert.equal((await request('/api/session/activity',a,'POST',{sessionMarker:state.sessionMarker})).status,200);
  assert.equal((await request('/api/logout',a,'POST')).status,200);
  assert.equal((await request('/api/protected',a)).status,401);
  const b=await issue();f.setTime(f.clock()+IDLE_MS);
  assert.equal((await request('/api/session/activity',b,'POST',{sessionMarker:state.sessionMarker})).status,401);
  assert.equal((await request('/api/protected',b)).status,401);
});
test('actual login/logout handlers issue and revoke server session; raw token not in JSON response',async t=>{
  const bcrypt=require('bcrypt'), db=require('../db/db'), auth=require('../routes/auth');
  const f=fixture();
  const old=db.query;
  const password=await bcrypt.hash('fixture-password',4);
  db.query=async(sql,args)=>{
    if(sql.includes('SELECT users.*, companies.company_name'))return [[{id:1,first_name:'Test',last_name:'User',email:'test@example.com',password,auth_version:1,status:'active',email_verified:1,company_id:3,company_name:'Fixture',is_admin:1}]];
    return f.pool.query(sql,args);
  };
  t.after(()=>{db.query=old;});
  const app=express();
  app.use(express.json(),cookieParser('fixture-only'));app.use(createParseUser(db));
  app.use('/api',auth);
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
  const url='http://127.0.0.1:'+server.address().port;
  const login=await fetch(url+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'test@example.com',password:'fixture-password'})});
  assert.equal(login.status,200);assert.equal((await login.json()).session_token,undefined);
  assert.equal(f.sessions.size,1);
  const tokenCookie=login.headers.getSetCookie().at(-1).split(';')[0];
  const logout=await fetch(url+'/api/logout',{method:'POST',headers:{Cookie:tokenCookie}});
  assert.equal(logout.status,200);assert.equal(f.sessions.size,0);
});
