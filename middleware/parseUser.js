'use strict';
const pool = require('../db/db');
const {readSession,cookieOptions}=require('../utils/auth_sessions');

function createParseUser(pool,clock=Date.now) {
  return async (req,res,next)=>{
    req.user=null;
    req.authSession=null;
    try {
      const signedUser=req.signedCookies?.user;
      if(!signedUser)return next();
      let user;
      try { user=JSON.parse(signedUser); } catch { res.clearCookie('user',cookieOptions()); return next(); }
      const session=await readSession(pool,user?.session_token,user?.id,user?.auth_version,clock);
      if(!session){
        res.clearCookie('user',cookieOptions());
        return next();
      }
      // Never expose the token through req.user or API responses.
      const {session_token,...profile}=user;
      req.user={...profile,company_id:session.row.company_id,is_admin:Number(session.row.is_admin)===1?1:null};
      req.authSession=session;
      // Kept server-side only for rechecking after explicit activity.
      req.authSessionToken=session_token;
      return next();
    } catch(error) {
      req.user=null;
      req.authSession=null;
      return next(error);
    }
  };
}
module.exports=createParseUser(pool);
module.exports.createParseUser=createParseUser;
