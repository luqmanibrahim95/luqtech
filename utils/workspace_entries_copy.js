'use strict';
const path=require('node:path');
const fs=require('node:fs/promises');
const {randomUUID}=require('node:crypto');
const {COPYFILE_EXCL}=require('node:fs').constants;
const roles=require('./company_roles');
const access=require('../routes/workspace_access');
const {lockCompany}=require('./billing_admins');
const {planCopy,assertCompatibleParents,copyName,sourceFileStat,MAX_FOLDERS,MAX_ITEMS,MAX_BYTES}=require('./workspace_folder_copy');
const fail=(status,message)=>{throw roles.error(status,message);};
const validId=id=>Number.isSafeInteger(id)&&id>0;
const key=name=>String(name).normalize('NFC').toLocaleLowerCase();
const same=roles.same;
const {isFlowchart,readStoredDiagram,MARKER}=require('./flowchart');
const {isDocument,readStoredDocument,MARKER:DOCUMENT_MARKER}=require('./document');
const isLeaf=m=>isFlowchart(m)||isDocument(m);
function validateRequest(target,body){
  const {source_folder_id:origin,entries}=body||{};
  if(body?.self_folder===true&&(!Array.isArray(entries)||entries.length!==1||entries[0]?.type!=='folder'||entries[0]?.id!==origin))fail(400,'Invalid root folder selection.');
  if(!validId(target)||!validId(origin)||!Array.isArray(entries)||!entries.length||entries.length>MAX_ITEMS||
     entries.some(e=>!e||!validId(e.id)||!['folder','file','note','flowchart','document'].includes(e.type)||typeof e.expected_name!=='string'||!e.expected_name.length||e.expected_name.length>180)||
     new Set(entries.map(e=>(['folder','flowchart','document'].includes(e.type)?'menu':'item')+':'+e.id)).size!==entries.length)
    fail(400,'Invalid copy selection.');
  return {origin,entries};
}
async function copyEntries(pool,user,target,body,storage){
  const {origin,entries}=validateRequest(target,body);
  const [[initial]]=await pool.query('SELECT * FROM sidebar_menus WHERE id=?',[origin]);
  if(!initial||initial.menu_type!=='folder')fail(404,'Source folder not found.');
  const company=initial.menu_scope==='company';
  if(company?!same(initial.company_id,user.company_id):initial.menu_scope!=='personal'||!same(initial.user_id,user.id))
    fail(403,'Workspace permission required.');
  const c=await pool.getConnection();
  const newFiles=[];
  let commitStarted=false;
  try{
    await c.beginTransaction();
    if(company)await lockCompany(c,user.company_id);
    const [[actor]]=await c.query('SELECT id,company_id,is_admin,status,email_verified FROM users WHERE id=? FOR UPDATE',[user.id]);
    if(!roles.eligible(actor)||(company&&!same(actor.company_id,user.company_id)))fail(403,'Current account access required.');
    const owner=company?actor.company_id:actor.id,scope=initial.menu_scope;
    const [rows]=await c.query(`SELECT * FROM sidebar_menus WHERE menu_scope=? AND ${company?'company_id':'user_id'}=? ORDER BY id FOR UPDATE`,[scope,owner]);
    const map=new Map(rows.map(m=>[String(m.id),m])),source=map.get(String(origin)),dest=map.get(String(target));
    const ctx=await access.context(c,actor);
    const manageable=m=>m?.menu_type==='folder'&&Number(m.is_active)===1&&access.treeContentManage(ctx,m,map);
    if(!source||source.menu_type!=='folder'||(body.self_folder===true&&source.parent_id!=null)||!access.treeVisible(ctx,source,map)||!manageable(dest))
      fail(403,'Manage permission required for the selected destination.');
    const plans=[],loose=[],allIds=new Set();
    const folderNames=new Set(rows.filter(m=>same(m.parent_id,target)).map(m=>key(m.menu_name)));
    for(const entry of entries){
      if(entry.type==='folder'||entry.type==='flowchart'||entry.type==='document'){
        const root=map.get(String(entry.id));
        if(!root||(entry.type==='document'?!isDocument(root):entry.type==='flowchart'?!isFlowchart(root):root.menu_type!=='folder')||!(body.self_folder===true?same(root.id,origin)&&root.parent_id==null:same(root.parent_id,origin))||root.menu_name!==entry.expected_name)
          fail(409,'Source folder changed. Refresh before retrying.');
        const plan=planCopy(ctx,rows,entry.id,target,true,body.self_folder===true);
        plan.name=copyName(root.menu_name,folderNames);folderNames.add(key(plan.name));
        for(const folder of plan.folders){
          if(allIds.has(String(folder.id)))fail(409,'Overlapping folder selection.');
          allIds.add(String(folder.id));
        }
        plans.push(plan);
      }else{
        if(!manageable(source))fail(403,'Manage permission required for source files and notes.');
        assertCompatibleParents(source,dest,map);
        const [[item]]=await c.query('SELECT * FROM workspace_items WHERE id=? AND menu_id=? FOR UPDATE',[entry.id,origin]);
        if(!item||item.item_type!==entry.type||item.item_name!==entry.expected_name)fail(409,'Source item changed. Refresh before retrying.');
        loose.push(item);
      }
    }
    if(allIds.size>MAX_FOLDERS)fail(413,'Copy exceeds the 250-folder limit.');
    let nested=[];
    if(allIds.size){
      const ids=[...allIds].map(Number);
      const [children]=await c.query('SELECT id FROM sidebar_menus WHERE parent_id IN (?) FOR UPDATE',[ids]);
      if(children.some(m=>!allIds.has(String(m.id))))fail(409,'Invalid mixed ownership folder tree.');
      [nested]=await c.query('SELECT * FROM workspace_items WHERE menu_id IN (?) ORDER BY id FOR UPDATE',[ids]);
    }
    const items=[...loose,...nested];
    const charts=plans.flatMap(plan=>plan.folders.filter(isFlowchart));
    if(nested.some(item=>isLeaf(map.get(String(item.menu_id)))))fail(409,'Flowchart contains invalid files or notes.');
    const diagrams=new Map(),documents=new Map();
    const docs=plans.flatMap(plan=>plan.folders.filter(isDocument));
    for(const doc of docs){
      const [[row]]=await c.query('SELECT document_json FROM workspace_documents WHERE menu_id=? FOR UPDATE',[doc.id]);
      if(!row)fail(409,'Document data not found. Nothing was copied.');
      documents.set(String(doc.id),JSON.stringify(readStoredDocument(row.document_json)));
    }
    for(const chart of charts){
      const [[row]]=await c.query('SELECT diagram_json FROM workspace_flowcharts WHERE menu_id=? FOR UPDATE',[chart.id]);
      if(!row)fail(409,'Flowchart data not found. Nothing was copied.');
      diagrams.set(String(chart.id),JSON.stringify(readStoredDiagram(row.diagram_json)));
    }
    if(items.length+charts.length+docs.length>MAX_ITEMS)fail(413,'Copy exceeds the 1000-item limit.');
    let bytes=[...diagrams.values(),...documents.values()].reduce((sum,json)=>sum+Buffer.byteLength(json),0);
    if(bytes>MAX_BYTES)fail(413,'Copy exceeds the 250 MB limit.');
    for(const item of items){
      if(item.document_number_id!=null)fail(409,'Officially numbered items cannot be duplicated. Create a new record from the template.');
      if((company?!same(item.company_id,owner)||item.user_id!=null:!same(item.user_id,owner)||item.company_id!=null)||
         !['file','note'].includes(item.item_type)||(item.item_type==='note'&&item.storage_path))
        fail(409,'Invalid item ownership or type. Nothing was copied.');
      if(item.item_type==='file'){
        const stat=await sourceFileStat(storage,item);
        bytes+=stat.size;if(bytes>MAX_BYTES)fail(413,'Copy exceeds the 250 MB limit.');
      }
    }
    const [existing]=await c.query('SELECT item_name FROM workspace_items WHERE menu_id=? FOR UPDATE',[target]);
    const itemNames=new Set(existing.map(m=>key(m.item_name)));
    const idMap=new Map(),created=[];
    let order=rows.reduce((max,m)=>Math.max(max,Number(m.sort_order)||0),0);
    for(const plan of plans){
      for(const folder of plan.folders){
        const root=same(folder.id,plan.source.id),parent=root?target:idMap.get(String(folder.parent_id));
        const [result]=await c.query(`INSERT INTO sidebar_menus
          (company_id,user_id,parent_id,menu_scope,menu_name,menu_icon,menu_type,target_url,sort_order,access_visibility,access_targets,manage_mode,manage_targets,permission_mode)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [company?owner:null,company?null:owner,parent,scope,root?plan.name:folder.menu_name,isDocument(folder)?'file-text':isFlowchart(folder)?'flowchart':folder.menu_icon||'folder',isLeaf(folder)?'module':'folder',isDocument(folder)?DOCUMENT_MARKER:isFlowchart(folder)?MARKER:null,++order,folder.access_visibility,folder.access_targets,folder.manage_mode,folder.manage_targets,folder.permission_mode||'custom']);
        idMap.set(String(folder.id),result.insertId);
        if(isDocument(folder))await c.query('INSERT INTO workspace_documents (menu_id,document_json,revision) VALUES (?,?,0)',[result.insertId,documents.get(String(folder.id))]);
        if(isFlowchart(folder))await c.query('INSERT INTO workspace_flowcharts (menu_id,diagram_json,revision) VALUES (?,?,0)',[result.insertId,diagrams.get(String(folder.id))]);
        if(root)created.push(plan.name);
      }
    }
    if(company)for(const plan of plans)await access.validateManagers(c,actor,{...plan.source,id:idMap.get(String(plan.source.id)),parent_id:target});
    for(const item of items){
      const direct=loose.includes(item);
      const name=direct?copyName(item.item_name,itemNames,item.item_type==='note'?150:180,item.item_type==='file'):item.item_name;
      if(direct){itemNames.add(key(name));created.push(name);}
      const ownerValues=[direct?target:idMap.get(String(item.menu_id)),company?owner:null,company?null:owner];
      if(item.item_type==='note'){
        await c.query("INSERT INTO workspace_items (menu_id,company_id,user_id,item_type,item_name,note_content) VALUES (?,?,?,'note',?,?)",[...ownerValues,name,item.note_content]);
      }else{
        const file=randomUUID()+path.extname(item.storage_path).slice(0,12),output=path.join(storage,file);
        await fs.copyFile(path.join(storage,item.storage_path),output,COPYFILE_EXCL);
        newFiles.push(output);
        await c.query("INSERT INTO workspace_items (menu_id,company_id,user_id,item_type,item_name,file_name,mime_type,file_size,storage_path) VALUES (?,?,?,'file',?,?,?,?,?)",
          [...ownerValues,name,direct?name:item.file_name,item.mime_type,item.file_size,file]);
      }
    }
    if(company)await roles.audit(c,actor.company_id,actor.id,null,'workspace_entries_copied',{origin_id:origin,parent_id:target,folders:allIds.size-charts.length-docs.length,items:items.length,...(charts.length?{flowcharts:charts.length}:{}),...(docs.length?{documents:docs.length}:{})});
    commitStarted=true;await c.commit();
    return {success:true,folders:allIds.size-charts.length-docs.length,items:items.length,...(charts.length?{flowcharts:charts.length}:{}),...(docs.length?{documents:docs.length}:{}),names:created};
  }catch(e){
    let rolledBack=false;try{await c.rollback();rolledBack=true;}catch{}
    if(rolledBack&&!commitStarted)await Promise.allSettled(newFiles.map(file=>fs.unlink(file)));
    if(!commitStarted&&e.code==='ENOENT')fail(409,'Source file is missing from storage. Nothing was copied.');
    throw e;
  }finally{c.release();}
}
module.exports={copyEntries,validateRequest};
