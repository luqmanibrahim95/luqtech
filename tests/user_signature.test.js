'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const express=require('express'),sharp=require('sharp');
const {normalizeSignature,createSignatureStore,MAX_UPLOAD_BYTES}=require('../utils/user_signature');
const {createUserSignatureRouter}=require('../routes/user_signature');
const {createRequestSecurity,securityHeaders}=require('../middleware/request_security');
const origin='http://localhost:3000';
async function sample(color='#294878'){
 const svg=Buffer.from(`<svg width="600" height="240"><path d="M80 170 Q130 10 175 120 T295 90 L420 140" fill="none" stroke="${color}" stroke-width="6"/></svg>`);
 return sharp({create:{width:600,height:240,channels:3,background:'#fff'}}).composite([{input:svg}]).png().toBuffer();
}
test('Signature raster normalization crops white margins and strips background and metadata',async()=>{
 const buffer=await sample();
 for(const [mime,encode] of [['image/png',p=>p.png()],['image/jpeg',p=>p.jpeg({quality:95})],['image/webp',p=>p.webp({quality:100})]]){
  const bytes=await encode(sharp(buffer)).toBuffer();
  const png=await normalizeSignature({buffer:bytes,mimetype:mime});
  const meta=await sharp(png).metadata();assert.equal(meta.format,'png');assert.equal(meta.hasAlpha,true);
  assert.ok(meta.width<600&&meta.height<240);assert.ok(meta.width<=1000&&meta.height<=360);
  assert.equal(meta.exif,undefined);assert.equal(meta.icc,undefined);
  const raw=await sharp(png).raw().toBuffer();assert.equal(raw[3],0);assert.ok(raw.some((v,i)=>i%4===3&&v>30));
 }
});
test('Invalid, spoofed, blank, oversized and non-raster uploads are rejected',async()=>{
 const blank=await sharp({create:{width:300,height:150,channels:3,background:'#fff'}}).png().toBuffer();
 const transparent=await sharp({create:{width:300,height:150,channels:4,background:{r:0,g:0,b:0,alpha:0}}}).png().toBuffer();
 const valid=await sample();
 for(const file of [undefined,{buffer:blank,mimetype:'image/png'},{buffer:transparent,mimetype:'image/png'},{buffer:valid,mimetype:'image/jpeg'},{buffer:Buffer.from('<svg/>'),mimetype:'image/png'},{buffer:valid,mimetype:'image/svg+xml'},{buffer:Buffer.alloc(MAX_UPLOAD_BYTES+1),mimetype:'image/png'}]){
  await assert.rejects(normalizeSignature(file),e=>e.status===400);
 }
});
test('Private signature files use owner keys, atomic replacement and isolated deletion',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'luq-signature-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const store=createSignatureStore(directory),a=await normalizeSignature({buffer:await sample(),mimetype:'image/png'}),b=await normalizeSignature({buffer:await sample('#762141'),mimetype:'image/png'});
 assert.equal(await store.read(1),null);
 await store.save(1,a);await store.save(2,b);
 assert.deepEqual((await store.read(1)).data,a);assert.deepEqual((await store.read(2)).data,b);
 if(process.platform!=='win32')assert.equal((await fs.stat(path.join(directory,'user-1.png'))).mode&0o777,0o600);
 await store.save(1,b);assert.deepEqual((await store.read(1)).data,b);
 await store.remove(1);await store.remove(1);assert.equal(await store.read(1),null);assert.deepEqual((await store.read(2)).data,b);
 for(const id of ['../2','1/2',0,-1,'0x12',null,[1],Number.MAX_SAFE_INTEGER+1])await assert.rejects(store.read(id),e=>e.status===401);
 assert.deepEqual(await fs.readdir(directory),['user-2.png']);
});
test('HTTP: authenticated owner only, stale session blocked, cross-origin blocked, no billing or static signature access',async t=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'luq-signature-http-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const app=express(),guard=createRequestSecurity({APP_BASE_URL:origin});let billingCalls=0;
 app.use(securityHeaders);app.use('/api',guard.originGuard);app.use(express.json());
 // Fixture substitutes only auth session lookup. The real request guards
 // and signature router perform authorization and storage processing.
 app.use((req,res,next)=>{const actor=req.get('X-Test-Actor');if(actor){req.user={id:Number(actor),company_id:7,is_admin:actor==='2'?1:0};req.authSession={times:{sessionMarker:'session-'+actor}};}next();});
 app.use('/api',guard.sessionGuard);app.use('/api',createUserSignatureRouter(directory));
 app.use('/api',(_req,res)=>{billingCalls++;res.sendStatus(402);});
 app.use((err,req,res,next)=>res.status(500).json({success:false,message:'Server error.'}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>new Promise(r=>server.close(r)));
 const base='http://127.0.0.1:'+server.address().port;
 const url='/api/profile/signature';
 const a=await sample(),b=await sample('#762141');
 function multipart(bytes=a,type='image/png',extra=false){const form=new FormData();form.append('signature',new Blob([bytes],{type}),'../../arbitrary.png');if(extra)form.append('user_id','1');return form;}
 const call=(method='GET',actor='1',body,options={})=>fetch(base+(options.url||url),{method,body,headers:{...(actor?{'X-Test-Actor':actor,'X-Luqtech-Session':options.marker||'session-'+actor}:{}),Origin:options.origin||origin}});
 assert.equal((await call('GET',null)).status,401);
 assert.equal((await call('PUT',null,multipart())).status,401);
 assert.equal((await call('PUT','1',multipart(),{origin:'https://other.example'})).status,403);
 assert.equal((await call('GET','1',undefined,{marker:'session-2'})).status,409);
 assert.equal((await call('PUT','1',multipart(),{marker:'session-2'})).status,409);
 assert.equal((await call('DELETE','1',undefined,{marker:'session-2'})).status,409);
 const empty=await call();assert.equal(empty.status,200);assert.match(empty.headers.get('cache-control'),/no-store/);assert.equal((await empty.json()).signature,null);
 const save=await call('PUT','1',multipart());assert.equal(save.status,200,await save.clone().text());
 const sig1=(await save.json()).signature;assert.equal(sig1.mime,'image/png');assert.ok(sig1.data.length);
 assert.equal((await (await call('GET','2',undefined,{url:url+'?user_id=1'})).json()).signature,null);
 const adminSave=await call('PUT','2',multipart(b),{url:url+'?user_id=1'});assert.equal(adminSave.status,200);
 const sig2=(await adminSave.json()).signature;assert.notEqual(sig1.data,sig2.data);
 assert.equal((await (await call()).json()).signature.data,sig1.data);
 assert.equal((await call('PUT','2',multipart(a,'image/png',true))).status,400);
 assert.equal((await call('PUT','1',multipart(a,'image/jpeg'))).status,400);
 assert.equal((await call('PUT','1',multipart(Buffer.alloc(MAX_UPLOAD_BYTES+1)))).status,400);
 assert.equal((await (await call()).json()).signature.data,sig1.data);
 assert.equal((await call('DELETE','2',undefined,{url:url+'?user_id=1'})).status,200);
 assert.equal((await (await call()).json()).signature.data,sig1.data);
 assert.equal((await call('GET','2',undefined,{url:'/uploads/user-signatures/user-1.png'})).status,404);
 assert.equal((await call('GET','2',undefined,{url:'/storage/user-signatures/user-1.png'})).status,404);
 assert.equal((await call('DELETE','1')).status,200);
 assert.equal((await (await call()).json()).signature,null);
 assert.equal(billingCalls,0);
});
