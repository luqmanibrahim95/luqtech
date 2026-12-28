'use strict';
const access=require('./workspace_access');
const roles=require('../utils/company_roles');
const {lockCompany}=require('../utils/billing_admins');
const {permission,validateDiagram}=require('../utils/flowchart');
const fail=(status,message)=>{throw roles.error(status,message);};
function createFlowchartRouter(pool){
  const router=require('express').Router();
  async function handle(req,res,write){
    let c;
    res.set('Cache-Control','private, no-store');
    try{
      const id=Number(req.params.id);
      if(!Number.isSafeInteger(id)||id<=0)fail(400,'Invalid flowchart ID.');
      if(!req.user?.id)fail(401,'Please sign in.');
      let diagram,revision;
      if(write){
        revision=req.body?.revision;
        if(!Number.isSafeInteger(revision)||revision<0||revision>=4294967295)fail(400,'Invalid revision.');
        diagram=validateDiagram(req.body?.diagram);
      }
      c=await pool.getConnection();await c.beginTransaction();
      // Same lock ordering as Workspace policy edits: company, actor, menu.
      if(write&&req.user.company_id)await lockCompany(c,req.user.company_id);
      const [[actor]]=await c.query('SELECT id,company_id,is_admin,status,email_verified FROM users WHERE id=?'+(write?' FOR UPDATE':''),[req.user.id]);
      if(!roles.eligible(actor))fail(403,'Current account access required.');
      if(String(actor.company_id??'')!==String(req.user.company_id??''))fail(403,'Company membership changed. Reload.');
      // Select the target only from the actor's owned Workspace trees.
      const menuRows=write?(await c.query("SELECT * FROM sidebar_menus WHERE (menu_scope='company' AND company_id=?) OR (menu_scope='personal' AND user_id=?) ORDER BY id FOR UPDATE",[actor.company_id,actor.id]))[0]:await access.menus(c,actor);
      const map=new Map(menuRows.map(m=>[String(m.id),m]));
      const menu=map.get(String(id)),ctx=await access.context(c,actor);
      const level=permission(ctx,menu,map);
      if(level==='none')fail(404,'Flowchart not found or access denied.');
      if(write&&level!=='manage')fail(403,'Flowchart is read-only.');
      const [[row]]=await c.query('SELECT diagram_json,revision,updated_at FROM workspace_flowcharts WHERE menu_id=?'+(write?' FOR UPDATE':''),[id]);
      if(!row)fail(404,'Flowchart data not found.');
      if(write){
        if(Number(row.revision)!==revision)fail(409,'A newer version exists. Export your unsaved diagram before reloading.');
        const [result]=await c.query('UPDATE workspace_flowcharts SET diagram_json=?,revision=revision+1 WHERE menu_id=? AND revision=?',[JSON.stringify(diagram),id,revision]);
        if(result.affectedRows!==1)fail(409,'Flowchart changed. Reload.');
        await c.commit();return res.json({success:true,revision:revision+1});
      }
      const stored=typeof row.diagram_json==='string'?JSON.parse(row.diagram_json):row.diagram_json;
      // Resolve the current containing folder from the same authorized ownership
      // tree. Do not trust a URL/referrer or expose an inaccessible destination.
      const parent=map.get(String(menu.parent_id));
      const parentId=Number(parent?.id);
      const parent_folder_id=parent?.menu_type==='folder'&&Number.isSafeInteger(parentId)&&parentId>0&&access.treeVisible(ctx,parent,map)?parentId:null;
      await c.commit();
      return res.json({success:true,name:menu.menu_name,parent_folder_id,diagram:validateDiagram(stored),revision:Number(row.revision),can_edit:level==='manage'&&!['read_only','setup'].includes(req.subscriptionAccess?.mode)});
    }catch(e){
      if(c)await c.rollback().catch(()=>{});
      if(!e.status)console.error('Flowchart route:',e.code||e.name);
      return res.status(e.status||500).json({success:false,message:e.status?e.message:'Unable to load or save flowchart. Check database migration.'});
    }finally{if(c)c.release();}
  }
  router.get('/:id',(req,res)=>handle(req,res,false));
  router.put('/:id',(req,res)=>handle(req,res,true));
  return router;
}
module.exports={createFlowchartRouter};
