// Local-only browser regression; Playwright is a separate dev/test dependency.
// Run: node tests/sidebar_fixed_account.browser.cjs
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {createServer}=require('node:http');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../public');
let mode='full', accessChecks=0, billingAdmin=true;
const menus=Array.from({length:35},(_,i)=>({
  id:i+1,parent_id:null,menu_name:'Folder '+String(i+1).padStart(2,'0'),
  menu_type:'folder',menu_scope:'company',can_manage:true,can_manage_content:true
}));
const session={sessionMarker:'sidebar-test',serverNow:Date.now(),idleExpiresAt:Date.now()+3600000,absoluteExpiresAt:Date.now()+7200000,warningMs:60000};
const server=createServer((req,res)=>{
  const u=new URL(req.url,'http://localhost');
  const json=x=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(x));};
  if(u.pathname==='/api/check-user')return json({user:{
    id:1,fullname:'Luqman bin Ibrahim',company_id:55,company_name:'Anzeco Power Range Sdn. Bhd.',
    department_name:'Engineering',is_admin:true,is_primary:billingAdmin,can_manage_billing:billingAdmin,
    profile_picture:'/mock-avatar.svg',module_permissions:{planning:'manage',forms:'view',procedure:'view'}
  },session});
  if(u.pathname==='/api/session/status'||u.pathname==='/api/session/activity')return json(session);
  if(u.pathname==='/api/access/status'){accessChecks++;return json({enabled:true,mode});}
  if(u.pathname==='/api/sidebar')return json({menus});
  if(u.pathname==='/api/sidebar/manage')return json({menus,members:[],departments:[]});
  if(/^\/api\/workspace\/\d+$/.test(u.pathname))return json({success:true,folder:menus.find(m=>m.id===Number(u.pathname.split('/').pop())),folders:[],items:[],can_manage:true});
  if(u.pathname==='/mock-avatar.svg'){res.setHeader('Content-Type','image/svg+xml');return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#345b93"/></svg>');}
  if(u.pathname.startsWith('/api/'))return json({success:true});
  const file=path.join(root,u.pathname);
  if(!fs.existsSync(file)||!fs.statSync(file).isFile()){res.statusCode=404;return res.end();}
  res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':'application/octet-stream');
  res.end(fs.readFileSync(file));
});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 let browser;
 try{
  browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),headless:true,ignoreDefaultArgs:['--hide-scrollbars']});
  const page=await browser.newPage({viewport:{width:1366,height:768}});
  page.setDefaultTimeout(10000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://**',r=>r.abort());
  const loc=id=>page.locator('#'+id), nav=loc('sidebarNavigationScroll'), account=page.locator('.sidebar-account'), footer=page.locator('.sidebar-footer');
  const check=loc('subscriptionAccessNotice').getByRole('button',{name:'Check access',exact:true});
  const toggle=loc('sidebarToggle');
  const rect=el=>el.evaluate(e=>{const {x,y,width,height}=e.getBoundingClientRect();return {x,y,width,height};});
  const hit=el=>el.evaluate(e=>{const b=e.getBoundingClientRect();return e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));});
  const verifyToggle=async(expanded,offCanvas=false)=>{
    const t=await rect(toggle), panel=await rect(loc('appSidebar')), card=await rect(page.locator('.sidebar-user'));
    assert.equal(t.width,32);assert.equal(t.height,32);
    assert.equal(await toggle.evaluate(e=>getComputedStyle(e).borderRadius),'8px');
    assert.equal(await toggle.getAttribute('aria-expanded'),String(expanded));
    assert.equal(await toggle.getAttribute('aria-controls'),'appSidebar');
    assert.equal(await toggle.getAttribute('aria-label'),expanded?'Kecilkan sidebar':'Besarkan sidebar');
    assert.equal(await toggle.getAttribute('title'),expanded?'Kecilkan sidebar':'Besarkan sidebar');
    assert.equal(await toggle.locator('.sidebar-toggle-close').isVisible(),expanded);
    assert.equal(await toggle.locator('.sidebar-toggle-open').isVisible(),!expanded);
    assert.ok(await hit(toggle),'The toggle must remain clickable');
    assert.equal(await loc('appSidebar').evaluate(e=>e.inert),offCanvas);
    if(offCanvas){
      assert.equal(await page.locator('.header #sidebarToggle').count(),1);
      assert.ok(t.x>=0&&t.y>=0&&t.y+t.height<=70);
      assert.ok(await hit(page.locator('.header .menu-button')));
    }else{
      assert.equal(await page.locator('.sidebar-user #sidebarToggle').count(),1);
      assert.ok(t.x>=card.x&&t.x+t.width<=card.x+card.width+.5);
      assert.ok(t.y>=card.y&&t.y+t.height<=card.y+card.height+.5);
      assert.ok(t.x+t.width<=panel.x+panel.width);
      const a=await rect(loc('sidebarAvatar'));
      if(expanded){
        const name=await rect(page.locator('.sidebar-user-copy'));
        assert.ok(t.x>=name.x+name.width-.5,'The toggle must sit to the right of the profile text');
        assert.ok(t.x>=a.x+a.width);
        assert.ok(a.width===60);
      }else{
        assert.ok(t.y+t.height<=a.y+.5,'The compact toggle must not cover the avatar');
      }
    }
  };
  const load=async()=>{await page.goto('http://127.0.0.1:'+server.address().port+'/dashboard.html?page=workspace&folder=1');await loc('workspaceEntryList').waitFor();await loc('sidebarAvatar').locator('img').waitFor();};
  console.log('Testing load');
  await load();
  console.log('Testing initial checks');
  if(process.env.SIDEBAR_SCREENSHOT_DIR)await page.screenshot({path:process.env.SIDEBAR_SCREENSHOT_DIR+'/expanded.png'});
  await verifyToggle(true);
  const avatar=loc('sidebarAvatar');
  assert.equal(await avatar.evaluate(e=>getComputedStyle(e).borderRadius),'50%');
  assert.equal((await rect(avatar)).width,60);assert.equal((await rect(avatar)).height,60);
  assert.equal(await avatar.locator('img').evaluate(e=>getComputedStyle(e).objectFit),'cover');
  assert.equal(await loc('user-company').innerText(),'Anzeco Power Range Sdn. Bhd.');
  assert.equal(await loc('user-department').innerText(),'Jabatan: Engineering');
  assert.equal(await loc('subscriptionAccessNotice').locator('strong').innerText(),'Full access');
  assert.ok(await nav.evaluate(e=>e.scrollHeight>e.clientHeight&&getComputedStyle(e).direction==='ltr'));
  const accountBefore=await rect(account),footerBefore=await rect(footer);
  const bounds=await rect(nav);
  await page.mouse.move(bounds.x+80,bounds.y+50);await page.mouse.wheel(0,2000);
  await page.waitForFunction(()=>document.getElementById('sidebarNavigationScroll').scrollTop>500);
  await verifyToggle(true);
  assert.deepEqual(await rect(account),accountBefore);assert.deepEqual(await rect(footer),footerBefore);
  assert.equal(await loc('appSidebar').evaluate(e=>e.scrollTop),0);
  assert.ok(await hit(check));let n=accessChecks;const checked=page.waitForResponse(r=>r.url().endsWith('/api/access/status'));await check.click();await checked;assert.ok(accessChecks>n);
  console.log('Testing bottom nav');
  await nav.evaluate(e=>e.scrollTop=e.scrollHeight);
  assert.ok(await hit(page.locator('#sidebarNav [data-action=profile]')));
  console.log('Testing company');
  await page.locator('#sidebarNav [data-action=companycentre]').click();
  await page.locator('#sidebarNav [data-action=backworkspace]').waitFor();
  assert.equal(await nav.evaluate(e=>e.scrollTop),0);
  assert.equal(await footer.innerText(),'LUQTECH Company Centre');
  await page.locator('#sidebarNav [data-action=backworkspace]').click();
  await loc('customMenuMoreBtn').waitFor();
  console.log('Testing top nav');
  await nav.evaluate(e=>e.scrollTop=0);await page.waitForTimeout(100);
  await loc('customMenuMoreBtn').click();
  assert.ok(await hit(loc('addCustomMenuBtn')));
  await page.keyboard.press('Escape');
  console.log('Testing item');
  const item=page.locator('.custom-menu-item[data-menu-id="15"]');
  await item.scrollIntoViewIfNeeded();await item.hover();await page.waitForTimeout(200);
  await item.locator('.custom-menu-more-item-btn').click();
  assert.ok(await hit(item.getByRole('button',{name:/Edit/})));
  assert.ok(await hit(item.getByRole('button',{name:/Delete/})));
  await nav.evaluate(e=>e.scrollTop+=60);
  await item.locator('.custom-menu-item-dropdown').waitFor({state:'hidden'});
  await loc('sidebarToggle').click();await page.waitForTimeout(350);
  await verifyToggle(false);
  if(process.env.SIDEBAR_SCREENSHOT_DIR)await page.screenshot({path:process.env.SIDEBAR_SCREENSHOT_DIR+'/collapsed.png'});
  assert.equal(await page.evaluate(()=>localStorage.getItem('luqtech-sidebar-collapsed')),'true');
  await load();await verifyToggle(false);
  assert.equal((await rect(avatar)).width,44);assert.equal(await account.locator('.sidebar-company').isVisible(),false);
  await nav.evaluate(e=>e.scrollTop=0);await page.waitForTimeout(100);
  await loc('customMenuMoreBtn').click();assert.ok(await hit(loc('addCustomMenuBtn')));
  await page.keyboard.press('Escape');await toggle.focus();await page.keyboard.press('Enter');await page.waitForTimeout(350);
  await verifyToggle(true);
  assert.equal(await page.evaluate(()=>localStorage.getItem('luqtech-sidebar-collapsed')),'false');
  assert.equal((await rect(avatar)).width,60);
  console.log('Testing resize');
  const handle=page.locator('.sidebar-resize-handle'), h=await rect(handle);
  await page.mouse.move(h.x+4,h.y+130);await page.mouse.down();await page.mouse.move(h.x+74,h.y+130,{steps:8});await page.mouse.up();await page.waitForTimeout(350);
  assert.ok((await rect(loc('appSidebar'))).width>300);await verifyToggle(true);
  await page.setViewportSize({width:390,height:844});await page.waitForTimeout(350);
  await verifyToggle(true);
  assert.ok((await rect(loc('appSidebar'))).width<=360);assert.equal(await handle.isVisible(),false);
  await loc('sidebarToggle').click();await page.waitForTimeout(350);
  assert.ok((await rect(loc('appSidebar'))).x+(await rect(loc('appSidebar'))).width<=1);await verifyToggle(false,true);
  await page.setViewportSize({width:320,height:600});await page.waitForTimeout(350);
  await verifyToggle(false,true);
  if(process.env.SIDEBAR_SCREENSHOT_DIR)await page.screenshot({path:process.env.SIDEBAR_SCREENSHOT_DIR+'/mobile.png'});
  await toggle.focus();await page.keyboard.press('Enter');await page.waitForTimeout(350);
  await verifyToggle(true);assert.ok(await hit(check));
  assert.equal(await toggle.evaluate(e=>document.activeElement===e),true);
  await page.setViewportSize({width:390,height:844});await page.waitForTimeout(350);
  console.log('Testing read-only');
  mode='read_only';await check.click();await loc('subscriptionAccessNotice').getByText('Read-only access',{exact:true}).waitFor();
  assert.equal(await loc('customMenuMoreBtn').isVisible(),false);
  assert.equal(await item.locator('.custom-menu-more-item-btn').count(),0);
  console.log('Testing non-billing');
  billingAdmin=false;mode='full';await page.setViewportSize({width:1366,height:768});await load();
  assert.equal(await page.locator('#sidebarNav [data-action="billing"]').count(),0);
  assert.equal(await check.isVisible(),true);
  mode='setup';await check.click();await loc('subscriptionAccessNotice').getByText('Setup only',{exact:true}).waitFor();
  assert.equal(await page.locator('.workspace-sidebar-section').isVisible(),false);
  assert.equal(await loc('subscriptionAccessNotice').getByRole('button',{name:'Subscription & Billing'}).count(),0);
  // A short screen must still leave a reachable account and navigation.
  await page.setViewportSize({width:390,height:420});await page.waitForTimeout(350);
  await check.scrollIntoViewIfNeeded();assert.ok(await hit(check));
  assert.ok((await rect(nav)).height>30);
  const shortFooter=await rect(footer);assert.ok(shortFooter.y+shortFooter.height<=420);
  assert.deepEqual(errors,[]);
  console.log('Fixed sidebar browser regression passed (scroll, avatar, access, menus, resize, mobile and permissions).');
 }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
