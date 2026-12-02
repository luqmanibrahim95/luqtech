// middleware/parseUser.js
const parseUser = (req, res, next) => {
  try {
    const user = req.signedCookies?.user;

    if (!user) {
      req.user = null;
      return next();
    }

    req.user = JSON.parse(user);
  } catch (err) {
    console.error('Error validating user cookie:', err);
    req.user = null;
  }

  next();
};

module.exports = parseUser;
