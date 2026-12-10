const express = require('express');
const bcrypt = require('bcrypt');
const pool = require('../db/db');
const { createRawToken, hashToken, isValidEmail } = require('../utils/auth_tokens');
const { sendVerificationEmail, sendPasswordResetEmail } = require('../utils/email_service');
const router = express.Router();

const userCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'Strict',
  path: '/'
};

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

    const userInfo = {
      id: user.id,
      fullname: `${user.first_name} ${user.last_name}`,
      email: user.email,
      company_id: user.company_id,
      company_name: user.company_name || 'Syarikat tidak dikenalpasti',
      is_admin: user.is_admin,
      auth_version: user.auth_version
    };

    res.clearCookie('user', userCookieOptions);
    res.cookie('user', JSON.stringify(userInfo), { ...userCookieOptions, signed: true });
    res.json({ success: true, message: 'Login berjaya!', ...userInfo });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ success: false, message: 'Ralat server. Sila cuba lagi.' });
  }
});

// POST /api/logout
router.post('/logout', (req, res) => {
  res.clearCookie('user', userCookieOptions);
  res.json({ success: true });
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
             d.name AS department_name, c.company_name
      FROM users u
      LEFT JOIN org_chart o ON u.id = o.user_id AND u.company_id = o.company_id
      LEFT JOIN departments d ON o.department_id = d.id
      LEFT JOIN companies c ON u.company_id = c.id
      WHERE u.id = ? AND u.email_verified = 1
      LIMIT 1
    `, [sessionUser.id]);

    if (!userRows.length) {
      res.clearCookie('user', userCookieOptions);
      return res.status(401).json({ message: 'Sesi tidak sah atau email belum disahkan.' });
    }
    const user = userRows[0];
    res.json({ user: {
      id: user.id,
      fullname: `${user.first_name} ${user.last_name}`,
      email: user.email,
      is_admin: user.is_admin === 1 || user.is_admin === '1',
      company_id: user.company_id,
      company_name: user.company_name || 'Tiada',
      department_name: user.department_name || null
    } });
  } catch (err) {
    console.error('Ralat semak sesi user:', err);
    res.status(500).json({ message: 'Tidak dapat menyemak sesi.' });
  }
});

// POST /api/update-profile
router.post('/update-profile', async (req, res) => {
  const currentUser = req.user;
  if (!currentUser?.id) return res.status(401).json({ success: false, message: 'Tidak login' });
  const { phone, birthdate, address, position } = req.body;
  try {
    await pool.query(`UPDATE users SET phone = ?, birthdate = ?, address = ?, position = ? WHERE id = ?`,
      [phone || null, birthdate || null, address || null, position || null, currentUser.id]);
    res.json({ success: true });
  } catch (err) {
    console.error('Gagal update profile:', err);
    res.status(500).json({ success: false, message: 'Gagal simpan maklumat' });
  }
});

// GET /api/profile
router.get('/profile', async (req, res) => {
  const currentUser = req.user;
  if (!currentUser?.id) return res.status(401).json({ success: false, message: 'Tidak login' });
  try {
    const [rows] = await pool.query('SELECT phone, birthdate, address, position FROM users WHERE id = ?', [currentUser.id]);
    res.json({ success: true, profile: rows[0] || {} });
  } catch (err) {
    console.error('Gagal ambil data profile:', err);
    res.status(500).json({ success: false, message: 'Gagal ambil maklumat' });
  }
});

// GET /api/test-db
router.get('/test-db', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.send('DB connection OK!');
  } catch (err) {
    console.error(err);
    res.status(500).send('DB connection FAILED!');
  }
});

module.exports = router;
