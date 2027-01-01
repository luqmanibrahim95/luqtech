'use strict';
const {isRetiredFormMenu}=require('./retired_workspace');
const access = require('../routes/workspace_access');
const roles = require('./company_roles');
const {isFlowchart}=require('./flowchart');
const {isDocument}=require('./document');
const isLeaf=m=>isFlowchart(m)||isDocument(m);
const MAX_FOLDERS=250, MAX_ITEMS=1000, MAX_BYTES=250*1024*1024;
function fail(message,status=409){throw roles.error(status,message);}
function policy(menu,map){
  const m=access.effectiveMenu(menu,map);
  if(!m)fail('Invalid inherited folder policy.');
  const ids=value=>JSON.parse(value||'[]').map(String).sort();
  return JSON.stringify([m.access_visibility,ids(m.access_targets),m.manage_mode,ids(m.manage_targets)]);
}
function chain(menu,map){
  const result=[], seen=new Set();
  for(let m=menu;m;){
    if(seen.has(String(m.id))||m.menu_type!=='folder'||Number(m.is_active)!==1)fail('Invalid folder ancestry.');
    seen.add(String(m.id));result.push(policy(m,map));
    if(m.parent_id==null)break;
    m=map.get(String(m.parent_id));if(!m)fail('Invalid folder ancestry.');
  }
  return result;
}
function assertCompatibleParents(sourceParent,destination,map){
  const from=chain(sourceParent,map),to=chain(destination,map);
  // Equal ancestry policy constraints ensure the copy cannot widen access.
  // The immediate effective parent policy must also match for inherited folders.
  if(sourceParent.menu_scope==='company' &&
     (from[0]!==to[0]||JSON.stringify([...new Set(from)].sort())!==JSON.stringify([...new Set(to)].sort())))
    fail('Destination has different access permissions. Choose a folder with the same parent access policy.');
}
function copyName(name,used,max=100,isFile=false){
  name=String(name);
  const key=value=>value.normalize('NFC').toLocaleLowerCase();
  if(name.length<=max&&!used.has(key(name)))return name;
  const ext=isFile?require('node:path').extname(name):'';
  const stem=name.slice(0,name.length-ext.length).replace(/(?: \(Copy(?: [0-9]+)?\))+$/i,'');
  for(let i=1;;i++){
    const suffix=i===1?' (Copy)':' (Copy '+i+')';
    const candidate=stem.slice(0,Math.max(0,max-ext.length-suffix.length))+suffix+ext;
    if(candidate.length>max)fail('File extension is too long to copy.');
    if(!used.has(key(candidate)))return candidate;
  }
}
async function sourceFileStat(storage,item){
  const path=require('node:path'),fs=require('node:fs/promises');
  if(typeof item.storage_path!=='string'||!item.storage_path||/[\\/]/.test(item.storage_path)||['.','..'].includes(item.storage_path))
    fail('Invalid stored file. Nothing was copied.');
  try{
    const stat=await fs.lstat(path.join(storage,item.storage_path));
    if(!stat.isFile())fail('Invalid stored file. Nothing was copied.');
    return stat;
  }catch(e){if(e.code==='ENOENT')fail('Source file is missing from storage. Nothing was copied.');throw e;}
}
function planCopy(actor,rows,sourceId,destinationId,includeFlowcharts=false,allowRoot=false){
  const map=new Map(rows.map(m=>[String(m.id),m]));
  const source=map.get(String(sourceId)),destination=map.get(String(destinationId));
  const allowed=m=>(m?.menu_type==='folder'||includeFlowcharts&&isLeaf(m))&&Number(m.is_active)===1&&access.treeContentManage(actor,m,map);
  if(!allowed(source)||destination?.menu_type!=='folder'||!allowed(destination)||source.menu_scope!==destination.menu_scope||
     (source.menu_scope==='company'?!roles.same(source.company_id,destination.company_id):!roles.same(source.user_id,destination.user_id)))
    fail('Manage permission required for both folders in the same workspace.',403);
  if(source.parent_id==null&&!allowRoot)fail('Copy is available for subfolders only.');
  // A copied root keeps its custom policy. Require a compatible destination
  // chain (as with subfolder copies) so the copy cannot broaden access.
  const parent=source.parent_id==null?source:map.get(String(source.parent_id));if(!parent)fail('Invalid source parent.');
  if(!isLeaf(source))chain(source,map);
  assertCompatibleParents(parent,destination,map);
  const children=new Map();
  for(const m of rows){const k=String(m.parent_id);if(!children.has(k))children.set(k,[]);children.get(k).push(m);}
  const queue=[source],seen=new Set();
  for(let i=0;i<queue.length;i++){
    const m=queue[i],id=String(m.id);
    if(seen.has(id)||id===String(destinationId))fail('Cannot copy a folder into itself or its descendants.');
    seen.add(id);
    if(isRetiredFormMenu(m))fail('Run the legacy module cleanup migration before copying this folder.',409);
    if(!allowed(m))fail('The source contains an inaccessible, inactive or non-folder menu. Nothing was copied.',403);
    if(source.menu_scope==='company'&&!roles.admin(actor)&&m.permission_mode!=='inherit')
      fail('Only administrators can copy folders with custom permission settings.',403);
    const descendants=children.get(id)||[];
    if(isLeaf(m)&&descendants.length)fail('Flowchart contains invalid child entries.');
    queue.push(...descendants);
    if(queue.length>MAX_FOLDERS)fail('Folder copy exceeds the 250-folder limit.',413);
  }
  const siblingNames=new Set((children.get(String(destinationId))||[]).map(m=>String(m.menu_name).normalize('NFC').toLocaleLowerCase()));
  return {source,destination,folders:queue,name:copyName(source.menu_name,siblingNames)};
}
module.exports={planCopy,assertCompatibleParents,copyName,sourceFileStat,MAX_FOLDERS,MAX_ITEMS,MAX_BYTES};
