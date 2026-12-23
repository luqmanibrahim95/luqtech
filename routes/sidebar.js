
const express = require('express');
const router = express.Router();
const pool = require('../db/db');
const access = require('./workspace_access');
const roles = require('../utils/company_roles');
const {lockCompany}=require('../utils/billing_admins');
async function lockCurrentAdmin(c,user){
  await lockCompany(c,user.company_id);
  const [[actor]]=await c.query("SELECT id,company_id,is_admin,status,email_verified FROM users WHERE id=? AND company_id=? FOR UPDATE",[user.id,user.company_id]);
  if(!roles.eligible(actor)||!roles.admin(actor))throw roles.error(403,'Current administrator permission required.');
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
            !menu_name ||
            !menu_name.trim() ||
            menu_name.trim().length > 100
        ) {
            return res.status(400).json({
                success: false,
                message: 'Maklumat menu tidak sah.'
            });
        }

        if (menu_scope === 'company') {

            if (!isAdmin(user) || !user.company_id) {
                return res.status(403).json({
                    success: false,
                    message: 'Hanya admin boleh tambah Company Menu.'
                });
            }

        }

        const finalType = menu_type || 'module';
        const parentId = parent_id ? Number(parent_id) : null;

        if (!['module', 'link', 'folder'].includes(finalType)) {
            return res.status(400).json({
                success: false,
                message: 'Jenis menu tidak sah.'
            });
        }

        if (parentId !== null) {
            if (!Number.isSafeInteger(parentId) || parentId <= 0) {
                return res.status(400).json({ success: false, message: 'Folder induk tidak sah.' });
            }
            const [parentRows] = await pool.query(
                `SELECT * FROM sidebar_menus WHERE id = ? AND menu_type = 'folder' AND menu_scope = ? AND is_active = 1`,
                [parentId, menu_scope]
            );
            if (!parentRows.length || !await canManageMenu(user, parentRows[0])) {
                return res.status(400).json({ success: false, message: 'Folder induk tidak dijumpai.' });
            }
            const parent = parentRows[0];
            if ((menu_scope === 'company' && Number(parent.company_id) !== Number(user.company_id)) ||
                (menu_scope === 'personal' && Number(parent.user_id) !== Number(user.id))) {
                return res.status(403).json({ success: false, message: 'Folder induk bukan milik menu ini.' });
            }
        }

        const finalUrl = target_url || null;
        if (finalType === 'link' && !finalUrl) {
            return res.status(400).json({ success: false, message: 'Sila masukkan URL untuk menu Link.' });
        }
        if (finalType === 'folder' && finalUrl) {
            return res.status(400).json({ success: false, message: 'Folder tidak memerlukan URL.' });
        }

        if (finalUrl &&
            !finalUrl.startsWith('/') &&
            !/^https?:\/\//i.test(finalUrl)) {
            return res.status(400).json({
                success: false,
                message: 'URL tidak sah.'
            });
        }

        const c=await pool.getConnection();
        try{
        await c.beginTransaction();
        if(menu_scope==='company')await lockCurrentAdmin(c,user);
        if(parentId!=null&&!await access.manageable(c,user,parentId))throw roles.error(403,'Parent folder access changed.');
        let cfg,mg,permissionMode;try{
        permissionMode=access.permissionMode(menu_scope,parentId,req.body);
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
                menu_icon || 'folder',
                finalType,
                finalUrl,
                orderRows[0].next_order, ...cfg, ...mg, permissionMode
            ]
        );

        if(menu_scope==='company')await roles.audit(c,user.company_id,user.id,null,'workspace_permissions_created',{folder_id:insert.insertId,permission_mode:permissionMode,visibility:cfg[0],viewers:cfg[1],manage_mode:mg[0],managers:mg[1]});
        await c.commit();
        }catch(e){await c.rollback().catch(()=>{});throw e;}finally{c.release();}

        res.json({
            success: true,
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

        if (!await canManageMenu(user, menu)) {
            return res.status(403).json({
                success: false,
                message: 'Tiada kebenaran mengubah menu ini.'
            });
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
        const finalIcon = menu_icon || menu.menu_icon;
        const finalUrl = target_url === undefined
            ? menu.target_url
            : (target_url || null);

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

        if (!await canManageMenu(user, rows[0])) {
            return res.status(403).json({
                success: false,
                message: 'Tiada kebenaran memadam menu ini.'
            });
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

        await pool.query(
            `DELETE FROM sidebar_menus WHERE id = ?`,
            [menuId]
        );

        res.json({
            success: true,
            message: 'Menu berjaya dipadam.'
        });

    } catch (err) {

        console.error('Sidebar DELETE Error:', err);

        res.status(500).json({
            success: false,
            message: 'Gagal memadam menu.'
        });

    }

});


// =====================================
// PUT: Move Folder (Drag & Drop)
// =====================================
router.put('/move/:id', async (req, res) => {
    try {
        const user = await getCurrentUser(req);
        if (!user) return res.status(401).json({ success: false, message: 'Sila login dahulu.' });

        const menuId = Number(req.params.id);
        const rawParentId = req.body.parent_id;
        const parentId = rawParentId === null || rawParentId === '' || rawParentId === undefined
            ? null : Number(rawParentId);

        if (!Number.isSafeInteger(menuId) || menuId <= 0 ||
            (parentId !== null && (!Number.isSafeInteger(parentId) || parentId <= 0))) {
            return res.status(400).json({ success: false, message: 'Folder destinasi tidak sah.' });
        }

        const [sourceRows] = await pool.query(
            `SELECT * FROM sidebar_menus WHERE id = ? AND is_active = 1`, [menuId]
        );
        if (!sourceRows.length) return res.status(404).json({ success: false, message: 'Folder asal tidak dijumpai.' });
        const source = sourceRows[0];
        if (source.menu_type !== 'folder') {
            return res.status(400).json({ success: false, message: 'Hanya folder boleh dipindahkan melalui fungsi ini.' });
        }
        if (!await canManageMenu(user, source) || source.parent_id!=null || source.access_visibility!=='all') {
            return res.status(403).json({ success: false, message: 'Tiada kebenaran memindahkan folder ini.' });
        }

        let destination = null;
        if (parentId !== null) {
            if (parentId === menuId) {
                return res.status(400).json({ success: false, message: 'Folder tidak boleh dipindahkan ke dalam dirinya sendiri.' });
            }
            const [destinationRows] = await pool.query(
                `SELECT * FROM sidebar_menus WHERE id = ? AND menu_type = 'folder' AND is_active = 1`, [parentId]
            );
            if (!destinationRows.length) return res.status(404).json({ success: false, message: 'Folder destinasi tidak dijumpai.' });
            destination = destinationRows[0];
            if (!await canManageMenu(user, destination) ||
                destination.menu_scope !== source.menu_scope ||
                (source.menu_scope === 'company' && Number(destination.company_id) !== Number(source.company_id)) ||
                (source.menu_scope === 'personal' && Number(destination.user_id) !== Number(source.user_id))) {
                return res.status(403).json({ success: false, message: 'Folder destinasi bukan dalam ruang kerja yang sama atau tiada kebenaran.' });
            }

            // Walk up the destination ancestry to prevent circular folder structures.
            let ancestorId = parentId;
            const visited = new Set();
            while (ancestorId !== null) {
                if (ancestorId === menuId) {
                    return res.status(400).json({ success: false, message: 'Folder tidak boleh dipindahkan ke dalam subfoldernya sendiri.' });
                }
                if (visited.has(ancestorId)) {
                    return res.status(409).json({ success: false, message: 'Struktur folder sedia ada tidak sah.' });
                }
                visited.add(ancestorId);
                const [ancestorRows] = await pool.query(
                    `SELECT parent_id FROM sidebar_menus WHERE id = ? AND is_active = 1`, [ancestorId]
                );
                if (!ancestorRows.length) break;
                ancestorId = ancestorRows[0].parent_id === null ? null : Number(ancestorRows[0].parent_id);
            }
        }

        const ownerColumn = source.menu_scope === 'company' ? 'company_id' : 'user_id';
        const ownerId = source.menu_scope === 'company' ? source.company_id : source.user_id;
        const [orderRows] = await pool.query(
            `SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_order
             FROM sidebar_menus WHERE menu_scope = ? AND parent_id <=> ? AND ${ownerColumn} = ?`,
            [source.menu_scope, parentId, ownerId]
        );
        await pool.query(
            `UPDATE sidebar_menus SET parent_id = ?, sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [parentId, orderRows[0].next_order, menuId]
        );

        return res.json({ success: true, message: 'Folder berjaya dipindahkan.' });
    } catch (err) {
        console.error('Sidebar MOVE Error:', err);
        return res.status(500).json({ success: false, message: 'Gagal memindahkan folder.' });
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
