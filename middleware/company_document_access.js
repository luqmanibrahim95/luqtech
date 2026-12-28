'use strict';
function createDocumentAccess(pool){
  const method=req=>req.method==='HEAD'?'GET':req.method;
  function privateHeaders(res){
    res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
  }
  async function profile(req,res,next){
    privateHeaders(res);
    if(!req.user?.id)return res.sendStatus(401);
    if(method(req)!=='GET')return res.sendStatus(405);
    const name=req.path;
    if(!/^\/[a-z0-9_.-]+\.(?:jpg|jpeg|png|webp|gif)$/i.test(name)||name.includes('..'))return res.sendStatus(404);
    const url='/uploads/profiles'+name;
    try{
      const [rows]=await pool.query('SELECT profile_picture FROM users WHERE profile_picture=? AND email_verified=1 AND status=\'active\' AND (id=? OR (company_id IS NOT NULL AND company_id=?))',[url,req.user.id,req.user.company_id||null]);
      if(!rows.some(row=>row.profile_picture===url))return res.sendStatus(404);
      return next();
    }catch{return res.sendStatus(503);}
  }
  return {profile};
}
module.exports={createDocumentAccess};
