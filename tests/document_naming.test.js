'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const N=require('../public/js/document_naming'),R=require('../public/js/document_rich');
const D=require('../utils/document'),F=require('../utils/luqform'),Sources=require('../utils/document_naming_sources');
const rule={version:1,components:[{type:'text',text:'APRSB-IIR-'},{type:'date',format:'YYMMDD'},{type:'text',text:'-'},{type:'member_custom',fieldId:'12',fieldType:'Text'},{type:'text',text:'-'},{type:'sequence',digits:2,start:1,reset:'prefix'}]};
const example=['','2027-01-01','','009','',''];
const field={type:'field',id:'f_date',name:'Inspection date',placeholder:'',required:false,kind:'date'};
function design(namingRule=rule){const d=R.convert(D.blankDocument());d.version=6;d.body=[field];d.namingRule=namingRule;return d;}
test('Rule produces Luq’s exact example and preserves leading zeroes; dates and sequence settings are deterministic',()=>{
 assert.deepEqual(N.validateRule(rule),rule);
 assert.equal(N.preview(rule,[],example),'APRSB-IIR-270101-009-01');
 assert.equal(N.preview({...rule,components:[...rule.components.slice(0,-1),{type:'sequence',digits:2,start:101,reset:'daily'}]},[],example),'APRSB-IIR-270101-009-101');
 assert.equal(N.formatDate('2028-02-29','DD-MM-YYYY'),'29-02-2028');
 assert.throws(()=>N.formatDate('2027-02-29','YYMMDD'));
 for(const reset of Object.keys(N.RESET))assert.equal(N.validateRule({version:1,components:[{type:'sequence',digits:3,start:4,reset}]}).components[0].reset,reset);
});
test('Smart Field ID survives rename and requires a visible supported field, not a display label',()=>{
 const r={version:1,components:[{type:'field',fieldId:field.id,format:'YYYYMMDD'}]};
 const d=design(r);
 assert.deepEqual(D.validateDocument(d).namingRule,r);
 d.body[0]={...field,name:'Date of receipt'};
 assert.equal(N.preview(r,d.body,['2027-01-01']),'20270101');
 assert.deepEqual(D.validateDocument(d).namingRule,r);
 d.body=[];assert.throws(()=>D.validateDocument(d),/missing, hidden/);
 d.header=[field];d.headerEnabled=false;assert.throws(()=>D.validateDocument(d),/missing, hidden/);
});
test('Document and independent Form snapshot persist only canonical config, not test values; legacy bytes and output names unchanged',()=>{
 const legacy=R.convert(D.blankDocument());assert.deepEqual(D.validateDocument(legacy),legacy);
 const d=design({...rule,components:rule.components.map(p=>({...p,sample:'not stored',untrusted:true}))});
 const clean=D.validateDocument(d);assert.deepEqual(clean.namingRule,rule);
 assert.deepEqual(R.convert(clean).namingRule,rule);
 assert.deepEqual(D.readStoredDocument(JSON.stringify(clean)),clean);
 const form=F.snapshot(clean,{format:'lqform',mode:'copy',folder_id:99});
 assert.deepEqual(form.document.namingRule,rule);
 const changed=F.updateAnswers(form,{f_date:'2027-01-01'});
 assert.deepEqual(F.readForm(F.serializeStored(changed)),changed);
 assert.deepEqual(changed.document.namingRule,rule);
 assert.equal(require('../routes/luqform').nextOutputName('Inspection.lqform','.lqform',[]),'Inspection - 001.lqform');
 assert.throws(()=>D.validateDocument({...d,version:5}),/latest Document Designer/);
 const disabled={...clean};delete disabled.namingRule;
 assert.equal(D.validateDocument(disabled).version,6);
 assert.equal(Object.hasOwn(D.validateDocument(disabled),'namingRule'),false);
});
test('Reject invalid type, arbitrary IDs, invalid static names, excessive size and duplicate sequences',()=>{
 const invalid=[
  {type:'text',text:'../bad'}, {type:'text',text:'a\\b'}, {type:'text',text:'NUL'},
  {type:'text',text:'trailing.'},{type:'sequence',start:0,digits:3,reset:'never'},
  {type:'sequence',start:1,digits:10,reset:'never'},{type:'sequence',start:1,digits:2,reset:'bad'},
  {type:'company',source:'password'},{type:'member_custom',fieldId:'x',fieldType:'Text'},
  {type:'member_custom',fieldId:'1',fieldType:'Email'},{type:'date',format:'anything'},
  {type:'field',fieldId:'f_missing'}, {type:'__proto__'}
 ];
 for(const p of invalid)assert.throws(()=>N.validateRule({version:1,components:[p]}),JSON.stringify(p));
 assert.throws(()=>N.validateRule({version:1,components:[rule.components.at(-1),rule.components.at(-1)]}),/one auto increment/);
 assert.throws(()=>N.validateRule({version:1,components:Array(25).fill({type:'text',text:'a'})}));
 assert.throws(()=>N.preview(rule,[],['','2027-01-01','','bad/name','','']),/invalid/);
 assert.throws(()=>N.validateScope(rule,'personal'),/Company Workspace/);
});
test('Company source metadata is company-scoped and excludes private or out-of-scope member fields and values',async()=>{
 const actor={id:9,company_id:3,is_admin:0},menu={menu_scope:'company',company_id:3};
 const rows=[
  {id:12,name:'Staff no.',field_type:'Text',scope:'all',visibility:'own'},
  {id:13,name:'Private',field_type:'Text',scope:'all',visibility:'private'},
  {id:14,name:'Other member',field_type:'Text',scope:'selected',visibility:'own',config:{targets:['8']}},
  {id:15,name:'Our department',field_type:'Date',scope:'department',visibility:'company',config:{targets:['7']}},
  {id:16,name:'Unsupported',field_type:'Email',scope:'all',visibility:'company'},
 ];
 const queries=[];
 const db={async query(sql,args){queries.push({sql,args});assert.equal(args[0],3);
  if(sql.includes('FROM companies'))return [[{company_code:'APRSB',company_name:'Anzeco'}]];
  if(sql.includes('FROM org_chart'))return [[{department_id:7}]];
  if(sql.includes('FROM company_custom_fields'))return [rows];throw Error(sql);
 }};
 const result=await Sources.sources(db,actor,menu);
 assert.deepEqual(result.memberCustomFields,[{id:'12',name:'Staff no.',field_type:'Text'},{id:'15',name:'Our department',field_type:'Date'}]);
 assert.ok(queries.every(q=>!q.sql.includes('company_custom_field_values')));
 await Sources.validateAssignments(db,actor,menu,design());
 await assert.rejects(Sources.validateAssignments(db,actor,menu,design({...rule,components:[{type:'member_custom',fieldId:'13',fieldType:'Text'}]})),e=>e.status===400);
 await assert.rejects(Sources.validateAssignments(db,actor,menu,design({...rule,components:[{type:'member_custom',fieldId:'12',fieldType:'Number'}]})),e=>e.status===400);
 await assert.rejects(Sources.validateAssignments(db,actor,{menu_scope:'personal'},design()),e=>e.status===400);
 assert.deepEqual(await Sources.sources(db,actor,{menu_scope:'personal'}),{company:null,memberCustomFields:[]});
});
test('Actual HTTP designer routes enforce access, validate assignments and protect a saved naming rule from old clients',async t=>{
 const express=require('express'),{createDocumentRouter}=require('../routes/document');
 const owner={id:1,company_id:3,is_admin:1,status:'active',email_verified:1},viewer={...owner,id:2,is_admin:0},foreign={...owner,id:3,company_id:4};
 const master={id:10,menu_scope:'company',company_id:3,menu_type:'module',target_url:D.MARKER,is_active:1,parent_id:null,access_visibility:'all',permission_mode:'custom',manage_mode:'all',menu_name:'Master'};
 const initial=design();delete initial.namingRule;initial.version=4;
 let stored=initial,revision=0,metadataReads=0;
 const db={async getConnection(){return this;},async beginTransaction(){},async commit(){},async rollback(){},release(){},async query(sql,a){
  if(sql.includes('FROM users'))return [[owner,viewer,foreign].filter(u=>u.id===a[0])];
  if(sql.includes('FROM sidebar_menus'))return [[master].filter(m=>m.company_id===a[0])];
  if(sql.includes('FROM org_chart'))return [[]];
  if(sql.includes('FROM companies'))return [[{id:a[0],company_code:'APRSB',company_name:'Anzeco'}]];
  if(sql.includes('JOIN company_custom_field_values'))return [[]];
  if(sql.includes('FROM company_custom_fields')){metadataReads++;assert.equal(a[0],3);return [[{id:12,name:'Staff No',field_type:'Text',scope:'all',visibility:'own'}]];}
  if(sql.startsWith('SELECT document_json'))return [[{document_json:stored,revision}]];
  if(sql.startsWith('UPDATE workspace_documents')){stored=JSON.parse(a[0]);revision++;return [{affectedRows:1}];}
  throw Error(sql);
 }};
 const app=express();app.use(express.json(),(req,res,next)=>{req.user=[owner,viewer,foreign].find(u=>u.id===Number(req.get('x-user')));req.subscriptionAccess={mode:req.get('x-mode')||'full'};next();});app.use('/documents',createDocumentRouter(db));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>{server.closeAllConnections();return new Promise(r=>server.close(r));});
 async function request(uid,path,method='GET',body,mode='full'){
  const response=await fetch('http://127.0.0.1:'+server.address().port+'/documents/10'+path,{method,headers:{'x-user':String(uid),'x-mode':mode,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  return {status:response.status,data:await response.json()};
 }
 assert.equal((await request(2,'/naming-sources')).status,403);
 assert.equal((await request(3,'/naming-sources')).status,404);
 assert.equal(metadataReads,0);
 assert.deepEqual((await request(1,'/naming-sources')).data.memberCustomFields,[{id:'12',name:'Staff No',field_type:'Text'}]);
 assert.equal((await request(1,'','PUT',{document:design(),revision},'read_only')).status,402);
 assert.equal((await request(1,'','PUT',{document:design({...rule,components:[{type:'member_custom',fieldId:'999',fieldType:'Text'}]}),revision})).status,400);
 assert.equal((await request(1,'','PUT',{document:design(),revision})).status,200);
 assert.deepEqual((await request(1,'')).data.document.namingRule,rule);
 assert.equal((await request(1,'','PUT',{document:initial,revision})).status,409);
 assert.equal(revision,1);
 const disabled={...stored};delete disabled.namingRule;
 assert.equal((await request(1,'','PUT',{document:disabled,revision})).status,200);
 assert.equal(Object.hasOwn(stored,'namingRule'),false);assert.equal(stored.version,6);
});
