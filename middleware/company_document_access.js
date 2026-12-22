'use strict';
const validId=v=>/^\d+$/.test(String(v??''))&&Number(v)>0&&Number.isSafeInteger(Number(v));
function createDocumentAccess(pool){
  const queries={
    procedure:'SELECT id FROM procedures WHERE id=? AND company_id=? LIMIT 1',
    form:'SELECT id FROM forms WHERE id=? AND company_id=? LIMIT 1',
    field:'SELECT ff.id FROM form_fields ff JOIN forms f ON f.id=ff.form_id WHERE ff.id=? AND f.company_id=? LIMIT 1',
    record:'SELECT fr.id FROM form_records fr JOIN forms f ON f.id=fr.form_id WHERE fr.id=? AND f.company_id=? LIMIT 1'
  };
  async function own(kind,id,company){
    if(!validId(id))return false;
    const [rows]=await pool.query(queries[kind],[id,company]);
    return rows.length>0;
  }
  const notFound=res=>res.status(404).json({success:false,message:'Document not found or unavailable.'});
  const method=req=>req.method==='HEAD'?'GET':req.method;
  const normalize=req=>req.path.toLowerCase().replace(/\/+$/,'')||'/';
  const matchId=(p,re)=>p.match(re)?.[1];
  async function procedure(req,res,next){
    res.set('Cache-Control','private, no-store');
    if(!req.user?.id||!req.user.company_id)return res.sendStatus(401);
    const p=normalize(req),m=method(req);
    if((m==='GET'&&p==='/list')||(m==='POST'&&p==='/create'))return next();
    // All existing procedure detail / update / upload routes use one numeric ID.
    const id=matchId(p,/^\/(?:detail\/|update\/|delete\/|content\/|upload-pdf\/)?(\d+)$/);
    try{
      if(!id||!await own('procedure',id,req.user.company_id))return notFound(res);
      return next();
    }catch{return res.sendStatus(503);}
  }
  async function forms(req,res,next){
    res.set('Cache-Control','private, no-store');
    if(!req.user?.id||!req.user.company_id)return res.sendStatus(401);
    const p=normalize(req),m=method(req),company=req.user.company_id,b=req.body||{};
    try{
      if(m==='GET'&&p==='/list')return next();
      if((m==='POST'&&p==='/create')||(m==='PUT'&&/^\/update\/\d+$/.test(p))){
        if(p!=='/create'&&!await own('form',p.split('/').at(-1),company))return notFound(res);
        if(b.linked_procedure_id&&!await own('procedure',b.linked_procedure_id,company))return notFound(res);
        return next();
      }
      if(m==='POST'&&(p==='/field/create'||p==='/submit')){
        if(!await own('form',b.form_id,company))return notFound(res);
        if(p==='/submit'){
          if(!Array.isArray(b.values)||b.values.length>5000||b.values.some(v=>!validId(v?.field_id)))return res.sendStatus(400);
          const ids=[...new Set(b.values.map(v=>String(v.field_id)))];
          if(ids.length){
            const [rows]=await pool.query('SELECT id FROM form_fields WHERE form_id=? AND id IN (?)',[b.form_id,ids]);
            if(rows.length!==ids.length)return notFound(res);
          }
        }
        return next();
      }
      const field=matchId(p,/^\/field\/(?:delete|update)\/(\d+)$/);
      const record=matchId(p,/^\/record\/(\d+)$/);
      const form=matchId(p,/^\/(?:detail|records|delete)\/(\d+)$/);
      if(field&&await own('field',field,company)||record&&await own('record',record,company)||form&&await own('form',form,company))return next();
      return notFound(res);
    }catch{return res.sendStatus(503);}
  }
  function privateHeaders(res){
    res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
  }
  async function pdf(req,res,next){
    privateHeaders(res);
    if(!req.user?.id||!req.user.company_id)return res.sendStatus(401);
    if(method(req)!=='GET')return res.sendStatus(405);
    const name=req.path;
    // Exact flat filename, no alternate encodings, trailing slash or traversal.
    if(!/^\/[a-z0-9_.-]+\.pdf$/i.test(name)||name.includes('..'))return res.sendStatus(404);
    const url='/uploads/procedures'+name;
    try{
      const [rows]=await pool.query('SELECT company_id,pdf_file FROM procedures WHERE pdf_file=?',[url]);
      // Legacy duplicate file references spanning companies are ambiguous: deny.
      if(!rows.some(row=>row.pdf_file===url)||rows.some(row=>String(row.company_id)!==String(req.user.company_id)))return res.sendStatus(404);
      return next();
    }catch{return res.sendStatus(503);}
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
  return {procedure,forms,pdf,profile};
}
module.exports={createDocumentAccess};
