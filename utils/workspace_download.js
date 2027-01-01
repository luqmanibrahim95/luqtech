'use strict';
// Read-only, location-bound ZIP planning and streaming. No temporary archives,
// DB writes, or external dependencies. ZIP STORE is efficient for PDF/Office/images.
const path=require('node:path');
const fs=require('node:fs');
const fsp=require('node:fs/promises');
const {Readable}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const access=require('../routes/workspace_access');
const {isFlowchart,readStoredDiagram}=require('./flowchart');
const {isDocument,readStoredDocument}=require('./document');
const {MAX_FOLDERS,MAX_ITEMS,MAX_BYTES}=require('./workspace_folder_copy');
const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const validId=id=>Number.isSafeInteger(id)&&id>0;
const itemColumns="id,menu_id,company_id,user_id,item_type,item_name,storage_path,updated_at,OCTET_LENGTH(CONVERT(COALESCE(note_content,'') USING utf8mb4)) AS note_bytes";
function validateSelection(origin,body){
  const entries=body?.entries;
  if(body?.self_folder===true&&(!Array.isArray(entries)||entries.length!==1||entries[0]?.type!=='folder'||entries[0]?.id!==origin))fail(400,'Invalid root folder selection.');
  if(!validId(origin)||!Array.isArray(entries)||!entries.length||entries.length>MAX_ITEMS||
     entries.some(e=>!e||!validId(e.id)||!['folder','file','note','flowchart','document'].includes(e.type)||typeof e.expected_name!=='string'||!e.expected_name.length||e.expected_name.length>180)||
     new Set(entries.map(e=>(['folder','flowchart','document'].includes(e.type)?'menu':'item')+':'+e.id)).size!==entries.length)
    fail(400,'Invalid download selection. Refresh and try again.');
  return entries;
}
function safeName(value){
  let name=String(value||'').normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g,'_').replace(/[. ]+$/g,'');
  if(!name||name==='.'||name==='..')name='_';
  if(/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(name))name='_'+name;
  return name;
}
function uniqueName(value,used,isFile){
  const name=safeName(value),key=n=>n.toLowerCase().normalize('NFC');
  let candidate=name;
  const ext=isFile?path.posix.extname(name):'';
  for(let i=2;used.has(key(candidate));i++)candidate=name.slice(0,name.length-ext.length)+' ('+i+')'+ext;
  used.add(key(candidate));return candidate;
}
function archiveName(entries,now=new Date()){
  if(entries.length===1)return safeName(entries[0].expected_name)+'.zip';
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(now).map(p=>[p.type,p.value]));
  return 'Luqtech_Download_'+parts.year+parts.month+parts.day+'_'+parts.hour+parts.minute+parts.second+'.zip';
}
async function safeStat(storage,item){
  const name=item.storage_path;
  if(typeof name!=='string'||!name||name!==safeName(name)||name==='.'||name==='..'||/[\\/]/.test(name))
    fail(409,'An accessible file has an invalid storage reference. Download cancelled.');
  const filePath=path.join(storage,name);
  let stat;
  try{stat=await fsp.lstat(filePath);}catch(e){if(e.code==='ENOENT')fail(409,'An accessible file is missing from storage. Download cancelled.');throw e;}
  if(!stat.isFile())fail(409,'An accessible file is not a regular stored file. Download cancelled.');
  return {filePath,stat};
}
function ownedItem(item,folder){
  return folder.menu_scope==='company'?same(item.company_id,folder.company_id)&&item.user_id==null:
    same(item.user_id,folder.user_id)&&item.company_id==null;
}
async function planDownload(db,user,origin,body,storage,signal){
  const entries=validateSelection(origin,body);
  const check=()=>signal?.throwIfAborted();
  check();
  const ctx=await access.context(db,user),rows=await access.menus(db,user);
  const map=new Map(rows.map(m=>[String(m.id),m]));
  const allowed=m=>Boolean(m?.menu_type==='folder'&&access.treeVisible(ctx,m,map));
  const source=map.get(String(origin));
  if(!allowed(source)||(body.self_folder===true&&source.parent_id!=null))fail(404,'Folder not found or access denied.');
  const children=new Map();
  for(const m of rows){const k=String(m.parent_id);if(!children.has(k))children.set(k,[]);children.get(k).push(m);}
  const paths=[],folders=new Map(),usedByParent=new Map(),seenItems=new Set(),itemSnapshots=[],chartEntries=[],chartSnapshots=[];
  const chartAllowed=m=>(isFlowchart(m)||isDocument(m))&&access.treeVisible(ctx,m,map);
  let bytes=0,itemCount=0;
  const names=parent=>{if(!usedByParent.has(parent))usedByParent.set(parent,new Set());return usedByParent.get(parent);};
  const add=(name,data)=>{if(Buffer.byteLength(name)>4096)fail(413,'Archive path is too long. Download a smaller subtree.');paths.push({name:Buffer.from(name,'utf8'),...data,dos:dosStamp(data.modified)});};
  function visit(m,parent){
    check();
    if(folders.has(String(m.id)))fail(409,'Invalid overlapping folder selection.');
    if(folders.size>=MAX_FOLDERS)fail(413,'Download exceeds the 250-folder limit.');
    const prefix=parent+uniqueName(m.menu_name,names(parent),false)+'/';
    folders.set(String(m.id),{folder:m,prefix});add(prefix,{directory:true,size:0,modified:m.updated_at||m.created_at});
    // Restrict to the same visible tree the user can browse. Never expose names
    // or contents of hidden, inactive or cross-owner descendants.
    for(const child of children.get(String(m.id))||[]){if(allowed(child))visit(child,prefix);else if(chartAllowed(child))chartEntries.push({menu:child,prefix});}
  }
  for(const e of entries.filter(e=>e.type==='folder')){
    const m=map.get(String(e.id));
    if(!allowed(m)||!(body.self_folder===true?same(m.id,origin)&&m.parent_id==null:same(m.parent_id,origin)))fail(404,'Selected folder not found or access denied.');
    if(m.menu_name!==e.expected_name)fail(409,'Selection changed. Refresh and try again.');
    visit(m,'');
  }
  async function addItem(item,folder,prefix){
    check();
    if(!ownedItem(item,folder)||!same(item.menu_id,folder.id)||!['file','note'].includes(item.item_type)||
       seenItems.has(String(item.id))||(item.item_type==='note'&&item.storage_path))
      fail(409,'Invalid accessible item. Download cancelled.');
    seenItems.add(String(item.id));
    itemSnapshots.push({id:item.id,menu_id:item.menu_id,item_type:item.item_type,item_name:item.item_name,storage_path:item.storage_path,updated_at:item.updated_at});
    if(++itemCount>MAX_ITEMS)fail(413,'Download exceeds the 1,000-item limit.');
    const isNote=item.item_type==='note';
    const name=prefix+uniqueName(isNote?(String(item.item_name).toLowerCase().endsWith('.txt')?item.item_name:item.item_name+'.txt'):item.item_name,names(prefix),true);
    let data;
    if(isNote){
      const size=Number(item.note_bytes);
      if(!Number.isSafeInteger(size)||size<0||size>400000)fail(409,'An accessible note has an invalid length. Download cancelled.');
      // Preflight metadata only; read one note at a time while streaming.
      data={size,modified:item.updated_at||item.created_at,readNote:async()=>{
        const [[latest]]=await db.query('SELECT id,menu_id,company_id,user_id,item_type,item_name,storage_path,updated_at,note_content FROM workspace_items WHERE id=? AND menu_id=?',[item.id,folder.id]);
        if(!latest||!ownedItem(latest,folder)||latest.item_type!=='note'||latest.storage_path||
           latest.item_name!==item.item_name||!equalNullable(latest.updated_at,item.updated_at))
          throw Error('Stored note changed');
        const buffer=Buffer.from(String(latest.note_content??''),'utf8');
        if(buffer.length!==size)throw Error('Stored note changed');
        return buffer;
      }};
    }
    else{const {filePath,stat}=await safeStat(storage,item);data={filePath,stat,size:stat.size,modified:stat.mtime};}
    bytes+=data.size;if(bytes>MAX_BYTES)fail(413,'Download exceeds the 250 MiB limit. Select fewer items.');
    add(name,data);
  }
  for(const e of entries.filter(e=>e.type==='flowchart'||e.type==='document')){
    const m=map.get(String(e.id));
    if(!chartAllowed(m)||(e.type==='document'?!isDocument(m):!isFlowchart(m))||!same(m.parent_id,origin))fail(404,'Selected flowchart not found or access denied.');
    if(m.menu_name!==e.expected_name)fail(409,'Selection changed. Refresh and try again.');
    chartEntries.push({menu:m,prefix:''});
  }
  const loose=entries.filter(e=>['file','note'].includes(e.type));
  if(loose.length){
    const [items]=await db.query('SELECT '+itemColumns+' FROM workspace_items WHERE menu_id=? AND id IN (?) ORDER BY id',[origin,loose.map(e=>e.id)]);
    const byId=new Map(items.map(i=>[String(i.id),i]));
    for(const e of loose){
      const item=byId.get(String(e.id));
      if(!item||item.item_type!==e.type)fail(404,'Selected item not found or access denied.');
      if(item.item_name!==e.expected_name)fail(409,'Selection changed. Refresh and try again.');
      await addItem(item,source,'');
    }
  }
  if(folders.size){
    const [items]=await db.query('SELECT '+itemColumns+' FROM workspace_items WHERE menu_id IN (?) ORDER BY id LIMIT 1001',[[...folders.keys()].map(Number)]);
    if(items.length+itemCount>MAX_ITEMS)fail(413,'Download exceeds the 1,000-item limit.');
    for(const item of items){
      const target=folders.get(String(item.menu_id));
      if(!target)fail(409,'Invalid accessible item. Download cancelled.');
      await addItem(item,target.folder,target.prefix);
    }
  }
  for(const {menu,prefix} of chartEntries){
    check();
    if(++itemCount>MAX_ITEMS)fail(413,'Download exceeds the 1,000-item limit.');
    const doc=isDocument(menu);
    const [[row]]=await db.query(doc?'SELECT document_json,revision,updated_at FROM workspace_documents WHERE menu_id=?':'SELECT diagram_json,revision,updated_at FROM workspace_flowcharts WHERE menu_id=?',[menu.id]);
    if(!row)fail(409,'Flowchart data missing. Download cancelled.');
    const buffer=Buffer.from(JSON.stringify(doc?readStoredDocument(row.document_json):readStoredDiagram(row.diagram_json)),'utf8');
    bytes+=buffer.length;if(bytes>MAX_BYTES)fail(413,'Download exceeds the 250 MiB limit.');
    chartSnapshots.push({id:menu.id,parent_id:menu.parent_id,menu_name:menu.menu_name,revision:Number(row.revision),...(doc?{document:true}:{})});
    add(prefix+uniqueName(menu.menu_name+(doc?'.document.json':'.flowchart.json'),names(prefix),true),{buffer,size:buffer.length,modified:row.updated_at});
  }
  check();return {entries:paths,filename:archiveName(entries),length:zipLength(paths),
    folders:[source,...[...folders.values()].map(f=>f.folder).filter(m=>!same(m.id,source.id))].map(m=>({id:m.id,parent_id:m.parent_id,menu_name:m.menu_name,menu_scope:m.menu_scope,company_id:m.company_id,user_id:m.user_id})),
    items:itemSnapshots,charts:chartSnapshots};
}
const equalNullable=(a,b)=>a==null?b==null:same(a,b);
async function verifyPlanAccess(db,user,plan,signal){
  signal?.throwIfAborted();
  const ctx=await access.context(db,user),rows=await access.menus(db,user);
  const map=new Map(rows.map(m=>[String(m.id),m]));
  for(const previous of plan.folders){
    const latest=map.get(String(previous.id));
    if(!latest||latest.menu_type!=='folder'||!access.treeVisible(ctx,latest,map)||
       ['parent_id','menu_name','menu_scope','company_id','user_id'].some(k=>!equalNullable(latest[k],previous[k])))
      fail(409,'Workspace access or contents changed. Refresh and try again.');
  }
  for(const previous of plan.charts||[]){
    signal?.throwIfAborted();
    const latest=map.get(String(previous.id));
    if((previous.document?!isDocument(latest):!isFlowchart(latest))||!access.treeVisible(ctx,latest,map)||!equalNullable(latest.parent_id,previous.parent_id)||latest.menu_name!==previous.menu_name)
      fail(409,'Flowchart access or location changed. Refresh and try again.');
    const [[row]]=await db.query(previous.document?'SELECT revision FROM workspace_documents WHERE menu_id=?':'SELECT revision FROM workspace_flowcharts WHERE menu_id=?',[previous.id]);
    if(!row||Number(row.revision)!==previous.revision)fail(409,'Flowchart changed. Refresh and try again.');
  }
  if(plan.items.length){
    const [items]=await db.query('SELECT id,menu_id,company_id,user_id,item_type,item_name,storage_path,updated_at FROM workspace_items WHERE id IN (?)',[plan.items.map(i=>i.id)]);
    const byId=new Map(items.map(i=>[String(i.id),i]));
    for(const previous of plan.items){
      const latest=byId.get(String(previous.id)),folder=map.get(String(previous.menu_id));
      if(!latest||!folder||!ownedItem(latest,folder)||
         ['menu_id','item_type','item_name','storage_path','updated_at'].some(k=>!equalNullable(latest[k],previous[k])))
        fail(409,'Workspace access or contents changed. Refresh and try again.');
    }
  }
  signal?.throwIfAborted();
}
// ZIP32, UTF-8 paths, stored entries, CRC-32 and signed data descriptors.
// The explicit limits above avoid ZIP64 and bound metadata and browser memory.
const crcTable=Uint32Array.from({length:256},(_,i)=>{for(let n=0;n<8;n++)i=(i&1)?(0xedb88320^(i>>>1)):(i>>>1);return i>>>0;});
function crcUpdate(crc,buffer){for(const byte of buffer)crc=crcTable[(crc^byte)&255]^(crc>>>8);return crc>>>0;}
const flags=e=>0x800|(e.directory?0:8);
function dosStamp(value){
  let d=value?new Date(value):new Date();
  if(!Number.isFinite(d.getTime()))d=new Date();
  const year=Math.max(1980,Math.min(2107,d.getUTCFullYear()));
  return {date:((year-1980)<<9)|((d.getUTCMonth()+1)<<5)|d.getUTCDate(),time:(d.getUTCHours()<<11)|(d.getUTCMinutes()<<5)|(d.getUTCSeconds()>>1)};
}
function local(e){
  const b=Buffer.alloc(30);b.writeUInt32LE(0x04034b50);b.writeUInt16LE(20,4);b.writeUInt16LE(flags(e),6);b.writeUInt16LE(e.dos?.time||0,10);b.writeUInt16LE(e.dos?.date||0x21,12);b.writeUInt16LE(e.name.length,26);return b;
}
function central(e,crc,offset){
  const b=Buffer.alloc(46);b.writeUInt32LE(0x02014b50);b.writeUInt16LE(20,4);b.writeUInt16LE(20,6);b.writeUInt16LE(flags(e),8);b.writeUInt16LE(e.dos?.time||0,12);b.writeUInt16LE(e.dos?.date||0x21,14);
  b.writeUInt32LE(crc,16);b.writeUInt32LE(e.size,20);b.writeUInt32LE(e.size,24);b.writeUInt16LE(e.name.length,28);b.writeUInt32LE(e.directory?0x10:0,38);b.writeUInt32LE(offset,42);return b;
}
function descriptor(crc,size){const b=Buffer.alloc(16);b.writeUInt32LE(0x08074b50);b.writeUInt32LE(crc,4);b.writeUInt32LE(size,8);b.writeUInt32LE(size,12);return b;}
function zipLength(entries){return 22+entries.reduce((n,e)=>n+30+46+2*e.name.length+e.size+(e.directory?0:16),0);}
const sameStat=(a,b)=>a.isFile()&&a.size===b.size&&a.dev===b.dev&&a.ino===b.ino&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
async function* zipChunks(entries,signal){
  let offset=0;const directory=[];
  for(const e of entries){
    signal?.throwIfAborted();
    const start=offset;yield local(e);yield e.name;offset+=30+e.name.length;
    let crc=0xffffffff,count=0;
    if(!e.directory){
      if(e.buffer||e.readNote){const buffer=e.buffer||await e.readNote();crc=crcUpdate(crc,buffer);count=buffer.length;yield buffer;}
      else{
        // Open read-only; reject symlinks/replacements and any concurrent size/content change.
        const file=await fsp.open(e.filePath,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
        try{
          if(!sameStat(await file.stat(),e.stat))throw Error('Stored file changed');
          if(e.size){
            const stream=file.createReadStream({autoClose:false,start:0,end:e.size-1,highWaterMark:64*1024,signal});
            for await(const chunk of stream){signal?.throwIfAborted();crc=crcUpdate(crc,chunk);count+=chunk.length;yield chunk;}
          }
          if(!sameStat(await file.stat(),e.stat))throw Error('Stored file changed');
        }finally{await file.close();}
      }
      if(count!==e.size)throw Error('Stored file length changed');
      crc=(crc^0xffffffff)>>>0;yield descriptor(crc,count);offset+=count+16;
    }else crc=0;
    directory.push([central(e,crc,start),e.name]);
  }
  const centralOffset=offset;
  for(const chunks of directory)for(const chunk of chunks){signal?.throwIfAborted();offset+=chunk.length;yield chunk;}
  const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);
  end.writeUInt32LE(offset-centralOffset,12);end.writeUInt32LE(centralOffset,16);yield end;
}
async function streamDownload(plan,res,signal){await pipeline(Readable.from(zipChunks(plan.entries,signal)),res,{signal});}
module.exports={validateSelection,safeName,archiveName,planDownload,verifyPlanAccess,zipChunks,zipLength,streamDownload};
