'use strict';
// Shared fixture for real Express routes and a synthetic Workspace DB.
// No MySQL server, customer files, production account or Stripe connection.
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),express=require('express'),sharp=require('sharp');
const D=require('../utils/document'),R=require('../public/js/document_rich'),F=require('../utils/luqform');
const {createDocumentRouter}=require('../routes/document'),{createFormRouter}=require('../routes/luqform'),{createSignatureStore}=require('../utils/user_signature');
const field=(id,name,props={})=>({type:'field',id:'f_'+id,name,placeholder:'',required:true,...props});
const sig=(id,name,props={})=>field(id,name,{kind:'signature',widthMm:40,heightMm:9,showName:true,showDate:true,differentSigner:false,align:'center',...props});
const paragraph=text=>({type:'paragraph',align:'left',runs:[{text}]});
function design(restricted=false){
 const d=R.convert(D.blankDocument());d.version=restricted?5:4;d.headerEnabled=false;d.footerEnabled=false;
 const table=R.makeTable(2,2);table.rows[0][0]=[paragraph('Batch quantity'),field('qty','Batch Qty',{kind:'number',min:1,align:'center'})];
 table.rows[0][1]=[paragraph('Disposition'),field('disposition','Disposition',{kind:'radio',options:['Accept','Reject']})];
 table.rows[1][0]=[paragraph('Checked by:'),sig('checked','Checked by',restricted?{signerIds:['1']}:{})];
 table.rows[1][1]=[paragraph('Confirmed by:'),sig('confirmed','Confirmed by',{differentSigner:true,...(restricted?{signerIds:['2'],requiresSignature:'f_checked'}:{})})];
 d.body=[paragraph('Incoming Inspection Report - Test'),table];return d;
}
async function fixture({restricted=false,numbering=false,clock}={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'form-signers-')),storage=path.join(root,'workspace');await fs.mkdir(storage);
 const store=createSignatureStore(path.join(root,'user-signatures'));
 const user=(id,first_name,last_name,company_id=5,is_admin=0,patch={})=>({id,first_name,last_name,position:is_admin?'Engineer':'Manager',company_id,is_admin,status:'active',email_verified:1,...patch});
 const users=[user(1,'Luq','Fixture',5,1),user(2,'Boss','Fixture'),user(3,'Other','Admin',5,1),user(4,'Foreign','User',6,1),user(5,'Unverified','User',5,0,{email_verified:0}),user(6,'Inactive','User',5,0,{status:'inactive'}),user(7,'No Signature','User')];
 for(const u of users.filter(u=>u.id<5)){
  const data=await sharp({create:{width:120,height:25,channels:4,background:u.id===1?'#163a6b':'#762f25'}}).png().toBuffer();await store.save(u.id,data);
 }
 const base={menu_scope:'company',company_id:5,user_id:null,is_active:1,parent_id:null,access_visibility:'all',manage_mode:'all',permission_mode:'custom'};
 const rows=[{...base,id:10,menu_type:'module',target_url:'/document.html',menu_name:'Inspection Master',parent_id:11},{...base,id:11,menu_type:'folder',menu_name:'Quality'},
  {...base,id:12,menu_type:'folder',menu_name:'Hidden',access_visibility:'admin'},
  {...base,id:14,menu_type:'folder',menu_name:'Records'},
  {...base,id:15,menu_type:'folder',menu_name:'Foreign',company_id:6},
  {...base,id:20,menu_type:'module',target_url:'/document.html',menu_name:'Personal',menu_scope:'personal',company_id:null,user_id:1,parent_id:21},
  {...base,id:21,menu_type:'folder',menu_name:'Private',menu_scope:'personal',company_id:null,user_id:1}];
 const documents=new Map([[10,{document_json:design(restricted),revision:2}],[20,{document_json:design(),revision:0}]]),items=new Map();
 const departments=[{id:31,name:'Engineering',company_id:5},{id:32,name:'HR',company_id:5},{id:33,name:'Foreign',company_id:6}],memberDepartments=new Map([[1,[31]],[2,[31]],[7,[32]]]);
 const sequenceRows=new Map(),numberRows=new Map(),customValues=new Map([[1,'009'],[2,'015'],[3,'011']]);
 let nextItem=101,nextNumber=1,queue=Promise.resolve();
 const snapshotMap=m=>structuredClone([...m]);
 const restoreMap=(m,a)=>{m.clear();for(const [k,v] of a)m.set(k,v);};
 const db={async getConnection(){
  if(!numbering)return this;
  const db=this;let unlock,backup,committed=false;
  return {async beginTransaction(){const previous=queue;queue=new Promise(r=>unlock=r);await previous;backup=[snapshotMap(items),snapshotMap(sequenceRows),snapshotMap(numberRows),nextItem,nextNumber];},
   async commit(){committed=true;},async rollback(){if(backup&&!committed){restoreMap(items,backup[0]);restoreMap(sequenceRows,backup[1]);restoreMap(numberRows,backup[2]);nextItem=backup[3];nextNumber=backup[4];}},
   release(){unlock?.();},query:db.query.bind(db)};
 },async beginTransaction(){},async commit(){},async rollback(){},release(){},async query(sql,a){
  if(numbering){
   if(sql.includes('JOIN company_custom_field_values'))return [[...(a[0]===5&&a[2].includes('12')&&customValues.has(a[1])?[{id:'12',stored_value:JSON.stringify(customValues.get(a[1]))}]:[])]];
   if(sql.includes('FROM company_custom_fields'))return [a[0]===5?[{id:'12',name:'Staff No.',field_type:'Number',scope:'all',visibility:'own'}]:[]];
   if(sql.startsWith('INSERT INTO luqtech_document_number_sequences')){const k=JSON.stringify(a.slice(0,3));if(!sequenceRows.has(k))sequenceRows.set(k,0);return [{affectedRows:1}];}
   if(sql.startsWith('SELECT last_number FROM luqtech_document_number_sequences'))return [[{last_number:sequenceRows.get(JSON.stringify(a))}]];
   if(sql.startsWith('UPDATE luqtech_document_number_sequences')){sequenceRows.set(JSON.stringify(a.slice(1)),a[0]);return [{affectedRows:1}];}
   if(sql.startsWith('SELECT id FROM luqtech_document_numbers'))return [[...numberRows.values()].filter(r=>r.scope_type===a[0]&&r.scope_id===a[1]&&r.number_key===a[2])];
   if(sql.startsWith('INSERT INTO luqtech_document_numbers')){
    if([...numberRows.values()].some(r=>r.scope_type===a[0]&&r.scope_id===a[1]&&r.number_key===a[2]))throw Object.assign(Error('duplicate'),{code:'ER_DUP_ENTRY'});
    const id=String(nextNumber++);numberRows.set(id,{id,scope_type:a[0],scope_id:a[1],number_key:a[2],document_number:a[3],sequence_value:a[4],issued_by:a[5],issued_at:a[6],pdf_source_revision:null});return [{insertId:id}];
   }
   if(sql.startsWith('SELECT CAST(id AS CHAR) AS id,document_number'))return [[numberRows.get(a[0])].filter(r=>r&&r.scope_type===a[1]&&r.scope_id===a[2])];
   if(sql.startsWith('SELECT id FROM workspace_items WHERE ')&&sql.includes('LOWER(item_name) IN'))return [[...items.values()].filter(r=>String(sql.includes('company_id=?')?r.company_id:r.user_id)===a[0]&&[a[1].toLowerCase(),a[2].toLowerCase()].includes(r.item_name.toLowerCase())&&r.id!==a[3])];
   if(sql.startsWith('SELECT id,menu_id,item_name,mime_type,company_id,user_id,storage_path FROM workspace_items WHERE document_number_id'))return [[...items.values()].filter(r=>r.document_number_id===a[0]&&r.document_number_role==='pdf')];
   if(sql.startsWith('UPDATE luqtech_document_numbers SET pdf_source_revision')){numberRows.get(a[1]).pdf_source_revision=a[0];return [{affectedRows:1}];}
   if(sql.startsWith('UPDATE workspace_items SET document_number_id=')){
    const item=items.get(a[2]);if(!item||item.document_number_id!=null)return [{affectedRows:0}];
    if([...items.values()].some(r=>r.document_number_id===a[0]&&r.document_number_role===a[1]))throw Object.assign(Error('duplicate association'),{code:'ER_DUP_ENTRY'});
    Object.assign(item,{document_number_id:a[0],document_number_role:a[1]});return [{affectedRows:1}];
   }
   if(sql.startsWith('UPDATE workspace_items SET storage_path=')&&sql.includes('document_number_id=')){
    const item=items.get(a[5]);if(!item||item.menu_id!==a[6]||item.document_number_id!=null)return [{affectedRows:0}];
    Object.assign(item,{storage_path:a[0],file_size:a[1],item_name:a[2],file_name:a[3],document_number_id:a[4],document_number_role:'record'});return [{affectedRows:1}];
   }
  }
  if(sql.includes('FROM companies'))return [[{id:a[0],company_code:'APRSB',company_name:'Anzeco Power Range'}]];
  if(sql.includes('FROM users WHERE company_id=')){
   let visible=users.filter(u=>String(u.company_id)===String(a[0])&&u.status==='active'&&u.email_verified===1);
   if(sql.includes('id IN (?)'))visible=visible.filter(u=>a[1].map(String).includes(String(u.id)));
   if(sql.includes('CONCAT_WS')){const q=a[1].slice(1,-1).toLowerCase();visible=visible.filter(u=>(u.first_name+' '+u.last_name).toLowerCase().includes(q)||String(u.id)===a[2]);}
   return [visible];
  }
  if(sql.includes('FROM users'))return [users.filter(u=>u.id===a[0])];
  if(sql.includes('FROM sidebar_menus'))return [rows.filter(m=>m.menu_scope==='company'?m.company_id===a[0]:m.user_id===a[1])];
  if(sql.includes('FROM org_chart'))return [(memberDepartments.get(a[0])||[]).map(department_id=>({department_id}))];
  if(sql.includes('FROM departments'))return [departments.filter(d=>d.company_id===a[0]&&(!sql.includes('id IN (?)')||a[1].includes(String(d.id))))];
  if(sql.includes('FROM workspace_documents'))return [[documents.get(a[0])].filter(Boolean)];
  if(sql.startsWith('UPDATE workspace_documents')){
   const record=documents.get(a[1]);if(!record||record.revision!==a[2])return [{affectedRows:0}];
   record.document_json=JSON.parse(a[0]);record.revision++;return [{affectedRows:1}];
  }
  if(sql.startsWith('SELECT * FROM workspace_items'))return [[items.get(a[0])].filter(Boolean)];
  if(sql.includes('WHERE menu_id=? AND item_name=?'))return [[...items.values()].filter(r=>r.menu_id===a[0]&&r.item_name===a[1])];
  if(sql.startsWith('SELECT item_name FROM workspace_items WHERE menu_id=?'))return [[...items.values()].filter(r=>r.menu_id===a[0])];
  if(sql.includes('WHERE storage_path=?'))return [[...items.values()].filter(r=>r.storage_path===a[0])];
  if(sql.startsWith('INSERT INTO workspace_items')){
   const id=numbering?nextItem++:101+items.size;items.set(id,{id,menu_id:a[0],company_id:a[1],user_id:a[2],item_type:'file',item_name:a[3],file_name:a[4],mime_type:a[5],file_size:a[6],storage_path:a[7]});return [{insertId:id}];
  }
  if(sql.startsWith('UPDATE workspace_items SET form_access_json=')){const row=items.get(a[1]);if(!row)return [{affectedRows:0}];row.form_access_json=a[0];return [{affectedRows:1}];}
  if(sql.startsWith('UPDATE workspace_items')){Object.assign(items.get(a[2]),{storage_path:a[0],file_size:a[1]});return [{affectedRows:1}];}
  throw Error('Unexpected fixture SQL '+sql);
 }};
 const app=express();app.use(express.static(path.resolve(__dirname,'../public')));
 const session=id=>({sessionMarker:'session-'+id,serverNow:Date.now(),idleExpiresAt:Date.now()+3600000,absoluteExpiresAt:Date.now()+7200000,warningMs:60000});
 app.use(express.json(),(req,res,next)=>{req.user=users.find(u=>u.id===Number(req.get('x-user')||1));req.authSession={times:{sessionMarker:'session-'+req.user?.id}};req.subscriptionAccess={mode:req.get('x-mode')||'full'};next();});
 app.get('/api/check-user',(req,res)=>res.json({user:req.user,session:session(req.user?.id)}));
 app.get('/api/session/status',(req,res)=>res.json(session(req.user?.id)));app.post('/api/session/activity',(req,res)=>res.json(session(req.user?.id)));
 app.use('/api/documents',createDocumentRouter(db));app.use('/api/workspace/forms',createFormRouter(db,storage,clock?{clock}:undefined));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const origin='http://127.0.0.1:'+server.address().port;
 async function req(route,method='GET',body,uid=1,mode='full',mime=F.MIME,marker='session-'+uid){
  const res=await fetch(origin+'/api'+route,{method,headers:{'content-type':mime,'x-user':String(uid),'x-mode':mode,'X-Luqtech-Session':marker},...(body!==undefined?{body:JSON.stringify(body)}:{})});
  return {status:res.status,data:await res.json()};
 }
 async function close(){server.closeAllConnections();await new Promise(r=>server.close(r));await fs.rm(root,{recursive:true,force:true});}
 return {origin,req,close,documents,users,rows,items,storage,numberRows,sequenceRows,customValues,memberDepartments};
}
module.exports={fixture,design,field,sig};
