'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),express=require('express'),sharp=require('sharp');
const R=require('../public/js/document_rich'),F=require('../utils/luqform'),D=require('../utils/document');
const {createFormRouter}=require('../routes/luqform'),{createSignatureStore}=require('../utils/user_signature'),{createSnapshot}=require('../utils/form_signature');
const {PDFDocument,PDFName,PDFDict}=require('pdf-lib');
const time='2026-12-31T19:30:00.000Z',clock=()=>new Date(time);
const field=(id,name,props={})=>({type:'field',id:'f_'+id,name,placeholder:'',required:true,...props});
const sign=(id,name,props={})=>field(id,name,{kind:'signature',widthMm:40,heightMm:12,showName:true,showDate:true,differentSigner:false,...props});
const details=field('name','Checker name',{kind:'user',signatureId:'f_checked',property:'name'});
const d=R.convert(D.blankDocument());d.version=4;d.body=[field('qty','Quantity',{kind:'number'}),field('calc','Double',{kind:'formula',expression:'[f_qty]*2',rounding:'none',decimals:0}),sign('checked','Checked by'),sign('confirmed','Confirmed by',{differentSigner:true}),details];
const user=(id,company_id=5,is_admin=1)=>({id,company_id,is_admin,status:'active',email_verified:1,first_name:'Staff',last_name:String(id),position:'Engineer'});
async function ink(color){return sharp({create:{width:130,height:38,channels:4,background:color}}).png().toBuffer();}
test('Signature schema validation and linked signer details',()=>{
 const clean=D.validateDocument(d);assert.deepEqual(clean,d);
 assert.throws(()=>D.validateDocument({...d,body:[details]}),/signature/i);
 assert.throws(()=>D.validateDocument({...d,body:[sign('checked','Checked by',{widthMm:3})]}),/dimension/i);
 assert.throws(()=>D.validateDocument({...d,body:[sign('checked','Checked by',{showName:'true'})]}),/setting/i);
 assert.throws(()=>D.validateDocument({...d,body:[details],headerEnabled:false,header:[sign('checked','Checked by')]}),/hidden|signature/i);
});
test('Snapshot identity and content lock protect inspection data and preserve the original signature',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'form-signature-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const store=createSignatureStore(dir),blank=F.snapshot(d);
 await assert.rejects(createSnapshot(store,user(1),clock),/No saved signature/);
 await store.save(1,await ink('#173b75'));await store.save(2,await ink('#8a2b10'));
 const a=await createSnapshot(store,user(1),clock),b=await createSnapshot(store,user(2),clock);
 const valid={f_qty:'12',f_calc:'123',f_name:'Fake'};
 assert.throws(()=>F.updateAnswers(blank,{...valid,f_checked:a},{allowUnsigned:true}),/not accepted/);
 const draft=F.updateAnswers(blank,valid,{allowUnsigned:true});assert.equal(draft.answers.f_name,'');assert.equal(draft.answers.f_calc,'24');
 assert.throws(()=>F.signForm(blank,{f_qty:''},'f_checked',a),/required/);
 const first=F.signForm(blank,valid,'f_checked',a);
 assert.equal(first.answers.f_name,'Staff 1');assert.equal(first.answers.f_checked.signed_at,time);
 assert.equal(R.Smart.signedDate(time),'01/01/2027 03:30');
 await store.save(1,await ink('#000000'));await store.remove(1);
 assert.deepEqual(F.readForm(Buffer.from(JSON.stringify(first))),first);
 assert.throws(()=>F.updateAnswers(first,{f_qty:'99'}),/locked/);
 assert.throws(()=>F.signForm(first,{f_qty:'99'},'f_confirmed',b),/locked/);
 assert.throws(()=>F.signForm(first,undefined,'f_confirmed',a),/different signer/);
 assert.throws(()=>F.signForm(first,undefined,'f_checked',b),/already signed/);
 assert.throws(()=>F.completeRecord(first),/Signature required/);
 const signed=F.signForm(first,undefined,'f_confirmed',b);
 assert.equal(signed.answers.f_qty,'12');assert.deepEqual(signed.answers.f_checked,first.answers.f_checked);
 assert.equal(signed.answers.f_confirmed.content_hash,first.answers.f_checked.content_hash);
 const corrupt=structuredClone(signed);corrupt.answers.f_qty='77';assert.throws(()=>F.readForm(Buffer.from(JSON.stringify(corrupt))),/does not match/);
 const pdf=await PDFDocument.load(await require('../utils/luqform_pdf').renderFormPdf(F.completeRecord(signed)));
 assert.equal(pdf.getPageCount(),1);assert.equal(pdf.getPage(0).node.Resources().lookup(PDFName.of('XObject'),PDFDict).keys().length,2);
});
test('HTTP signing uses authenticated user, checks revision, subscription and folder rights, creates record then exports PDF',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'signature-http-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const storage=path.join(root,'workspace');await fs.mkdir(storage);
 const store=createSignatureStore(path.join(root,'user-signatures'));
 await store.save(1,await ink('#173b75'));await store.save(2,await ink('#8a2b10'));
 const users=[user(1),user(2),user(3,6),user(4,5,0),user(5)];
 const base={menu_scope:'company',company_id:5,user_id:null,is_active:1,parent_id:null,access_visibility:'all',manage_mode:'all',permission_mode:'custom'};
 const rows=[{...base,id:10,menu_type:'module',target_url:'/document.html',menu_name:'Master'},{...base,id:11,menu_type:'folder',menu_name:'Quality'},{...base,id:14,menu_type:'folder',menu_name:'Records'}],items=new Map();
 const db={async getConnection(){return this;},async beginTransaction(){},async commit(){},async rollback(){},release(){},async query(sql,a){
  if(sql.includes('FROM companies'))return [[{id:a[0]}]];
  if(sql.includes('FROM users'))return [users.filter(u=>u.id===a[0])];
  if(sql.includes('FROM sidebar_menus'))return [rows.filter(r=>r.company_id===a[0])];
  if(sql.includes('FROM org_chart'))return [[]];
  if(sql.includes('FROM workspace_documents'))return [[{document_json:d,revision:2}]];
  if(sql.startsWith('SELECT * FROM workspace_items'))return [[items.get(a[0])].filter(Boolean)];
  if(sql.includes('WHERE menu_id=? AND item_name=?'))return [[...items.values()].filter(r=>r.menu_id===a[0]&&r.item_name===a[1])];
  if(sql.startsWith('SELECT item_name FROM workspace_items WHERE menu_id=?'))return [[...items.values()].filter(r=>r.menu_id===a[0])];
  if(sql.includes('WHERE storage_path=?'))return [[...items.values()].filter(r=>r.storage_path===a[0])];
  if(sql.startsWith('INSERT INTO workspace_items')){
   const id=21+items.size;items.set(id,{id,menu_id:a[0],company_id:a[1],user_id:a[2],item_type:'file',item_name:a[3],file_name:a[4],mime_type:a[5],file_size:a[6],storage_path:a[7]});return [{insertId:id}];
  }
  if(sql.startsWith('UPDATE workspace_items')){Object.assign(items.get(a[2]),{storage_path:a[0],file_size:a[1]});return [{affectedRows:1}];}
  throw Error(sql);
 }};
 const app=express();app.use(express.json(),(req,res,next)=>{req.user=users.find(u=>u.id===Number(req.get('x-user')));req.authSession={times:{sessionMarker:'session-'+req.user?.id}};req.subscriptionAccess={mode:req.get('x-mode')||'full'};next();});
 app.use('/forms',createFormRouter(db,storage,{clock}));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>{server.closeAllConnections();return new Promise(r=>server.close(r));});
 async function req(route,method='GET',body,uid=1,mode='full',marker='session-'+uid){
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/forms'+route,{method,headers:{'content-type':route==='/publish'?'application/json':F.MIME,'x-user':String(uid),'x-mode':mode,'X-Luqtech-Session':marker},...(body?{body:JSON.stringify(body)}:{})});
  return {status:res.status,data:await res.json()};
 }
 const pub=await req('/publish','POST',{source_id:10,folder_id:11,name:'Inspection',revision:2,output:{format:'pdf',mode:'copy',folder_id:14}});
 assert.equal(pub.status,200,pub.data.message);
 const generator=(await req('/21')).data,payload={revision:generator.revision,field_id:'f_checked',answers:{f_qty:'7',f_name:'Fake'}};
 assert.equal((await req('/21/sign','POST',payload,1,'full','stale')).status,409);
 assert.equal((await req('/21/sign','POST',payload,1,'read_only')).status,402);
 assert.equal((await req('/21/sign','POST',payload,3)).status,404);
 assert.equal((await req('/21/sign','POST',payload,4)).status,403);
 assert.equal((await req('/21/sign','POST',payload,5)).status,400);
 assert.equal((await req('/21/sign','POST',{...payload,identity:{user_id:2}})).status,400);
 assert.equal((await req('/21/sign','POST',{...payload,answers:{...payload.answers,f_checked:{name:'fake'}}})).status,400);
 const created=await req('/21/sign','POST',payload);assert.equal(created.status,200,created.data.message);
 assert.equal(created.data.created.format,'lqform');assert.equal(created.data.created.folder_id,14);
 assert.equal((await req('/21')).data.form.answers.f_checked,'');
 const id=created.data.created.id,record=(await req('/'+id)).data,second={revision:record.revision,field_id:'f_confirmed'};
 assert.equal(record.form.answers.f_checked.user_id,'1');assert.equal(record.form.answers.f_name,'Staff 1');assert.equal(record.output.mode,'update');
 assert.equal((await req('/'+id+'/export-pdf','POST',{revision:record.revision})).status,400);
 assert.equal((await req('/'+id,'PUT',{revision:record.revision,answers:{f_qty:'55'}})).status,409);
 assert.equal((await req('/'+id+'/sign','POST',second)).status,409);
 assert.equal((await req('/'+id+'/sign','POST',{...second,answers:{f_qty:'55'}},2)).status,409);
 await store.remove(1);
 const confirmed=await req('/'+id+'/sign','POST',second,2);assert.equal(confirmed.status,200,confirmed.data.message);
 assert.equal(confirmed.data.form.answers.f_confirmed.user_id,'2');assert.deepEqual(confirmed.data.form.answers.f_checked,record.form.answers.f_checked);
 assert.equal((await req('/'+id+'/sign','POST',second,2)).status,409);
 const ex=await req('/'+id+'/export-pdf','POST',{revision:confirmed.data.revision},2);assert.equal(ex.status,200,ex.data.message);
 assert.equal(ex.data.created.format,'pdf');const pdf=await PDFDocument.load(await fs.readFile(path.join(storage,items.get(ex.data.created.id).storage_path)));assert.equal(pdf.getPageCount(),1);
 // Explicit unsigned saving from a PDF generator also creates a draft.
 const draft=await req('/21','PUT',{revision:generator.revision,answers:{f_qty:'8'}});assert.equal(draft.status,200,draft.data.message);
 assert.equal(draft.data.created.format,'lqform');assert.equal((await req('/'+draft.data.created.id)).data.form.answers.f_confirmed,'');
});
