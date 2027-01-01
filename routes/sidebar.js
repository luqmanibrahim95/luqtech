
const express = require('express');
const router = express.Router();
const pool = require('../db/db');
const access = require('./workspace_access');
const {MARKER,isFlowchart}=require('../utils/flowchart');
const {MARKER:DOCUMENT_MARKER,isDocument,blankDocument}=require('../utils/document');
const isNativeLeaf=m=>isFlowchart(m)||isDocument(m);
const {isRetiredFormMenu,isRetiredTarget}=require('../utils/retired_workspace');
const roles = require('../utils/company_roles');
const {lockCompany}=require('../utils/billing_admins');
async function lockCompanyActor(c,user){
  await lockCompany(c,user.company_id);
  const [[actor]]=await c.query("SELECT id,company_id,is_admin,status,email_verified FROM users WHERE id=? AND company_id=? FOR UPDATE",[user.id,user.company_id]);
  if(!roles.eligible(actor))throw roles.error(403,'Current company membership required.');
  return actor;
}
async function lockCurrentAdmin(c,user){
  const actor=await lockCompanyActor(c,user);
  if(!roles.admin(actor))throw roles.error(403,'Current administrator permission required.');
}

// =====================================
// Helper: Dapatkan pengguna daripada DB
// =====================================
async function getCurrentUser(req) {

    if (!req.user || !req.user.id) {
        return null;
    }

    const [rows] = await pool.query(
        `SELECT id, company_id, is_admin, status
         FROM users
         WHERE id = ?`,
        [req.user.id]
    );

    if (!rows.length || rows[0].status !== 'active') {
        return null;
    }

    return rows[0];
}

// =====================================
// Helper: Semak Admin
// =====================================
function isAdmin(user) {
    return user &&
        (user.is_admin === 1 || user.is_admin === '1');
}

// =====================================
// GET: Ambil Company + Personal Menu
// =====================================
router.get('/', async (req, res) => {

    try {

        const user = await getCurrentUser(req);

        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'Sila login dahulu.'
            });
        }

        const all = await access.menus(pool,user);
        const ctx = await access.context(pool,user);
        const map = new Map(all.map(m=>[String(m.id),m]));
        res.json({success:true,menus:all.filter(m=>access.treeVisible(ctx,m,map)).map(m=>({...m,can_manage:access.treeManage(user,m,map),can_manage_content:access.treeContentManage(ctx,m,map)}))});

    } catch (err) {

        console.error('Sidebar GET Error:', err);

        res.status(500).json({
            success: false,
            message: 'Gagal mengambil menu.'
        });

    }

});

router.get('/manage', async(req,res)=>{try{const u=await getCurrentUser(req);if(!u)return res.sendStatus(401);const all=await access.menus(pool,u);let members=[],departments=[];if(isAdmin(u)&&u.company_id){[members]=await pool.query('SELECT id,first_name,last_name,is_admin FROM users WHERE company_id=? AND status=\'active\' AND email_verified=1',[u.company_id]);[departments]=await pool.query('SELECT * FROM departments WHERE company_id=?',[u.company_id]);}const map=new Map(all.map(x=>[String(x.id),x]));res.json({menus:all.filter(m=>access.treeManage(u,m,map)),members,departments});}catch(e){res.status(500).json({message:'Unable to load workspace settings'});}});

// Effective access report for a single company folder; not a new permission store.
router.get('/permissions/:id', async(req,res)=>{
  try{
    const u=await getCurrentUser(req);
    if(!u)return res.sendStatus(401);
    const all=await access.menus(pool,u),map=new Map(all.map(m=>[String(m.id),m]));
    const folder=map.get(String(req.params.id));
    if(!folder||folder.menu_scope!=='company'||!access.treeManage(u,folder,map))
      return res.status(403).json({message:'Folder settings access required.'});
    const [members]=await pool.query("SELECT id,company_id,first_name,last_name,is_admin FROM users WHERE company_id=? AND status='active' AND email_verified=1 ORDER BY first_name,last_name",[u.company_id]);
    const [departments]=await pool.query('SELECT user_id,department_id FROM org_chart WHERE company_id=?',[u.company_id]);
    const byUser=new Map();
    for(const d of departments){const k=String(d.user_id);if(!byUser.has(k))byUser.set(k,[]);byUser.get(k).push(String(d.department_id));}
    const effective=access.effectiveMenu(folder,map);
    res.json({success:true,folder_id:folder.id,permission_mode:folder.permission_mode||'custom',visibility:effective?.access_visibility,
      members:members.map(m=>{const ctx={...m,departments:byUser.get(String(m.id))||[]};
        return {id:m.id,name:[m.first_name,m.last_name].filter(Boolean).join(' '),is_admin:isAdmin(m),
          level:access.treeContentManage(ctx,folder,map)?'manage':access.treeVisible(ctx,folder,map)?'view':'none',
          can_configure:access.treeManage(m,folder,map)};
      })});
  }catch(e){console.error('Folder permission report:',e);res.status(500).json({message:'Unable to load folder permissions.'});}
});

// =====================================
// POST: Tambah Menu
// =====================================
router.post('/add', async (req, res) => {

    try {

        const user = await getCurrentUser(req);

        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'Sila login dahulu.'
            });
        }

        const {
            menu_scope,
            menu_name,
            menu_icon,
            menu_type,
            target_url,
            parent_id
        } = req.body;

        if (
            !['company', 'personal'].includes(menu_scope) ||
            typeof menu_name !== 'string' ||
            !menu_name.trim() ||
            menu_name.trim().length > 100
        ) {
            return res.status(400).json({
                success: false,
                message: 'Maklumat menu tidak sah.'
            });
        }

        if (menu_scope === 'company' && !user.company_id) {
            return res.status(403).json({ success: false, message: 'Company membership required.' });
        }

        const creatingFlowchart=menu_type==='flowchart';
        const creatingDocument=menu_type==='document';
        const finalType = (creatingFlowchart||creatingDocument)?'module':(menu_type || 'module');
        const parentId = parent_id == null || parent_id === '' ? null : Number(parent_id);

        if (!['module', 'link', 'folder'].includes(finalType)) {
            return res.status(400).json({ success: false, message: 'Jenis menu tidak sah.' });
        }

        if (parentId !== null && (
            !['number','string'].includes(typeof parent_id) ||
            !Number.isSafeInteger(parentId) || parentId <= 0
        )) {
            return res.status(400).json({ success: false, message: 'Folder induk tidak sah.' });
        }

        const finalUrl = creatingFlowchart?MARKER:creatingDocument?DOCUMENT_MARKER:(target_url || null);
        if(isRetiredTarget(finalUrl))return res.status(400).json({message:'This module has been retired.'});
        if(!creatingDocument&&finalType==='module'&&finalUrl===DOCUMENT_MARKER)return res.status(400).json({success:false,message:'Use Add Document.'});
        if(!creatingFlowchart&&finalType==='module'&&finalUrl===MARKER)return res.status(400).json({success:false,message:'Use Add Flowchart.'});
        if (finalType === 'link' && !finalUrl) {
            return res.status(400).json({ success: false, message: 'Sila masukkan URL untuk menu Link.' });
        }
        if (finalType === 'folder' && finalUrl) {
            return res.status(400).json({ success: false, message: 'Folder tidak memerlukan URL.' });
        }

        if (finalUrl && !isValidMenuUrl(finalUrl)) {
            return res.status(400).json({
                success: false,
                message: 'URL tidak sah.'
            });
        }

        let createdMenuId;
        const c=await pool.getConnection();
        try{
        await c.beginTransaction();
        // Recheck current membership and permission inside the company transaction.
        // Content managers may add inherited folders, never configure company menus.
        const actor=menu_scope==='company'?await lockCompanyActor(c,user):(creatingFlowchart||creatingDocument)?(await c.query('SELECT id,company_id,is_admin,status,email_verified FROM users WHERE id=? FOR UPDATE',[user.id]))[0][0]:user;
        if((creatingFlowchart||creatingDocument)&&!roles.eligible(actor))throw roles.error(403,'Current account access required.');
        const delegated=menu_scope==='company'&&!roles.admin(actor);
        if(delegated&&(parentId===null||(finalType!=='folder'&&!creatingDocument))) {
            throw roles.error(403,'Only administrators may create root company menus or company links/modules.');
        }
        if(delegated&&req.body.permission_mode!=null&&req.body.permission_mode!=='inherit'){
            throw roles.error(403,'Company subfolders created by users must inherit parent permissions.');
        }
        if(parentId!==null){
            const ownerColumn=menu_scope==='company'?'company_id':'user_id';
            const ownerId=menu_scope==='company'?actor.company_id:actor.id;
            const [[parent]]=await c.query(
                `SELECT * FROM sidebar_menus WHERE id = ? AND menu_type = 'folder' AND menu_scope = ? AND is_active = 1 AND ${ownerColumn} = ? FOR UPDATE`,
                [parentId,menu_scope,ownerId]
            );
            if(!parent)throw roles.error(403,'Folder induk tidak dijumpai atau tiada akses.');
            const permitted=delegated
                ? await access.contentManageable(c,actor,parentId)
                : await access.manageable(c,actor,parentId);
            if(!permitted)throw roles.error(403,'Manage permission required for the parent folder.');
        }
        let cfg,mg,permissionMode;try{
        permissionMode=delegated?'inherit':access.permissionMode(menu_scope,parentId,req.body);
        // Never persist policy supplied by a delegated content manager.

        cfg=await access.config(c,user,menu_scope,permissionMode==='inherit'?{}:req.body);
        mg=await access.management(c,user,menu_scope,permissionMode==='inherit'?{}:req.body);
        await access.validateManagers(c,user,{id:'new',parent_id:parentId,menu_scope,company_id:user.company_id,permission_mode:permissionMode,menu_type:finalType,is_active:1,manage_mode:mg[0],manage_targets:mg[1]});}catch(e){throw roles.error(400,e.message);}
        const [orderRows] = await c.query(
            `SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_order
             FROM sidebar_menus
             WHERE menu_scope = ?
             AND (
                (? = 'company' AND company_id = ?)
                OR
                (? = 'personal' AND user_id = ?)
             )`,
            [
                menu_scope,
                menu_scope, user.company_id,
                menu_scope, user.id
            ]
        );

        const [insert]=await c.query(
            `INSERT INTO sidebar_menus
            (
                company_id,
                user_id,
                parent_id,
                menu_scope,
                menu_name,
                menu_icon,
                menu_type,
                target_url,
                sort_order, access_visibility, access_targets, manage_mode, manage_targets, permission_mode
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                menu_scope === 'company' ? user.company_id : null,
                menu_scope === 'personal' ? user.id : null,
                parentId,
                menu_scope,
                menu_name.trim(),
                creatingFlowchart?'flowchart':creatingDocument?'file-text':(menu_icon || 'folder'),
                finalType,
                finalUrl,
                orderRows[0].next_order, ...cfg, ...mg, permissionMode
            ]
        );

        if(creatingDocument)await c.query('INSERT INTO workspace_documents (menu_id,document_json,revision) VALUES (?,?,0)',[insert.insertId,JSON.stringify(blankDocument())]);
        if(creatingFlowchart)await c.query('INSERT INTO workspace_flowcharts (menu_id,diagram_json,revision) VALUES (?,?,0)',[insert.insertId,JSON.stringify({version:1,nodes:[],edges:[]})]);
        if(menu_scope==='company')await roles.audit(c,user.company_id,user.id,null,'workspace_permissions_created',{folder_id:insert.insertId,permission_mode:permissionMode,visibility:cfg[0],viewers:cfg[1],manage_mode:mg[0],managers:mg[1]});
        await c.commit();
        createdMenuId=insert.insertId;
        }catch(e){await c.rollback().catch(()=>{});throw e;}finally{c.release();}

        res.json({
            success: true,
            menu_id: createdMenuId,
            message: 'Menu berjaya ditambah.'
        });

    } catch (err) {

        console.error('Sidebar ADD Error:', err);

        res.status(err.status||500).json({
            success: false,
            message: err.status?err.message:'Gagal menambah menu.'
        });

    }

});


// =====================================
// Helper: Semak pemilikan menu
// =====================================
async function canManageMenu(user, menu) { return access.manageable(pool,user,menu.id); }

// Limited company-folder operations for selected content managers.
// Re-read membership and effective access inside the transaction; never grant
// folder configuration rights, and never operate on links, personal or foreign menus.
async function withContentFolder(user, menu, operation, allowAdmin = false) {
    if (!user.company_id || (!allowAdmin && isAdmin(user)) || menu.menu_scope !== 'company' ||
        menu.menu_type !== 'folder' || !roles.same(user.company_id, menu.company_id)) {
        throw roles.error(403, 'Tiada kebenaran mengurus folder ini.');
    }
    const c = await pool.getConnection();
    try {
        await c.beginTransaction();
        const actor = await lockCompanyActor(c, user);
        const [[folder]] = await c.query(
            "SELECT * FROM sidebar_menus WHERE id = ? AND menu_type = 'folder' AND menu_scope = ? AND is_active = 1 AND company_id = ? FOR UPDATE",
            [menu.id, 'company', actor.company_id]
        );
        if (!folder || !await access.contentManageable(c, actor, folder.id)) {
            throw roles.error(403, 'Manage permission required for this folder.');
        }
        await operation(c, folder, actor);
        await c.commit();
    } catch (err) {
        await c.rollback().catch(() => {});
        throw err;
    } finally {
        c.release();
    }
}

async function editContentFolder(user, menu, body) {
    // Allowlist the exact editable fields. Reject attempted ownership, permission,
    // parent, link, or type changes rather than silently applying a partial request.
    if (!body || Array.isArray(body) || typeof body !== 'object' ||
        Object.keys(body).some(key => !['menu_name', 'menu_icon'].includes(key))) {
        throw roles.error(403, 'Only folder name and icon can be edited by content managers.');
    }
    if (typeof body.menu_name !== 'string' || !body.menu_name.trim() || body.menu_name.trim().length > 100 ||
        (body.menu_icon !== undefined && (typeof body.menu_icon !== 'string' || !body.menu_icon || body.menu_icon.length > 80))) {
        throw roles.error(400, 'Nama folder atau ikon tidak sah.');
    }
    await withContentFolder(user, menu, async (c, folder, actor) => {
        const name = body.menu_name.trim();
        const icon = body.menu_icon ?? folder.menu_icon;
        const previous = { name: folder.menu_name, icon: folder.menu_icon };
        await c.query("UPDATE sidebar_menus SET menu_name=?,menu_icon=? WHERE id=? AND company_id=? AND menu_scope='company'",
            [name, icon, folder.id, actor.company_id]);
        await roles.audit(c, actor.company_id, actor.id, null, 'workspace_folder_edited', {
            folder_id: folder.id, previous, next: { name, icon }
        });
    });
}

async function deleteContentFolder(user, menu, allowAdmin = false) {
    await withContentFolder(user, menu, async (c, folder, actor) => {
        // Check every child/item, not just those the current user can see.
        const [children] = await c.query('SELECT id FROM sidebar_menus WHERE parent_id=? LIMIT 1 FOR UPDATE', [folder.id]);
        if (children.length) throw roles.error(409, 'Folder ini masih mempunyai submenu. Padam atau pindahkan submenu dahulu.');
        const [items] = await c.query('SELECT id FROM workspace_items WHERE menu_id=? LIMIT 1 FOR UPDATE', [folder.id]);
        if (items.length) throw roles.error(409, 'Folder ini masih mempunyai fail atau nota. Padam atau pindahkan item dahulu.');
        // Re-enforce emptiness at the write: never cascade-delete a populated folder.
        const [result] = await c.query(
            `DELETE sm FROM sidebar_menus AS sm
             LEFT JOIN sidebar_menus AS child ON child.parent_id=sm.id
             LEFT JOIN workspace_items AS wi ON wi.menu_id=sm.id
             WHERE sm.id=? AND sm.company_id=? AND sm.menu_scope='company' AND child.id IS NULL AND wi.id IS NULL`,
            [folder.id, actor.company_id]
        );
        if (result.affectedRows !== 1) throw roles.error(409, 'Folder telah berubah atau tidak lagi kosong. Muat semula dan cuba lagi.');
        await roles.audit(c, actor.company_id, actor.id, null, 'workspace_folder_deleted', {
            folder_id: folder.id, name: folder.menu_name, parent_id: folder.parent_id
        });
    }, allowAdmin);
}


// =====================================
// Helper: Validate URL
// =====================================
function isValidMenuUrl(url) {

    if (!url) return true;

    if (typeof url !== 'string' || url.length > 500) {
        return false;
    }

    return url.startsWith('/') ||
        /^https?:\/\//i.test(url);
}

// Context-menu delete always checks emptiness again inside a transaction.
router.delete('/folder-delete/:id',async(req,res)=>{
  let c;
  try{
    const user=await getCurrentUser(req);
    if(!user)return res.sendStatus(401);
    const id=Number(req.params.id);
    if(!Number.isSafeInteger(id)||id<=0)throw roles.error(400,'Invalid folder ID.');
    const [[folder]]=await pool.query('SELECT * FROM sidebar_menus WHERE id = ?',[id]);
    if(!folder||folder.menu_type!=='folder')throw roles.error(404,'Folder not found.');
    if(folder.menu_scope==='company')await deleteContentFolder(user,folder,true);
    else{
      if(folder.menu_scope!=='personal'||!roles.same(folder.user_id,user.id))throw roles.error(403,'Manage permission required.');
      c=await pool.getConnection();await c.beginTransaction();
      const [[actor]]=await c.query('SELECT id,company_id,is_admin,status,email_verified FROM users WHERE id=? FOR UPDATE',[user.id]);
      if(!roles.eligible(actor))throw roles.error(403,'Account access required.');
      const [[locked]]=await c.query('SELECT * FROM sidebar_menus WHERE id=? FOR UPDATE',[id]);
      if(!locked||locked.menu_scope!=='personal'||locked.menu_type!=='folder'||!await access.contentManageable(c,actor,id))
        throw roles.error(403,'Manage permission required.');
      const [result]=await c.query(`DELETE sm FROM sidebar_menus AS sm
        LEFT JOIN sidebar_menus AS child ON child.parent_id=sm.id
        LEFT JOIN workspace_items AS wi ON wi.menu_id=sm.id
        WHERE sm.id=? AND sm.user_id=? AND sm.menu_scope='personal' AND child.id IS NULL AND wi.id IS NULL`,[id,user.id]);
      if(result.affectedRows!==1)throw roles.error(409,'Folder is not empty or has changed. Move its contents first.');
      await c.commit();
    }
    res.json({success:true});
  }catch(e){if(c)await c.rollback().catch(()=>{});res.status(e.status||500).json({success:false,message:e.status?e.message:'Unable to delete folder.'});}
  finally{if(c)c.release();}
});

// Narrow folder rename: never rewrite permissions, icon or ownership.
router.put('/rename/:id', async(req,res)=>{
  let c;
  try{
    const user=await getCurrentUser(req);
    if(!user)return res.status(401).json({success:false,message:'Please sign in.'});
    const id=Number(req.params.id),name=req.body?.menu_name;
    if(!Number.isSafeInteger(id)||id<=0||typeof name!=='string'||!name.trim()||name.trim().length>100||
       Object.keys(req.body||{}).some(key=>key!=='menu_name'))throw roles.error(400,'Invalid folder name.');
    const [[initial]]=await pool.query('SELECT * FROM sidebar_menus WHERE id = ?',[id]);
    if(!initial||(initial.menu_type!=='folder'&&!isNativeLeaf(initial)))throw roles.error(404,'Folder not found.');
    const company=initial.menu_scope==='company';
    if(company?!roles.same(user.company_id,initial.company_id):initial.menu_scope!=='personal'||!roles.same(user.id,initial.user_id))
      throw roles.error(403,'Manage permission required.');
    c=await pool.getConnection();await c.beginTransaction();
    let actor=user;
    if(company)actor=await lockCompanyActor(c,user);
    else {[[actor]]=await c.query('SELECT id,company_id,is_admin,status,email_verified FROM users WHERE id=? FOR UPDATE',[user.id]);if(!roles.eligible(actor))throw roles.error(403,'Account access required.');}
    const [[folder]]=await c.query('SELECT * FROM sidebar_menus WHERE id=? FOR UPDATE',[id]);
    if(!folder||(folder.menu_type!=='folder'&&!isNativeLeaf(folder))||Number(folder.is_active)!==1||folder.menu_scope!==initial.menu_scope||
       !await access.contentManageable(c,actor,id))throw roles.error(403,'Manage permission required.');
    await c.query('UPDATE sidebar_menus SET menu_name=? WHERE id=?',[name.trim(),id]);
    if(company)await roles.audit(c,actor.company_id,actor.id,null,isDocument(folder)?'workspace_document_renamed':isFlowchart(folder)?'workspace_flowchart_renamed':'workspace_folder_renamed',{folder_id:id,previous:folder.menu_name,next:name.trim()});
    await c.commit();res.json({success:true});
  }catch(e){if(c)await c.rollback().catch(()=>{});res.status(e.status||500).json({success:false,message:e.status?e.message:'Unable to rename folder.'});}
  finally{if(c)c.release();}
});

// Copy folders and notes/files into an independently stored tree. Never share file paths.
router.post('/copy/:id',async(req,res)=>{
  const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
  const {planCopy,sourceFileStat,MAX_ITEMS,MAX_BYTES}=require('../utils/workspace_folder_copy');
  const storage=path.join(__dirname,'..','storage','workspace');
  let c,commitStarted=false,committed=false;
  const newFiles=[];
  try{
    const user=await getCurrentUser(req);
    if(!user)return res.sendStatus(401);
    const id=Number(req.params.id),target=Number(req.body?.parent_id);
    if(!Number.isSafeInteger(id)||id<=0||!Number.isSafeInteger(target)||target<=0)throw roles.error(400,'Invalid folder destination.');
    const [[initial]]=await pool.query('SELECT * FROM sidebar_menus WHERE id = ?',[id]);
    if(!initial||initial.menu_type!=='folder')throw roles.error(404,'Folder not found.');
    const scope=initial.menu_scope,company=scope==='company';
    if(company?!roles.same(user.company_id,initial.company_id):scope!=='personal'||!roles.same(user.id,initial.user_id))
      throw roles.error(403,'Manage permission required.');
    c=await pool.getConnection();await c.beginTransaction();
    let actor=user;
    if(company)actor=await lockCompanyActor(c,user);
    else{[[actor]]=await c.query('SELECT id,company_id,is_admin,status,email_verified FROM users WHERE id=? FOR UPDATE',[user.id]);if(!roles.eligible(actor))throw roles.error(403,'Account access required.');}
    const ownerColumn=company?'company_id':'user_id',ownerId=company?actor.company_id:actor.id;
    const [rows]=await c.query(`SELECT * FROM sidebar_menus WHERE menu_scope = ? AND ${ownerColumn} = ? ORDER BY id FOR UPDATE`,[scope,ownerId]);
    const ctx=await access.context(c,actor);
    const plan=planCopy(ctx,rows,id,target);
    const ids=plan.folders.map(m=>m.id);
    // Include all rows, not only visible children; reject corrupt mixed ownership trees.
    const [children]=await c.query('SELECT id FROM sidebar_menus WHERE parent_id IN (?) FOR UPDATE',[ids]);
    if(children.some(m=>!ids.some(id=>String(id)===String(m.id))))throw roles.error(409,'Invalid mixed ownership folder tree.');
    const [items]=await c.query('SELECT * FROM workspace_items WHERE menu_id IN (?) ORDER BY id FOR UPDATE',[ids]);
    if(items.length>MAX_ITEMS)throw roles.error(413,'Folder copy exceeds the 1000-item limit.');
    let bytes=0;
    for(const item of items){
      if(item.document_number_id!=null)throw roles.error(409,'Officially numbered items cannot be duplicated. Create a new record from the template.');
      if(company?!roles.same(item.company_id,ownerId)||item.user_id!=null:!roles.same(item.user_id,ownerId)||item.company_id!=null)
        throw roles.error(409,'Invalid item ownership.');
      if(item.item_type==='file'){
        const stat=await sourceFileStat(storage,item);
        bytes+=stat.size;if(bytes>MAX_BYTES)throw roles.error(413,'Folder copy exceeds the 250 MB limit.');
      }else if(item.item_type!=='note')throw roles.error(409,'Unsupported item type.');
    }
    const idMap=new Map();
    let order=rows.reduce((max,m)=>Math.max(max,Number(m.sort_order)||0),0);
    for(const folder of plan.folders){
      const root=String(folder.id)===String(id),parent=root?target:idMap.get(String(folder.parent_id));
      const [result]=await c.query(`INSERT INTO sidebar_menus
        (company_id,user_id,parent_id,menu_scope,menu_name,menu_icon,menu_type,target_url,sort_order,access_visibility,access_targets,manage_mode,manage_targets,permission_mode)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [company?ownerId:null,company?null:ownerId,parent,scope,root?plan.name:folder.menu_name,folder.menu_icon||'folder','folder',null,++order,folder.access_visibility,folder.access_targets,folder.manage_mode,folder.manage_targets,folder.permission_mode||'custom']);
      idMap.set(String(folder.id),result.insertId);
    }
    const newId=idMap.get(String(id));
    if(company)await access.validateManagers(c,actor,{...plan.source,id:newId,parent_id:target});
    for(const item of items){
      let file=null;
      if(item.item_type==='file'){
        file=crypto.randomUUID()+path.extname(item.storage_path).slice(0,12);
        const dest=path.join(storage,file);
        await fs.copyFile(path.join(storage,item.storage_path),dest,require('node:fs').constants.COPYFILE_EXCL);
        newFiles.push(dest);
      }
      const owner=[idMap.get(String(item.menu_id)),company?ownerId:null,company?null:ownerId];
      // Match the original note/upload insert shapes so unused columns keep their DB defaults.
      if(item.item_type==='note'){
        await c.query(`INSERT INTO workspace_items
          (menu_id,company_id,user_id,item_type,item_name,note_content) VALUES (?,?,?,'note',?,?)`,
          [...owner,item.item_name,item.note_content]);
      }else{
        await c.query(`INSERT INTO workspace_items
          (menu_id,company_id,user_id,item_type,item_name,file_name,mime_type,file_size,storage_path) VALUES (?,?,?,'file',?,?,?,?,?)`,
          [...owner,item.item_name,item.file_name,item.mime_type,item.file_size,file]);
      }
    }
    if(company)await roles.audit(c,actor.company_id,actor.id,null,'workspace_folder_copied',{source_id:id,folder_id:newId,parent_id:target,folders:plan.folders.length,items:items.length});
    commitStarted=true;await c.commit();committed=true;
    res.json({success:true,folder_id:newId,menu_name:plan.name});
  }catch(e){
    let rolledBack=false;
    if(c)try{await c.rollback();rolledBack=true;}catch{}
    // If commit outcome is uncertain, preserve files rather than leave committed rows broken.
    if(rolledBack&&!commitStarted&&!committed)await Promise.allSettled(newFiles.map(p=>fs.unlink(p)));
    console.error('Workspace folder copy:',e.message);
    res.status(e.status||500).json({success:false,message:e.status?e.message:'Unable to copy folder. Refresh before retrying.'});
  }finally{if(c)c.release();}
});

// =====================================
// PUT: Update Menu
// =====================================
router.put('/update/:id', async (req, res) => {

    try {

        const user = await getCurrentUser(req);

        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'Sila login dahulu.'
            });
        }

        const menuId = Number(req.params.id);

        if (!Number.isSafeInteger(menuId) || menuId <= 0) {
            return res.status(400).json({
                success: false,
                message: 'ID menu tidak sah.'
            });
        }

        const [rows] = await pool.query(
            `SELECT * FROM sidebar_menus WHERE id = ?`,
            [menuId]
        );

        if (!rows.length) {
            return res.status(404).json({
                success: false,
                message: 'Menu tidak dijumpai.'
            });
        }

        const menu = rows[0];
        if(isRetiredFormMenu(menu))return res.status(404).json({message:'This module has been retired.'});

        if (!await canManageMenu(user, menu)) {
            await editContentFolder(user, menu, req.body);
            return res.json({ success: true, message: 'Folder berjaya dikemaskini.' });
        }

        const {
            menu_name,
            menu_icon,
            menu_type,
            target_url
        } = req.body;

        if (
            typeof menu_name !== 'string' ||
            !menu_name.trim() ||
            menu_name.trim().length > 100
        ) {
            return res.status(400).json({
                success: false,
                message: 'Nama menu tidak sah.'
            });
        }

        const finalType = menu_type || menu.menu_type;
        const finalIcon = isDocument(menu)?'file-text':isFlowchart(menu)?'flowchart':(menu_icon || menu.menu_icon);
        const finalUrl = isDocument(menu)?DOCUMENT_MARKER:isFlowchart(menu)?MARKER:(target_url === undefined ? menu.target_url : (target_url || null));
        if(isRetiredTarget(finalUrl))return res.status(400).json({message:'This module has been retired.'});
        if(!isDocument(menu)&&finalType==='module'&&finalUrl===DOCUMENT_MARKER)return res.status(400).json({message:'Use Add Document.'});
        if(!isFlowchart(menu)&&finalType==='module'&&finalUrl===MARKER)return res.status(400).json({message:'Use Add Flowchart.'});

        if (!['module', 'link', 'folder'].includes(finalType)) {
            return res.status(400).json({
                success: false,
                message: 'Jenis menu tidak sah.'
            });
        }

        if (
            typeof finalIcon !== 'string' ||
            finalIcon.length > 80 ||
            !isValidMenuUrl(finalUrl)
        ) {
            return res.status(400).json({
                success: false,
                message: 'Icon atau URL tidak sah.'
            });
        }

        const scope=req.body.menu_scope||menu.menu_scope;
        if(!['personal','company'].includes(scope)|| (scope==='company'&&(!isAdmin(user)||!user.company_id)))return res.status(403).json({message:'Ownership not permitted'});
        if(isNativeLeaf(menu)&&scope!==menu.menu_scope)return res.status(409).json({message:'Direct flowchart ownership transfer is not supported.'});
        if(finalType!==menu.menu_type)return res.status(400).json({message:'Menu type cannot change'});
        const c=await pool.getConnection();try{await c.beginTransaction();
        if(scope==='company'||menu.menu_scope==='company')await lockCurrentAdmin(c,user);
        const [[locked]]=await c.query('SELECT * FROM sidebar_menus WHERE id=? FOR UPDATE',[menuId]);
        if(!locked||!await access.manageable(c,user,menuId)||locked.menu_scope!==menu.menu_scope)throw roles.error(409,'Menu changed; reload');
        let cfg,mg,permissionMode;try{
          permissionMode=access.permissionMode(scope,locked.parent_id,req.body,locked);
          // Keep dormant custom settings intact while inheriting; they never grant access.
          cfg=permissionMode==='inherit'?[locked.access_visibility,locked.access_targets]:await access.config(c,user,scope,req.body,locked);
          mg=permissionMode==='inherit'?[locked.manage_mode,locked.manage_targets]:await access.management(c,user,scope,req.body,locked);
        }catch(e){throw roles.error(400,e.message);}
        if(scope!==menu.menu_scope){
            if(locked.parent_id!=null){await c.rollback();return res.status(409).json({message:'Transfer the root folder instead.'});}
            if(scope==='company'){
                if(req.body.confirm_ownership_transfer!==true){await c.rollback();return res.status(400).json({message:'Confirm ownership transfer first.'});}
                const ids=[menuId], seen=new Set([String(menuId)]);
                for(let i=0;i<ids.length;i++){
                    const [children]=await c.query('SELECT * FROM sidebar_menus WHERE parent_id=? FOR UPDATE',[ids[i]]);
                    for(const child of children){
                        if(seen.has(String(child.id))||child.menu_scope!=='personal'||String(child.user_id)!==String(user.id)){await c.rollback();return res.status(409).json({message:'Invalid or mixed ownership folder tree.'});}
                        seen.add(String(child.id));ids.push(child.id);
                    }
                }
                // Configured form policies are bound to their original Workspace scope.
                // Prevent a transfer that would leave those records inaccessible; ordinary
                // same-scope moves and legacy folder transfers keep their existing behavior.
                const [formItems]=await c.query("SELECT * FROM workspace_items WHERE menu_id IN (?) AND mime_type=? FOR UPDATE",[ids,'application/vnd.luqtech.form+json']);
                if(formItems.some(item=>item.form_access_json!=null))throw roles.error(409,'This folder contains forms with access permissions. Publish those forms in Company Workspace instead of transferring ownership.');
                for(const id of ids){
                    await c.query("UPDATE workspace_items SET company_id=?,user_id=NULL WHERE menu_id=?",[user.company_id,id]);
                    if(String(id)!==String(menuId)) await c.query("UPDATE sidebar_menus SET menu_scope='company',company_id=?,user_id=NULL,access_targets='[]',access_visibility=CASE WHEN access_visibility='hidden' THEN 'hidden' ELSE 'all' END WHERE id=?",[user.company_id,id]);
                }
            }else{
                const [children]=await c.query('SELECT id FROM sidebar_menus WHERE parent_id=? LIMIT 1 FOR UPDATE',[menuId]);
                const [items]=await c.query('SELECT id FROM workspace_items WHERE menu_id=? LIMIT 1 FOR UPDATE',[menuId]);
                if(children.length||items.length){await c.rollback();return res.status(409).json({message:'Company to Personal transfer is limited to empty root menus. Use Visibility instead.'});}
            }
        }
        await access.validateManagers(c,user,{...locked,menu_scope:scope,company_id:user.company_id,permission_mode:permissionMode,access_visibility:cfg[0],access_targets:cfg[1],manage_mode:mg[0],manage_targets:mg[1]});
        await c.query('UPDATE sidebar_menus SET menu_name=?,menu_icon=?,target_url=?,menu_scope=?,company_id=?,user_id=?,access_visibility=?,access_targets=?,manage_mode=?,manage_targets=?,permission_mode=? WHERE id=?',[menu_name.trim(),finalIcon,finalUrl,scope,scope==='company'?user.company_id:null,scope==='personal'?user.id:null,...cfg,...mg,permissionMode,menuId]);
        if(scope==='company'||locked.menu_scope==='company'){await roles.audit(c,user.company_id,user.id,null,'workspace_permissions_updated',{folder_id:menuId,previous:{scope:locked.menu_scope,permission_mode:locked.permission_mode||'custom',visibility:locked.access_visibility,viewers:locked.access_targets,manage_mode:locked.manage_mode,managers:locked.manage_targets},next:{scope,permission_mode:permissionMode,visibility:cfg[0],viewers:cfg[1],manage_mode:mg[0],managers:mg[1]}});}
        await c.commit();}catch(e){await c.rollback();throw e;}finally{c.release();}

        res.json({
            success: true,
            message: 'Menu berjaya dikemaskini.'
        });

    } catch (err) {

        console.error('Sidebar UPDATE Error:', err);

        res.status(err.status||500).json({
            success: false,
            message: err.status?err.message:'Gagal mengemaskini menu.'
        });

    }

});

// =====================================
// DELETE: Delete Menu
// =====================================
router.delete('/delete/:id', async (req, res) => {

    try {

        const user = await getCurrentUser(req);

        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'Sila login dahulu.'
            });
        }

        const menuId = Number(req.params.id);

        if (!Number.isSafeInteger(menuId) || menuId <= 0) {
            return res.status(400).json({
                success: false,
                message: 'ID menu tidak sah.'
            });
        }

        const [rows] = await pool.query(
            `SELECT * FROM sidebar_menus WHERE id = ?`,
            [menuId]
        );

        if (!rows.length) {
            return res.status(404).json({
                success: false,
                message: 'Menu tidak dijumpai.'
            });
        }

        if(isRetiredFormMenu(rows[0]))return res.status(409).json({message:'Run the legacy module cleanup migration first.'});
        if (!await canManageMenu(user, rows[0])) {
            await deleteContentFolder(user, rows[0]);
            return res.json({ success: true, message: 'Folder berjaya dipadam.' });
        }

        if (rows[0].menu_type === 'folder') {
            const [children] = await pool.query(
                `SELECT id FROM sidebar_menus WHERE parent_id = ? LIMIT 1`,
                [menuId]
            );
            if (children.length) {
                return res.status(409).json({ success: false, message: 'Folder ini masih mempunyai submenu. Padam atau pindahkan submenu dahulu.' });
            }
        }

        const [items] = await pool.query(
            `SELECT id FROM workspace_items WHERE menu_id = ? LIMIT 1`,
            [menuId]
        );

        if (items.length) {
            return res.status(409).json({
                success: false,
                message: 'Folder ini masih mempunyai fail atau nota. Padam atau pindahkan item dahulu.'
            });
        }

        if(isNativeLeaf(rows[0])){
            const c=await pool.getConnection();
            try{
                await c.beginTransaction();
                const actor=rows[0].menu_scope==='company'?await lockCompanyActor(c,user):
                    (await c.query('SELECT id,company_id,is_admin,status,email_verified FROM users WHERE id=? FOR UPDATE',[user.id]))[0][0];
                const [[locked]]=await c.query('SELECT * FROM sidebar_menus WHERE id=? FOR UPDATE',[menuId]);
                if(!roles.eligible(actor)||!isNativeLeaf(locked)||locked.target_url!==rows[0].target_url||!await access.manageable(c,actor,menuId))throw roles.error(403,'Manage permission required.');
                const [children]=await c.query('SELECT id FROM sidebar_menus WHERE parent_id=? LIMIT 1 FOR UPDATE',[menuId]);
                const [items]=await c.query('SELECT id FROM workspace_items WHERE menu_id=? LIMIT 1 FOR UPDATE',[menuId]);
                if(children.length||items.length)throw roles.error(409,'Flowchart menu is not empty.');
                if(isDocument(locked))await c.query('DELETE FROM workspace_documents WHERE menu_id=?',[menuId]);
                else await c.query('DELETE FROM workspace_flowcharts WHERE menu_id=?',[menuId]);
                await c.query('DELETE FROM sidebar_menus WHERE id=?',[menuId]);
                await c.commit();
            }catch(e){await c.rollback().catch(()=>{});throw e;}finally{c.release();}
        }else{
            await pool.query(`DELETE FROM sidebar_menus WHERE id = ?`,[menuId]);
        }

        res.json({
            success: true,
            message: 'Menu berjaya dipadam.'
        });

    } catch (err) {

        console.error('Sidebar DELETE Error:', err);

        res.status(err.status||500).json({
            success: false,
            message: err.status?err.message:'Gagal memadam menu.'
        });

    }

});


// =====================================
// PUT: Move Folder (Drag & Drop)
// =====================================
router.put('/move/:id', async (req, res) => {
    let c;
    try {
        const user = await getCurrentUser(req);
        if (!user) return res.status(401).json({ success: false, message: 'Sila login dahulu.' });

        const menuId = Number(req.params.id);
        const parseParent = raw => {
            if (raw === null || raw === '') return null;
            if (!['number', 'string'].includes(typeof raw) || !Number.isSafeInteger(Number(raw)) || Number(raw) <= 0)
                throw roles.error(400, 'Folder destinasi tidak sah.');
            return Number(raw);
        };
        if (!Number.isSafeInteger(menuId) || menuId <= 0) throw roles.error(400, 'ID folder tidak sah.');
        const parentId = parseParent(req.body?.parent_id);
        const expectedParent = Object.hasOwn(req.body, 'expected_parent_id')
            ? parseParent(req.body.expected_parent_id) : undefined;
        const [[initial]] = await pool.query('SELECT * FROM sidebar_menus WHERE id = ? AND is_active = 1', [menuId]);
        if (!initial || Number(initial.is_active) !== 1) throw roles.error(404, 'Folder asal tidak dijumpai.');
        const chart = isNativeLeaf(initial);
        if (initial.menu_type !== 'folder' && !chart) throw roles.error(400, 'Hanya folder atau flowchart boleh dipindahkan.');
        if (chart && expectedParent === undefined) throw roles.error(400, 'Lokasi asal flowchart diperlukan.');
        const company = initial.menu_scope === 'company';
        if (company ? !isAdmin(user) || !roles.same(user.company_id, initial.company_id)
            : initial.menu_scope !== 'personal' || !roles.same(user.id, initial.user_id))
            throw roles.error(403, 'Tiada kebenaran memindahkan folder ini.');

        c = await pool.getConnection();
        await c.beginTransaction();
        let actor;
        if (company) {
            actor = await lockCompanyActor(c, user);
            if (!roles.admin(actor)) throw roles.error(403, 'Current administrator permission required.');
        } else {
            [[actor]] = await c.query('SELECT id,company_id,is_admin,status,email_verified FROM users WHERE id=? FOR UPDATE', [user.id]);
            if (!roles.eligible(actor)) throw roles.error(403, 'Current account access required.');
        }
        // Lock the affected ownership tree before checking ancestry or updating.
        // Company moves use the same company lock as existing permission edits.
        const scope = initial.menu_scope;
        const ownerColumn = company ? 'company_id' : 'user_id';
        const ownerId = company ? actor.company_id : actor.id;
        const [rows] = await c.query(
            `SELECT * FROM sidebar_menus WHERE menu_scope = ? AND ${ownerColumn} = ? ORDER BY id FOR UPDATE`,
            [scope, ownerId]
        );
        const map = new Map(rows.map(m => [String(m.id), m]));
        const source = map.get(String(menuId));
        if (!source || (chart ? !isNativeLeaf(source)||source.target_url!==initial.target_url : source.menu_type !== 'folder') || Number(source.is_active) !== 1 ||
            !access.treeManage(actor, source, map))
            throw roles.error(403, 'Tiada kebenaran memindahkan folder ini.');

        // All ancestors must exist, be active folders and belong to this tree.
        function checkPath(folder, forbiddenId = null, allowChartLeaf = false) {
            const seen = new Set();
            for (let current = folder; current;) {
                const key = String(current.id);
                if (key === String(forbiddenId))
                    throw roles.error(400, 'Folder tidak boleh dipindahkan ke dalam dirinya sendiri atau subfoldernya.');
                if (seen.has(key) || (current.menu_type !== 'folder' && !(allowChartLeaf && current === folder && isNativeLeaf(current))) || Number(current.is_active) !== 1)
                    throw roles.error(409, 'Struktur folder sedia ada tidak sah.');
                seen.add(key);
                if (current.parent_id == null) return;
                current = map.get(String(current.parent_id));
                if (!current) throw roles.error(409, 'Struktur folder sedia ada tidak sah.');
            }
        }
        checkPath(source, null, chart);
        if (chart && rows.some(m => String(m.parent_id) === String(menuId)))
            throw roles.error(409, 'Flowchart tidak boleh mempunyai submenu.');
        const oldParent = source.parent_id == null ? null : Number(source.parent_id);
        if (expectedParent !== undefined && expectedParent !== oldParent)
            throw roles.error(409, 'Lokasi folder telah berubah. Muat semula dan cuba lagi.');
        if (parentId === oldParent) {
            await c.commit();
            return res.json({ success: true, message: 'Folder sudah berada di lokasi ini.' });
        }
        if (parentId !== null) {
            const destination = map.get(String(parentId));
            if (!destination || destination.menu_type !== 'folder' || Number(destination.is_active) !== 1 ||
                !access.treeManage(actor, destination, map))
                throw roles.error(403, 'Folder destinasi bukan dalam ruang kerja yang sama atau tiada kebenaran.');
            checkPath(destination, menuId);
        }

        // Root folders cannot inherit. Copy the *effective* policy, not the
        // dormant custom defaults, when moving an inherited folder to root.
        const next = { ...source, parent_id: parentId };
        if (source.permission_mode === 'inherit' && parentId === null) {
            const effective = access.effectiveMenu(source, map);
            if (!effective) throw roles.error(409, 'Polisi folder asal tidak sah.');
            next.permission_mode = 'custom';
            for (const key of ['access_visibility', 'access_targets', 'manage_mode', 'manage_targets'])
                next[key] = effective[key];
        }
        if (company) {
            // Ancestry may change effective visibility and management for the
            // whole subtree, even if the stored custom policies stay identical.
            if (req.body.confirm_move !== true)
                throw roles.error(409, 'Sahkan perubahan lokasi dan kemungkinan perubahan akses folder.');
            try { await access.validateManagers(c, actor, next); }
            catch (err) { throw roles.error(409, err.message); }
        }

        const [[order]] = await c.query(
            `SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_order
             FROM sidebar_menus WHERE menu_scope = ? AND parent_id <=> ? AND ${ownerColumn} = ?`,
            [scope, parentId, ownerId]
        );
        if (source.permission_mode === 'inherit' && parentId === null) {
            await c.query(
                `UPDATE sidebar_menus SET parent_id = ?, sort_order = ?, permission_mode = ?,
                 access_visibility = ?, access_targets = ?, manage_mode = ?, manage_targets = ?,
                 updated_at = CURRENT_TIMESTAMP WHERE id = ? AND menu_scope = ? AND ${ownerColumn} = ?`,
                [parentId, order.next_order, next.permission_mode, next.access_visibility,
                 next.access_targets, next.manage_mode, next.manage_targets, menuId, scope, ownerId]
            );
        } else {
            await c.query(
                `UPDATE sidebar_menus SET parent_id = ?, sort_order = ?, updated_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND menu_scope = ? AND ${ownerColumn} = ?`,
                [parentId, order.next_order, menuId, scope, ownerId]
            );
        }
        if (company) await roles.audit(c, actor.company_id, actor.id, null, isDocument(source)?'workspace_document_moved':chart ? 'workspace_flowchart_moved' : 'workspace_folder_moved', {
            ...(chart ? { flowchart_id: menuId } : { folder_id: menuId }), previous_parent_id: oldParent, parent_id: parentId,
            previous_permission_mode: source.permission_mode || 'custom', permission_mode: next.permission_mode || 'custom'
        });
        await c.commit();
        return res.json({ success: true, message: isDocument(source)?'Document berjaya dipindahkan.':chart ? 'Flowchart berjaya dipindahkan.' : 'Folder berjaya dipindahkan.' });
    } catch (err) {
        if (c) await c.rollback().catch(() => {});
        console.error('Sidebar MOVE Error:', err);
        return res.status(err.status || 500).json({ success: false, message: err.status ? err.message : 'Gagal memindahkan folder.' });
    } finally {
        if (c) c.release();
    }
});

// =====================================
// PUT: Reorder Menu
// =====================================
router.put('/reorder', async (req, res) => {

    let connection;

    try {

        const user = await getCurrentUser(req);

        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'Sila login dahulu.'
            });
        }

        const { menu_scope, menu_ids } = req.body;

        if (
            !['company', 'personal'].includes(menu_scope) ||
            !Array.isArray(menu_ids) ||
            menu_ids.length > 100
        ) {
            return res.status(400).json({
                success: false,
                message: 'Maklumat susunan tidak sah.'
            });
        }

        if (
            menu_ids.some(id =>
                !Number.isSafeInteger(Number(id)) ||
                Number(id) <= 0
            ) ||
            new Set(menu_ids.map(Number)).size !== menu_ids.length
        ) {
            return res.status(400).json({
                success: false,
                message: 'Senarai ID menu tidak sah.'
            });
        }

        if (menu_scope === 'company') {

            if (!isAdmin(user) || !user.company_id) {
                return res.status(403).json({
                    success: false,
                    message: 'Akses admin diperlukan.'
                });
            }

        }

        connection = await pool.getConnection();

        await connection.beginTransaction();

        const ownerColumn = menu_scope === 'company'
            ? 'company_id'
            : 'user_id';

        const ownerId = menu_scope === 'company'
            ? user.company_id
            : user.id;

        for (let i = 0; i < menu_ids.length; i++) {
            if(!await access.manageable(connection,user,menu_ids[i])) throw Error("No management permission");

            const [result] = await connection.query(
                `UPDATE sidebar_menus
                 SET sort_order = ?
                 WHERE id = ?
                 AND menu_scope = ?
                 AND ${ownerColumn} = ?`,
                [
                    i + 1,
                    Number(menu_ids[i]),
                    menu_scope,
                    ownerId
                ]
            );

            if (result.affectedRows !== 1) {
                throw new Error(
                    'Menu tidak dijumpai atau bukan milik pengguna.'
                );
            }

        }

        await connection.commit();

        res.json({
            success: true,
            message: 'Susunan menu berjaya dikemaskini.'
        });

    } catch (err) {

        if (connection) {
            await connection.rollback();
        }

        console.error('Sidebar REORDER Error:', err);

        res.status(
            err.message.includes('Menu tidak dijumpai') ? 403 : 500
        ).json({
            success: false,
            message: 'Gagal mengubah susunan menu.'
        });

    } finally {

        if (connection) {
            connection.release();
        }

    }

});

module.exports = router;
