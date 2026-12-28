'use strict';
// Run AFTER extracting Workspace Cleanup V1.0, from the project root:
// node scripts/remove_retired_modules.cjs
// V1.1: also removes three unused legacy frontend assets.
// Exact, allowlisted source files only. Never touches uploads/storage/.env/DB.
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const targets=[
  'public/js/forms.js','public/js/procedure.js','public/css/forms.css',
  'routes/forms.js','routes/procedure.js','utils/forms_service.js','utils/workspace_forms.js',
  'migrations/006_form_field_settings.sql','migrations/007_workspace_forms.sql',
  'tests/forms_manager.test.js','tests/forms_manager.browser.cjs','tests/workspace_forms.test.js',
  'public/css/company_admin.css','public/js/company_admin.js','public/js/leave_company.js'
];
if(!fs.existsSync(path.join(root,'server.js'))||
   !fs.existsSync(path.join(root,'migrations/008_retire_forms_procedures.sql'))||
   !fs.readFileSync(path.join(root,'public/dashboard.html'),'utf8').includes('workspace-cleanup-1.0')){
  throw Error('Extract Workspace Cleanup V1.0 into the Luqtech project root first.');
}
// Reject symlinked directories and files, so the script cannot escape project root.
const existing=[];
for(const rel of targets){
  const segments=rel.split('/');
  let p=root;
  for(const part of segments){
    p=path.join(p,part);
    let stat;
    try{stat=fs.lstatSync(p);}catch(e){if(e.code==='ENOENT')break;throw e;}
    if(stat.isSymbolicLink())throw Error('Refusing symlink: '+p);
    if(p===path.join(root,rel)){
      if(!stat.isFile())throw Error('Not an ordinary source file: '+rel);
      existing.push([rel,p]);
    }else if(!stat.isDirectory())throw Error('Not a directory: '+p);
  }
}
for(const [rel,p] of existing){fs.unlinkSync(p);console.log('Removed:',rel);}
console.log('Legacy source cleanup complete. '+existing.length+' file(s) removed. Database and uploaded files were not touched.');
