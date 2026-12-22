// routes/company.js
const express = require('express');
const pool = require('../db/db');
const { generateCompanyCode } = require('../utils/helpers');
const parseUser = require('../middleware/parseUser');
const {lockCompany,removeGrantForDeparture}=require('../utils/billing_admins');
const memberError=(status,message)=>Object.assign(Error(message),{status});

const router = express.Router();

router.use(parseUser);

// GET /api/search-company
router.get('/search-company', async (req, res) => {
  const q = req.query.q;

  if (!q || q.length < 2) {
    return res.json([]);
  }

  try {
    const [rows] = await pool.query(
      `SELECT company_name FROM companies WHERE company_name LIKE ? LIMIT 10`,
      [`%${q}%`]
    );
    const results = rows.map(row => ({ name: row.company_name }));
    res.json(results);
  } catch (error) {
    console.error('Error search company:', error);
    res.status(500).json({ message: 'Ralat server 😢' });
  }
});

// POST /api/register-company
router.post('/register-company', async (req, res) => {
  const { company_name, address = '', phone = '', email = '' } = req.body;
  const user = req.user;
  const userId = user?.id;

  if (!userId) {
    return res.status(401).json({ success: false, message: 'Pengguna tidak sah.' });
  }

  let connection;
  try {
    connection=await pool.getConnection();
    await connection.beginTransaction();
    const [accounts]=await connection.query('SELECT company_id,email_verified,status FROM users WHERE id=? FOR UPDATE',[userId]);
    if(!accounts.length||Number(accounts[0].email_verified)!==1||accounts[0].status!=='active')throw memberError(403,'Invalid account.');
    if(accounts[0].company_id)throw memberError(409,'Leave your current company first.');
    const [existing] = await connection.query('SELECT id FROM companies WHERE company_name = ?', [company_name]);
    if (existing.length > 0) {
      throw memberError(409,'Nama syarikat sudah wujud.');
    }

    const [insertResult] = await connection.query(
      `INSERT INTO companies (company_name, address, phone, email, company_code, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        company_name,
        address,
        phone,
        email,
        generateCompanyCode(company_name),
        userId
      ]
    );

    const newCompanyId = insertResult.insertId;

    await connection.query(
      `UPDATE users SET company_id = ?, is_admin = 1 WHERE id = ?`,
      [newCompanyId, userId]
    );

    const [assigned]=await connection.query('SELECT company_id FROM users WHERE id=?',[userId]);
    if(String(assigned[0]?.company_id)!==String(newCompanyId))throw memberError(409,'Database company ID capacity requires review.');
    // New companies have one initial selected admin; additional admins may be selected later.
    await connection.query('DELETE FROM luqtech_billing_admins WHERE user_id=?',[userId]);
    await connection.query('INSERT INTO luqtech_billing_admins(company_id,user_id) VALUES (?,?)',[newCompanyId,userId]);
    await connection.commit();

    const updatedUser = {
      id: userId,
      fullname: user.fullname,
      email: user.email,
      company_id: newCompanyId,
      company_name: company_name,
      is_admin: 1,
      auth_version: user.auth_version
    };

    res.clearCookie('user', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'Strict',
      path: '/'
    });

    res.cookie('user', JSON.stringify(updatedUser), {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'Strict',
      signed: true,
      path: '/'
    });

    res.json({ success: true, message: 'Syarikat berjaya didaftarkan dan anda kini admin!' });
  } catch (err) {
    if(connection)await connection.rollback().catch(()=>{});
    console.error('Error register company:', err);
    res.status(err.status||500).json({ success: false, message: err.status?err.message:'Ralat server.' });
  }finally{if(connection)connection.release();}
});

// POST /api/join-request
router.post('/join-request', async (req, res) => {
  const { company_name } = req.body;
  const user = req.user;

  if (!user || !user.id) {
    return res.status(401).json({ success: false, message: 'Sesi tidak sah.' });
  }

  try {
    // Cari ID syarikat berdasarkan nama
    const [company] = await pool.query('SELECT id FROM companies WHERE company_name = ?', [company_name]);

    if (company.length === 0) {
      return res.status(404).json({ success: false, message: 'Syarikat tidak dijumpai.' });
    }

    const companyId = company[0].id;

    // Check kalau sudah pernah minta
    const [existing] = await pool.query(
      'SELECT id FROM join_requests WHERE user_id = ? AND company_id = ? AND status = "pending"',
      [user.id, companyId]
    );

    if (existing.length > 0) {
      return res.status(409).json({ success: false, message: 'Permintaan sudah dihantar.' });
    }

    // Masukkan permintaan baru
    await pool.query(
      'INSERT INTO join_requests (user_id, company_id) VALUES (?, ?)',
      [user.id, companyId]
    );

    res.json({ success: true, message: 'Permintaan telah dihantar untuk semakan.' });
  } catch (err) {
    console.error('Error join-request:', err);
    res.status(500).json({ success: false, message: 'Ralat server.' });
  }
});

// GET /api/join-requests → untuk admin tengok semua permintaan syarikat dia
router.get('/join-requests', async (req, res) => {
  const user = req.user;

  if (!user || !user.is_admin || !user.company_id) {
    return res.status(403).json({ success: false, message: 'Tidak dibenarkan.' });
  }

  try {
    const [rows] = await pool.query(
    `SELECT jr.id AS request_id, CONCAT(u.first_name, ' ', u.last_name) AS fullname, u.email
    FROM join_requests jr
    JOIN users u ON jr.user_id = u.id
    WHERE jr.company_id = ? AND jr.status = 'pending'`,
    [user.company_id]
    );

    res.json({ success: true, requests: rows });
  } catch (err) {
    console.error('Error fetch join-requests:', err);
    res.status(500).json({ success: false, message: 'Ralat server.' });
  }
});

// POST /api/approve-request → untuk admin lulus / tolak permintaan
router.post('/approve-request', async (req, res) => {
  const { request_id, approve } = req.body;
  const user = req.user;
  if(!user||Number(user.is_admin)!==1||!user.company_id)return res.status(403).json({success:false,message:'Tidak dibenarkan.'});
  let c;
  try {
    c=await pool.getConnection();await c.beginTransaction();await lockCompany(c,user.company_id);
    const [actors]=await c.query("SELECT id FROM users WHERE id=? AND company_id=? AND is_admin='1' AND email_verified=1 AND status='active' FOR UPDATE",[user.id,user.company_id]);
    if(!actors.length)throw memberError(403,'Tidak dibenarkan.');
    const [rows]=await c.query("SELECT * FROM join_requests WHERE id=? AND company_id=? AND status='pending' FOR UPDATE",[request_id,user.company_id]);
    if(!rows.length)throw memberError(404,'Permintaan tidak dijumpai.');
    if(approve){
      const [applicants]=await c.query('SELECT company_id,email_verified,status FROM users WHERE id=? FOR UPDATE',[rows[0].user_id]);
      if(!applicants.length||applicants[0].company_id||Number(applicants[0].email_verified)!==1||applicants[0].status!=='active')throw memberError(409,'Applicant must be active, verified and not already in a company.');
      await c.query('DELETE FROM luqtech_billing_admins WHERE user_id=?',[rows[0].user_id]);
      await c.query('UPDATE users SET company_id=?,is_admin=NULL WHERE id=?',[user.company_id,rows[0].user_id]);
      const [assigned]=await c.query('SELECT company_id FROM users WHERE id=?',[rows[0].user_id]);
      if(String(assigned[0]?.company_id)!==String(user.company_id))throw memberError(409,'Database company ID capacity requires review.');
    }
    await c.query('UPDATE join_requests SET status=? WHERE id=?',[approve?'approved':'rejected',request_id]);
    await c.commit();res.json({success:true});
  }catch(err){if(c)await c.rollback().catch(()=>{});console.error('Error approve-request:',err);res.status(err.status||500).json({success:false,message:err.status?err.message:'Ralat server.'});}finally{if(c)c.release();}
});

// POST /api/leave-company
router.post('/leave-company', async (req,res)=>{
  const user=req.user;
  if(!user?.id)return res.status(401).json({success:false,message:'Sesi tidak sah.'});
  let c;
  try{
    c=await pool.getConnection();await c.beginTransaction();
    if(user.company_id)await lockCompany(c,user.company_id);
    const [rows]=await c.query('SELECT company_id FROM users WHERE id=? FOR UPDATE',[user.id]);
    if(!rows.length||String(rows[0].company_id||'')!==String(user.company_id||''))throw memberError(409,'Company membership changed. Refresh and retry.');
    if(user.company_id)await removeGrantForDeparture(c,user.company_id,user.id,user.id);
    await c.query('DELETE FROM luqtech_billing_admins WHERE user_id=?',[user.id]);
    await c.query('UPDATE users SET company_id=NULL,is_admin=NULL,auth_version=COALESCE(auth_version,0)+1 WHERE id=?',[user.id]);
    await c.commit();res.clearCookie('user',{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'Strict',path:'/'});res.json({success:true});
  }catch(err){if(c)await c.rollback().catch(()=>{});console.error('Error leave company:',err);res.status(err.status||500).json({success:false,message:err.status?err.message:'Ralat server.'});}finally{if(c)c.release();}
});

// GET /api/company-members → senarai pengguna dalam syarikat
router.get('/company-members', async (req, res) => {
  const user = req.user;

  if (!user || !user.is_admin || !user.company_id) {
    return res.status(403).json({ success: false, message: 'Tidak dibenarkan.' });
  }

  try {
    const [rows] = await pool.query(
      `SELECT id, CONCAT(first_name, ' ', last_name) AS fullname, email, is_admin
       FROM users
       WHERE company_id = ?`,
      [user.company_id]
    );

    res.json({ success: true, members: rows });
  } catch (err) {
    console.error('Error fetch company members:', err);
    res.status(500).json({ success: false, message: 'Ralat server.' });
  }
});

// Offboarding: never delete user accounts, menus or files.
const { treeManage } = require('./workspace_access');
async function offboard(req, res, demote) {
  const actor = req.user;
  const targetId = String(req.body.user_id || '');
  if (!actor || Number(actor.is_admin) !== 1 || !actor.company_id)
    return res.status(403).json({success:false,message:'Akses ditolak.'});
  if (!/^\d+$/.test(targetId) || targetId === String(actor.id))
    return res.status(400).json({success:false,message:'Invalid target or self-offboarding.'});
  let c;
  try {
    c = await pool.getConnection();
    await c.beginTransaction();
    await lockCompany(c,actor.company_id);
    const [users] = await c.query('SELECT id, company_id, is_admin, status FROM users WHERE company_id=? ORDER BY id FOR UPDATE',[actor.company_id]);
    const admins = users.filter(u=>Number(u.is_admin)===1 && u.status==='active');
    const target = users.find(u=>String(u.id)===targetId);
    if (!admins.some(u=>String(u.id)===String(actor.id)) || !target || (Number(target.is_admin)===1)!==demote)
      throw Object.assign(Error('Invalid member or administrator permission.'),{status:403});
    const remaining = admins.filter(u=>String(u.id)!==targetId);
    if (!remaining.length) throw Object.assign(Error('At least one active administrator is required.'),{status:409});
    const [menus] = await c.query("SELECT * FROM sidebar_menus WHERE company_id=? AND menu_scope='company' FOR UPDATE",[actor.company_id]);
    const map = new Map(menus.map(m=>[String(m.id),m]));
    const blocked = menus.filter(m=>!remaining.some(u=>treeManage(u,m,map)));
    if (blocked.length) throw Object.assign(Error('Folder handover required. Assign another administrator in Manage Workspace first: '+blocked.map(m=>m.menu_name).join(', ')),{status:409});
    for (const m of menus) {
      const managers = JSON.parse(m.manage_targets || '[]').map(String);
      const viewers = JSON.parse(m.access_targets || '[]').map(String);
      if (managers.includes(targetId)) await c.query('UPDATE sidebar_menus SET manage_targets=? WHERE id=? AND company_id=?',[JSON.stringify(managers.filter(id=>id!==targetId)),m.id,actor.company_id]);
      if (!demote && m.access_visibility==='members' && viewers.includes(targetId)) await c.query('UPDATE sidebar_menus SET access_targets=? WHERE id=? AND company_id=?',[JSON.stringify(viewers.filter(id=>id!==targetId)),m.id,actor.company_id]);
    }
    await removeGrantForDeparture(c,actor.company_id,actor.id,targetId);
    await c.query(demote ? 'UPDATE users SET is_admin=NULL, auth_version=COALESCE(auth_version,0)+1 WHERE id=? AND company_id=?' : 'UPDATE users SET company_id=NULL, is_admin=NULL, auth_version=COALESCE(auth_version,0)+1 WHERE id=? AND company_id=?',[targetId,actor.company_id]);
    await c.commit();
    res.json({success:true});
  } catch(err) {
    if(c) await c.rollback();
    console.error('Offboarding:',err);
    res.status(err.status || 500).json({success:false,message:err.status?err.message:'Offboarding failed. No changes committed.'});
  } finally { if(c) c.release(); }
}
router.post('/remove-member',(req,res)=>offboard(req,res,false));
router.post('/demote-admin',(req,res)=>offboard(req,res,true));

// POST /api/promote-admin → naik taraf pengguna kepada admin (oleh admin)
router.post('/promote-admin', async (req, res) => {
  const { user_id } = req.body;
  const admin = req.user;

  if (!admin || Number(admin.is_admin) !== 1 || !admin.company_id) {
    return res.status(403).json({ success: false, message: 'Akses ditolak.' });
  }

  try {
    // Pastikan user tersebut dari syarikat yang sama dan bukan admin
    const [rows] = await pool.query(
        `SELECT id FROM users WHERE id = ? AND company_id = ? AND (is_admin = 0 OR is_admin IS NULL)`,
        [user_id, admin.company_id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Pengguna tidak sah atau sudah admin.' });
    }

    const [updated]=await pool.query(`UPDATE users SET is_admin = 1 WHERE id = ? AND company_id = ? AND (is_admin=0 OR is_admin IS NULL)`, [user_id,admin.company_id]);
    if(!updated.affectedRows)return res.status(409).json({success:false,message:'Membership changed. Refresh and retry.'});
    res.json({ success: true });
  } catch (err) {
    console.error('Error promote-admin:', err);
    res.status(500).json({ success: false, message: 'Ralat server.' });
  }
});

// Ambil maklumat syarikat + info tambahan
router.get('/company-info', async (req, res) => {
  const user = req.user;
  if (!user || !user.company_id) {
    return res.json({ success: false, message: 'Tiada syarikat untuk user ini' });
  }

  try {
    const [companyResult] = await pool.query('SELECT * FROM companies WHERE id = ?', [user.company_id]);
    const [extraInfos] = await pool.query('SELECT * FROM company_infos WHERE company_id = ?', [user.company_id]);

    if (companyResult.length === 0) {
      return res.json({ success: false, message: 'Syarikat tidak dijumpai' });
    }

    return res.json({ success: true, company: companyResult[0], extraInfos });
  } catch (err) {
    console.error('Error get company info:', err);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// Tambahan route update-company
router.post('/update-company', async (req, res) => {
  const user = req.user;
  const { address, phone, email, about } = req.body;

  if (!user || !user.company_id || !user.is_admin) {
    return res.status(403).json({ success: false, message: 'Akses ditolak.' });
  }

  try {
    await pool.query(
      `UPDATE companies SET address = ?, phone = ?, email = ?, about = ? WHERE id = ?`,
      [address || '', phone || '', email || '', about || '', user.company_id]
    );

    res.json({ success: true, message: 'Maklumat syarikat dikemaskini.' });
  } catch (err) {
    console.error('Error update company:', err);
    res.status(500).json({ success: false, message: 'Ralat server.' });
  }
});

// POST /api/add-company-info
router.post('/add-company-info', async (req, res) => {
  const user = req.user;

  if (!user || !user.company_id || Number(user.is_admin)!==1) {
    return res.status(403).json({ success: false, message: 'Sesi tidak sah.' });
  }

  const { label, value } = req.body;

  if (typeof label!=='string'||typeof value!=='string'||!label.trim()||!value.trim()) {
    return res.status(400).json({ success: false, message: 'Label dan nilai diperlukan.' });
  }

  try {
    await pool.query(
      `INSERT INTO company_infos (company_id, label, value) VALUES (?, ?, ?)`,
      [user.company_id, label.trim(), value.trim()]
    );

    res.json({ success: true });
  } catch (err) {
    console.error('Error add-company-info:', err);
    res.status(500).json({ success: false, message: 'Ralat server.' });
  }
});

router.post('/update-company-info', async (req, res) => {
  const user = req.user;
  const { id, value } = req.body;
  if(typeof value!=='string')return res.status(400).json({success:false,message:'Invalid info value.'});

  if (!user || Number(user.is_admin)!==1 || !user.company_id) {
    return res.status(403).json({ success: false, message: 'Tidak dibenarkan.' });
  }

  if(!['string','number'].includes(typeof id)||!/^\d+$/.test(String(id))||!Number.isSafeInteger(Number(id))||Number(id)<=0)return res.status(400).json({success:false,message:'Invalid info ID.'});
  try {
    const [rows] = await pool.query(
      `SELECT * FROM company_infos WHERE id = ? AND company_id = ?`,
      [id, user.company_id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Info tidak dijumpai.' });
    }

    await pool.query(
      `UPDATE company_infos SET value = ? WHERE id = ? AND company_id = ?`,
      [value.trim(), id,user.company_id]
    );

    res.json({ success: true });
  } catch (err) {
    console.error('Error update-company-info:', err);
    res.status(500).json({ success: false });
  }
});

router.post('/delete-company-info', async (req, res) => {
  const user = req.user;
  const { id } = req.body;

  if (!user || Number(user.is_admin)!==1 || !user.company_id) {
    return res.status(403).json({ success: false, message: 'Tidak dibenarkan.' });
  }

  if(!['string','number'].includes(typeof id)||!/^\d+$/.test(String(id))||!Number.isSafeInteger(Number(id))||Number(id)<=0)return res.status(400).json({success:false,message:'Invalid info ID.'});
  try {
    const [rows] = await pool.query(
      `SELECT * FROM company_infos WHERE id = ? AND company_id = ?`,
      [id, user.company_id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Info tidak dijumpai.' });
    }

    await pool.query(
      `DELETE FROM company_infos WHERE id = ? AND company_id = ?`,
      [id,user.company_id]
    );

    res.json({ success: true });
  } catch (err) {
    console.error('Error delete-company-info:', err);
    res.status(500).json({ success: false });
  }
});

router.get('/org-chart', async (req, res) => {
  const user = req.user;
  if (!user || !user.company_id) {
    return res.json({ success: false, message: "Anda belum menyertai syarikat." });
  }

  // Dummy dulu
  res.json({ success: true, chart: [] });
});


module.exports = router;
