'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const roles=require('../utils/company_roles');
const workspaceAccess=require('../routes/workspace_access');
const {isRetiredFormMenu,isRetiredTarget}=require('../utils/retired_workspace');
const {classify}=require('../middleware/module_permissions');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const target='/dashboard.html?page=forms&form=13';
const rows=[
 {id:10,menu_type:'folder',menu_name:'Procedure',target_url:null},
 {id:11,menu_type:'folder',menu_name:'Forms',target_url:null},
 {id:12,menu_type:'module',menu_name:'Old form',target_url:target},
 {id:13,menu_type:'module',menu_name:'Flowchart',target_url:'/flowchart.html'},
 {id:14,menu_type:'link',menu_name:'External form link',target_url:'https://example.test/forms'},
 {id:15,menu_type:'folder',menu_name:'Existing client folder',target_url:target},
 {id:16,menu_type:'module',menu_name:'Not canonical',target_url:target+'&tab=fill'}
];
test('Only canonical retired form modules are hidden; client folder names and links still work',async()=>{
 assert.deepEqual(rows.map(isRetiredFormMenu),[false,false,true,false,false,false,false]);
 const db={query:async()=>[rows]};
 assert.deepEqual((await workspaceAccess.menus(db,{id:1,company_id:2})).map(m=>m.id),[10,11,13,14,15,16]);
 assert.equal(isRetiredTarget('/dashboard.html?page=forms&form=13'),true);
 assert.equal(isRetiredTarget('/dashboard.html?page=procedure'),true);
 assert.equal(isRetiredTarget('/dashboard.html?page=workspace&folder=13'),false);
 assert.equal(isRetiredTarget('https://example.test/forms'),false);
});
test('Planning permission stays intact, old grants never authorize API work or appear in role responses',async()=>{
 const db={query:async(sql)=>sql.includes('luqtech_company_primary')?[[{user_id:1}]]:[[
   {module_key:'planning',access_level:'view'},
   {module_key:'forms',access_level:'manage'},
   {module_key:'procedure',access_level:'manage'}
 ]]};
 assert.deepEqual(roles.MODULES,['planning']);
 assert.deepEqual(await roles.permissions(db,{id:2,company_id:1,is_admin:1}),{planning:'view'});
 assert.deepEqual(await roles.permissions(db,{id:1,company_id:1,is_admin:1}),{planning:'manage'});
 assert.deepEqual(await roles.permissions(db,{id:2,company_id:null,is_admin:0}),{planning:'none'});
 assert.equal(classify('/planning-tasks/8'),'planning');
 assert.equal(classify('/forms/list'),null);
 assert.equal(classify('/procedures/list'),null);
});
test('Application mounts retirement before access guards and no old code, profile and Workspace assets still protected',()=>{
 const server=read('server.js'),html=read('public/dashboard.html'),assets=read('middleware/protected_routes.js');
 assert.doesNotMatch(server,/require\(['"]\.\/routes\/(forms|procedure)['"]\)/);
 assert.ok(server.indexOf('mountRetiredModuleGuards(app)')<server.indexOf("app.use('/api', access.guard)"));
 assert.match(server,/app\.use\('\/api\/workspace', workspaceRoutes\)/);
 assert.match(server,/app\.post\('\/api\/stripe\/webhook', express\.raw/);
 assert.match(assets,/app\.use\(\['\/api\/forms','\/api\/procedures'\],retired\)/);
 assert.match(assets,/\['\/uploads\/profiles',\[docs\.profile\]/);
 assert.doesNotMatch(html,/data-action="(?:forms|procedure)"|addFormBtn|js\/(?:forms|procedure)\.js|css\/forms\.css/);
 assert.match(html,/data-action="planning"/);
 assert.ok(read("public/js/dashboard.js").includes("billing: () => window.loadStripeBilling"));
});
test('Destructive migration is allowlisted, guards client Workspace rows before deletion and preserves foreign key checks',()=>{
 const sql=read('migrations/008_retire_forms_procedures.sql').replace(/^--.*$/gm,'');
 const drops=[...sql.matchAll(/DROP TABLE IF EXISTS (\w+);/g)].map(x=>x[1]);
 assert.deepEqual(drops,['luqtech_form_field_settings','form_record_values','form_records','form_fields','forms','procedures']);
 assert.doesNotMatch(sql,/FOREIGN_KEY_CHECKS|TRUNCATE\s+|DROP DATABASE|UPDATE\s+/i);
 const deletes=[...sql.matchAll(/^\s*DELETE ([^;]+);/gm)].map(x=>x[1].replace(/\s+/g,' ').trim());
 assert.deepEqual(deletes,["m FROM sidebar_menus m JOIN luqtech_retire_targets_008 t ON t.id=m.id LEFT JOIN sidebar_menus child ON child.parent_id=m.id LEFT JOIN workspace_items wi ON wi.menu_id=m.id WHERE child.id IS NULL AND wi.id IS NULL","FROM luqtech_module_permissions WHERE BINARY module_key IN ('forms','procedure')"]);
 assert.match(sql,/menu_type='module' AND m.menu_scope='company'/);
 assert.match(sql,/BINARY '\/dashboard\.html\?page=forms&form='/);
 for(const guard of ['information_schema.KEY_COLUMN_USAGE','child.parent_id=t.id','wi.menu_id=t.id','fc.menu_id=t.id','information_schema.TRIGGERS']){
  assert.ok(sql.indexOf(guard)>=0&&sql.indexOf(guard)<sql.indexOf('DELETE m FROM'));
 }
 assert.match(sql,/SIGNAL SQLSTATE '45000'/);
});
test('Source cleanup script only deletes exact retired paths and never removes storage or database',()=>{
 const script=read('scripts/remove_retired_modules.cjs');
 const list=script.match(/const targets=\[([\s\S]+?)\];/)[1];
 const files=[...list.matchAll(/'([^']+)'/g)].map(x=>x[1]);
 assert.equal(files.length,15);
 assert.ok(files.includes('public/css/company_admin.css'));
 assert.ok(files.includes('public/js/company_admin.js'));
 assert.ok(files.includes('public/js/leave_company.js'));
 assert.ok(files.every(f=>/^(public\/(js|css)|routes|utils|migrations|tests)\/[a-z0-9_.-]+$/i.test(f)));
 assert.ok(!files.some(f=>/uploads|storage|stripe|billing|\.env|workspace\.js|sidebar\.js/i.test(f)));
 assert.match(script,/isSymbolicLink/);
 assert.match(script,/fs\.unlinkSync\(p\)/);
});

test('Verification uses only read-only statements, without information_schema context changes',()=>{
 const sql=read('migrations/008_verify_retirement.sql').replace(/^--.*$/gm,'');
 const statements=sql.split(';').map(x=>x.trim()).filter(Boolean);
 assert.equal(statements.length,3);
 assert.ok(statements.every(s=>/^(SELECT|SHOW TABLES)\b/i.test(s)));
 assert.doesNotMatch(sql,/information_schema|\b(?:DELETE|DROP|UPDATE|INSERT|ALTER|CREATE|TRUNCATE)\b/i);
 assert.match(sql,/remaining_form_menus/);
 assert.match(sql,/remaining_legacy_permissions/);
 assert.match(sql,/billing_row_count/);
 assert.match(sql,/workspace_file_note_count/);
 assert.match(sql,/SHOW TABLES;\s*$/);
});
