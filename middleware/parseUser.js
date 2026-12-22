const pool = require('../db/db');

function createParseUser(pool) {
return async (req, res, next) => {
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
    const needsVerifiedAccount = true; // Also validate mounted router paths.
    if (needsVerifiedAccount) {
      const [rows] = await pool.query('SELECT email_verified, auth_version, company_id, is_admin, status FROM users WHERE id = ? LIMIT 1', [req.user.id]);
      if (!rows.length || rows[0].status !== 'active' || Number(rows[0].email_verified) !== 1 ||
          Number(req.user.auth_version) !== Number(rows[0].auth_version)) {
        req.user = null;
        res.clearCookie('user', {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'Strict',
          path: '/'
        });
      } else {
        req.user.company_id = rows[0].company_id;
        req.user.is_admin = Number(rows[0].is_admin) === 1 ? 1 : null;
      }
    }
    return next();
  } catch (error) {
    console.error('Error validating user session:', error);
    req.user = null;
    return next(error);
  }
};

}
module.exports = createParseUser(pool);
module.exports.createParseUser = createParseUser;
