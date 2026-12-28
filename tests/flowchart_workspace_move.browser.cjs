// Browser fixture: no live DB, credentials, Stripe or production calls.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {createServer}=require('node:http');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../public');
const common={menu_scope:'company',company_id:55,can_manage:true,can_manage_content:true,is_active:1};
const menus=[
 {...common,id:1,parent_id:null,menu_name:'Quality Manual',menu_type:'folder'},
 {...common,id:2,parent_id:1,menu_name:'Incoming Inspection',menu_type:'folder'},
 {...common,id:3,parent_id:null,menu_name:'Restricted',menu_type:'folder',can_manage:false,can_manage_content:false},
 {...common,id:21,parent_id:null,menu_name:'IQC Flow',menu_type:'module',target_url:'/flowchart.html',menu_icon:'flowchart'},
 {...common,id:22,parent_id:1,menu_name:'View only flow',menu_type:'module',target_url:'/flowchart.html',menu_icon:'flowchart',can_manage:false,can_manage_content:false}
];
const user={id:1,fullname:'Test User',company_id:55,company_name:'Test',is_admin:1,is_primary:true};
const session={sessionMarker:'test',serverNow:Date.now(),idleExpiresAt:Date.now()+3600000,absoluteExpiresAt:Date.now()+7200000,warningMs:60000};
const calls=[],badCalls=[];let mode='full';
const server=createServer((req,res)=>{
 const u=new URL(req.url,'http://localhost'),json=x=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(x));};
 if(u.pathname==='/api/check-user')return json({user,session});
 if(u.pathname==='/api/session/status'||u.pathname==='/api/session/activity')return json(session);
 if(u.pathname==='/api/access/status')return json({enabled:true,mode});
 if(u.pathname==='/api/sidebar')return json({menus});
 if(u.pathname==='/api/sidebar/manage')return json({menus,members:[],departments:[]});
 if(/^\/api\/workspace\/\d+$/.test(u.pathname)){
   const id=Number(u.pathname.split('/').pop()),folder=menus.find(m=>m.id===id);
   return json({success:true,folder,folders:menus.filter(m=>m.parent_id===id&&m.menu_type==='folder'),flowcharts:menus.filter(m=>m.parent_id===id&&m.target_url==='/flowchart.html'),items:[{id:21,item_name:'Same numeric ID.pdf',item_type:'file',mime_type:'application/pdf',file_size:5}],can_manage:folder.can_manage_content});
 }
 if(u.pathname==='/api/sidebar/move/21'&&req.method==='PUT'){
   let body='';req.on('data',c=>body+=c);req.on('end',()=>{const data=JSON.parse(body);calls.push(data);if(data.expected_parent_id!==menus[3].parent_id){res.statusCode=409;return json({success:false,message:'Stale source'});}menus[3].parent_id=data.parent_id;json({success:true});});return;
 }
 if(/^\/api\/flowcharts\/\d+$/.test(u.pathname)&&req.method==='GET'){
   const chart=menus.find(m=>m.id===Number(u.pathname.split('/').pop())&&m.target_url==='/flowchart.html');
   if(!chart){res.statusCode=404;return json({success:false,message:'Flowchart not found'});}
   return json({success:true,name:chart.menu_name,parent_folder_id:chart.parent_id,diagram:{version:1,nodes:[],edges:[]},revision:0,can_edit:mode==='full'&&chart.can_manage_content});
 }
 if(u.pathname.startsWith('/api/')){if(req.method==='PUT'||req.method==='DELETE')badCalls.push(u.pathname);return json({success:true});}
 const f=path.join(root,u.pathname);
 if(!fs.existsSync(f)||!fs.statSync(f).isFile()){res.statusCode=404;return res.end();}
 res.setHeader('Content-Type',f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':f.endsWith('.html')?'text/html':'application/octet-stream');res.end(fs.readFileSync(f));
});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(10000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const confirmations=[];let accept=true;page.on('dialog',async d=>{confirmations.push(d.message());await (accept?d.accept():d.dismiss());});
  await page.route('https://**',r=>r.abort());
  const url='http://127.0.0.1:'+server.address().port;
  const chart=()=>page.locator('.custom-menu-item[data-menu-id="21"]');
  const folder=id=>page.locator('.custom-menu-item[data-menu-id="'+id+'"]');
  const row=()=>page.locator('[data-workspace-flowchart-row="21"]');
  const waitMove=async(count)=>{await page.waitForFunction(n=>document.querySelector('.workspace-status')?.textContent.includes('Flowchart berjaya'),count);assert.equal(calls.length,count);};
  await page.goto(url+'/dashboard.html?page=workspace&folder=1');
  await page.locator('#workspaceEntryList').waitFor();
  assert.equal(await chart().getAttribute('draggable'),'true');
  assert.notEqual(await page.locator('[data-workspace-flowchart-row="22"]').getAttribute('draggable'),'true');
  assert.equal(await page.locator('[data-workspace-flowchart-row="22"] .workspace-flowchart-move').isVisible(),false);
  // Sidebar move picker: only same-scope authorised folders, cancel is non-mutating.
  await chart().locator(':scope > .custom-menu-row').hover();
  await chart().locator(':scope > .custom-menu-row .custom-menu-more-item-btn').click();
  await chart().getByText('Move to…').click();
  await page.getByRole('button',{name:'Pilih Quality Manual',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Pilih Restricted',exact:true}).count(),0);
  accept=false;await page.getByRole('button',{name:'Pilih Quality Manual',exact:true}).click();
  assert.equal(calls.length,0);accept=true;
  await chart().locator(':scope > .custom-menu-row').hover();
  await chart().locator(':scope > .custom-menu-row .custom-menu-more-item-btn').click();
  await chart().getByText('Move to…').click();
  await page.getByRole('button',{name:'Pilih Quality Manual',exact:true}).click();
  await row().waitFor();await waitMove(1);
  assert.deepEqual(calls[0],{parent_id:1,expected_parent_id:null,confirm_move:true});
  assert.ok(confirmations.some(m=>m.includes('diagram, ID and ownership')));
  // Same numeric ID remains a separate file; chart cannot enter bulk download/copy/delete.
  assert.equal(await page.locator('[data-workspace-entry-key="file:21"]').count(),1);
  await page.locator('#workspaceMoreBtn').click();await page.locator('#workspaceSelectAll').click();
  assert.equal(await page.locator('#workspaceSelectedCount').innerText(),'2 selected');
  assert.equal(await row().locator('input[type=checkbox]').count(),0);
  await row().getByRole('button',{name:'Move IQC Flow'}).click();
  await page.getByRole('button',{name:'Pilih Quality Manual / Incoming Inspection',exact:true}).click();
  await row().waitFor({state:'detached'});await waitMove(2);
  await page.locator('[data-open-folder="2"]').dblclick();
  await row().waitFor();
  // Drag back to the root heading.
  await row().dragTo(page.locator('#customMenuHeading'));
  await row().waitFor({state:'detached'});await waitMove(3);
  assert.equal(calls[2].parent_id,null);
  // Drag from root into nested folder, then open chart from its Explorer row.
  await chart().dragTo(folder(2).locator(':scope > .custom-menu-row'));
  await row().waitFor();await waitMove(4);
  await row().click({button:'right'});
  await page.locator('[data-context-action="open"]').click();
  await page.waitForURL('**/flowchart.html?id=21');
  await page.locator('#fc-app[aria-busy=false]').waitFor();
  assert.equal(await page.locator('.fc-back').getAttribute('href'),'/dashboard.html?page=workspace&folder=2');
  await page.locator('.fc-back').click();
  await page.waitForURL('**/dashboard.html?page=workspace&folder=2');
  await row().waitFor();
  await row().locator('[data-open-flowchart="21"]').dblclick();
  await page.waitForURL('**/flowchart.html?id=21');
  await page.locator('#fc-app[aria-busy=false]').waitFor();
  await page.reload();
  await page.locator('#fc-app[aria-busy=false]').waitFor();
  await page.locator('.fc-back').click();
  await page.waitForURL('**/dashboard.html?page=workspace&folder=2');
  await row().waitFor();
  // Direct link after chart has moved; URL is unchanged and current location is resolved again.
  menus[3].parent_id=1;
  await page.goto(url+'/flowchart.html?id=21&returnTo=https://example.invalid');
  await page.locator('#fc-app[aria-busy=false]').waitFor();
  await page.locator('.fc-back').click();
  await page.waitForURL('**/dashboard.html?page=workspace&folder=1');
  await row().waitFor();
  menus[3].parent_id=2;
  // Read-only subscription retains access to the saved chart without move actions.
  mode='read_only';
  await page.goto(url+'/dashboard.html?page=workspace&folder=2');
  await row().waitFor();
  assert.equal(await row().locator('.workspace-flowchart-move').isVisible(),false);
  assert.notEqual(await row().getAttribute('draggable'),'true');
  assert.equal(await chart().locator(':scope > .custom-menu-row .custom-menu-more-item-btn').count(),0);
  await row().locator('[data-open-flowchart="21"]').dblclick();
  await page.locator('#fc-app[aria-busy=false]').waitFor();
  assert.equal(await page.locator('[data-act="save"]').isDisabled(),true);
  await page.locator('.fc-back').click();
  await page.waitForURL('**/dashboard.html?page=workspace&folder=2');
  await row().waitFor();
  // Root chart keeps the normal dashboard fallback.
  menus[3].parent_id=null;
  await page.goto(url+'/flowchart.html?id=21');
  await page.locator('#fc-app[aria-busy=false]').waitFor();
  assert.equal(await page.locator('.fc-back').getAttribute('href'),'/dashboard.html');
  assert.deepEqual(badCalls,[]);assert.deepEqual(errors,[]);
  console.log('Flowchart Workspace move browser regression passed');
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);server.close();process.exitCode=1});
