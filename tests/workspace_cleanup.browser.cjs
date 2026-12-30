'use strict';
// Local fixture only: no production data, credentials, or billing calls.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {createServer}=require('node:http');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../public');
const common={menu_scope:'company',company_id:55,can_manage:true,can_manage_content:true,is_active:1};
const folder={...common,id:1,parent_id:null,menu_name:'Quality Manual',menu_type:'folder'};
const procedure={...common,id:2,parent_id:1,menu_name:'Procedure',menu_type:'folder'};
const chart={...common,id:3,parent_id:1,menu_name:'Client Flowchart',menu_type:'module',target_url:'/flowchart.html',menu_icon:'flowchart'};
const retired={...common,id:4,parent_id:1,menu_name:'Old test form',menu_type:'module',target_url:'/dashboard.html?page=forms&form=13'};
const menus=[folder,procedure,chart,retired];
const item={id:50,item_type:'file',item_name:'Client procedure.pdf',mime_type:'application/pdf',file_size:40};
const permissions={planning:'manage',forms:'manage',procedure:'manage'};
const user={id:1,fullname:'Test Engineer',company_id:55,company_name:'Fixture',is_admin:1,is_primary:true,can_manage_billing:true,module_permissions:permissions};
const session={sessionMarker:'cleanup-test',serverNow:Date.now(),idleExpiresAt:Date.now()+3600000,absoluteExpiresAt:Date.now()+7200000,warningMs:60000};
const legacyCalls=[],writes=[];
let mode='full';
const server=createServer((req,res)=>{
 const u=new URL(req.url,'http://localhost'),p=u.pathname;
 const json=x=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(x));};
 if(/^\/api\/(forms|procedures)(\/|$)/.test(p)){legacyCalls.push(p);res.statusCode=404;return json({success:false});}
 if(p==='/api/check-user')return json({user,session});
 if(p==='/api/session/status'||p==='/api/session/activity')return json(session);
 if(p==='/api/access/status')return json({enabled:true,mode});
 if(p==='/api/sidebar'||p==='/api/sidebar/manage')return json({success:true,menus,members:[],departments:[]});
 if(p==='/api/workspace/1')return json({success:true,folder,folders:[procedure],flowcharts:[chart],forms:[retired],items:[],can_manage:mode==='full'});
 if(p==='/api/workspace/2')return json({success:true,folder:procedure,folders:[],flowcharts:[],items:[item],can_manage:mode==='full'});
 if(p==='/api/company-roles')return json({success:true,primary_id:1,is_primary:true,members:[{id:1,fullname:'Test Engineer',is_admin:true,is_primary:true,eligible:true,permissions},{id:2,fullname:'Member',is_admin:false,eligible:true,can_assign:true,permissions}],audit:[]});
 if(p.startsWith('/api/')){if(!['GET','HEAD'].includes(req.method))writes.push([req.method,p]);return json({success:true});}
 const f=path.join(root,p);
 if(!fs.existsSync(f)||!fs.statSync(f).isFile()){res.statusCode=404;return res.end();}
 res.setHeader('Content-Type',f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':f.endsWith('.html')?'text/html':'application/octet-stream');res.end(fs.readFileSync(f));
});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),args:['--no-sandbox']});
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('https://**',r=>r.abort());
  const base='http://127.0.0.1:'+server.address().port;
  await page.goto(base+'/dashboard.html?page=workspace&folder=1');await page.locator('#workspaceEntryList').waitFor();
  assert.equal(await page.locator('[data-action="procedure"],[data-action="forms"],#addFormBtn,#workspaceNewFormBtn').count(),0);
  assert.equal(await page.locator('.custom-menu-item[data-menu-id="4"]').count(),0);
  assert.equal(await page.locator('[data-open-folder="2"]').count(),1);
  assert.equal(await page.locator('[data-workspace-flowchart-row="3"]').count(),1);
  await page.locator('#customMenuMoreBtn').click();assert.equal(await page.locator('#addFlowchartBtn').isVisible(),true);await page.locator('#customMenuMoreBtn').click();
  await page.locator('#workspaceUploadBtn').click();assert.equal(await page.locator('#workspaceNewFolderBtn').isVisible(),true);await page.locator('#workspaceUploadChoiceBtn').hover();assert.equal(await page.locator('[data-upload-choice="files"]').isVisible(),true);await page.locator('#workspaceUploadBtn').click();
  await page.locator('[data-open-folder="2"]').dblclick();
  await page.getByText('Client procedure.pdf',{exact:true}).waitFor();
  for(const old of ['forms&form=13&tab=fill','procedure']){
    await page.goto(base+'/dashboard.html?page='+old);
    await page.getByRole('heading',{name:'Workspace',exact:true}).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('page'),'workspacehome');
  }
  await page.goto(base+'/dashboard.html?page=roles');await page.getByRole('heading',{name:'Access Management'}).waitFor();
  await page.getByRole('tab',{name:'Module Permissions'}).click();
  assert.deepEqual(await page.locator('.am-table [data-am-key]').evaluateAll(els=>[...new Set(els.map(e=>e.dataset.amKey))]),['planning']);
  assert.equal(await page.getByText('Subscription & Billing',{exact:true}).count(),1);
  mode='read_only';await page.goto(base+'/dashboard.html?page=workspace&folder=2');await page.getByText('Client procedure.pdf',{exact:true}).waitFor();
  assert.equal(await page.locator('#workspaceUploadBtn').isVisible(),false);
  assert.deepEqual(legacyCalls,[]);assert.deepEqual(errors,[]);
  assert.deepEqual(writes.filter(([_,p])=>!p.startsWith('/api/session')),[]);
  console.log('Cleanup browser passed: legacy menus/routes absent, real folder Procedure and PDF retained, Flowchart/Upload/Planning/Billing/access permissions preserved, read-only retained.');
 }finally{if(browser)await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
