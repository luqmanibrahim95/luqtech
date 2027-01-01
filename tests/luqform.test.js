'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),express=require('express');
const R=require('../public/js/document_rich'),F=require('../utils/luqform');
const {blankDocument}=require('../utils/document');
const {picture}=require('./document_image_fixture.cjs');
const {createFormRouter,nextOutputName}=require('../routes/luqform');
const {PDFDocument,PDFName,PDFDict}=require('pdf-lib');
const field={type:'field',id:'f_title',name:'Title',placeholder:'Enter title',required:true};
function design(){
 const d=R.convert(blankDocument()),table=R.makeTable(1,2);
 table.rows[0][0]=[picture()];table.rows[0][1]=[field];d.body=[table];d.version=4;return d;
}
test('Form snapshot preserves original raster data, rejects unsafe/unknown answers and hidden required fields',()=>{
 const d=design(),before=JSON.stringify(d),form=F.snapshot(d);
 assert.equal(JSON.stringify(d),before);
 assert.deepEqual(form.document,d);assert.deepEqual(form.answers,{f_title:''});
 const changed=F.updateAnswers(form,{f_title:'<script>literal</script>'});
 assert.deepEqual(F.readForm(Buffer.from(JSON.stringify(changed))),changed);
 assert.deepEqual(changed.document,d);assert.equal(form.answers.f_title,'');
 for(const answers of [{f_title:' '},{f_title:'ok',unknown:'bad'},{f_title:4},{f_title:'x'.repeat(2001)}])assert.throws(()=>F.updateAnswers(form,answers));
 const hidden={...d,footerEnabled:false,footer:[{...field,id:'f_hidden'}]};
 assert.deepEqual(F.snapshot(hidden).answers,{f_title:''});
 assert.throws(()=>F.snapshot(blankDocument()));
});
test('HTTP publish, reopen and save independent file; conflicts, permissions and subscription prevent mutation',async t=>{
 const storage=await fs.mkdtemp(path.join(os.tmpdir(),'luqform-'));t.after(()=>fs.rm(storage,{recursive:true,force:true}));
 const user=(id,company_id,is_admin)=>({id,company_id,is_admin,status:'active',email_verified:1});
 const users=[user(1,5,1),user(2,5,0),user(3,6,1)];
 const base={menu_scope:'company',company_id:5,user_id:null,is_active:1,parent_id:null,access_visibility:'all',manage_mode:'all',permission_mode:'custom'};
 const rows=[{...base,id:10,menu_type:'module',target_url:'/document.html',menu_name:'Master'},{...base,id:11,menu_type:'folder',menu_name:'Quality'},{...base,id:12,menu_type:'folder',menu_name:'Hidden',access_visibility:'hidden'},{...base,id:13,company_id:6,menu_type:'folder',menu_name:'Foreign'},{...base,id:14,menu_type:'folder',menu_name:'Completed'}];
 const original=design(),items=new Map();
 const db={async getConnection(){return this;},async beginTransaction(){},async commit(){},async rollback(){},release(){},async query(sql,a){
  if(sql.includes('FROM companies'))return [[{id:a[0]}]];
  if(sql.includes('FROM users'))return [users.filter(u=>u.id===a[0])];
  if(sql.includes('FROM sidebar_menus'))return [rows.filter(r=>r.company_id===a[0])];
  if(sql.includes('FROM org_chart'))return [[]];
  if(sql.includes('FROM workspace_documents'))return [[{document_json:original,revision:2}]];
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
 const app=express();app.use(express.json(),(req,res,next)=>{req.user=users.find(u=>u.id===Number(req.get('x-user')));req.subscriptionAccess={mode:req.get('x-mode')||'full'};next();});app.use('/forms',createFormRouter(db,storage));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>{server.closeAllConnections();return new Promise(r=>server.close(r));});
 async function req(route,method='GET',body,uid=1,mode='full',mime='application/json'){
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/forms'+route,{method,headers:{'content-type':mime,'x-user':String(uid),'x-mode':mode},...(body?{body:JSON.stringify(body)}:{})});
  return {status:res.status,data:await res.json()};
 }
 const body={source_id:10,folder_id:11,name:'Inspection',revision:2};
 assert.deepEqual((await req('/destinations/10')).data.folders,[{id:11,name:'Quality'},{id:14,name:'Completed'}]);
 assert.equal((await req('/publish','POST',body,2)).status,403);
 assert.equal((await req('/publish','POST',{...body,folder_id:13})).status,403);
 assert.equal((await req('/publish','POST',{...body,revision:1})).status,409);
 assert.equal((await req('/publish','POST',body,1,'read_only')).status,402);
 assert.equal((await req('/publish','POST',body)).status,200);
 assert.equal((await req('/publish','POST',body)).status,409);
 const first=(await req('/21')).data;
 assert.equal(first.name,'Inspection.lqform');assert.deepEqual(first.form.document,original);
 assert.equal(items.get(21).mime_type,F.MIME);
 assert.equal((await req('/21','GET',null,2)).data.can_edit,false);
 assert.equal((await req('/21','GET',null,3)).status,404);
 assert.equal((await req('/21','GET',null,1,'read_only')).data.can_edit,false);
 const answer={revision:first.revision,answers:{f_title:'Updated'},document:blankDocument()};
 assert.equal((await req('/21','PUT',answer,2)).status,403);
 assert.equal((await req('/21','PUT',answer,1,'read_only')).status,402);
 assert.equal((await req('/21','PUT',{...answer,answers:{f_title:''}})).status,400);
 assert.equal((await req('/21','PUT',answer)).status,200);
 assert.equal((await req('/21','PUT',answer)).status,409);
 const reopened=(await req('/21')).data;
 assert.deepEqual(reopened.form.document,original);assert.equal(reopened.form.answers.f_title,'Updated');
 assert.equal((await fs.readdir(storage)).length,1);

 const pdfPublish={...body,name:'PDF report',output:{format:'pdf',mode:'copy',folder_id:14}};
 assert.equal((await req('/publish','POST',{...pdfPublish,output:{format:'pdf',mode:'update',folder_id:14}})).status,400);
 assert.equal((await req('/publish','POST',{...pdfPublish,output:{format:'pdf',mode:'copy',folder_id:13}})).status,403);
 const published=await req('/publish','POST',pdfPublish);assert.equal(published.status,200);
 const pid=published.data.id,master=(await req('/'+pid)).data;
 assert.equal(master.form.version,2);assert.equal(master.output.format,'pdf');
 assert.equal(master.output_folder_name,'Completed');
 const oldFile=items.get(pid).storage_path,oldBytes=await fs.readFile(path.join(storage,oldFile));
 const filled={revision:master.revision,answers:{f_title:'Inspection Ω complete'}};
 assert.equal((await req('/'+pid,'PUT',filled,2)).status,403);
 assert.equal((await req('/'+pid,'PUT',filled,1,'read_only')).status,402);
 rows.find(r=>r.id===14).access_visibility='hidden';
 assert.equal((await req('/'+pid,'PUT',filled)).status,403);
 assert.equal((await req('/'+pid)).data.can_edit,false);
 rows.find(r=>r.id===14).access_visibility='all';
 const pdf1=await req('/'+pid,'PUT',filled);assert.equal(pdf1.status,200,pdf1.data.message);
 const pdf2=await req('/'+pid,'PUT',filled);assert.equal(pdf2.status,200,pdf2.data.message);
 assert.equal(pdf1.data.created.name,'PDF report - 001.pdf');assert.equal(pdf2.data.created.name,'PDF report - 002.pdf');
 const pdfRow=items.get(pdf1.data.created.id);assert.equal(pdfRow.menu_id,14);assert.equal(pdfRow.mime_type,'application/pdf');
 const pdf=await PDFDocument.load(await fs.readFile(path.join(storage,pdfRow.storage_path)));
 assert.equal(pdf.getPageCount(),1);assert.ok(Math.abs(pdf.getPage(0).getWidth()-595.276)<.01);
 assert.ok(pdf.getPage(0).node.Resources().lookup(PDFName.of('XObject'),PDFDict).keys().length>0);
 assert.deepEqual(await fs.readFile(path.join(storage,oldFile)),oldBytes);
 assert.equal((await req('/'+pid)).data.form.answers.f_title,'');
 assert.equal((await req('/'+pid,'PUT',{...filled,answers:{f_title:'\u{10FFFF}'}})).status,400);
 const emojiPdf=await req('/'+pid,'PUT',{...filled,answers:{f_title:'Bobot Tomey 😍 😚 🥰'}});
 assert.equal(emojiPdf.status,200,emojiPdf.data.message);
 assert.equal(emojiPdf.data.created.name,'PDF report - 003.pdf');
 const emojiBytes=await fs.readFile(path.join(storage,items.get(emojiPdf.data.created.id).storage_path));
 assert.ok((await PDFDocument.load(emojiBytes)).getPage(0).node.Resources().lookup(PDFName.of('XObject'),PDFDict).keys().length>=3);
 assert.deepEqual(await fs.readFile(path.join(storage,oldFile)),oldBytes);
 // Validate the new, form-specific PDF geometry on the real route. A bad
 // preview must neither publish a file nor alter the generator.
 const layout={version:1,pageCount:1,regions:{
  header:{bounds:[5.67,22.17],blocks:[]},
  body:{bounds:[72,769.89],blocks:[{rows:[[0,75,76,445,96]],cells:[
   [[0,75,76,222.5,96],[[0,78.375,79.375,85.04,85.04]]],
   [[0,297.5,76,222.5,96],[[0,300.875,79.375,215.75,16.2]]]
  ]}]},
  footer:{bounds:[819.72,836.22],blocks:[]}
 }};
 const routed={...filled,pdf_layout:layout},beforeItems=items.size,beforeFiles=(await fs.readdir(storage)).length;
 assert.equal((await req('/'+pid,'PUT',routed,1,'read_only',F.MIME)).status,402);
 assert.equal((await req('/'+pid,'PUT',routed,2,'full',F.MIME)).status,403);
 assert.equal((await req('/'+pid,'PUT',{...routed,pdf_layout:{...layout,pageCount:2}},1,'full',F.MIME)).status,400);
 assert.equal(items.size,beforeItems);assert.equal((await fs.readdir(storage)).length,beforeFiles);
 const previewPdf=await req('/'+pid,'PUT',routed,1,'full',F.MIME);
 assert.equal(previewPdf.status,200,previewPdf.data.message);
 assert.equal(previewPdf.data.created.name,'PDF report - 004.pdf');
 assert.equal((await PDFDocument.load(await fs.readFile(path.join(storage,items.get(previewPdf.data.created.id).storage_path)))).getPageCount(),1);
 assert.deepEqual(await fs.readFile(path.join(storage,oldFile)),oldBytes);
 const copy=await req('/publish','POST',{...body,name:'Copy report',output:{format:'lqform',mode:'copy',folder_id:14}});
 const generator=(await req('/'+copy.data.id)).data;
 const completed=await req('/'+copy.data.id,'PUT',{revision:generator.revision,answers:{f_title:'Completed copy'}});
 assert.equal(completed.status,200);
 assert.equal(completed.data.created.name,'Copy report - 001.lqform');
 const result=(await req('/'+completed.data.created.id)).data;
 assert.equal(result.form.answers.f_title,'Completed copy');assert.equal(result.output.mode,'update');
 assert.deepEqual(result.form.document,original);
 assert.equal((await req('/'+copy.data.id)).data.form.answers.f_title,'');
 assert.deepEqual((await req('/21')).data.form.answers,{f_title:'Updated'});

 // Real route, with the production global JSON parser still using its
 // 100 KB default. Larger raster answers use only the form-specific MIME.
 original.body.push({type:'field',id:'f_sketch',name:'Sketch',placeholder:'',required:true,kind:'image',widthMm:70,heightMm:40});
 const imagePublish=await req('/publish','POST',{...pdfPublish,name:'Sketch report'});
 assert.equal(imagePublish.status,200);
 const imgId=imagePublish.data.id,imgForm=(await req('/'+imgId)).data;
 const {mime,data}=picture(250,240),imageAnswers={f_title:'Image inspection',f_sketch:{mime,data}};
 assert.ok(JSON.stringify(imageAnswers).length>100000);
 const imageBody={revision:imgForm.revision,answers:imageAnswers};
 assert.equal((await req('/'+imgId,'PUT',imageBody,1,'read_only',F.MIME)).status,402);
 assert.equal((await req('/'+imgId,'PUT',imageBody,2,'full',F.MIME)).status,403);
 const imagePdf=await req('/'+imgId,'PUT',imageBody,1,'full',F.MIME);
 assert.equal(imagePdf.status,200,imagePdf.data.message);
 const imageBytes=await fs.readFile(path.join(storage,items.get(imagePdf.data.created.id).storage_path));
 assert.ok((await PDFDocument.load(imageBytes)).getPage(0).node.Resources().lookup(PDFName.of('XObject'),PDFDict).keys().length>=2);
 assert.equal((await req('/'+imgId)).data.form.answers.f_sketch,'');
 const imageCopy=await req('/publish','POST',{...body,name:'Sketch form',output:{format:'lqform',mode:'copy',folder_id:14}});
 const src=(await req('/'+imageCopy.data.id)).data;
 const savedImage=await req('/'+imageCopy.data.id,'PUT',{revision:src.revision,answers:imageAnswers},1,'full',F.MIME);
 assert.equal(savedImage.status,200,savedImage.data.message);
 assert.deepEqual((await req('/'+savedImage.data.created.id)).data.form.answers,imageAnswers);

});

test('Default output names preserve extension and avoid case-insensitive collisions',()=>{
 assert.equal(nextOutputName('Report.lqform','.pdf',['report - 001.PDF','Report - 002.pdf']),'Report - 003.pdf');
 assert.equal(nextOutputName('x'.repeat(170)+'.lqform','.lqform',[]).length,180);
});

test('Image field snapshots validate raster answers, preserve the source and reject malformed/required images',()=>{
 const d=design(),field={type:'field',id:'f_sketch',name:'Sketch',placeholder:'',required:true,kind:'image',widthMm:70,heightMm:40};
 d.body.push(field);
 const form=F.snapshot(d),{mime,data}=picture();
 assert.equal(form.answers.f_sketch,'');
 assert.throws(()=>F.updateAnswers(form,{f_title:'ok'}));
 for(const bad of ['https://example.com/image.png',{mime:'image/svg+xml',data},{mime,data:'AAAA'}])assert.throws(()=>F.updateAnswers(form,{f_title:'ok',f_sketch:bad}));
 const filled=F.updateAnswers(form,{f_title:'ok',f_sketch:{mime,data}});
 assert.deepEqual(F.readForm(Buffer.from(JSON.stringify(filled))),filled);
 assert.deepEqual(filled.document,d);assert.equal(form.answers.f_sketch,'');
 assert.throws(()=>F.snapshot({...d,body:[{...field,widthMm:0}]}));
});

test('Smart field metadata and ID-based formulas survive document and form storage; server recomputes results',()=>{
 const R=require('../public/js/document_rich'),S=R.Smart,D=require('../utils/document');
 const f=(id,name,kind,props={})=>({type:'field',id:'f_'+id,name,kind,placeholder:'',required:false,...props});
 const batch=f('batch','Batch Qty','number',{min:0,max:1000000,required:true});
 const sampling=f('sampling','Sampling Qty','formula',{expression:S.compile('[Batch Qty] * 10 / 100',[batch]),rounding:'up',decimals:0,required:true});
 const total=f('total','Total','formula',{expression:S.compile('[Sampling Qty] * 2',[sampling]),rounding:'nearest',decimals:2});
 const date=f('date','Date','date'),drop=f('result','Result','dropdown',{options:['Accept','Reject']});
 const checked=f('checked','Confirmed','checkbox',{required:true}),remarks=f('remarks','Remarks','longtext',{lines:3});
 const d=R.convert(D.blankDocument());d.version=4;d.body=[batch,sampling,total,date,drop,checked,remarks];
 const clean=D.validateDocument(d);assert.deepEqual(clean,d);assert.equal(S.friendly(sampling.expression,[batch]),'[Batch Qty] * 10 / 100');
 const renamed={...batch,name:'Renamed Batch'};assert.equal(S.friendly(sampling.expression,[renamed]),'[Renamed Batch] * 10 / 100');
 const form=F.snapshot(d);assert.equal(form.answers.f_sampling,'');assert.equal(form.answers.f_total,'');
 const filled=F.updateAnswers(form,{f_batch:'101',f_sampling:'99999',f_total:'fake',f_date:'2024-02-29',f_result:'Accept',f_checked:'true',f_remarks:'Line 1\nLine 2'});
 assert.equal(filled.answers.f_sampling,'11');assert.equal(filled.answers.f_total,'22.00');
 assert.equal(S.display(date,filled.answers.f_date),'29/02/2024');assert.equal(S.display(checked,'true'),'☑');assert.equal(S.display(checked,''),'☐');
 assert.deepEqual(F.readForm(Buffer.from(JSON.stringify(filled))),filled);
 const tampered=structuredClone(filled);tampered.answers.f_sampling='123';assert.equal(F.readForm(Buffer.from(JSON.stringify(tampered))).answers.f_sampling,'11');
 const reject=patch=>assert.throws(()=>F.updateAnswers(form,{...filled.answers,...patch}),e=>e.status===400);
 reject({f_batch:'-1'});reject({f_batch:'1e5'});reject({f_batch:'abc'});reject({f_batch:''});reject({f_date:'2026-02-29'});reject({f_result:'Other'});reject({f_checked:''});reject({f_checked:'false'});reject({f_batch:'1000001'});
 assert.throws(()=>D.validateDocument({...d,body:[batch,{...sampling,expression:'[f_missing] + 1'}]}),/missing or non-numeric/);
 assert.throws(()=>D.validateDocument({...d,body:[batch,{...sampling,expression:'[f_sampling] + 1'}]}),/Circular/);
 assert.throws(()=>D.validateDocument({...d,body:[{...sampling,expression:'[f_total]'},total]}),/Circular/);
 assert.throws(()=>D.validateDocument({...d,body:[sampling],footer:[batch],footerEnabled:false}),/hidden region/);
 assert.throws(()=>D.validateDocument({...d,body:[{...drop,options:['a','a']}]}),/unique/);
 assert.throws(()=>D.validateDocument({...d,body:[{...date,kind:null}]}),/Unsupported field/);
 assert.throws(()=>D.validateDocument({...d,body:[{...remarks,lines:99}]}),/1–10/);
});
test('Formula arithmetic is bounded, handles decimals, blank inputs, rounding and invalid expressions',()=>{
 const S=require('../public/js/document_smart');
 const n={id:'f_num',name:'Batch Qty',kind:'number'},b={id:'f_other',name:'Batch Qty',kind:'number'};
 const f={id:'f_calc',name:'Sampling',kind:'formula',expression:'[f_num]*10%',rounding:'none',decimals:0};
 assert.throws(()=>S.compile('[Batch Qty]',[n,b]),/ambiguous/);assert.equal(S.compile('[f_num]',[n,b]),'[f_num]');
 assert.equal(S.evaluate([n,f],{f_num:'101'}).values.f_calc,'10.1');
 assert.equal(S.evaluate([n,f],{f_num:''}).values.f_calc,'');assert.equal(S.evaluate([n,f],{f_num:''}).waiting.f_calc,true);
 assert.ok(S.evaluate([n,f],{f_num:'abc'}).errors.f_calc);
 const evalFormula=(expression,rounding='none',decimals=0)=>S.evaluate([{...f,expression,rounding,decimals}],{}).values.f_calc;
 assert.equal(evalFormula('2*(3+4)-1'),'13');assert.equal(evalFormula('0.1+0.2'),'0.3');
 assert.equal(evalFormula('1.005','nearest',2),'1.01');assert.equal(evalFormula('-10.1','up',0),'-11');assert.equal(evalFormula('-10.9','down',0),'-10');
 assert.equal(evalFormula('0.3*10','up',0),'3');
 const divided={...f,expression:'1/[f_num]'};assert.match(S.evaluate([n,divided],{f_num:'0'}).errors.f_calc,/divide by zero/);
 for(const invalid of ['globalThis.alert(1)','fetch("x")','[f_num];1','Math.round(1)','(1+2','1e3','1**2','1 2','1/','[constructor]','1+'.repeat(500)+'1','('.repeat(40)+'1'+')'.repeat(40)])assert.throws(()=>S.parse(invalid));
 const good={...f,expression:'1000000000000*2'};assert.match(S.evaluate([good],{}).errors.f_calc,/supported range/);
});

test('IF, SUM and AVERAGE are shared, bounded, case-insensitive formulas with lazy branches and stable references',()=>{
 const S=require('../public/js/document_smart'),D=require('../utils/document'),R=require('../public/js/document_rich');
 const n=(id,name)=>({type:'field',id:'f_'+id,name,kind:'number',placeholder:'',required:false});
 const a=n('a','Reading A'),b=n('b','Reading B');
 const f=(id,expression,extra={})=>({type:'field',id:'f_'+id,name:id,kind:'formula',placeholder:'',required:false,expression,rounding:'none',decimals:0,...extra});
 const check=(expr,expected,answers={f_a:'10',f_b:'20'})=>{
  const expression=S.compile(expr,[a,b]);const r=S.evaluate([a,b,f('result',expression)],answers);
  assert.equal(r.errors.f_result,undefined,expr);assert.equal(r.values.f_result,expected,expr);return r;
 };
 check('=sum([Reading A], [Reading B], 5)','35');
 check('aVeRaGe([Reading A], [Reading B], 0)','10');
 check('IF(AVERAGE([Reading A], [Reading B])>=15, "PASS", "FAIL")','PASS');
 check('IF([Reading A]<10, "FAIL", "PASS")','PASS');
 check('IF(1 <> 2, 10, 1/0)','10');
 check('IF(0, [Reading B], 123)', '123',{});
 check('IF(1, "A ""quoted"" [Reading A] = ×", 0)','A "quoted" [Reading A] = ×');
 check('IF(0.1+0.2=0.3, 1, 0)','1');
 check('IF(3≤3, SUM(1,2), AVERAGE(2,4)) + 2','5');
 check('IF(-1, 1, 0)','1');
 for(const expr of ['SUM([Reading A],[Reading B])','AVERAGE([Reading A],[Reading B])','IF([Reading A]>=10,[Reading B],0)']){
  assert.equal(check(expr,'',{f_a:'10',f_b:''}).waiting.f_result,true);
 }
 for(const expr of ['IF()','IF(1,2)','IF(1,2,3,4)','SUM()','AVERAGE()','SUM(,1)','SUM(1,)','SUM(1 2)','IF(1<2<3,4,5)','IF(1,"unterminated,2)','IF(1,"x",globalThis.alert(1))','Math.max(1,2)','SUM(1);1','IF(1,"a",2).constructor','IF('.repeat(35)+'1'+',1,2)'.repeat(35)])assert.throws(()=>S.parse(expr),undefined,expr);
 const sum=f('sum','SUM([f_a],[f_b])'),avg=f('avg','AVERAGE([f_a],[f_b])',{rounding:'nearest',decimals:2}),result=f('result','IF([f_avg]>=15,"PASS","FAIL")');
 const list=[a,b,sum,avg,result],d=R.convert(D.blankDocument());d.version=4;d.body=list;
 const form=F.snapshot(d);assert.equal(form.answers.f_avg,'');
 const filled=F.updateAnswers(form,{f_a:'10',f_b:'20',f_sum:'999',f_avg:'999',f_result:'FAIL'});
 assert.equal(filled.answers.f_sum,'30');assert.equal(filled.answers.f_avg,'15.00');assert.equal(filled.answers.f_result,'PASS');
 assert.deepEqual(F.readForm(Buffer.from(JSON.stringify(filled))),filled);
 assert.equal(S.evaluate([...list,f('test','IF([f_result]="PASS", 1, 0)')],filled.answers).values.f_test,'1');
 assert.match(S.evaluate([...list,f('test','SUM([f_result],1)')],filled.answers).errors.f_test,/numeric value/);
 assert.match(S.evaluate([f('test','SUM(1000000000000,1)')],{}).errors.f_test,/supported range/);
 assert.throws(()=>D.validateDocument({...d,body:[...list,f('circular','IF(1, 0, [f_circular])')]}),/Circular/);
 assert.throws(()=>D.validateDocument({...d,body:[...list,f('missing','IF(1, 0, [f_unknown])')]}),/missing or non-numeric/);
 const literal=S.compile('IF(1,"[Reading A]",[Reading B])',[a,b]);assert.equal(literal,'IF(1,"[Reading A]",[f_b])');
 assert.equal(S.friendly(literal,[{...a,name:'Renamed A'},b]),'IF(1,"[Reading A]",[Reading B])');
});
