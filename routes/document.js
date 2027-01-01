'use strict';
const access=require('./workspace_access');
const roles=require('../utils/company_roles');
const {lockCompany}=require('../utils/billing_admins');
const {permission,validateDocument,readStoredDocument,DOCUMENT_CONTENT_TYPE,MAX_DOCUMENT_BYTES}=require('../utils/document');
const policy=require('../utils/form_signer_policy');
const formAccess=require('../utils/form_access');
const Smart=require('../public/js/document_smart');
const naming=require('../utils/document_naming_sources');
const fail=(status,message)=>{throw roles.error(status,message);};
function createDocumentRouter(pool){
  const router=require('express').Router();
  async function handle(req,res,write,metadata=null){
    let c;
    res.set('Cache-Control','private, no-store');
    try{
      const id=Number(req.params.id);
      if(!Number.isSafeInteger(id)||id<=0)fail(400,'Invalid document ID.');
      if(!req.user?.id)fail(401,'Please sign in.');
      let document,revision;
      if(write){
        if(['read_only','setup'].includes(req.subscriptionAccess?.mode))fail(402,'Workspace is read-only.');
        revision=req.body?.revision;
        if(!Number.isSafeInteger(revision)||revision<0||revision>=4294967295)fail(400,'Invalid revision.');
        document=validateDocument(req.body?.document);
      }
      c=await pool.getConnection();await c.beginTransaction();
      // Same lock ordering as Workspace policy edits: company, actor, menu.
      if(write&&req.user.company_id)await lockCompany(c,req.user.company_id);
      const [[actor]]=await c.query('SELECT id,company_id,is_admin,status,email_verified,first_name,last_name,position FROM users WHERE id=?'+(write?' FOR UPDATE':''),[req.user.id]);
      if(!roles.eligible(actor))fail(403,'Current account access required.');
      if(String(actor.company_id??'')!==String(req.user.company_id??''))fail(403,'Company membership changed. Reload.');
      // Select the target only from the actor's owned Workspace trees.
      const menuRows=write?(await c.query("SELECT * FROM sidebar_menus WHERE (menu_scope='company' AND company_id=?) OR (menu_scope='personal' AND user_id=?) ORDER BY id FOR UPDATE",[actor.company_id,actor.id]))[0]:await access.menus(c,actor);
      const map=new Map(menuRows.map(m=>[String(m.id),m]));
      const menu=map.get(String(id)),ctx=await access.context(c,actor);
      const level=permission(ctx,menu,map);
      if(level==='none')fail(404,'Document not found or access denied.');
      if(write&&level!=='manage')fail(403,'Document is read-only.');
      if(metadata==='naming'){
        if(level!=='manage')fail(403,'Document manage permission required.');
        const data=await naming.sources(c,actor,menu,{examples:true});
        await c.commit();return res.json({success:true,...data});
      }
      if(metadata==='form-access'){
        if(level!=='manage')fail(403,'Document manage permission required.');
        if(menu.menu_scope!=='company'||!actor.company_id){await c.commit();return res.json({success:true,members:[],departments:[]});}
        const [members]=await c.query("SELECT id,first_name,last_name,position FROM users WHERE company_id=? AND status='active' AND email_verified=1 ORDER BY first_name,last_name,id",[actor.company_id]);
        const [departments]=await c.query('SELECT id,name FROM departments WHERE company_id=? ORDER BY name,id',[actor.company_id]);
        await c.commit();return res.json({success:true,members:members.map(u=>({id:String(u.id),name:[u.first_name,u.last_name].filter(Boolean).join(' ').trim()||'Company member',position:u.position||''})),departments:departments.map(d=>({id:String(d.id),name:d.name}))});
      }
      if(metadata==='signers'){
        if(level!=='manage')fail(403,'Document manage permission required.');
        if(menu.menu_scope!=='company'||!actor.company_id){await c.commit();return res.json({success:true,available:false,members:[],more:false});}
        const q=req.query.q??'',include=req.query.include??'';
        if(typeof q!=='string'||q.length>80||typeof include!=='string'||include.length>420)fail(400,'Invalid member search.');
        const ids=include?include.split(','):[];
        if(ids.length>Smart.MAX_SIGNERS||ids.some(id=>!Smart.USER_ID.test(id)))fail(400,'Invalid selected members.');
        const search=q.trim(),exact=search.replace(/^LQT-/i,'').replace(/^0+/,'');
        const base="SELECT id,first_name,last_name,position,is_admin FROM users WHERE company_id=? AND status='active' AND email_verified=1";
        const [matches]=await c.query(base+" AND (CONCAT_WS(' ',first_name,last_name) LIKE ? OR CAST(id AS CHAR)=?) ORDER BY first_name,last_name,id LIMIT 101",[actor.company_id,'%'+search+'%',Smart.USER_ID.test(exact)?exact:'']);
        const [selected]=ids.length?await c.query(base+' AND id IN (?)',[actor.company_id,[...new Set(ids)]]):[[]];
        const members=new Map([...matches.slice(0,100),...selected].map(u=>[String(u.id),{
          id:String(u.id),name:[u.first_name,u.last_name].filter(Boolean).join(' ').trim()||'Company member',
          position:u.position||'',is_admin:roles.admin(u)
        }]));
        await c.commit();return res.json({success:true,available:true,members:[...members.values()],more:matches.length>100});
      }
      const [[row]]=await c.query('SELECT document_json,revision,updated_at FROM workspace_documents WHERE menu_id=?'+(write?' FOR UPDATE':''),[id]);
      if(!row)fail(404,'Document data not found.');
      if(write){
        if(Number(row.revision)!==revision)fail(409,'A newer version exists. Your unsaved changes have been retained on this page.');
        // A legacy client must never silently discard newer formatting, tables or images.
        if(readStoredDocument(row.document_json).version>document.version)fail(409,'This document uses a newer editor. Refresh Document Designer before editing.');
        await policy.validateAssignments(c,document,menu);
        await naming.validateAssignments(c,actor,menu,document);
        await formAccess.validateAssignments(c,document,menu);
        const [result]=await c.query('UPDATE workspace_documents SET document_json=?,revision=revision+1 WHERE menu_id=? AND revision=?',[JSON.stringify(document),id,revision]);
        if(result.affectedRows!==1)fail(409,'Document changed. Reload.');
        await c.commit();return res.json({success:true,revision:revision+1});
      }
      const stored=readStoredDocument(row.document_json);
      // Resolve the current containing folder from the same authorized ownership
      // tree. Do not trust a URL/referrer or expose an inaccessible destination.
      const parent=map.get(String(menu.parent_id));
      const parentId=Number(parent?.id);
      const parent_folder_id=parent?.menu_type==='folder'&&Number.isSafeInteger(parentId)&&parentId>0&&access.treeVisible(ctx,parent,map)?parentId:null;
      await c.commit();
      return res.json({success:true,name:menu.menu_name,parent_folder_id,document_scope:menu.menu_scope,document:stored,revision:Number(row.revision),can_edit:level==='manage'&&!['read_only','setup'].includes(req.subscriptionAccess?.mode)});
    }catch(e){
      if(c)await c.rollback().catch(()=>{});
      if(!e.status)console.error('Document route:',e.code||e.name);
      return res.status(e.status||500).json({success:false,message:e.status?e.message:'Unable to load or save document. Check database migration.'});
    }finally{if(c)c.release();}
  }
  router.get('/:id/form-access-sources',(req,res)=>handle(req,res,false,'form-access'));
  router.get('/:id/signers',(req,res)=>handle(req,res,false,'signers'));
  router.get('/:id/naming-sources',(req,res)=>handle(req,res,false,'naming'));
  router.get('/:id',(req,res)=>handle(req,res,false));
  // The ordinary global JSON parser stays at its original limit. Only document
  // saves can use this larger, purpose-specific media type, after the existing
  // request-origin, session and subscription guards have run.
  const imageDocumentParser=require('express').json({type:DOCUMENT_CONTENT_TYPE,limit:MAX_DOCUMENT_BYTES+4096,inflate:false});
  router.put('/:id',(req,res,next)=>{
    imageDocumentParser(req,res,err=>{
      if(err)return res.status(err.status===413?413:400).json({success:false,message:err.status===413?'Document exceeds the 1.5 MB limit.':'Invalid document request.'});
      next();
    });
  },(req,res)=>handle(req,res,true));
  return router;
}
module.exports={createDocumentRouter};
