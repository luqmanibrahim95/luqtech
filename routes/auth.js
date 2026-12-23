const express = require('express');
const bcrypt = require('bcrypt');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const pool = require('../db/db');
const {hasPermission}=require('../utils/billing_admins');
const companyRoles=require('../utils/company_roles');
const { createRawToken, hashToken, isValidEmail } = require('../utils/auth_tokens');
const { sendVerificationEmail, sendPasswordResetEmail } = require('../utils/email_service');

const {createSession,revokeSession,cookieOptions}=require('../utils/auth_sessions');
const router = express.Router();

const profileUploadDir = path.join(__dirname, '..', 'storage', 'profiles');
fs.mkdirSync(profileUploadDir, { recursive: true });
const profileStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, profileUploadDir),
  filename: (req, file, cb) => {
    const ext = ({ 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' })[file.mimetype];
    if (!ext) return cb(new Error('Format gambar tidak disokong.'));
    cb(null, `user-${req.user.id}-${crypto.randomUUID()}${ext}`);
  }
});
const profileAvatarUpload = multer({
  storage: profileStorage,
  limits: { fileSize: 3 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
      return cb(new Error('Guna gambar JPG, PNG atau WEBP sahaja.'));
    }
    cb(null, true);
  }
});

function handleProfileAvatarUpload(req, res, next) {
  profileAvatarUpload.single('avatar')(req, res, error => {
    if (error) return res.status(400).json({ success: false, message: error.message || 'Upload gambar tidak berjaya.' });
    next();
  });
}


const userCookieOptions = cookieOptions();

const VERIFY_TOKEN_HOURS = 24;
const RESET_TOKEN_MINUTES = 30;
const GENERIC_RECOVERY_MESSAGE = 'Jika email tersebut berdaftar, arahan seterusnya akan dihantar ke alamat email itu.';

async function createEmailToken(userId, tableName, expiresMinutes) {
  if (!['email_verification_tokens', 'password_reset_tokens'].includes(tableName)) {
    throw new Error('Invalid token table');
  }
  const rawToken = createRawToken();
  const tokenHash = hashToken(rawToken);
  // Invalidate the user's previous active token but retain history for rate limiting.
  await pool.query(
    `UPDATE ${tableName} SET used_at = UTC_TIMESTAMP() WHERE user_id = ? AND used_at IS NULL`,
    [String(userId)]
  );
  await pool.query(
    `INSERT INTO ${tableName} (user_id, token_hash, expires_at) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE))`,
    [String(userId), tokenHash, expiresMinutes]
  );
  return rawToken;
}

async function sendVerificationForUser(user) {
  const token = await createEmailToken(user.id, 'email_verification_tokens', VERIFY_TOKEN_HOURS * 60);
  await sendVerificationEmail(user, token);
}

// POST /api/login
router.post('/login', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = req.body.password;

  if (!isValidEmail(email) || typeof password !== 'string' || !password) {
    return res.status(400).json({ success: false, message: 'Sila masukkan email dan password yang sah.' });
  }

  try {
    const [rows] = await pool.query(`
      SELECT users.*, companies.company_name AS company_name
      FROM users
      LEFT JOIN companies ON users.company_id = companies.id
      WHERE users.email = ?
      LIMIT 1
    `, [email]);

    if (rows.length === 0) {
      return res.status(401).json({ success: false, message: 'Email atau password tidak tepat.' });
    }

    const user = rows[0];
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({ success: false, message: 'Email atau password tidak tepat.' });
    }

    if (Number(user.email_verified) !== 1) {
      return res.status(403).json({
        success: false,
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Email anda belum disahkan. Sila semak inbox atau hantar semula verification email.'
      });
    }

    if (user.status !== 'active') {
      return res.status(403).json({ success: false, message: 'Akaun tidak aktif.' });
    }

    const userInfo = {
      id: user.id,
      fullname: `${user.first_name} ${user.last_name}`,
      email: user.email,
      company_id: user.company_id,
      company_name: user.company_name || 'Syarikat tidak dikenalpasti',
      is_admin: user.is_admin,
      auth_version: user.auth_version
    };

    const token=await createSession(pool,user.id,user.auth_version);
    await revokeSession(pool,req.authSession);
    res.clearCookie('user', userCookieOptions);
    res.cookie('user', JSON.stringify({...userInfo,session_token:token}), { ...userCookieOptions, signed: true });
    res.json({ success: true, message: 'Login berjaya!', ...userInfo });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ success: false, message: 'Ralat server. Sila cuba lagi.' });
  }
});

// POST /api/logout
router.post('/logout', async (req, res, next) => {
  try {
    await revokeSession(pool,req.authSession);
    res.clearCookie('user', userCookieOptions);
    res.json({ success: true });
  } catch(error) { next(error); }
});

// POST /api/signup
router.post('/signup', async (req, res) => {
  const first_name = String(req.body.first_name || '').trim();
  const last_name = String(req.body.last_name || '').trim();
  const gender = String(req.body.gender || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = req.body.password;
  const repassword = req.body.repassword;

  if (!first_name || !last_name || !gender || !isValidEmail(email) || typeof password !== 'string' || !password || typeof repassword !== 'string' || !repassword) {
    return res.status(400).json({ success: false, message: 'Sila lengkapkan semua maklumat dengan betul.' });
  }
  if (password.length < 10) {
    return res.status(400).json({ success: false, message: 'Password mesti sekurang-kurangnya 10 aksara.' });
  }
  if (password !== repassword) {
    return res.status(400).json({ success: false, message: 'Password tidak sepadan.' });
  }
  if (!['Lelaki', 'Perempuan'].includes(gender)) {
    return res.status(400).json({ success: false, message: 'Pilihan jantina tidak sah.' });
  }

  try {
    const [existing] = await pool.query('SELECT id FROM users WHERE email = ? LIMIT 1', [email]);
    if (existing.length > 0) {
      return res.status(409).json({ success: false, message: 'Email telah digunakan.' });
    }

    const hashedPassword = await bcrypt.hash(password, 12);
    const [insertResult] = await pool.query(
      `INSERT INTO users (first_name, last_name, gender, email, password, email_verified)
       VALUES (?, ?, ?, ?, ?, 0)`,
      [first_name, last_name, gender, email, hashedPassword]
    );

    const newUser = { id: insertResult.insertId, first_name, last_name, email };
    try {
      await sendVerificationForUser(newUser);
      return res.status(201).json({
        success: true,
        message: 'Akaun berjaya didaftar. Sila semak email anda untuk verification link.'
      });
    } catch (emailError) {
      console.error('Signup verification email error:', emailError);
      return res.status(201).json({
        success: true,
        emailSent: false,
        message: 'Akaun berjaya didaftar tetapi email verification belum dapat dihantar. Sila cuba resend verification email.'
      });
    }
  } catch (error) {
    console.error('Error signup:', error);
    res.status(500).json({ success: false, message: 'Ralat server. Sila cuba lagi.' });
  }
});

// POST /api/resend-verification
router.post('/resend-verification', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!isValidEmail(email)) return res.json({ success: true, message: GENERIC_RECOVERY_MESSAGE });

  try {
    const [rows] = await pool.query(
      'SELECT id, first_name, last_name, email, email_verified FROM users WHERE email = ? LIMIT 1',
      [email]
    );
    if (rows.length && Number(rows[0].email_verified) !== 1) {
      const [recent] = await pool.query(
        `SELECT COUNT(*) AS total FROM email_verification_tokens
         WHERE user_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL 1 HOUR)`,
        [String(rows[0].id)]
      );
      if (Number(recent[0].total) < 5) {
        try { await sendVerificationForUser(rows[0]); }
        catch (mailError) { console.error('Resend verification email error:', mailError); }
      }
    }
    return res.json({ success: true, message: GENERIC_RECOVERY_MESSAGE });
  } catch (error) {
    console.error('Resend verification error:', error);
    return res.status(500).json({ success: false, message: 'Tidak dapat memproses permintaan sekarang.' });
  }
});

// POST /api/verify-email
router.post('/verify-email', async (req, res) => {
  const token = String(req.body.token || '');
  if (!/^[a-f0-9]{64}$/i.test(token)) {
    return res.status(400).json({ success: false, message: 'Verification link tidak sah atau telah tamat tempoh.' });
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [tokens] = await connection.query(
      `SELECT id, user_id FROM email_verification_tokens
       WHERE token_hash = ? AND used_at IS NULL AND expires_at > UTC_TIMESTAMP()
       LIMIT 1 FOR UPDATE`,
      [hashToken(token)]
    );
    if (!tokens.length) {
      await connection.rollback();
      return res.status(400).json({ success: false, message: 'Verification link tidak sah atau telah tamat tempoh.' });
    }
    await connection.query('UPDATE users SET email_verified = 1 WHERE id = ?', [tokens[0].user_id]);
    await connection.query('UPDATE email_verification_tokens SET used_at = UTC_TIMESTAMP() WHERE id = ?', [tokens[0].id]);
    await connection.query('DELETE FROM password_reset_tokens WHERE user_id = ?', [String(tokens[0].user_id)]);
    await connection.commit();
    return res.json({ success: true, message: 'Email berjaya disahkan. Anda kini boleh login.' });
  } catch (error) {
    await connection.rollback();
    console.error('Email verification error:', error);
    return res.status(500).json({ success: false, message: 'Tidak dapat mengesahkan email sekarang.' });
  } finally {
    connection.release();
  }
});

// POST /api/forgot-password
router.post('/forgot-password', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!isValidEmail(email)) return res.json({ success: true, message: GENERIC_RECOVERY_MESSAGE });

  try {
    const [rows] = await pool.query(
      'SELECT id, first_name, last_name, email FROM users WHERE email = ? LIMIT 1',
      [email]
    );
    if (rows.length) {
      const [recent] = await pool.query(
        `SELECT COUNT(*) AS total FROM password_reset_tokens
         WHERE user_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL 1 HOUR)`,
        [String(rows[0].id)]
      );
      if (Number(recent[0].total) < 5) {
        try {
          const token = await createEmailToken(rows[0].id, 'password_reset_tokens', RESET_TOKEN_MINUTES);
          await sendPasswordResetEmail(rows[0], token);
        } catch (mailError) {
          console.error('Password reset email error:', mailError);
        }
      }
    }
    return res.json({ success: true, message: GENERIC_RECOVERY_MESSAGE });
  } catch (error) {
    console.error('Forgot password error:', error);
    return res.status(500).json({ success: false, message: 'Tidak dapat memproses permintaan sekarang.' });
  }
});

// POST /api/reset-password
router.post('/reset-password', async (req, res) => {
  const token = String(req.body.token || '');
  const password = req.body.password;
  const repassword = req.body.repassword;

  if (!/^[a-f0-9]{64}$/i.test(token)) {
    return res.status(400).json({ success: false, message: 'Reset link tidak sah atau telah tamat tempoh.' });
  }
  if (typeof password !== 'string' || password.length < 10) {
    return res.status(400).json({ success: false, message: 'Password mesti sekurang-kurangnya 10 aksara.' });
  }
  if (password !== repassword) {
    return res.status(400).json({ success: false, message: 'Password tidak sepadan.' });
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [tokens] = await connection.query(
      `SELECT id, user_id FROM password_reset_tokens
       WHERE token_hash = ? AND used_at IS NULL AND expires_at > UTC_TIMESTAMP()
       LIMIT 1 FOR UPDATE`,
      [hashToken(token)]
    );
    if (!tokens.length) {
      await connection.rollback();
      return res.status(400).json({ success: false, message: 'Reset link tidak sah atau telah tamat tempoh.' });
    }

    const hashedPassword = await bcrypt.hash(password, 12);
    await connection.query('UPDATE users SET password = ?, auth_version = auth_version + 1 WHERE id = ?', [hashedPassword, tokens[0].user_id]);
    await connection.query('UPDATE password_reset_tokens SET used_at = UTC_TIMESTAMP() WHERE id = ?', [tokens[0].id]);
    await connection.query('DELETE FROM password_reset_tokens WHERE user_id = ? AND id <> ?', [String(tokens[0].user_id), tokens[0].id]);
    await connection.commit();
    res.json({ success: true, message: 'Password berjaya ditukar. Sila login menggunakan password baharu.' });
  } catch (error) {
    await connection.rollback();
    console.error('Reset password error:', error);
    res.status(500).json({ success: false, message: 'Tidak dapat menukar password sekarang.' });
  } finally {
    connection.release();
  }
});

// GET /api/check-user
router.get('/check-user', async (req, res) => {
  try {
    const sessionUser = req.user;
    if (!sessionUser?.id) return res.status(401).json({ message: 'Tiada sesi login.' });

    const [userRows] = await pool.query(`
      SELECT u.id, u.email, u.first_name, u.last_name, u.is_admin, u.company_id,
             u.profile_picture, u.status, u.email_verified,
             d.name AS department_name, c.company_name
      FROM users u
      LEFT JOIN org_chart o ON u.id = o.user_id AND u.company_id = o.company_id
      LEFT JOIN departments d ON o.department_id = d.id AND d.company_id = o.company_id
      LEFT JOIN companies c ON u.company_id = c.id
      WHERE u.id = ? AND u.email_verified = 1
      LIMIT 1
    `, [sessionUser.id]);

    if (!userRows.length) {
      res.clearCookie('user', userCookieOptions);
      return res.status(401).json({ message: 'Sesi tidak sah atau email belum disahkan.' });
    }
    const user = userRows[0];
    res.set('Cache-Control','no-store');
    const canManageBilling=await hasPermission(pool,user);
    const primary=await companyRoles.primaryId(pool,user.company_id);
    const modulePermissions=await companyRoles.permissions(pool,user,primary);
    res.json({ session: req.authSession?.times, user: {
      id: user.id,
      fullname: `${user.first_name} ${user.last_name}`,
      email: user.email,
      is_admin: user.is_admin === 1 || user.is_admin === '1',
      can_manage_billing: canManageBilling,
      is_primary: companyRoles.isPrimary(user,primary),
      module_permissions: modulePermissions,
      company_id: user.company_id,
      company_name: user.company_name || 'Tiada',
      department_name: user.department_name || null,
      profile_picture: user.profile_picture || null,
      status: user.status || 'inactive',
      email_verified: Number(user.email_verified) === 1
    } });
  } catch (err) {
    console.error('Ralat semak sesi user:', err);
    res.status(500).json({ message: 'Tidak dapat menyemak sesi.' });
  }
});

// POST /api/update-profile
router.post('/update-profile', async (req, res) => {
  const currentUser = req.user;
  if (!currentUser?.id) return res.status(401).json({ success: false, message: 'Tidak login.' });

  const phone = String(req.body.phone || '').trim();
  const birthdate = String(req.body.birthdate || '').trim();
  const address = String(req.body.address || '').trim();
  const position = String(req.body.position || '').trim();

  if (phone.length > 50 || address.length > 1000 || position.length > 100) {
    return res.status(400).json({ success: false, message: 'Salah satu maklumat melebihi had yang dibenarkan.' });
  }
  if (birthdate && !/^\d{4}-\d{2}-\d{2}$/.test(birthdate)) {
    return res.status(400).json({ success: false, message: 'Format tarikh lahir tidak sah.' });
  }
  if (birthdate) {
    const parsed = new Date(`${birthdate}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0,10) !== birthdate) {
      return res.status(400).json({ success: false, message: 'Tarikh lahir tidak sah.' });
    }
  }
  try {
    await pool.query(
      'UPDATE users SET phone = ?, birthdate = ?, address = ?, position = ? WHERE id = ?',
      [phone || null, birthdate || null, address || null, position || null, currentUser.id]
    );
    const [savedRows] = await pool.query(
      "SELECT DATE_FORMAT(birthdate, '%Y-%m-%d') AS birthdate FROM users WHERE id = ? LIMIT 1",
      [currentUser.id]
    );
    return res.json({
      success: true,
      message: 'Maklumat profil berjaya dikemaskini.',
      saved_birthdate: savedRows[0]?.birthdate || null
    });
  } catch (err) {
    console.error('Gagal update profile:', err);
    return res.status(500).json({ success: false, message: 'Gagal simpan maklumat profil.' });
  }
});

// GET /api/profile — private profile and company context for the signed-in user
router.get('/profile', async (req, res) => {
  const currentUser = req.user;
  if (!currentUser?.id) return res.status(401).json({ success: false, message: 'Tidak login.' });
  try {
    const [rows] = await pool.query(`
      SELECT u.id, u.email, u.first_name, u.last_name, u.phone,
             DATE_FORMAT(u.birthdate, '%Y-%m-%d') AS birthdate,
             u.address, u.position, u.profile_picture, u.status, u.email_verified,
             u.company_id, u.is_admin, c.company_name,
             (SELECT o.position FROM org_chart o WHERE o.user_id = u.id AND o.company_id = u.company_id ORDER BY o.id DESC LIMIT 1) AS org_position,
             (SELECT d.name FROM org_chart o JOIN departments d ON d.id = o.department_id AND d.company_id = o.company_id
              WHERE o.user_id = u.id AND o.company_id = u.company_id ORDER BY o.id DESC LIMIT 1) AS department_name
      FROM users u
      LEFT JOIN companies c ON c.id = u.company_id
      WHERE u.id = ? LIMIT 1
    `, [currentUser.id]);
    if (!rows.length) return res.status(404).json({ success: false, message: 'Profil pengguna tidak dijumpai.' });
    const profile = rows[0];
    profile.is_admin = Number(profile.is_admin) === 1;
    profile.user_id = `LQT-${String(profile.id).padStart(6, '0')}`;
    profile.fullname = `${profile.first_name || ''} ${profile.last_name || ''}`.trim();
    profile.position = profile.position || '';
    profile.org_position = profile.org_position || '';
    profile.company_name = profile.company_name || '';
    profile.department_name = profile.department_name || '';
    profile.status = profile.status || 'inactive';
    profile.email_verified = Number(profile.email_verified) === 1;
    return res.json({ success: true, profile });
  } catch (err) {
    console.error('Gagal ambil data profile:', err);
    return res.status(500).json({ success: false, message: 'Gagal ambil maklumat profil. Pastikan migration profile_picture telah dijalankan.' });
  }
});

// POST /api/profile/avatar — users may only upload their own profile picture
router.post('/profile/avatar', (req, res, next) => {
  if (!req.user?.id) return res.status(401).json({ success: false, message: 'Tidak login.' });
  next();
}, handleProfileAvatarUpload, async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, message: 'Pilih gambar terlebih dahulu.' });
  try {
    const [rows] = await pool.query('SELECT profile_picture FROM users WHERE id = ? LIMIT 1', [req.user.id]);
    if (!rows.length) {
      fs.unlink(req.file.path, () => {});
      return res.status(404).json({ success: false, message: 'Pengguna tidak dijumpai.' });
    }
    const imageUrl = `/uploads/profiles/${req.file.filename}`;
    await pool.query('UPDATE users SET profile_picture = ? WHERE id = ?', [imageUrl, req.user.id]);
    const oldUrl = rows[0].profile_picture;
    if (oldUrl && oldUrl.startsWith('/uploads/profiles/')) {
      const oldPath = path.join(profileUploadDir, path.basename(oldUrl));
      if (oldPath !== req.file.path) fs.unlink(oldPath, () => {});
    }
    return res.json({ success: true, profile_picture: imageUrl, message: 'Gambar profil berjaya dikemaskini.' });
  } catch (err) {
    fs.unlink(req.file.path, () => {});
    console.error('Gagal upload profile picture:', err);
    return res.status(500).json({ success: false, message: 'Gagal mengemaskini gambar profil.' });
  }
});

// POST /api/profile/change-password — changing password invalidates existing sessions
router.post('/profile/change-password', async (req, res) => {
  if (!req.user?.id) return res.status(401).json({ success: false, message: 'Tidak login.' });
  const currentPassword = req.body.current_password;
  const newPassword = req.body.new_password;
  const confirmPassword = req.body.confirm_password;
  if (typeof currentPassword !== 'string' || !currentPassword ||
      typeof newPassword !== 'string' || newPassword.length < 10 ||
      newPassword !== confirmPassword) {
    return res.status(400).json({ success: false, message: 'Pastikan password semasa betul, password baharu sekurang-kurangnya 10 aksara dan pengesahan sepadan.' });
  }
  try {
    const [rows] = await pool.query('SELECT password FROM users WHERE id = ? LIMIT 1', [req.user.id]);
    if (!rows.length || !await bcrypt.compare(currentPassword, rows[0].password)) {
      return res.status(400).json({ success: false, message: 'Password semasa tidak tepat.' });
    }
    const hashedPassword = await bcrypt.hash(newPassword, 12);
    await pool.query('UPDATE users SET password = ?, auth_version = auth_version + 1 WHERE id = ?', [hashedPassword, req.user.id]);
    res.clearCookie('user', userCookieOptions);
    return res.json({ success: true, reauthenticate: true, message: 'Password berjaya ditukar. Sila login semula menggunakan password baharu.' });
  } catch (err) {
    console.error('Gagal menukar password:', err);
    return res.status(500).json({ success: false, message: 'Tidak dapat menukar password sekarang.' });
  }
});

// GET /api/users/directory?q=... — search only within the signed-in user's company
router.get('/users/directory', async (req, res) => {
  if (!req.user?.id) return res.status(401).json({ success: false, message: 'Tidak login.' });
  if (!req.user.company_id) return res.json({ success: true, users: [] });
  const query = String(req.query.q || '').trim();
  if (query.length < 2) return res.json({ success: true, users: [] });
  const numericId = query.replace(/^LQT-/i, '').replace(/^0+/, '');
  const exactId = /^\d+$/.test(numericId) ? numericId : '';
  const like = `%${query}%`;
  try {
    const [rows] = await pool.query(`
      SELECT u.id, u.first_name, u.last_name, u.email, u.profile_picture,
             u.is_admin, u.status,
             c.company_name,
             (SELECT o.position FROM org_chart o WHERE o.user_id = u.id AND o.company_id = u.company_id ORDER BY o.id DESC LIMIT 1) AS position,
             (SELECT d.name FROM org_chart o JOIN departments d ON d.id = o.department_id AND d.company_id = o.company_id
              WHERE o.user_id = u.id AND o.company_id = u.company_id ORDER BY o.id DESC LIMIT 1) AS department_name
      FROM users u
      LEFT JOIN companies c ON c.id = u.company_id
      WHERE u.company_id = ? AND u.status = 'active' AND u.email_verified = 1
        AND (u.id = ? OR CONCAT('LQT-', LPAD(u.id, 6, '0')) LIKE ?
             OR CONCAT(u.first_name, ' ', u.last_name) LIKE ? OR u.email LIKE ?)
      ORDER BY u.first_name, u.last_name
      LIMIT 25
    `, [req.user.company_id, exactId || -1, like, like, like]);
    return res.json({ success: true, users: rows.map(user => ({
      id: user.id, user_id: `LQT-${String(user.id).padStart(6, '0')}`,
      fullname: `${user.first_name || ''} ${user.last_name || ''}`.trim(),
      email: user.email, profile_picture: user.profile_picture || null,
      is_admin: Number(user.is_admin) === 1, company_name: user.company_name || '',
      position: user.position || '', department_name: user.department_name || ''
    })) });
  } catch (err) {
    console.error('User directory search error:', err);
    return res.status(500).json({ success: false, message: 'Carian pengguna tidak berjaya.' });
  }
});

module.exports = router;
