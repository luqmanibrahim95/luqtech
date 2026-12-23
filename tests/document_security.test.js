'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const express=require('express');
const {createDocumentAccess}=require('../middleware/company_document_access');
const {createAccessMiddleware}=require('../middleware/subscription_access');
const {mountProtectedAssets,mountDocumentGuards}=require('../middleware/protected_routes');
const {createParseUser}=require('../middleware/parseUser');
const {createProcedureRouter}=require('../routes/procedure');

const NOW=1800000000;
const active={provider_mode:'sandbox',status:'active',stripe_subscription_id:'sub_dummy',synced_at:NOW,period_start:NOW-100,period_end:NOW+100,access_ever_active:1};
const session=(id,company)=>({id,company_id:company,is_admin:1,auth_version:1});
async function fixture(t,enabled=false,realProcedure=false){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'luqtech-document-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const files={
    'public/index.html':'login', 'public/dashboard.html':'dashboard','public/css/style.css':'css','public/js/app.js':'js',
    'public/SQL':'private', 'public/uploads/procedures/legacy.pdf':'%PDF-legacy',
    'storage/procedures/own.pdf':'%PDF-own','storage/procedures/foreign.pdf':'%PDF-foreign',
    'storage/procedures/orphan.pdf':'%PDF-orphan','storage/procedures/shared.pdf':'%PDF-shared',
    'storage/profiles/my.png':'fake-image','public/uploads/profiles/other.png':'fake-image',
    'storage/workspace/dummy.pdf':'%PDF-workspace'
  };
  for(const [name,value] of Object.entries(files)){
    const target=path.join(root,name);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,value);
  }
  let billing=active, fail=false;
  let billingQueries=0, writes=0;
  const pdf=(name,company_id)=>({pdf_file:'/uploads/procedures/'+name,company_id});
  const pdfs=[pdf('legacy.pdf',1),pdf('own.pdf',1),pdf('foreign.pdf',2),pdf('shared.pdf',1),pdf('shared.pdf',2)];
  const pool={query:async(sql,args)=>{
    if(fail)throw Error('fixture database unavailable');
    if(sql.includes('luqtech_company_billing')){billingQueries++;return [[billing]];}
    if(sql.includes('SELECT company_id,pdf_file'))return [pdfs.filter(row=>row.pdf_file===args[0])];
    if(sql.includes('SELECT profile_picture'))return [[...(args[0]==='/uploads/profiles/my.png'&&(args[1]===1||args[2]===1)?[{profile_picture:args[0]}]:[]),...(args[0]==='/uploads/profiles/other.png'&&args[2]===2?[{profile_picture:args[0]}]:[])]];
    if(sql.includes('id IN'))return [args[1].every(id=>id==='1')?[{id:1}]:[]];
    if(sql.includes('UPDATE procedures')){
      assert.match(sql,/WHERE id = \? AND company_id = \?/);assert.equal(args[2],1);
      writes++;pdfs.push({pdf_file:args[0],company_id:args[2]});return [{affectedRows:1}];
    }
    return [Number(args[0])===Number(args[1])?[{id:args[0]}]:[]];
  }};
  const access=createAccessMiddleware({pool,enabled,clock:()=>NOW}),docs=createDocumentAccess(pool);
  const app=express();app.use(express.json());
  app.use((req,res,next)=>{
    const u=req.get('x-fixture-user');
    req.user=u==='guest'?null:u==='foreign'?session(2,2):u==='unassigned'?session(3,null):session(1,1);
    next();
  });
  mountProtectedAssets(app,{root,access,docs});
  app.use('/api',access.guard);
  mountDocumentGuards(app,docs);
  if(realProcedure)app.use('/api/procedures',createProcedureRouter({pool,uploadFolder:path.join(root,'storage/procedures')}));
  app.use('/api',(_req,res)=>res.json({ok:true}));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  t.after(()=>{server.closeAllConnections?.();return new Promise(r=>server.close(r));});
  const request=(url,user='owner',method='GET',body)=>fetch('http://127.0.0.1:'+server.address().port+url,{
    method,redirect:'manual',headers:{'x-fixture-user':user,...(body&&! (body instanceof FormData)?{'content-type':'application/json'}:{})},...(body?{body:body instanceof FormData?body:JSON.stringify(body)}:{})
  });
  return {root,request,setBilling:v=>billing=v,setFail:v=>fail=v,billingQueries:()=>billingQueries,writes:()=>writes};
}
test('OFF: only authorized PDF URLs serve data; no public root, private workspace or SQL access',async t=>{
  const f=await fixture(t);
  for(const name of ['own','legacy']){
    const r=await f.request('/uploads/procedures/'+name+'.pdf');
    assert.equal(r.status,200);assert.match(await r.text(),/^%PDF-/);
    assert.equal(r.headers.get('cache-control'),'private, no-store');assert.equal(r.headers.get('x-content-type-options'),'nosniff');
  }
  for(const [url,u,status] of [
    ['/uploads/procedures/own.pdf','guest',401], ['/uploads/procedures/own.pdf','foreign',404],
    ['/uploads/procedures/own.pdf','unassigned',401], ['/uploads/procedures/shared.pdf','owner',404],
    ['/uploads/procedures/orphan.pdf','owner',404], ['/uploads/procedures/own.pdf/','owner',404],
    ['/uploads/procedures/%6fwn.pdf','owner',404], ['/storage/workspace/dummy.pdf','owner',404],
    ['/SQL','guest',404], ['/public/uploads/procedures/legacy.pdf','guest',404],
    ['/dashboard.html','guest',302], ['/dashboard.html','owner',200], ['/css/style.css','guest',200], ['/js/app.js','guest',200], ['/','guest',200]
  ])assert.equal((await f.request(url,u)).status,status,url+' '+u);
  assert.equal((await f.request('/uploads/procedures/own.pdf','owner','HEAD')).status,200);
  assert.equal(f.billingQueries(),0);
  f.setFail(true);assert.equal((await f.request('/uploads/procedures/own.pdf')).status,503);
});
test('OFF: procedure and form ID ownership remains enforced for reads and writes',async t=>{
  const f=await fixture(t);
  for(const [url,u,m,b,status] of [
    ['/api/procedures/list','guest','GET',null,401],['/api/procedures/1','owner','GET',null,200],
    ['/api/procedures/1','foreign','GET',null,404],['/api/procedures/upload-pdf/1','foreign','POST',{},404],
    ['/api/forms/detail/1','foreign','GET',null,404],['/api/forms/record/1','foreign','GET',null,404],
    ['/api/forms/field/update/1','foreign','PUT',{},404],['/api/forms/create','owner','POST',{linked_procedure_id:2},404],
    ['/api/forms/submit','owner','POST',{form_id:1,values:[{field_id:2}]},404],
    ['/api/forms/submit','owner','POST',{form_id:1,values:[{field_id:1}]},200]
  ])assert.equal((await f.request(url,u,m,b)).status,status,url);
  assert.equal(f.billingQueries(),0);
});
test('Sandbox: active and read-only PDF access use ownership; read-only writes and setup reads denied',async t=>{
  const f=await fixture(t,true);
  assert.equal((await f.request('/uploads/procedures/own.pdf')).status,200);
  assert.equal((await f.request('/uploads/procedures/own.pdf','foreign')).status,404);
  f.setBilling({...active,status:'canceled'});
  assert.equal((await f.request('/uploads/procedures/own.pdf')).status,200);
  assert.equal((await f.request('/api/procedures/1')).status,200);
  assert.equal((await f.request('/api/procedures/update/1','owner','PUT',{})).status,402);
  f.setBilling({...active,status:'none',access_ever_active:0});
  assert.equal((await f.request('/uploads/procedures/own.pdf')).status,402);
});
test('Profile images in current and legacy paths require own or same-company active account',async t=>{
  const f=await fixture(t);
  assert.equal((await f.request('/uploads/profiles/my.png')).status,200);
  assert.equal((await f.request('/uploads/profiles/other.png','foreign')).status,200);
  assert.equal((await f.request('/uploads/profiles/my.png','guest')).status,401);
  assert.equal((await f.request('/uploads/profiles/my.png','foreign')).status,404);
  assert.equal((await f.request('/uploads/profiles/other.png')).status,404);
});
test('Signed session is refreshed from DB; inactive, unverified, old authentication versions rejected',async()=>{
  let row={status:'active',email_verified:1,auth_version:1,company_id:2,is_admin:0,created_ms:1000,last_activity_ms:1000};
  const middleware=createParseUser({query:async()=>[[row]]},()=>2000);
  async function validate(){
    const req={signedCookies:{user:JSON.stringify({...session(1,1),session_token:'a'.repeat(64)})}};let cleared=false;
    await middleware(req,{clearCookie(){cleared=true;}},err=>{if(err)throw err;});
    return {user:req.user,cleared};
  }
  assert.equal((await validate()).user.company_id,2);assert.equal((await validate()).user.is_admin,null);
  for(const patch of [{status:'inactive'},{email_verified:0},{auth_version:2}]){
    const saved={...row};Object.assign(row,patch);assert.deepEqual(await validate(),{user:null,cleared:true});row=saved;
  }
});
test('Actual procedure upload validates ownership before multipart, rejects fake PDF, stores authorized PDF privately',async t=>{
  const f=await fixture(t,false,true);
  const makeFile=contents=>{const form=new FormData();form.append('pdf',new Blob([contents],{type:'application/pdf'}),'spoof.html');return form;};
  const initial=await fs.readdir(path.join(f.root,'storage/procedures'));
  assert.equal((await f.request('/api/procedures/upload-pdf/1','foreign','POST',makeFile('%PDF-foreign'))).status,404);
  assert.equal((await f.request('/api/procedures/upload-pdf/1','owner','POST',makeFile('<html>fake</html>'))).status,400);
  assert.deepEqual(await fs.readdir(path.join(f.root,'storage/procedures')),initial);
  assert.equal(f.writes(),0);
  const response=await f.request('/api/procedures/upload-pdf/1','owner','POST',makeFile('%PDF-1.7\nDUMMY'));
  assert.equal(response.status,200);const {pdf}=await response.json();
  assert.match(pdf,/^\/uploads\/procedures\/[a-f0-9-]{36}\.pdf$/);
  assert.equal(f.writes(),1);
  assert.equal(await (await f.request(pdf)).text(),'%PDF-1.7\nDUMMY');
  assert.equal((await f.request(pdf,'foreign')).status,404);
});
