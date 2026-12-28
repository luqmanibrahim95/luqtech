const {isRetiredFormMenu}=require('../utils/retired_workspace');
const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
const admin=u=>Number(u.is_admin)===1;
const manage=(u,m)=>m.menu_scope==='company'?admin(u)&&same(u.company_id,m.company_id)&&(m.manage_mode!=='selected'||managerIds(m).includes(String(u.id))):m.menu_scope==='personal'&&same(u.id,m.user_id);
// Selected non-administrators may manage folder content, create inherited
// subfolders, rename/change folder icon and delete empty company folders.
// Configuration, ownership transfer and visibility still require treeManage.
function contentGrant(u,m){return manage(u,m)||(m?.menu_scope==='company'&&same(u.company_id,m.company_id)&&m.manage_mode==='selected'&&managerIds(m).includes(String(u.id)))}
function targets(m){try{return JSON.parse(m.access_targets||'[]').map(String)}catch{return []}}
async function context(db,u){const [r]=await db.query('SELECT department_id FROM org_chart WHERE user_id=? AND company_id=?',[u.id,u.company_id]);return {...u,departments:r.map(x=>String(x.department_id))}}
function visible(u,m){if(!m||Number(m.is_active)!==1)return false;if(m.menu_scope==='personal')return same(u.id,m.user_id)&&m.access_visibility!=='hidden';if(m.menu_scope!=='company'||!same(u.company_id,m.company_id))return false;if(m.access_visibility!=='hidden'&&contentGrant(u,m))return true;switch(m.access_visibility){case 'all':return true;case 'admin':return admin(u);case 'members':return targets(m).includes(String(u.id));case 'departments':return (u.departments||[]).some(d=>targets(m).includes(d));default:return false}}
// Inheritance is opt-in. Never cross an ownership boundary or follow a broken/cyclic tree.
function sameOwner(a,b){return a&&b&&a.menu_scope===b.menu_scope&&(a.menu_scope==='company'?same(a.company_id,b.company_id):same(a.user_id,b.user_id))}
function effectiveMenu(m,map){
 if(!m)return null;
 const original=m, seen=new Set();
 while(m.permission_mode==='inherit'){
   if(m.menu_scope!=='company'||m.parent_id==null||seen.has(String(m.id)))return null;
   seen.add(String(m.id));
   const parent=map.get(String(m.parent_id));
   if(!sameOwner(m,parent)||parent.menu_type!=='folder'||Number(parent.is_active)!==1)return null;
   m=parent;
 }
 return {...original,access_visibility:m.access_visibility,access_targets:m.access_targets,manage_mode:m.manage_mode,manage_targets:m.manage_targets};
}
function permissionMode(scope,parentId,body,old){
 const mode=body.permission_mode??old?.permission_mode??'custom';
 if(!['custom','inherit'].includes(mode))throw Error('Invalid folder permission mode');
 if(mode==='inherit'&&(scope!=='company'||parentId==null))throw Error('Only company subfolders or nested menus can inherit permissions');
 return mode;
}
function treeVisible(u,m,map){const seen=new Set();while(m){const id=String(m.id);if(seen.has(id)||!visible(u,effectiveMenu(m,map)))return false;seen.add(id);if(m.parent_id==null)return true;const p=map.get(String(m.parent_id));if(!p||p.menu_scope!==m.menu_scope||!(m.menu_scope==='company'?same(p.company_id,m.company_id):same(p.user_id,m.user_id)))return false;m=p}return false}
async function menus(db,u){const [r]=await db.query("SELECT * FROM sidebar_menus WHERE (menu_scope='company' AND company_id=?) OR (menu_scope='personal' AND user_id=?) ORDER BY sort_order,id",[u.company_id,u.id]);return r.filter(m=>!isRetiredFormMenu(m))}
async function allowed(db,u,id){const c=await context(db,u),r=await menus(db,u),map=new Map(r.map(m=>[String(m.id),m]));return treeVisible(c,map.get(String(id)),map)}
async function config(db,u,scope,b,old){const v=b.access_visibility??old?.access_visibility??'all';if(!['all','admin','members','departments','hidden'].includes(v)||scope==='personal'&&!['all','hidden'].includes(v))throw Error('Invalid visibility');let t=[];if(['members','departments'].includes(v)){const raw=b.access_targets??targets(old||{});if(!Array.isArray(raw)||raw.length>1000||raw.some(x=>!/^\d+$/.test(String(x))))throw Error('Invalid targets');t=[...new Set(raw.map(String))];if(!t.length&&v==='members')return [v,'[]'];if(!t.length)throw Error('Select at least one target');const [r]=await db.query(`SELECT id FROM ${v==='members'?'users':'departments'} WHERE company_id=? AND id IN (?)`,[u.company_id,t]);if(r.length!==t.length)throw Error('Invalid company targets')}return [v,JSON.stringify(t)]}
function managerIds(m){try{return JSON.parse(m.manage_targets||'[]').map(String)}catch{return []}}
async function management(db,u,scope,b,old){if(scope==='personal')return ['all','[]'];const mode=b.manage_mode??old?.manage_mode??'all';if(!['all','selected'].includes(mode))throw Error('Invalid management mode');if(mode==='all')return [mode,'[]'];const raw=b.manage_targets??managerIds(old||{});if(!Array.isArray(raw)||raw.some(x=>!/^\d+$/.test(String(x))))throw Error('Invalid managers');const ids=[...new Set(raw.map(String))];if(!ids.length)throw Error('Select at least one administrator');const [r]=await db.query("SELECT id,is_admin FROM users WHERE company_id=? AND email_verified=1 AND status='active' AND id IN (?)",[u.company_id,ids]);if(r.length!==ids.length)throw Error('Invalid company users');if(!r.some(admin))throw Error('Select at least one administrator for folder configuration');return [mode,JSON.stringify(ids)]}
function treeManage(u,m,map){const seen=new Set();while(m){if(seen.has(String(m.id))||!effectiveMenu(m,map)||!manage(u,effectiveMenu(m,map)))return false;seen.add(String(m.id));if(m.parent_id==null)return true;const p=map.get(String(m.parent_id));if(!sameOwner(m,p))return false;m=p;}return false}
function treeContentManage(u,m,map){return Boolean(m&&treeVisible(u,m,map)&&contentGrant(u,effectiveMenu(m,map))&&(admin(u)?treeManage(u,m,map):true))}
async function contentManageable(db,u,id){const ctx=await context(db,u),r=await menus(db,u),map=new Map(r.map(m=>[String(m.id),m]));return treeContentManage(ctx,map.get(String(id)),map)}
async function manageable(db,u,id){const r=await menus(db,u),map=new Map(r.map(m=>[String(m.id),m]));return treeManage(u,map.get(String(id)),map)}
async function validateManagers(db,u,record){
 if(record.menu_scope!=='company')return;
 const [admins]=await db.query("SELECT id,company_id,is_admin FROM users WHERE company_id=? AND is_admin='1' AND status='active' AND email_verified=1",[u.company_id]);
 const rows=await menus(db,u), map=new Map(rows.map(m=>[String(m.id),m]));map.set(String(record.id),record);
 for(const m of map.values()){if(m.menu_scope!=='company')continue;let p=m,seen=new Set();while(p&&!seen.has(String(p.id))&&String(p.id)!==String(record.id)){seen.add(String(p.id));p=map.get(String(p.parent_id));}if(!p||String(p.id)!==String(record.id))continue;const effective=effectiveMenu(m,map);if(!effective)throw Error('Invalid inherited folder policy');const eligible=admins.filter(a=>manage(a,effective));if(!eligible.length||!eligible.some(a=>treeManage(a,m,map))||(effective.manage_mode==='selected'&&eligible.some(a=>!treeManage(a,m,map))))throw Error('Folder managers must also be authorised to manage parent folders. Check subfolder permissions.');}
}
module.exports={effectiveMenu,permissionMode,treeContentManage,contentManageable,validateManagers,manage,context,menus,treeVisible,allowed,config,management,treeManage,manageable};
