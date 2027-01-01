'use strict';
const {isRetiredFormMenu}=require('./retired_workspace');
const access=require('../routes/workspace_access');
const roles=require('./company_roles');
const {lockCompany}=require('./billing_admins');
const path=require('node:path');
const {createHash}=require('node:crypto');
const fs=require('node:fs/promises');
const fail=(status,message)=>{throw roles.error(status,message);};
const validId=id=>Number.isSafeInteger(id)&&id>0;
const same=roles.same;
const {isFlowchart}=require('./flowchart');
const {isDocument}=require('./document');
const isLeaf=m=>isFlowchart(m)||isDocument(m);
const ownerMatches=(row,folder)=>folder.menu_scope==='company'
  ?same(row.company_id,folder.company_id)&&row.user_id==null
  :same(row.user_id,folder.user_id)&&row.company_id==null;
const canManage=(actor,row,map)=>(row?.menu_type==='folder'||isLeaf(row))&&Number(row.is_active)===1&&access.treeContentManage(actor,row,map);

function planDeleteTree(actor,rows,originId,id,expectedName,selfFolder=false){
  const map=new Map(rows.map(m=>[String(m.id),m]));
  const origin=map.get(String(originId)),root=map.get(String(id));
  if(!root||!(selfFolder?same(root.id,originId)&&root.parent_id==null:same(root.parent_id,originId))||root.menu_name!==expectedName)
    fail(409,'Folder changed or is no longer in this location. Refresh before retrying.');
  if(!origin||!access.treeVisible(actor,origin,map)||!canManage(actor,root,map))fail(403,'Manage permission required for this folder.');
  const children=new Map();
  for(const row of rows){
    const key=String(row.parent_id);
    if(!children.has(key))children.set(key,[]);
    children.get(key).push(row);
  }
  const tree=[root],seen=new Set();
  for(let i=0;i<tree.length;i++){
    const row=tree[i],key=String(row.id);
    if(isRetiredFormMenu(row))fail(409,'Run the legacy module cleanup migration before deleting this folder.');
    if(seen.has(key)||(!selfFolder&&same(row.id,originId))||!canManage(actor,row,map)||
       row.menu_scope!==origin.menu_scope||!ownerMatches(row,origin))
      fail(403,'Folder contains an inaccessible, inactive or non-folder entry. Nothing in this folder was deleted.');
    seen.add(key);
    const descendants=children.get(key)||[];
    if(isLeaf(row)&&descendants.length)fail(409,'Flowchart contains invalid child entries.');
    tree.push(...descendants);
    if(tree.length>250)fail(413,'Folder exceeds the 250-folder deletion limit. Delete smaller sections first.');
  }
  return tree;
}

function validateItem(row,folder){
  if(!ownerMatches(row,folder)||!['file','note'].includes(row.item_type))fail(409,'Invalid item ownership or type. Nothing was deleted.');
  if(row.item_type==='file'&&(typeof row.storage_path!=='string'||!row.storage_path||
     path.basename(row.storage_path)!==row.storage_path||/[\\/]/.test(row.storage_path)||['.','..'].includes(row.storage_path)))
    fail(409,'Invalid stored file reference. Nothing was deleted.');
  if(row.item_type==='note'&&row.storage_path)fail(409,'Invalid note storage reference. Nothing was deleted.');
}

async function withOrigin(pool,user,originId,operation){
  if(!validId(originId))fail(400,'Invalid folder ID.');
  const [[initial]]=await pool.query('SELECT * FROM sidebar_menus WHERE id=?',[originId]);
  if(!initial||initial.menu_type!=='folder')fail(404,'Folder not found.');
  const company=initial.menu_scope==='company';
  if(company?!same(initial.company_id,user.company_id):initial.menu_scope!=='personal'||!same(initial.user_id,user.id))
    fail(403,'Workspace permission required.');
  const c=await pool.getConnection();
  try{
    await c.beginTransaction();
    if(company)await lockCompany(c,user.company_id);
    const [[actor]]=await c.query('SELECT id,company_id,is_admin,status,email_verified FROM users WHERE id=? FOR UPDATE',[user.id]);
    if(!roles.eligible(actor)||(company&&!same(actor.company_id,user.company_id)))fail(403,'Current account access required.');
    const owner=company?actor.company_id:actor.id;
    const [rows]=await c.query(`SELECT * FROM sidebar_menus WHERE menu_scope=? AND ${company?'company_id':'user_id'}=? ORDER BY id FOR UPDATE`,[initial.menu_scope,owner]);
    const map=new Map(rows.map(m=>[String(m.id),m])),origin=map.get(String(originId));
    const ctx=await access.context(c,actor);
    if(!origin||origin.menu_type!=='folder'||!access.treeVisible(ctx,origin,map))fail(403,'Workspace permission required.');
    const result=await operation(c,ctx,rows,map,origin);
    await c.commit();
    return result;
  }catch(e){await c.rollback().catch(()=>{});throw e;}
  finally{c.release();}
}

async function getItem(c,ctx,map,origin,id,expectedName,type){
  if(!canManage(ctx,origin,map))fail(403,'Manage permission required for this folder.');
  const [[item]]=await c.query('SELECT * FROM workspace_items WHERE id=? AND menu_id=? FOR UPDATE',[id,origin.id]);
  if(!item||item.item_name!==expectedName||(type&&item.item_type!==type))
    fail(409,'Item changed or is no longer in this location. Refresh before retrying.');
  validateItem(item,origin);
  return item;
}

async function deleteEntry(pool,user,originId,body,storageDir){
  const {id,type,expected_name,confirm_delete}=body||{};
  const selfFolder=body?.self_folder===true;
  if(selfFolder&&(type!=='folder'||id!==originId))fail(400,'Invalid root folder selection.');
  if(!validId(id)||!['folder','file','note','flowchart','document'].includes(type)||typeof expected_name!=='string'||confirm_delete!==true)
    fail(400,'Invalid selection or deletion confirmation.');
  const result=await withOrigin(pool,user,originId,async(c,ctx,rows,map,origin)=>{
    let folders=[],items=[];
    if(type==='folder'||type==='flowchart'||type==='document'){
      const root=map.get(String(id));
      if(type==='document'?!isDocument(root):type==='flowchart'?!isFlowchart(root):root?.menu_type!=='folder')fail(409,'Entry type changed.');
      folders=planDeleteTree(ctx,rows,originId,id,expected_name,selfFolder);
      const ids=folders.map(m=>m.id);
      const selected=new Set(ids.map(String));
      // Query every child, including corrupt mixed-ownership or otherwise hidden rows.
      const [children]=await c.query('SELECT id FROM sidebar_menus WHERE parent_id IN (?) FOR UPDATE',[ids]);
      if(children.some(m=>!selected.has(String(m.id))))fail(409,'Folder contains an invalid ownership boundary. Nothing was deleted.');
      [items]=await c.query('SELECT * FROM workspace_items WHERE menu_id IN (?) ORDER BY id FOR UPDATE',[ids]);
      if(items.length>1000)fail(413,'Folder exceeds the 1000-file/note deletion limit. Delete smaller sections first.');
      for(const item of items){if(isLeaf(map.get(String(item.menu_id))))fail(409,'Flowchart contains invalid files or notes.');validateItem(item,origin);}
    }else items=[await getItem(c,ctx,map,origin,id,expected_name,type)];
    if(items.length){
      const [deleted]=await c.query('DELETE FROM workspace_items WHERE id IN (?)',[items.map(m=>m.id)]);
      if(deleted.affectedRows!==items.length)fail(409,'Items changed. Nothing was deleted.');
    }
    // Leaf-first and recheck emptiness at each write. No database cascade is relied upon.
    const charts=folders.filter(isFlowchart).length,documents=folders.filter(isDocument).length;
    for(const folder of [...folders].reverse()){
      if(isDocument(folder))await c.query('DELETE FROM workspace_documents WHERE menu_id=?',[folder.id]);
      if(isFlowchart(folder))await c.query('DELETE FROM workspace_flowcharts WHERE menu_id=?',[folder.id]);
      const [deleted]=await c.query(`DELETE sm FROM sidebar_menus AS sm
        LEFT JOIN sidebar_menus AS child ON child.parent_id=sm.id
        LEFT JOIN workspace_items AS wi ON wi.menu_id=sm.id
        WHERE sm.id=? AND sm.menu_scope=? AND sm.${origin.menu_scope==='company'?'company_id':'user_id'}=?
        AND child.id IS NULL AND wi.id IS NULL`,[folder.id,origin.menu_scope,origin.menu_scope==='company'?origin.company_id:origin.user_id]);
      if(deleted.affectedRows!==1)fail(409,'Folder contents changed. Nothing in this selection was deleted.');
    }
    if(origin.menu_scope==='company')await roles.audit(c,ctx.company_id,ctx.id,null,'workspace_entry_deleted',{
      type,id,origin_id:originId,name:expected_name,folders:folders.length-charts-documents,items:items.length,...(charts?{flowcharts:charts}:{}),...(documents?{documents}:{})
    });
    return {folders:folders.length-charts-documents,items:items.length,...(charts?{flowcharts:charts}:{}),...(documents?{documents}:{}),paths:[...new Set(items.filter(m=>m.item_type==='file').map(m=>m.storage_path))]};
  });
  // Only unlink after a confirmed commit. Never unlink a path referenced by another item.
  let cleanupWarnings=0;
  for(const file of result.paths){
    try{
      const [references]=await pool.query('SELECT id FROM workspace_items WHERE storage_path=? LIMIT 1',[file]);
      if(references.length)continue;
      await fs.unlink(path.join(storageDir,file));
    }catch(e){if(e.code!=='ENOENT'){cleanupWarnings++;console.error('Workspace storage cleanup failed:',e.code||e.name);}}
  }
  return {success:true,folders:result.folders,items:result.items,...(result.flowcharts?{flowcharts:result.flowcharts}:{}),...(result.documents?{documents:result.documents}:{}),cleanup_warnings:cleanupWarnings};
}

async function renameEntry(pool,user,originId,id,body){
  const {item_name,expected_name}=body||{};
  const name=typeof item_name==='string'?item_name.trim():'';
  if(!validId(id)||!name||name.length>180||/[\\/\x00-\x1f\x7f]/.test(name)||['.','..'].includes(name)||typeof expected_name!=='string')
    fail(400,'Invalid item name.');
  return withOrigin(pool,user,originId,async(c,ctx,_rows,map,origin)=>{
    const item=await getItem(c,ctx,map,origin,id,expected_name);
    if(item.document_number_id!=null&&name!==item.item_name)fail(409,'Official document number is locked. Create a new record from the template instead.');
    if(item.item_type==='note'&&name.length>150)fail(400,'Note name must not exceed 150 characters.');
    if(item.item_type==='file'&&path.extname(name).toLowerCase()!==path.extname(item.item_name).toLowerCase())
      fail(400,'Keep the original file extension.');
    if(item.item_type==='file')
      await c.query('UPDATE workspace_items SET item_name=?,file_name=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND menu_id=?',[name,name,id,originId]);
    else await c.query('UPDATE workspace_items SET item_name=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND menu_id=?',[name,id,originId]);
    if(origin.menu_scope==='company')await roles.audit(c,ctx.company_id,ctx.id,null,'workspace_entry_renamed',{id,origin_id:originId,previous:item.item_name,next:name});
    return {success:true};
  });
}
// A content-based revision detects stale edits even within the same DB timestamp.
function noteRevision(note){
  return createHash('sha256').update(JSON.stringify([note.item_name,note.note_content??''])).digest('hex');
}

async function updateNote(pool,user,originId,id,body){
  const {item_name,note_content,expected_revision}=body||{};
  const name=typeof item_name==='string'?item_name.trim():'';
  if(!validId(id)||!name||name.length>150||typeof note_content!=='string'||!note_content.trim()||
     note_content.length>100000||typeof expected_revision!=='string'||!/^[a-f0-9]{64}$/.test(expected_revision))
    fail(400,'Enter a note name and content within the allowed limits.');
  return withOrigin(pool,user,originId,async(c,ctx,_rows,map,origin)=>{
    if(!canManage(ctx,origin,map))fail(403,'Manage permission required for this folder.');
    const [[item]]=await c.query('SELECT * FROM workspace_items WHERE id=? AND menu_id=? FOR UPDATE',[id,origin.id]);
    if(!item||item.item_type!=='note')fail(409,'Note no longer exists in this folder. Reopen the note.');
    validateItem(item,origin);
    if(noteRevision(item)!==expected_revision)
      fail(409,'This note has changed since it was opened. Copy your draft before closing, then reopen the latest note.');
    if(item.item_name===name&&item.note_content===note_content)return {success:true};
    await c.query("UPDATE workspace_items SET item_name=?,note_content=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND menu_id=? AND item_type='note'",
      [name,note_content,id,origin.id]);
    return {success:true};
  });
}
module.exports={planDeleteTree,deleteEntry,renameEntry,noteRevision,updateNote};
