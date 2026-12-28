'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const express=require('express');
const {createDocumentAccess}=require('../middleware/company_document_access');
const {createAccessMiddleware}=require('../middleware/subscription_access');
const {mountProtectedAssets,mountRetiredModuleGuards}=require('../middleware/protected_routes');
const {createParseUser}=require('../middleware/parseUser');

const NOW=1800000000;
const active={provider_mode:'sandbox',status:'active',stripe_subscription_id:'sub_dummy',synced_at:NOW,period_start:NOW-100,period_end:NOW+100,access_ever_active:1};
const session=(id,company)=>({id,company_id:company,is_admin:1,auth_version:1});
async function fixture(t,enabled=false){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'luqtech-document-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const files={
    'public/index.html':'login', 'public/dashboard.html':'dashboard','public/css/style.css':'css','public/js/app.js':'js',
    'public/SQL':'private', 'public/uploads/procedures/legacy.pdf':'%PDF-legacy',
    'public/js/forms.js':'old form code','public/js/procedure.js':'old procedure code','public/css/forms.css':'old form style',
    'storage/procedures/own.pdf':'%PDF-own','storage/procedures/foreign.pdf':'%PDF-foreign',
    'storage/procedures/orphan.pdf':'%PDF-orphan','storage/procedures/shared.pdf':'%PDF-shared',
    'storage/profiles/my.png':'fake-image','public/uploads/profiles/other.png':'fake-image',
    'storage/workspace/dummy.pdf':'%PDF-workspace'
  };
  for(const [name,value] of Object.entries(files)){
    const target=path.join(root,name);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,value);
  }
  let billing=active, fail=false;
  let billingQueries=0;
  const pool={query:async(sql,args)=>{
    if(fail)throw Error('fixture database unavailable');
    if(sql.includes('luqtech_company_billing')){billingQueries++;return [[billing]];}
    if(sql.includes('SELECT profile_picture'))return [[...(args[0]==='/uploads/profiles/my.png'&&(args[1]===1||args[2]===1)?[{profile_picture:args[0]}]:[]),...(args[0]==='/uploads/profiles/other.png'&&args[2]===2?[{profile_picture:args[0]}]:[])]];
    throw Error('Unexpected query '+sql);
  }};
  const access=createAccessMiddleware({pool,enabled,clock:()=>NOW}),docs=createDocumentAccess(pool);
  const app=express();app.use(express.json());
  app.use((req,res,next)=>{
    const u=req.get('x-fixture-user');
    req.user=u==='guest'?null:u==='foreign'?session(2,2):u==='unassigned'?session(3,null):session(1,1);
    next();
  });
  mountProtectedAssets(app,{root,access,docs});
  mountRetiredModuleGuards(app);
  app.use('/api',access.guard);
  app.use('/api',(_req,res)=>res.json({ok:true}));
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  t.after(()=>{server.closeAllConnections?.();return new Promise(r=>server.close(r));});
  const request=(url,user='owner',method='GET',body)=>fetch('http://127.0.0.1:'+server.address().port+url,{
    method,redirect:'manual',headers:{'x-fixture-user':user,...(body&&! (body instanceof FormData)?{'content-type':'application/json'}:{})},...(body?{body:body instanceof FormData?body:JSON.stringify(body)}:{})
  });
  return {root,request,setBilling:v=>billing=v,setFail:v=>fail=v,billingQueries:()=>billingQueries};
}
test('Both legacy modules and old assets remain inaccessible even before physical cleanup',async t=>{
  for(const enabled of [false,true]){
    const f=await fixture(t,enabled);
    for(const u of ['guest','owner','foreign','unassigned']){
      for(const url of ['/uploads/procedures/own.pdf','/uploads/procedures/legacy.pdf','/js/forms.js','/js/procedure.js','/css/forms.css','/api/forms/detail/1','/api/procedures/1']){
        const r=await f.request(url,u);assert.equal(r.status,404,url+' '+u);assert.equal(r.headers.get('cache-control'),'private, no-store');
      }
      assert.equal((await f.request('/api/forms/submit',u,'POST',{})).status,404);
      assert.equal((await f.request('/api/procedures/upload-pdf/1',u,'POST',{})).status,404);
    }
    assert.equal(f.billingQueries(),0);
    f.setFail(true);assert.equal((await f.request('/uploads/procedures/own.pdf')).status,404);
    assert.equal((await fs.readFile(path.join(f.root,'storage/procedures/own.pdf'),'utf8')),'%PDF-own');
  }
});
test('No public root, private Workspace storage or SQL access; standard dashboard/assets remain available',async t=>{
  const f=await fixture(t);
  for(const [url,u,status] of [
    ['/storage/workspace/dummy.pdf','owner',404], ['/SQL','guest',404],
    ['/public/uploads/procedures/legacy.pdf','guest',404], ['/dashboard.html','guest',302],
    ['/dashboard.html','owner',200], ['/css/style.css','guest',200], ['/js/app.js','guest',200], ['/','guest',200]
  ])assert.equal((await f.request(url,u)).status,status,url+' '+u);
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
