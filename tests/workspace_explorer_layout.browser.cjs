// Optional real-browser regression. Install Playwright separately if needed; no production dependency.
// Run: node tests/workspace_explorer_layout.browser.cjs
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {createServer}=require('node:http');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../public');
const artifacts=process.env.EXPLORER_SCREENSHOT_DIR;
const menus=[
{id:1,parent_id:null,menu_name:'Type Test',menu_type:'folder',menu_scope:'company',can_manage:true,can_manage_content:true},
{id:2,parent_id:1,menu_name:'RMU',menu_type:'folder',menu_scope:'company',can_manage:true,can_manage_content:true},
{id:3,parent_id:1,menu_name:'Read only folder',menu_type:'folder',menu_scope:'company',can_manage:false,can_manage_content:false},
{id:4,parent_id:2,menu_name:'12kV',menu_type:'folder',menu_scope:'company',can_manage:true,can_manage_content:true}
];
let mode='full',folderRequests=0,longList=false,longFolders=false,logoutRequests=0,imagePreview=false;
const imageRequests=[],downloadRequests=[];
const pdfRequests=[],pdfDownloads=[],pdfDeletes=[];
// Small valid PDF fixture, no real documents or external services.
function mockPdf(){
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << >> /Contents 4 0 R >>','<< /Length 0 >>\nstream\nendstream'];
 let pdf='%PDF-1.4\n';const offsets=[0];
 objects.forEach((obj,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';});
 const xref=Buffer.byteLength(pdf);pdf+='xref\n0 5\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
 return Buffer.from(pdf);
}
const uploadDestinations=[];
const folderMenus=Array.from({length:120},(_,i)=>({id:2001+i,parent_id:1,menu_name:'ZZ Test Folder '+String(i+1).padStart(3,'0'),menu_type:'folder',menu_scope:'company',can_manage:i!==118,can_manage_content:i!==118}));
const activeMenus=()=>longFolders?[...menus,...folderMenus]:menus;
const user={id:1,fullname:'Test User',company_id:55,company_name:'Luqtech Test',is_admin:true,is_primary:true,can_manage_billing:true};
const session={sessionMarker:'fake-test',serverNow:Date.now(),idleExpiresAt:Date.now()+3600000,absoluteExpiresAt:Date.now()+7200000,warningMs:60000};
const server=createServer((req,res)=>{
 const u=new URL(req.url,'http://localhost');const json=x=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(x));};
 if(u.pathname==='/'){res.end('Mock signed out');return;}
 if(u.pathname==='/api/logout'&&req.method==='POST'){logoutRequests++;return json({success:true});}
 if(u.pathname==='/api/check-user')return json({user,session});
 if(u.pathname==='/api/session/status'||u.pathname==='/api/session/activity')return json(session);
 if(u.pathname==='/api/access/status')return json({enabled:true,mode});
 if(u.pathname==='/api/sidebar')return json({menus:activeMenus()});
 if(u.pathname==='/api/sidebar/manage')return json({menus:activeMenus(),members:[],departments:[]});
 if(/^\/api\/workspace\/\d+$/.test(u.pathname)){
  folderRequests++;const id=Number(u.pathname.split('/').pop()),folder=activeMenus().find(m=>m.id===id);
  const items=[{id:20,item_type:'file',item_name:'Sample.pdf',mime_type:'application/pdf',file_size:1000},{id:21,item_type:'note',item_name:'Notes',note_content:'Mock'}];
  if(imagePreview&&id===1)items.push(
    {id:30,item_type:'file',item_name:'Drawing.png',mime_type:'image/png',file_size:120},
    {id:31,item_type:'file',item_name:'Missing.webp',mime_type:'image/webp',file_size:120},
    {id:32,item_type:'file',item_name:'Second.png',mime_type:'image/png',file_size:120});
  if(longList&&id===1)for(let i=1;i<=120;i++)items.push({id:1000+i,item_type:'file',item_name:'ZZ Test File '+String(i).padStart(3,'0')+'.pdf',mime_type:'application/pdf',file_size:i*1000});
  return json({success:true,folder,folders:activeMenus().filter(m=>m.parent_id===id),items,can_manage:folder.can_manage_content});
 }
 if(/^\/api\/workspace\/\d+\/upload$/.test(u.pathname)&&req.method==='POST'){
  const destination=Number(u.pathname.split('/')[3]);req.resume();req.on('end',()=>{uploadDestinations.push(destination);json({success:true});});return;
 }
 if(u.pathname==='/api/workspace/preview/20'){
  pdfRequests.push(20);res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition','inline');return res.end(mockPdf());
 }
 if(u.pathname==='/api/workspace/download/20'){
  pdfDownloads.push(20);res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition','attachment; filename="Sample.pdf"');return res.end(mockPdf());
 }
 if(u.pathname==='/api/workspace/items/20'&&req.method==='DELETE'){pdfDeletes.push(20);return json({success:true});}
 if(['/api/workspace/preview/30','/api/workspace/preview/32'].includes(u.pathname)){
  imageRequests.push(Number(u.pathname.split('/').pop()));res.setHeader('Content-Type','image/png');
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('Content-Disposition','inline');
  return res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAABkAAAAOEAQAAAADRNsAPAAACfElEQVR42u3PQREAAAjDMPybBgX84ZYqaKokSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSTH11rddEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQkIMQSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSZIkSVJMAy1cN0FMboUoAAAAAElFTkSuQmCC','base64'));
 }
 if(u.pathname==='/api/workspace/preview/31'){
  imageRequests.push(31);res.statusCode=404;return res.end('Missing file');
 }
 if(['/api/workspace/download/30','/api/workspace/download/32'].includes(u.pathname)){
  const id=Number(u.pathname.split('/').pop());downloadRequests.push(id);res.setHeader('Content-Disposition','attachment; filename='+(id===30?'Drawing.png':'Second.png'));
  res.setHeader('Content-Type','image/png');return res.end('mock download');
 }
 if(u.pathname.startsWith('/api/'))return json({success:true});
 const f=path.join(root,u.pathname);
 if(!fs.existsSync(f)||!fs.statSync(f).isFile()){res.statusCode=404;return res.end();}
 res.setHeader('Content-Type',f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':f.endsWith('.html')?'text/html':'application/octet-stream');res.end(fs.readFileSync(f));
});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),headless:true,ignoreDefaultArgs:['--hide-scrollbars']});
 try{
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('https://**',r=>r.abort());
 const loc=id=>page.locator('#'+id);
 const screenshot=async name=>{if(artifacts){fs.mkdirSync(artifacts,{recursive:true});await page.screenshot({path:path.join(artifacts,name)});}};
 const scroll=page.locator('.workspace-list-scroll');
 const header=page.locator('.workspace-explorer-header');
 const footer=page.locator('.workspace-explorer-status');
 const rect=async locator=>locator.evaluate(el=>{const r=el.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right};});
 const hit=async locator=>locator.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));});
 const checkLayout=async()=>{const a=await rect(header),b=await rect(scroll),c=await rect(footer);assert.ok(a.bottom<=b.top+1);assert.ok(b.bottom<=c.top+1);assert.ok(c.bottom<=page.viewportSize().height);assert.equal(await loc('mainContent').evaluate(el=>el.scrollTop),0);assert.ok(await hit(footer));assert.equal(await footer.evaluate(el=>{const r=el.getBoundingClientRect(),x=r.x+r.width/2;return [r.top+2,r.bottom-2,Math.min(innerHeight-1,r.bottom+3)].some(y=>Boolean(document.elementFromPoint(x,y)?.closest('.workspace-entry-row')));}),false,'No item row can receive a click inside or below the footer');return {a,c};};
 const checkAccountMenu=async()=>{await page.locator('.header .menu-button').click();const dropdown=loc('dropdownMenu');await dropdown.waitFor();for(const link of await dropdown.locator('a').all())assert.ok(await hit(link),'Account link must be on top and clickable');await page.locator('.header .menu-button').click();};
 await page.goto('http://127.0.0.1:'+server.address().port+'/dashboard.html?page=workspace&folder=1');
 await loc('workspaceEntryList').waitFor();
 assert.equal(await loc('workspaceEntryCount').innerText(),'4 items');
 assert.equal(await loc('workspaceBack').isDisabled(),true);
 assert.equal(await loc('workspaceUp').isDisabled(),true);
 assert.equal(await loc('workspaceDownloadSelected').isDisabled(),true);
 await loc('workspaceUploadBtn').click();
 assert.equal(await loc('workspaceUploadMenu').isVisible(),true);
 assert.equal(await loc('workspaceNewNoteBtn').isVisible(),true);
 assert.ok(await loc('workspaceUploadMenu').evaluate(el=>el.getBoundingClientRect().left>=el.closest('.workspace-page').getBoundingClientRect().left));
 await screenshot('explorer-new.png');
 await page.keyboard.press('Escape');
 assert.equal(await loc('workspaceUploadMenu').isVisible(),false);
 // Existing selection commands still work when the New dropdown is closed.
 await loc('workspaceMoreBtn').click();await loc('workspaceSelectAll').click();
 assert.equal(await loc('workspaceSelectedCount').innerText(),'4 selected (view)');
 assert.equal(await loc('workspaceDownloadSelected').isDisabled(),false);
 assert.equal(await loc('workspaceCopySelected').isDisabled(),true);
 await loc('workspaceMoreBtn').click();await loc('workspaceClearSelected').click();
 assert.equal(await loc('workspaceSelectedCount').isVisible(),false);
 await loc('workspaceSearch').fill('Sample');
 assert.equal(await loc('workspaceEntryCount').innerText(),'1 of 4 items');
 await loc('workspaceSearch').fill('');
 await loc('workspaceSort').selectOption('name-desc');
 assert.equal(await page.locator('.workspace-entry-open strong').first().innerText(),'Sample.pdf');
 await page.locator('[data-open-folder="2"]').dblclick();
 await page.waitForURL('**folder=2');await loc('workspaceEntryList').waitFor();
 assert.equal(await loc('workspaceBack').isDisabled(),false);
 assert.equal(await loc('workspaceUp').isDisabled(),false);
 await loc('workspaceBack').click();await page.waitForURL('**folder=1');await loc('workspaceEntryList').waitFor();
 assert.equal(await loc('workspaceForward').isDisabled(),false);
 await loc('workspaceForward').click();await page.waitForURL('**folder=2');await loc('workspaceEntryList').waitFor();
 await loc('workspaceUp').click();await page.waitForURL('**folder=1');await loc('workspaceEntryList').waitFor();
 assert.equal(await loc('workspaceForward').isDisabled(),true);
 const count=folderRequests;await loc('workspaceRefresh').click();await loc('workspaceEntryList').waitFor();assert.ok(folderRequests>count);
 await page.locator('[data-open-folder="3"]').dblclick();await page.waitForURL('**folder=3');await loc('workspaceEntryList').waitFor();
 assert.equal(await loc('workspaceUploadBtn').isVisible(),false);
 await page.locator('[data-workspace-entry-key="file:20"]').click();
 assert.equal(await loc('workspaceDownloadSelected').isDisabled(),false);
 assert.equal(await loc('workspaceDeleteSelected').isDisabled(),true);
 await loc('workspaceBack').click();await page.waitForURL('**folder=1');await loc('workspaceEntryList').waitFor();
 // New route and selection stay consistent when access becomes read-only.
 mode='read_only';await loc('workspaceRefresh').click();await loc('workspaceEntryList').waitFor();
 assert.equal(await loc('workspaceUploadBtn').isVisible(),false);
 await page.locator('[data-workspace-entry-key="file:20"]').click();
 assert.equal(await loc('workspaceDownloadSelected').isDisabled(),false);
 assert.equal(await loc('workspaceDeleteSelected').isDisabled(),true);
 mode='full';await loc('workspaceRefresh').click();await loc('workspaceEntryList').waitFor();
 await screenshot('explorer-desktop.png');
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(350);
 await loc('sidebarToggle').click();await page.waitForTimeout(350);
 const overflow=await page.locator('.workspace-page').evaluate(el=>el.scrollWidth>el.clientWidth+2);
 assert.equal(overflow,false,'No horizontal overflow at mobile width');
 await screenshot('explorer-mobile.png');
 // Long-list regression: top/middle/bottom, real wheel input, status hit-testing
 // and independent sidebar/Workspace scrolling at desktop and mobile sizes.
 await page.setViewportSize({width:1920,height:900});await page.waitForTimeout(350);
 await loc('sidebarToggle').click();await page.waitForTimeout(350); // Expanded desktop sidebar, matching the reported layout.
 longList=true;await loc('workspaceRefresh').click();await loc('workspaceEntryList').waitFor();
 assert.equal(await loc('workspaceEntryCount').innerText(),'124 items');
 assert.equal(await page.locator('.workspace-entry-row').count(),124);
 assert.ok(await scroll.evaluate(el=>el.scrollHeight>el.clientHeight));
 const top=await checkLayout();await checkAccountMenu();
 const bounds=await rect(scroll);
 await page.mouse.move(bounds.left+160,bounds.top+130);await page.mouse.wheel(0,1700);
 await page.waitForFunction(()=>document.querySelector('.workspace-list-scroll').scrollTop>500);
 assert.deepEqual(await checkLayout(),top);
 await checkAccountMenu();
 await screenshot('explorer-v11-middle.png');
 await loc('workspaceUploadBtn').click();assert.ok(await hit(loc('workspaceNewFolderBtn')));await page.keyboard.press('Escape');
 await loc('workspaceMoreBtn').click();assert.ok(await hit(loc('workspaceSelectAll')));await loc('workspaceSelectAll').click();
 assert.equal(await loc('workspaceSelectedCount').innerText(),'124 selected (view)');
 await loc('workspaceMoreBtn').click();await loc('workspaceClearSelected').click();
 await scroll.evaluate(el=>el.scrollTop=el.scrollHeight);
 await page.waitForTimeout(100);
 assert.deepEqual(await checkLayout(),top);
 const last=page.locator('.workspace-entry-row').last();
 assert.ok(await hit(last),'Last row must be reachable');
 assert.ok((await rect(last)).bottom<=(await rect(scroll)).bottom+1);
 await last.click();assert.ok(await loc('workspaceDownloadSelected').isEnabled());
 await last.click({button:'right'});await page.locator('.workspace-context-panel').waitFor();
 assert.ok(await hit(page.locator('.workspace-context-panel [data-context-action="download"]')));
 await scroll.evaluate(el=>el.scrollTop-=150);await page.locator('.workspace-context-panel').waitFor({state:'hidden'});
 // Drag overlay covers the visible list viewport even when scrolled.
 const transfer=await page.evaluateHandle(()=>{const dt=new DataTransfer();dt.items.add(new File(['mock'],'test.txt',{type:'text/plain'}));return dt;});
 await scroll.dispatchEvent('dragover',{dataTransfer:transfer});
 const overlay=loc('workspaceDropOverlay');assert.ok(await overlay.isVisible());
 assert.deepEqual(await rect(overlay),await rect(loc('workspaceDropZone')));
 await scroll.dispatchEvent('dragend',{dataTransfer:transfer});assert.equal(await overlay.isVisible(),false);await transfer.dispose();
 await page.locator('.header .menu-button').click();assert.ok(await hit(loc('dropdownMenu').getByText('Log Keluar',{exact:true})));await screenshot('explorer-v11-account-menu.png');await page.locator('.header .menu-button').click();await screenshot('explorer-v11-bottom.png');
 // Filtering a long list back to a short one preserves the blank-space drop
 // target, and the footer stays pinned without overlapping any item.
 await loc('workspaceSearch').fill('ZZ Test File 120');assert.equal(await loc('workspaceEntryCount').innerText(),'1 of 124 items');
 await checkLayout();assert.equal(await scroll.evaluate(el=>el.scrollTop),0);
 const blank=await rect(scroll);await page.mouse.click(blank.left+100,blank.bottom-20,{button:'right'});
 await page.locator('.workspace-context-panel[aria-label="Workspace actions"]').waitFor();assert.ok(await hit(page.locator('.workspace-context-panel [data-context-action="refresh"]')));await page.keyboard.press('Escape');
 await loc('workspaceSearch').fill('');
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(350);
 await loc('sidebarToggle').click();await page.waitForTimeout(350);
 const mobile=await checkLayout();
 await scroll.evaluate(el=>el.scrollTop=el.scrollHeight);await page.waitForTimeout(100);
 assert.deepEqual(await checkLayout(),mobile);assert.ok(await hit(page.locator('.workspace-entry-row').last()));
 await checkAccountMenu();await screenshot('explorer-v11-mobile.png');
 // V1.2: 122 subfolders + two file/note entries, no blank-space dependency.
 await page.setViewportSize({width:1920,height:900});await page.waitForTimeout(350);
 await loc('sidebarToggle').click();await page.waitForTimeout(350);
 longList=false;longFolders=true;
 await loc('workspaceRefresh').click();await loc('workspaceEntryList').waitFor();
 assert.equal(await page.locator('.workspace-folder-entry').count(),122);
 assert.equal(await loc('workspaceEntryCount').innerText(),'124 items');
 const topDrop=loc('workspaceParentDropTop'),sideDrop=loc('workspaceParentDropSide'),badge=loc('workspaceDropMessage');
 const assertInvisible=async el=>assert.equal(await el.evaluate(e=>getComputedStyle(e).opacity),'0');
 const checkRail=async()=>{
   const a=await rect(scroll),b=await rect(sideDrop),c=await rect(loc('workspaceEntryList'));
   assert.ok(b.left>=c.right,'Rail must not cover folder rows');
   const gutter=await scroll.evaluate(e=>e.offsetWidth-e.clientWidth);
   assert.ok(b.right<=a.right-gutter+1,'Scrollbar must be outside the rail');
   assert.ok(await scroll.evaluate(e=>e.scrollHeight>e.clientHeight),'Long list must still scroll');
   assert.ok(Math.abs(b.top-a.top)<=1&&Math.abs(b.bottom-a.bottom)<=1,'Rail must cover the entire visible scroll height');
   assert.equal(await scroll.evaluate(e=>e.contains(document.getElementById('workspaceParentDropSide'))),true);
   assert.ok(await hit(sideDrop),'Invisible rail remains hit-testable');
   await assertInvisible(topDrop);await assertInvisible(sideDrop);
 };
 const isReady=el=>el.evaluate(e=>e.classList.contains('is-parent-drop-ready'));
 const isActive=el=>el.evaluate(e=>e.classList.contains('is-parent-drop-active'));
 const makeTransfer=()=>page.evaluateHandle(()=>{
   const file=new File(['mock contents'],'Test.pdf',{type:'application/pdf'});
   const dt=new DataTransfer();dt.items.add(file);
   // Synthetic DataTransfer cannot expose real OS filesystem entries; mock
   // only the entry reader, retaining the actual drag and upload handlers.
   Object.defineProperty(dt,'items',{value:[{kind:'file',webkitGetAsEntry:()=>({name:file.name,isFile:true,isDirectory:false,file:resolve=>resolve(file)})}]});
   return dt;
 });
 const hover=async(target,dt)=>{await target.dispatchEvent('dragover',{dataTransfer:dt});};
 const dropAndCheck=async(target,id,dt)=>{
   const n=uploadDestinations.length;
   await target.dispatchEvent('drop',{dataTransfer:dt});
   await page.waitForFunction(()=>document.getElementById('workspaceUploadTitle')?.textContent==='Upload complete'&&!document.getElementById('workspaceUploadPanel').hidden, null, {timeout:8000}).catch(async error=>{console.error('Upload status:',await loc('workspaceUploadTitle').textContent(),await loc('workspaceUploadStatus').textContent(),'Mock requests:',uploadDestinations);throw error;});
   assert.deepEqual(uploadDestinations.slice(n),[id]);
   await loc('workspaceEntryList').waitFor();assert.equal(await isReady(topDrop),false);assert.equal(await isReady(sideDrop),false);
   await loc('workspaceUploadDismiss').click();await dt.dispose();
 };
 assert.equal(await isReady(topDrop),false);assert.equal(await isReady(sideDrop),false);
 await checkRail();
 assert.equal((await rect(sideDrop)).right-(await rect(sideDrop)).left,40);
 const stable=await checkLayout();
 const idleRects=[await rect(scroll),await rect(topDrop),await rect(sideDrop)];
 await scroll.evaluate(el=>el.scrollTop=el.scrollHeight);
 const lastFolder=page.locator('[data-workspace-folder-row="2120"]');
 assert.ok(await hit(lastFolder));
 let dt=await makeTransfer();
 await hover(lastFolder,dt);
 assert.ok(await isReady(topDrop));assert.ok(await isReady(sideDrop));await checkRail();
 assert.equal(await badge.innerText(),'↑ Drop into: ZZ Test Folder 120');
 assert.equal(await overlay.isVisible(),false);
 assert.deepEqual(await checkLayout(),stable);
 assert.deepEqual([await rect(scroll),await rect(topDrop),await rect(sideDrop)],idleRects);
 await hover(topDrop.locator('strong'),dt);
 assert.ok(await isActive(topDrop));assert.equal(await isActive(sideDrop),false);
 assert.equal(await badge.innerText(),'↑ Drop into: Type Test');
 assert.ok(await hit(topDrop));assert.ok(await hit(sideDrop));await checkRail();
 assert.ok(await overlay.isVisible());
 await screenshot('explorer-v13-top.png');
 await dropAndCheck(topDrop.locator('strong'),1,dt);
 await scroll.evaluate(el=>el.scrollTop=el.scrollHeight);
 dt=await makeTransfer();await hover(sideDrop.locator('svg'),dt);
 assert.ok(await isActive(sideDrop));await checkRail();assert.equal(await badge.innerText(),'↑ Drop into: Type Test');
 assert.deepEqual(await checkLayout(),stable);
 assert.ok(await overlay.isVisible());
 await screenshot('explorer-v13-side.png');
 await dropAndCheck(sideDrop.locator('svg'),1,dt);
 await scroll.evaluate(el=>el.scrollTop=el.scrollHeight);
 dt=await makeTransfer();await hover(lastFolder,dt);await dropAndCheck(lastFolder,2120,dt);
 const locked=page.locator('[data-workspace-folder-row="2119"]');
 await scroll.evaluate(el=>el.scrollTop=el.scrollHeight);
 dt=await makeTransfer();await hover(topDrop,dt);await hover(locked,dt);
 assert.equal(await badge.isVisible(),false);assert.equal(await isActive(topDrop),false);
 const beforeDenied=uploadDestinations.length;
 await locked.dispatchEvent('drop',{dataTransfer:dt});await page.waitForTimeout(150);
 assert.equal(uploadDestinations.length,beforeDenied);assert.equal(await isReady(sideDrop),false);await dt.dispose();
 mode='read_only';await loc('workspaceRefresh').click();await loc('workspaceEntryList').waitFor();
 dt=await makeTransfer();await hover(sideDrop,dt);assert.equal(await isReady(topDrop),false);
 await sideDrop.dispatchEvent('drop',{dataTransfer:dt});await page.waitForTimeout(100);
 assert.equal(uploadDestinations.length,beforeDenied);await dt.dispose();
 mode='full';await loc('workspaceRefresh').click();await loc('workspaceEntryList').waitFor();
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(350);
 await loc('sidebarToggle').click();await page.waitForTimeout(350);
 const mobileStable=await checkLayout();const mobileRects=[await rect(scroll),await rect(topDrop),await rect(sideDrop)];
 dt=await makeTransfer();await hover(sideDrop,dt);
 assert.ok(await hit(topDrop));assert.ok(await hit(sideDrop));await checkRail();assert.ok(await isActive(sideDrop));
 assert.deepEqual(await checkLayout(),mobileStable);
 assert.deepEqual([await rect(scroll),await rect(topDrop),await rect(sideDrop)],mobileRects);
 assert.equal(await page.locator('.workspace-page').evaluate(el=>el.scrollWidth>el.clientWidth+2),false);
 await screenshot('explorer-v13-mobile.png');
 await scroll.dispatchEvent('dragend',{dataTransfer:dt});assert.equal(await isReady(topDrop),false);await dt.dispose();
 // Image preview opens in place, including read-only access. No implicit downloads.
 longFolders=false;imagePreview=true;
 await loc('workspaceRefresh').click();await loc('workspaceEntryList').waitFor();
 const imageRow=page.locator('[data-workspace-entry-key="file:30"]');
 const imageDialog=page.locator('.workspace-image-viewer');
 await imageRow.click();assert.equal(await imageDialog.count(),0,'Single-click only selects');
 await imageRow.dblclick();await imageDialog.waitFor();
 await imageDialog.locator('img').waitFor({state:'visible'});
 assert.equal(await imageDialog.locator('img').evaluate(el=>el.naturalWidth),1600);
 const checkFit=async()=>{
   assert.ok(await imageDialog.evaluate(el=>{const r=el.getBoundingClientRect();return Math.abs((r.left+r.right)/2-innerWidth/2)<=1&&Math.abs((r.top+r.bottom)/2-innerHeight/2)<=1;}),'Dialog must remain centered');
   assert.equal(await imageDialog.locator('img').evaluate(el=>{
   const stage=el.parentElement,r=el.getBoundingClientRect(),b=stage.getBoundingClientRect();
   return r.left>=b.left&&r.right<=b.right&&r.top>=b.top&&r.bottom<=b.bottom;
 }),true);};
 await checkFit();
 assert.equal(await imageDialog.locator('img').getAttribute('src'),'/api/workspace/preview/30');
 assert.equal(downloadRequests.length,0);
 assert.equal(await imageDialog.locator('a').getAttribute('href'),'/api/workspace/download/30');
 await loc('workspaceImageZoom').click();assert.equal(await loc('workspaceImageZoom').getAttribute('aria-pressed'),'true');
 assert.equal(await imageDialog.locator('img').evaluate(el=>el.getBoundingClientRect().width),1600);
 assert.ok(await imageDialog.locator('.workspace-image-stage').evaluate(el=>el.scrollWidth>el.clientWidth));
 await loc('workspaceImageZoom').click();assert.equal(await loc('workspaceImageZoom').getAttribute('aria-pressed'),'false');await checkFit();
 const prevImage=loc('workspaceImagePrevious'),nextImage=loc('workspaceImageNext'),imagePosition=loc('workspaceImagePosition');
 const goImage=async(button,id,pos)=>{
   await button.click();assert.equal(await imagePosition.innerText(),pos);
   assert.equal(await imageDialog.locator('img').getAttribute('src'),'/api/workspace/preview/'+id);
   assert.equal(await loc('workspaceImageDownload').getAttribute('href'),'/api/workspace/download/'+id);
 };
 assert.equal(await imagePosition.innerText(),'1 / 3');assert.ok(await prevImage.isDisabled());assert.ok(await nextImage.isEnabled());
 await screenshot('explorer-image-mobile.png');
 await goImage(nextImage,31,'2 / 3');
 await imageDialog.getByText('Image preview unavailable.',{exact:false}).waitFor();
 assert.ok(await loc('workspaceImageZoom').isDisabled());
 const stale=await imageDialog.locator('img').elementHandle();
 await goImage(nextImage,32,'3 / 3');await imageDialog.locator('img').waitFor({state:'visible'});
 await stale.evaluate(el=>el.dispatchEvent(new Event('error')));await stale.dispose();
 assert.ok(await imageDialog.locator('img').isVisible());assert.ok(await nextImage.isDisabled());
 assert.match(await loc('workspaceImageTitle').innerText(),/Second.png/);
 await page.keyboard.press('ArrowLeft');assert.equal(await imagePosition.innerText(),'2 / 3');
 await page.keyboard.press('ArrowLeft');assert.equal(await imagePosition.innerText(),'1 / 3');
 await imageDialog.locator('img').waitFor({state:'visible'});
 // Keyboard still works after a zoom button loses its enabled state on navigation.
 await loc('workspaceImageZoom').click();
 await page.keyboard.press('ArrowRight');assert.equal(await imagePosition.innerText(),'2 / 3');
 assert.equal(await loc('workspaceImageZoom').getAttribute('aria-pressed'),'false');
 await page.keyboard.press('ArrowRight');assert.equal(await imagePosition.innerText(),'3 / 3');
 await imageDialog.locator('img').waitFor({state:'visible'});
 assert.equal(downloadRequests.length,0);
 await page.keyboard.press('Escape');await imageDialog.waitFor({state:'detached'});
 assert.equal(await imageRow.evaluate(el=>el.classList.contains('is-workspace-selected')),true);
 await page.setViewportSize({width:1440,height:900});await page.waitForTimeout(350);
 mode='read_only';await loc('workspaceRefresh').click();await loc('workspaceEntryList').waitFor();
 await imageRow.click({button:'right'});
 await page.locator('.workspace-context-panel [data-context-action="open"]').click();
 await imageDialog.locator('img').waitFor({state:'visible'});
 await checkFit();await screenshot('explorer-image-desktop.png');
 await goImage(nextImage,31,'2 / 3');
 await goImage(nextImage,32,'3 / 3');await imageDialog.locator('img').waitFor({state:'visible'});
 const downloadEvent=page.waitForEvent('download');await imageDialog.locator('a').click();
 const download=await downloadEvent;assert.equal(download.suggestedFilename(),'Second.png');
 assert.deepEqual(downloadRequests,[32]);await loc('workspaceImageClose').click();await imageDialog.waitFor({state:'detached'});
 // Search results and descending sort must drive image order, not item IDs.
 await loc('workspaceSearch').fill('Drawing');await imageRow.dblclick();await imageDialog.waitFor();
 assert.equal(await imagePosition.innerText(),'1 / 1');assert.ok(await prevImage.isDisabled());assert.ok(await nextImage.isDisabled());
 await loc('workspaceImageClose').click();await imageDialog.waitFor({state:'detached'});
 await loc('workspaceSearch').fill('');await loc('workspaceSort').selectOption('name-desc');
 await imageRow.dblclick();await imageDialog.waitFor();assert.equal(await imagePosition.innerText(),'3 / 3');
 await goImage(prevImage,31,'2 / 3');await goImage(prevImage,32,'1 / 3');await imageDialog.locator('img').waitFor({state:'visible'});
 assert.ok(await prevImage.isDisabled());
 await loc('workspaceImageClose').click();await imageDialog.waitFor({state:'detached'});
 assert.ok(imageRequests.every(id=>[30,31,32].includes(id)),'Only displayed images should be requested');
 assert.deepEqual(downloadRequests,[32]);
 mode='full';await loc('workspaceRefresh').click();await loc('workspaceEntryList').waitFor();
 // PDF preview V2: authenticated native frame, adaptive viewport, focus mode,
 // breadcrumb, real download and confirmation, live read-only permissions.
 await page.setViewportSize({width:1920,height:900});await page.waitForTimeout(350);
 if(await loc('sidebarToggle').getAttribute('aria-expanded')==='false'){await loc('sidebarToggle').click();await page.waitForTimeout(350);}
 const pdfRow=page.locator('[data-workspace-entry-key="file:20"]');
 const pdfViewer=page.locator('.workspace-pdf-viewer'),pdfFrame=page.locator('.workspace-pdf-frame');
 const openPdf=async()=>{await pdfRow.dblclick();await pdfFrame.waitFor();};
 const pdfLayout=async()=>{
  const f=await rect(pdfFrame),p=await rect(loc('mainContent')),h=await rect(page.locator('.workspace-pdf-header'));
  assert.ok(f.top>=h.bottom&&p.bottom-f.bottom<=25,'PDF fills the available vertical area');
  assert.ok(f.left>=p.left&&p.right-f.right<=25,'PDF fills the available horizontal area');
  assert.equal(await loc('mainContent').evaluate(el=>el.scrollTop),0);
  assert.equal(await pdfViewer.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  for(const id of ['pdfBackBtn','pdfDownloadBtn','pdfFullscreenBtn'])assert.ok(await hit(loc(id)),id+' is clickable');
  return f;
 };
 await openPdf();await pdfLayout();
 assert.equal(await pdfFrame.getAttribute('src'),'/api/workspace/preview/20');
 assert.ok(await loc('pdfDeleteBtn').isVisible());
 assert.equal(await page.locator('[data-pdf-crumb-id="1"]').innerText(),'Type Test');
 await screenshot('pdf-preview-expanded.png');
 await page.evaluate(()=>window.pdfFrameBefore=document.querySelector('.workspace-pdf-frame'));
 const before=await rect(pdfFrame),preference=await page.evaluate(()=>localStorage.getItem('luqtech-sidebar-collapsed'));
 await loc('pdfFullscreenBtn').click();
 assert.equal(await loc('appSidebar').isVisible(),false);
 const wide=await pdfLayout();assert.ok(wide.right-wide.left>before.right-before.left);
 assert.ok(wide.right-wide.left>1400,'No legacy 1400px cap');
 assert.equal(await page.evaluate(()=>window.pdfFrameBefore===document.querySelector('.workspace-pdf-frame')),true);
 assert.equal(await page.evaluate(()=>localStorage.getItem('luqtech-sidebar-collapsed')),preference);
 await checkAccountMenu();await screenshot('pdf-preview-fullscreen.png');
 await loc('pdfFullscreenBtn').focus();await page.keyboard.press('Escape');
 assert.ok(await loc('appSidebar').isVisible());await pdfLayout();
 const pdfDownloadEvent=page.waitForEvent('download');await loc('pdfDownloadBtn').click();
 assert.equal((await pdfDownloadEvent).suggestedFilename(),'Sample.pdf');assert.deepEqual(pdfDownloads,[20]);
 page.once('dialog',dialog=>dialog.dismiss());await loc('pdfDeleteBtn').click();assert.deepEqual(pdfDeletes,[]);
 mode='read_only';await page.evaluate(()=>window.refreshSubscriptionAccess());
 assert.equal(await loc('pdfDeleteBtn').isVisible(),false);assert.equal(await loc('pdfDownloadBtn').isVisible(),true);
 mode='full';await page.evaluate(()=>window.refreshSubscriptionAccess());assert.equal(await loc('pdfDeleteBtn').isVisible(),true);
 await loc('pdfBackBtn').click();await loc('workspaceEntryList').waitFor();await checkLayout();
 await page.locator('[data-open-folder="2"]').dblclick();await page.waitForURL('**folder=2');await loc('workspaceEntryList').waitFor();
 await openPdf();assert.equal(await page.locator('[data-pdf-crumb-id="2"]').innerText(),'RMU');
 await page.locator('[data-pdf-crumb-id="1"]').click();await page.waitForURL('**folder=1');await loc('workspaceEntryList').waitFor();
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(350);
 if(await loc('sidebarToggle').getAttribute('aria-expanded')==='true'){await loc('sidebarToggle').click();await page.waitForTimeout(350);}
 await openPdf();await pdfLayout();await screenshot('pdf-preview-mobile.png');
 await loc('pdfFullscreenBtn').click();await pdfLayout();await loc('pdfFullscreenBtn').click();
 await page.setViewportSize({width:1440,height:900});await page.waitForTimeout(350);
 page.once('dialog',dialog=>dialog.accept());await loc('pdfDeleteBtn').click();await loc('workspaceEntryList').waitFor();
 assert.deepEqual(pdfDeletes,[20]);assert.ok(pdfRequests.length>0);
 await checkLayout();
 // Progress cards share the bottom-right corner; simultaneous upload/download
 // must remain independently visible and clickable on desktop and mobile.
 const transferPanels=['workspaceUploadPanel','workspaceDeletePanel','workspaceDownloadPanel'];
 const checkTransfers=async()=>{
  const viewport=page.viewportSize(),inset=viewport.width<=800?16:24;
  await page.evaluate(ids=>ids.forEach(id=>document.getElementById(id).hidden=id!=='workspaceDownloadPanel'),transferPanels);
  const d=await rect(loc('workspaceDownloadPanel'));
  assert.ok(Math.abs(d.right-(viewport.width-inset))<=1);
  assert.ok(Math.abs(d.bottom-(viewport.height-inset))<=1);
  await page.evaluate(()=>document.getElementById('workspaceUploadPanel').hidden=false);
  const u=await rect(loc('workspaceUploadPanel')),above=await rect(loc('workspaceDownloadPanel'));
  assert.ok(above.bottom+9<=u.top,'Upload and download must not overlap');
  assert.ok(Math.abs(u.right-above.right)<=1);
  assert.ok(Math.abs(u.bottom-(viewport.height-inset))<=1);
  assert.ok(await hit(loc('workspaceDownloadPanel')));
  assert.ok(await hit(loc('workspaceUploadPanel')));
  await page.evaluate(ids=>ids.forEach(id=>document.getElementById(id).hidden=true),transferPanels);
 };
 await checkTransfers();
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(350);await checkTransfers();
 await page.setViewportSize({width:1440,height:900});await page.waitForTimeout(350);
 // Actual Profile navigation is still available, and other routes retain their own scroll layout.
 await page.locator('.header .menu-button').click();
 await loc('dropdownMenu').getByText('Profil',{exact:true}).click();
 await page.waitForURL('**page=profile');await page.locator('.profile-page').waitFor();
 assert.equal(await loc('mainContent').evaluate(el=>getComputedStyle(el).overflowY),'auto');
 await page.goBack();await loc('workspaceEntryList').waitFor();await checkLayout();
 // The logout click must reach the original handler, not the search input.
 await page.locator('.header .menu-button').click();
 await loc('dropdownMenu').getByText('Log Keluar',{exact:true}).click();
 await page.waitForURL('http://127.0.0.1:'+server.address().port+'/');
 assert.equal(logoutRequests,1);
 assert.deepEqual(errors,[]);
 console.log('Chromium regression passed: 4 and 124 items, long-list wheel/scroll, fixed header/footer, last row, account dropdown, Profile and logout, New/More, drag overlay, context menus, selection, search, sort, folder navigation, refresh, read-only and mobile; V1.3 122 subfolders, invisible sticky rail before scrollbar, verified mock API parent/child routing and rejected permissions; image preview fit/zoom, desktop/mobile, read-only, explicit download, missing-image handling, Previous/Next, arrows, sort/search ordering, boundary buttons and stale event protection.');
 } finally {await browser.close();server.close();}
})().catch(e=>{console.error(e);server.close();process.exitCode=1;});
