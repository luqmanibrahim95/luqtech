const express=require('express');
const defaultPool=require('../db/db');
function createOrgChartRouter(pool=defaultPool){
const router=express.Router();
const fail=(status,message)=>Object.assign(new Error(message),{httpStatus:status});
function idOf(value){
  if(!['string','number'].includes(typeof value)||(typeof value==='number'&&!Number.isSafeInteger(value))||!(/^[1-9]\d{0,19}$/).test(String(value))||BigInt(value)>18446744073709551615n)throw fail(400,'Invalid ID.');
  return String(value);
}
async function mutate(req,res,remove){
  const actor=req.user;
  if(!actor?.id||!actor.company_id||Number(actor.is_admin)!==1)return res.status(403).json({success:false,message:'Administrator required.'});
  let conn;
  try{
    const body=req.body||{};
    const target=idOf(body.user_id);
    const deleting=remove||body.parent_user_id==='NONE';
    const parent=deleting||body.parent_user_id==null||['','ROOT'].includes(body.parent_user_id)?null:idOf(body.parent_user_id);
    const dept=deleting||body.department_id==null||body.department_id===''?null:idOf(body.department_id);
    const position=body.position??'';
    if(!deleting&&typeof position!=='string')throw fail(400,'Invalid position.');
    if(parent===target)throw fail(400,'A member cannot report to themselves.');
    conn=await pool.getConnection();await conn.beginTransaction();
    const [companies]=await conn.query('SELECT id FROM companies WHERE id=? FOR UPDATE',[actor.company_id]);
    if(!companies.length)throw fail(403,'Company unavailable.');
    const [admins]=await conn.query("SELECT id FROM users WHERE id=? AND company_id=? AND is_admin='1' AND email_verified=1 AND status='active' FOR UPDATE",[actor.id,actor.company_id]);
    if(!admins.length)throw fail(403,'Administrator required.');
    for(const member of [target,...(parent?[parent]:[])]){
      const [rows]=await conn.query('SELECT id FROM users WHERE id=? AND company_id=? FOR UPDATE',[member,actor.company_id]);
      if(!rows.length)throw fail(404,'Member not found in this company.');
    }
    if(dept){
      const [rows]=await conn.query('SELECT id FROM departments WHERE id=? AND company_id=? FOR UPDATE',[dept,actor.company_id]);
      if(!rows.length)throw fail(404,'Department not found in this company.');
    }
    if(deleting){
      await conn.query('DELETE FROM org_chart WHERE user_id=? AND company_id=?',[target,actor.company_id]);
    }else{
      const [rows]=await conn.query('SELECT CAST(user_id AS CHAR) AS user_id, CAST(parent_user_id AS CHAR) AS parent_user_id FROM org_chart WHERE company_id=? FOR UPDATE',[actor.company_id]);
      const map=new Map(rows.map(r=>[String(r.user_id),r.parent_user_id==null?null:String(r.parent_user_id)]));
      const seen=new Set([target]);
      for(let cursor=parent;cursor!=null;cursor=map.get(cursor)??null){
        if(seen.has(cursor))throw fail(400,'Circular reporting relationship.');
        seen.add(cursor);
      }
      if(map.has(target))await conn.query('UPDATE org_chart SET position=?,department_id=?,parent_user_id=? WHERE user_id=? AND company_id=?',[position,dept,parent,target,actor.company_id]);
      else await conn.query('INSERT INTO org_chart (user_id,company_id,position,department_id,parent_user_id) VALUES (?,?,?,?,?)',[target,actor.company_id,position,dept,parent]);
    }
    await conn.commit();
    return res.json({success:true});
  }catch(err){
    if(conn)try{await conn.rollback();}catch{}
    if(!err.httpStatus)console.error('Org chart update failed:',err.code||err.name||'Error');
    return res.status(err.httpStatus||500).json({success:false,message:err.httpStatus?err.message:'Ralat server.'});
  }finally{if(conn)conn.release();}
}
router.post('/save-org-info',(req,res)=>mutate(req,res,false));
router.post('/delete',(req,res)=>mutate(req,res,true));

// ✅ Ambil carta organisasi syarikat
router.get('/get', async (req, res) => {
  const currentUser = req.user;

  if (!currentUser || !currentUser.company_id) {
    return res.status(403).json({ success: false, message: "Tidak dibenarkan." });
  }

  try {
    const [rows] = await pool.query(
      `SELECT oc.*, d.id AS active_department_id, CONCAT(u.first_name, ' ', u.last_name) AS fullname,
              u.profile_picture, u.is_admin,
              CASE WHEN manager.id IS NULL THEN NULL
                   ELSE oc.parent_user_id END AS active_parent_user_id
       FROM org_chart oc
       JOIN users u ON u.id = oc.user_id AND u.company_id = oc.company_id
       LEFT JOIN users manager ON manager.id = oc.parent_user_id
                              AND manager.company_id = oc.company_id
       LEFT JOIN departments d ON d.id=oc.department_id AND d.company_id=oc.company_id
       WHERE oc.company_id = ?`,
      [currentUser.company_id]
    );

    const data = rows.map(({ active_parent_user_id, active_department_id, ...row }) => ({
      ...row, parent_user_id: active_parent_user_id, department_id: active_department_id
    }));
    res.json({ success: true, data });
  } catch (err) {
    console.error('Ralat ambil carta organisasi:', err);
    res.status(500).json({ success: false, message: "Ralat server." });
  }
});

// ✅ Ambil senarai ahli syarikat + info carta + nama jabatan
router.get('/company-members', async (req, res) => {
  const currentUser = req.user;

  if (!currentUser || !currentUser.company_id) {
    return res.json({ success: false, message: "Tidak dibenarkan." });
  }

  try {
    const [rows] = await pool.query(`
      SELECT 
        u.id, u.email, u.first_name, u.last_name, u.is_admin, u.profile_picture,
        o.position, CASE WHEN manager.id IS NULL THEN NULL ELSE o.parent_user_id END AS parent_user_id, d.id AS department_id,
        d.name AS department_name
      FROM users u
      LEFT JOIN org_chart o ON o.user_id = u.id AND o.company_id = ?
      LEFT JOIN departments d ON d.id = o.department_id AND d.company_id=o.company_id
      LEFT JOIN users manager ON manager.id=o.parent_user_id AND manager.company_id=o.company_id
      WHERE u.company_id = ?
    `, [currentUser.company_id, currentUser.company_id]);

    const members = rows.map(user => {
      const inOrgChart =
        user.position !== null ||
        user.department_id !== null ||
        user.parent_user_id !== null;

      return {
        id: user.id,
        email: user.email,
        fullname: `${user.first_name} ${user.last_name}`,
        is_admin: user.is_admin === '1' || user.is_admin === 1,
        profile_picture: user.profile_picture || null,
        position: user.position || '',
        department_id: user.department_id || '', // 🆕
        department_name: user.department_name || '', // 🆕
        parent_user_id: !inOrgChart
          ? 'NONE'
          : (user.parent_user_id === null ? 'ROOT' : user.parent_user_id)
      };
    });

    res.json({ success: true, members });
  } catch (err) {
    console.error("Gagal ambil ahli syarikat:", err);
    res.json({ success: false, message: "Ralat server." });
  }
});

return router;
}
module.exports=createOrgChartRouter();
module.exports.createOrgChartRouter=createOrgChartRouter;
