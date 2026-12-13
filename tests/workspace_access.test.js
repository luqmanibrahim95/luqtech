const assert=require('node:assert/strict');const a=require('../routes/workspace_access');
const u={id:1,company_id:5,is_admin:1,departments:['8']};const m={id:10,company_id:5,menu_scope:'company',is_active:1,parent_id:null,access_visibility:'members',access_targets:'[2]',manage_mode:'selected',manage_targets:'[2]'};
const map=new Map([['10',m]]);assert.equal(a.treeVisible(u,m,map),false);assert.equal(a.treeManage(u,m,map),false);assert.equal(a.treeVisible({...u,id:2},m,map),true);assert.equal(a.treeManage({...u,id:2},m,map),true);assert.equal(a.treeManage({...u,id:2,is_admin:0},m,map),false);const child={...m,id:11,parent_id:10,access_visibility:'all',manage_mode:'all'};map.set('11',child);assert.equal(a.treeVisible(u,child,map),false);assert.equal(a.treeManage(u,child,map),false);assert.equal(a.treeVisible(u,{...m,access_visibility:'departments',access_targets:'[9]'},map),false);assert.equal(a.treeVisible(u,{...m,access_visibility:'hidden'},map),false);console.log('9 assertions passed');
assert.equal(a.treeVisible(u,{...m,manage_mode:'all'},map),true);
assert.equal(a.treeVisible({...u,id:2},{...m,access_targets:'[]'},map),true);
assert.equal(a.treeVisible({...u,id:2},{...m,access_visibility:'hidden'},map),false);
assert.equal(a.treeVisible({...u,id:2,is_admin:0},{...m,access_targets:'[]'},map),false);
(async()=>{await assert.rejects(a.management({},u,'company',{manage_mode:'selected',manage_targets:[]}),/at least one/);console.log('5 additional assertions passed')})().catch(e=>{console.error(e);process.exitCode=1});
