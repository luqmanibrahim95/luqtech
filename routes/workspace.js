const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const router = express.Router();
const pool = require('../db/db');
const access = require('./workspace_access');
const {isFlowchart} = require('../utils/flowchart');
const {isDocument}=require('../utils/document');
const entryMutations=require('../utils/workspace_entry_mutations');

const STORAGE_DIR = path.join(__dirname, '..', 'storage', 'workspace');
fs.mkdirSync(STORAGE_DIR, { recursive: true });
router.use('/forms',require('./luqform').createFormRouter(pool,STORAGE_DIR));

const allowedMimeTypes = new Set([
  'application/pdf', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain', 'text/csv', 'image/png', 'image/jpeg', 'image/webp'
]);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, STORAGE_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().slice(0, 12);
    cb(null, `${crypto.randomUUID()}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!allowedMimeTypes.has(file.mimetype)) return cb(new Error('Jenis fail ini belum disokong.'));
    cb(null, true);
  }
});

async function getUser(req) {
  if (!req.user?.id) return null;
  const [rows] = await pool.query(
    'SELECT id, company_id, is_admin, status FROM users WHERE id = ?', [req.user.id]
  );
  if (!rows.length || rows[0].status !== 'active') return null;
  return rows[0];
}

function canAccessMenu(user, menu) {
  if (!user || !menu) return false;
  if (menu.menu_scope === 'company') {
    return !!user.company_id && Number(user.company_id) === Number(menu.company_id);
  }
  return menu.menu_scope === 'personal' && Number(menu.user_id) === Number(user.id);
}

async function getAccessibleFolder(user, menuId) {
  const [rows] = await pool.query(
    `SELECT id, company_id, user_id, menu_scope, menu_name, menu_icon, parent_id
     FROM sidebar_menus WHERE id = ? AND menu_type = 'folder' AND is_active = 1`,
    [menuId]
  );
  if (!rows.length || !await access.allowed(pool,user,menuId)) return null;
  return rows[0];
}

function safeError(res, err, fallback) {
  console.error('Workspace API Error:', err);
  return res.status(500).json({ success: false, message: fallback });
}

// GET /api/workspace/:menuId — folder contents
router.get('/:menuId', async (req, res) => {
  try {
    const user = await getUser(req);
    if (!user) return res.status(401).json({ success: false, message: 'Sila login dahulu.' });
    const menuId = Number(req.params.menuId);
    if (!Number.isSafeInteger(menuId) || menuId <= 0) return res.status(400).json({ success: false, message: 'Folder tidak sah.' });
    const folder = await getAccessibleFolder(user, menuId);
    if (!folder) return res.status(404).json({ success: false, message: 'Folder tidak dijumpai atau tiada akses.' });

    const [folders] = await pool.query(
      `SELECT id, company_id, user_id, menu_name, menu_icon, menu_scope, parent_id
       FROM sidebar_menus
       WHERE parent_id = ? AND menu_type = 'folder' AND is_active = 1
       ORDER BY sort_order, id`, [menuId]
    );
    const visibleFolders = []; for(const item of folders) if(await access.allowed(pool,user,item.id)) visibleFolders.push(item);
    const [items] = await pool.query(
      `SELECT id, item_type, item_name, mime_type, file_size, created_at, updated_at
       FROM workspace_items WHERE menu_id = ? ORDER BY item_type, item_name`, [menuId]
    );
    // Use the same ownership tree and effective visibility as the sidebar.
    // Diagram contents are never included in this folder listing.
    const ctx = await access.context(pool,user);
    const tree = await access.menus(pool,user);
    const map = new Map(tree.map(m=>[String(m.id),m]));
    const flowcharts = tree.filter(m=>isFlowchart(m)&&String(m.parent_id)===String(menuId)&&access.treeVisible(ctx,m,map))
      .map(m=>({id:m.id,menu_name:m.menu_name,menu_icon:m.menu_icon,menu_scope:m.menu_scope,
        parent_id:m.parent_id,menu_type:m.menu_type,target_url:m.target_url,updated_at:m.updated_at,
        can_manage:access.treeManage(user,m,map)}));
    const documents = tree.filter(m=>isDocument(m)&&String(m.parent_id)===String(menuId)&&access.treeVisible(ctx,m,map))
      .map(m=>({id:m.id,menu_name:m.menu_name,menu_icon:m.menu_icon,menu_scope:m.menu_scope,parent_id:m.parent_id,menu_type:m.menu_type,target_url:m.target_url,updated_at:m.updated_at,can_manage:access.treeManage(user,m,map)}));
    res.json({ success: true, folder, folders: visibleFolders, flowcharts, documents, items, can_manage:await access.contentManageable(pool,user,menuId) });
  } catch (err) { return safeError(res, err, 'Gagal memuatkan kandungan Workspace.'); }
});


// PUT /api/workspace/items/:itemId/move — move a file or note without re-uploading
router.put('/items/:itemId/move', async (req, res) => {
  try {
    const user = await getUser(req);
    if (!user) return res.status(401).json({ success: false, message: 'Sila login dahulu.' });

    const itemId = Number(req.params.itemId);
    const destinationId = Number(req.body.menu_id);
    const expectedSource = req.body.expected_menu_id;
    if(expectedSource!==undefined&&(!Number.isSafeInteger(expectedSource)||expectedSource<=0))return res.status(400).json({success:false,message:'Invalid source folder.'});
    if (!Number.isSafeInteger(itemId) || itemId <= 0 ||
        !Number.isSafeInteger(destinationId) || destinationId <= 0) {
      return res.status(400).json({ success: false, message: 'Item atau folder destinasi tidak sah.' });
    }

    const [itemRows] = await pool.query(
      `SELECT wi.id, wi.item_type, wi.menu_id, sm.company_id AS source_company_id,
              sm.user_id AS source_user_id, sm.menu_scope AS source_scope
       FROM workspace_items wi
       JOIN sidebar_menus sm ON sm.id = wi.menu_id
       WHERE wi.id = ? AND sm.is_active = 1`, [itemId]
    );
    if (!itemRows.length) return res.status(404).json({ success: false, message: 'Fail atau nota tidak dijumpai.' });
    const item = itemRows[0];
    if (!await access.allowed(pool,user,item.menu_id)) return res.status(404).json({ success: false, message: 'Item tidak dijumpai atau tiada akses.' });

    if(expectedSource!==undefined&&Number(item.menu_id)!==expectedSource)return res.status(409).json({success:false,message:'Item location changed. Refresh and try again.'});
    const destination = await getAccessibleFolder(user, destinationId);
    if (!destination) return res.status(404).json({ success: false, message: 'Folder destinasi tidak dijumpai atau tiada akses.' });

    const sameWorkspace = destination.menu_scope === item.source_scope &&
      (item.source_scope === 'company'
        ? Number(destination.company_id) === Number(item.source_company_id)
        : Number(destination.user_id) === Number(item.source_user_id));
    if (!sameWorkspace) {
      return res.status(403).json({ success: false, message: 'Item hanya boleh dipindahkan dalam Workspace yang sama.' });
    }
    if (item.source_scope === 'company' && (!await access.contentManageable(pool,user,item.menu_id) || !await access.contentManageable(pool,user,destinationId))) {
      return res.status(403).json({ success: false, message: 'Manage permission required for both folders.' });
    }
    if (Number(item.menu_id) === destinationId) {
      return res.json({ success: true, message: 'Item sudah berada dalam folder ini.' });
    }

    const [updated]=await pool.query(
      `UPDATE workspace_items SET menu_id = ?, company_id = ?, user_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND menu_id = ?`,
      [destinationId,
       destination.menu_scope === 'company' ? destination.company_id : null,
       destination.menu_scope === 'personal' ? user.id : null,
       itemId,item.menu_id]
    );
    if(updated.affectedRows!==1)return res.status(409).json({success:false,message:'Item location changed. Refresh and try again.'});
    return res.json({ success: true, message: 'Item berjaya dipindahkan.' });
  } catch (err) {
    return safeError(res, err, 'Gagal memindahkan item.');
  }
});

// POST /api/workspace/:menuId/notes — create a note
router.post('/:menuId/notes', async (req, res) => {
  try {
    const user = await getUser(req);
    if (!user) return res.status(401).json({ success: false, message: 'Sila login dahulu.' });
    const menuId = Number(req.params.menuId);
    const folder = await getAccessibleFolder(user, menuId);
    if (!folder) return res.status(404).json({ success: false, message: 'Folder tidak dijumpai atau tiada akses.' });
    if(!await access.contentManageable(pool,user,menuId))return res.status(403).json({success:false,message:'Manage permission required for this folder.'});
    const name = typeof req.body.item_name === 'string' ? req.body.item_name.trim() : '';
    const content = typeof req.body.note_content === 'string' ? req.body.note_content : '';
    if (!name || name.length > 150 || !content.trim() || content.length > 100000) {
      return res.status(400).json({ success: false, message: 'Nama dan kandungan nota diperlukan. Had kandungan ialah 100,000 aksara.' });
    }
    await pool.query(
      `INSERT INTO workspace_items (menu_id, company_id, user_id, item_type, item_name, note_content)
       VALUES (?, ?, ?, 'note', ?, ?)`,
      [menuId, folder.menu_scope === 'company' ? folder.company_id : null,
       folder.menu_scope === 'personal' ? user.id : null, name, content]
    );
    res.json({ success: true, message: 'Nota berjaya disimpan.' });
  } catch (err) { return safeError(res, err, 'Gagal menyimpan nota.'); }
});

// POST /api/workspace/:menuId/upload — upload a private workspace file
router.post('/:menuId/upload', async (req,res,next)=>{
  try{
    const user=await getUser(req);
    if(!user)return res.status(401).json({success:false,message:'Sila login dahulu.'});
    const menuId=Number(req.params.menuId);
    if(!Number.isSafeInteger(menuId)||menuId<=0)return res.status(400).json({success:false,message:'Folder tidak sah.'});
    if(!await getAccessibleFolder(user,menuId))return res.status(404).json({success:false,message:'Folder tidak dijumpai atau tiada akses.'});
    if(!await access.contentManageable(pool,user,menuId))return res.status(403).json({success:false,message:'Manage permission required for this folder.'});
    return next();
  }catch(err){return safeError(res,err,'Gagal menyemak akses folder.');}
}, (req, res) => {
  upload.single('workspace_file')(req, res, async err => {
    if (err) return res.status(400).json({ success: false, message: err.message || 'Upload gagal.' });
    let savedFile = req.file;
    try {
      const user = await getUser(req);
      if (!user) {
        if (savedFile) fs.unlink(savedFile.path, () => {});
        return res.status(401).json({ success: false, message: 'Sila login dahulu.' });
      }
      const menuId = Number(req.params.menuId);
      const folder = await getAccessibleFolder(user, menuId);
      if (!folder) {
        if (savedFile) fs.unlink(savedFile.path, () => {});
        return res.status(404).json({ success: false, message: 'Folder tidak dijumpai atau tiada akses.' });
      }
      if(!await access.contentManageable(pool,user,menuId)){if(savedFile)fs.unlink(savedFile.path,()=>{});return res.status(403).json({success:false,message:'Manage permission required for this folder.'});}
      if (!savedFile) return res.status(400).json({ success: false, message: 'Sila pilih fail.' });
      const displayName = path.basename(savedFile.originalname).slice(0, 180);
      await pool.query(
        `INSERT INTO workspace_items
         (menu_id, company_id, user_id, item_type, item_name, file_name, mime_type, file_size, storage_path)
         VALUES (?, ?, ?, 'file', ?, ?, ?, ?, ?)`,
        [menuId, folder.menu_scope === 'company' ? folder.company_id : null,
         folder.menu_scope === 'personal' ? user.id : null, displayName,
         savedFile.originalname, savedFile.mimetype, savedFile.size, savedFile.filename]
      );
      res.json({ success: true, message: 'Fail berjaya dimuat naik.' });
    } catch (uploadErr) {
      if (savedFile) fs.unlink(savedFile.path, () => {});
      return safeError(res, uploadErr, 'Gagal menyimpan fail.');
    }
  });
});

// GET /api/workspace/note/:itemId — read a note with folder access check
router.get('/note/:itemId', async (req, res) => {
  try {
    const user = await getUser(req);
    if (!user) return res.status(401).json({ success: false, message: 'Sila login dahulu.' });
    const itemId = Number(req.params.itemId);
    const [rows] = await pool.query(
      `SELECT wi.id, wi.menu_id, wi.item_name, wi.note_content, sm.company_id AS folder_company_id,
              sm.user_id AS folder_user_id, sm.menu_scope
       FROM workspace_items wi JOIN sidebar_menus sm ON sm.id = wi.menu_id
       WHERE wi.id = ? AND wi.item_type = 'note'`, [itemId]
    );
    if (!rows.length || !await access.allowed(pool,user,rows[0].menu_id)) return res.status(404).json({ success: false, message: 'Nota tidak dijumpai.' });
    res.set('Cache-Control','private, no-store');
    res.json({ success: true, note: rows[0], revision: entryMutations.noteRevision(rows[0]),
      can_manage: await access.contentManageable(pool,user,rows[0].menu_id) });
  } catch (err) { return safeError(res, err, 'Gagal membuka nota.'); }
});

// GET /api/workspace/preview/:itemId — authenticated inline PDF and raster image preview
router.get('/preview/:itemId', async (req, res) => {
  try {
    const user = await getUser(req);
    if (!user) return res.status(401).send('Sila login dahulu.');
    const itemId = Number(req.params.itemId);
    if (!Number.isSafeInteger(itemId) || itemId <= 0) return res.status(400).send('Fail tidak sah.');
    const [rows] = await pool.query(
      `SELECT wi.*, sm.company_id AS folder_company_id, sm.user_id AS folder_user_id, sm.menu_scope
       FROM workspace_items wi JOIN sidebar_menus sm ON sm.id = wi.menu_id
       WHERE wi.id = ? AND wi.item_type = 'file' AND sm.is_active = 1`, [itemId]
    );
    if (!rows.length || !await access.allowed(pool,user,rows[0].menu_id)) return res.status(404).send('Fail tidak dijumpai.');
    const mime = rows[0].mime_type;
    // Never inline active content (HTML, SVG, etc.) or trust the filename.
    if (!['application/pdf','image/png','image/jpeg','image/webp'].includes(mime)) {
      return res.status(415).send('Preview tersedia untuk PDF, PNG, JPEG dan WebP sahaja.');
    }
    const filePath = path.join(STORAGE_DIR, path.basename(rows[0].storage_path || ''));
    if (!fs.existsSync(filePath)) return res.status(404).send('Fail fizikal tidak dijumpai.');
    res.set({
      'Content-Type': mime,
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store'
    });
    res.sendFile(filePath);
  } catch (err) {
    console.error('Workspace preview error:', err);
    res.status(500).send('Gagal memaparkan fail.');
  }
});

// GET /api/workspace/download/:itemId — authenticated download
router.get('/download/:itemId', async (req, res) => {
  try {
    const user = await getUser(req);
    if (!user) return res.status(401).send('Sila login dahulu.');
    const itemId = Number(req.params.itemId);
    const [rows] = await pool.query(
      `SELECT wi.*, sm.company_id AS folder_company_id, sm.user_id AS folder_user_id, sm.menu_scope
       FROM workspace_items wi JOIN sidebar_menus sm ON sm.id = wi.menu_id
       WHERE wi.id = ? AND wi.item_type = 'file' AND sm.is_active = 1`, [itemId]
    );
    if (!rows.length || !await access.allowed(pool,user,rows[0].menu_id)) return res.status(404).send('Fail tidak dijumpai.');
    const filePath = path.join(STORAGE_DIR, path.basename(rows[0].storage_path || ''));
    if (!fs.existsSync(filePath)) return res.status(404).send('Fail fizikal tidak dijumpai.');
    res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
    res.download(filePath, rows[0].file_name || rows[0].item_name);
  } catch (err) { console.error('Workspace download error:', err); res.status(500).send('Gagal memuat turun fail.'); }
});

// POST is read-only here: JSON selection avoids URL length limits; the
// subscription and origin middleware still run before this route.
const archiveDownloads=new Set();
router.post('/:menuId/download-entries',async(req,res)=>{
  let actorKey,claimed=false;
  const controller=new AbortController();
  const onClose=()=>{if(!res.writableFinished)controller.abort();};
  res.once('close',onClose);
  try{
    const user=await getUser(req);
    if(!user)return res.status(401).json({success:false,message:'Please sign in.'});
    actorKey=String(user.id);
    if(archiveDownloads.has(actorKey)||archiveDownloads.size>=4)
      return res.status(429).json({success:false,message:'Another ZIP download is running. Please try again shortly.'});
    archiveDownloads.add(actorKey);claimed=true;
    const {planDownload,verifyPlanAccess,streamDownload}=require('../utils/workspace_download');
    const plan=await planDownload(pool,user,Number(req.params.menuId),req.body,STORAGE_DIR,controller.signal);
    const latest=await getUser(req);
    if(!latest||String(latest.company_id)!==String(user.company_id))
      return res.status(403).json({success:false,message:'Account access changed. Please sign in again.'});
    await verifyPlanAccess(pool,latest,plan,controller.signal);
    controller.signal.throwIfAborted();
    res.attachment(plan.filename);
    res.set({'Content-Type':'application/zip','Content-Length':String(plan.length),
      'X-Luqtech-Archive-Name':encodeURIComponent(plan.filename),'X-Luqtech-Archive-Length':String(plan.length),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
    await streamDownload(plan,res,controller.signal);
  }catch(e){
    if(controller.signal.aborted||res.destroyed)return;
    if(res.headersSent){res.destroy();return;}
    if(e.status)return res.status(e.status).json({success:false,message:e.message});
    return safeError(res,e,'Unable to prepare ZIP download. Please try again.');
  }finally{
    res.removeListener('close',onClose);
    if(claimed)archiveDownloads.delete(actorKey);
  }
});

// Explicit, location-bound mutations for the Workspace context menu.
router.post('/:menuId/copy-entries',async(req,res)=>{
  try{
    const user=await getUser(req);
    if(!user)return res.status(401).json({success:false,message:'Please sign in.'});
    res.json(await require('../utils/workspace_entries_copy').copyEntries(pool,user,Number(req.params.menuId),req.body,STORAGE_DIR));
  }catch(e){
    if(e.status)return res.status(e.status).json({success:false,message:e.message});
    return safeError(res,e,'Copy outcome could not be confirmed. Refresh before retrying.');
  }
});
router.post('/:menuId/delete-entry',async(req,res)=>{
  try{
    const user=await getUser(req);
    if(!user)return res.status(401).json({success:false,message:'Please sign in.'});
    res.json(await entryMutations.deleteEntry(pool,user,Number(req.params.menuId),req.body,STORAGE_DIR));
  }catch(e){
    if(e.status)return res.status(e.status).json({success:false,message:e.message});
    return safeError(res,e,'Deletion outcome could not be confirmed. Refresh before retrying.');
  }
});
router.put('/:menuId/items/:itemId/rename',async(req,res)=>{
  try{
    const user=await getUser(req);
    if(!user)return res.status(401).json({success:false,message:'Please sign in.'});
    res.json(await entryMutations.renameEntry(pool,user,Number(req.params.menuId),Number(req.params.itemId),req.body));
  }catch(e){
    if(e.status)return res.status(e.status).json({success:false,message:e.message});
    return safeError(res,e,'Rename outcome could not be confirmed. Refresh before retrying.');
  }
});

// PUT /api/workspace/:menuId/notes/:itemId — edit an existing note in place
router.put('/:menuId/notes/:itemId',async(req,res)=>{
  try{
    const user=await getUser(req);
    if(!user)return res.status(401).json({success:false,message:'Please sign in.'});
    res.json(await entryMutations.updateNote(pool,user,Number(req.params.menuId),Number(req.params.itemId),req.body));
  }catch(e){
    if(e.status)return res.status(e.status).json({success:false,message:e.message});
    return safeError(res,e,'Unable to confirm the note update. Check the latest note before retrying.');
  }
});

// DELETE /api/workspace/items/:itemId — delete a note or file
router.delete('/items/:itemId', async (req, res) => {
  try {
    const user = await getUser(req);
    if (!user) return res.status(401).json({ success: false, message: 'Sila login dahulu.' });
    const itemId = Number(req.params.itemId);
    const [rows] = await pool.query(
      `SELECT wi.*, sm.company_id AS folder_company_id, sm.user_id AS folder_user_id, sm.menu_scope
       FROM workspace_items wi JOIN sidebar_menus sm ON sm.id = wi.menu_id WHERE wi.id = ?`, [itemId]
    );
    if (!rows.length || !await access.allowed(pool,user,rows[0].menu_id)) return res.status(404).json({ success: false, message: 'Item tidak dijumpai.' });
    if (rows[0].menu_scope === 'company' && !await access.contentManageable(pool,user,rows[0].menu_id)) {
      return res.status(403).json({ success: false, message: 'Manage permission required for this folder.' });
    }
    await pool.query('DELETE FROM workspace_items WHERE id = ?', [itemId]);
    if (rows[0].storage_path) fs.unlink(path.join(STORAGE_DIR, path.basename(rows[0].storage_path)), () => {});
    res.json({ success: true, message: 'Item berjaya dipadam.' });
  } catch (err) { return safeError(res, err, 'Gagal memadam item.'); }
});

module.exports = router;
