'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const express=require('express');
const {mountProtectedAssets}=require('../middleware/protected_routes');
test('legal pages are public and protected routes remain protected',async t=>{
  const root=path.resolve(__dirname,'..');
  const app=express();
  const reject=(_req,res)=>res.sendStatus(401);
  mountProtectedAssets(app,{root,access:{readDocument:reject},docs:{pdf:reject,profile:reject}});
  const server=app.listen(0,'127.0.0.1');
  await new Promise(r=>server.once('listening',r));
  t.after(()=>{server.closeAllConnections?.();return new Promise(r=>server.close(r));});
  const get=path=>fetch('http://127.0.0.1:'+server.address().port+path,{redirect:'manual'});
  for(const [file,title] of [['terms.html','Terms of Service'],['privacy.html','Privacy Policy']]){
    const r=await get('/'+file);
    assert.equal(r.status,200);
    const body=await r.text();
    assert.ok(body.includes(title));
    assert.match(body,/id="english" lang="en"/);
    assert.match(body,/id="malay" lang="ms"/);
    assert.match(body,/30 (calendar days|hari kalendar)/);
    assert.match(body,/Draft for review/);
    assert.doesNotMatch(body,/<script\b/i);
  }
  for(const url of ['/','/signup.html']){
    const r=await get(url);
    assert.equal(r.status,200);
    const body=await r.text();
    assert.match(body,/href="\/terms\.html"/);
    assert.match(body,/href="\/privacy\.html"/);
  }
  for(const file of ['legal.css','legal_links.css']){
    const r=await get('/css/'+file);
    assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/text\/css/);
  }
  assert.equal((await get('/dashboard.html')).status,302);
  assert.equal((await get('/uploads/procedures/test.pdf')).status,401);
  assert.equal((await get('/uploads/profiles/test.png')).status,401);
  assert.equal((await get('/SQL')).status,404);
  assert.equal((await get('/.env')).status,404);
  assert.equal((await get('/storage/workspace/test.pdf')).status,404);
});
