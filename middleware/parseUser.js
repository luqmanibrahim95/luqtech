const pool = require('../db/db');

const parseUser = async (req, res, next) => {
  try {
    const signedUser = req.signedCookies?.user;
    if (!signedUser) {
      req.user = null;
      return next();
    }

    req.user = JSON.parse(signedUser);
    if (!req.user || !req.user.id) {
      req.user = null;
      return next();
    }

    // Validate the database-backed verification status for protected pages and APIs.
    // Public static assets do not need a database query.
    const needsVerifiedAccount = req.path === '/dashboard.html' || req.path.startsWith('/api/');
    if (needsVerifiedAccount) {
      const [rows] = await pool.query('SELECT email_verified, auth_version FROM users WHERE id = ? LIMIT 1', [req.user.id]);
      if (!rows.length || Number(rows[0].email_verified) !== 1 ||
          Number(req.user.auth_version) !== Number(rows[0].auth_version)) {
        req.user = null;
        res.clearCookie('user', {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'Strict',
          path: '/'
        });
      }
    }
    return next();
  } catch (error) {
    console.error('Error validating user session:', error);
    req.user = null;
    return next(error);
  }
};

module.exports = parseUser;
