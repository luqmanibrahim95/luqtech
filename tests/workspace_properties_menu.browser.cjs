// Optional Chromium regression with real dashboard DOM and mock APIs only.
// Run: node tests/workspace_properties_menu.browser.cjs (Playwright required).
'use strict';
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {createServer}=require('node:http');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../public');
const folder={id:1,parent_id:null,menu_name:'Documents',menu_type:'folder',menu_scope:'company',can_manage:true,can_manage_content:true};
const child={...folder,id:2,parent_id:1,menu_name:'Child folder'};
const items=[
  {id:20,item_type:'file',item_name:'Sample.pdf',mime_type:'application/pdf',file_size:1000},
  {id:21,item_type:'file',item_name:'Drawing.PNG',mime_type:'image/png',file_size:1000},
  {id:22,item_type:'file',item_name:'archive.tar.gz',mime_type:'application/gzip',file_size:1000},
  {id:23,item_type:'file',item_name:'README',mime_type:'text/plain',file_size:1000},
  {id:24,item_type:'note',item_name:'Meeting.notes',note_content:'Mock'}
];
const user={id:1,fullname:'Test User',company_id:55,company_name:'Luqtech Test',is_admin:true,is_primary:true,can_manage_billing:true};
const session={sessionMarker:'fake-test',serverNow:Date.now(),idleExpiresAt:Date.now()+3600000,absoluteExpiresAt:Date.now()+7200000,warningMs:60000};
let mode='full';
const writes=[];
const server=createServer((req,res)=>{
  const u=new URL(req.url,'http://localhost');
  const json=x=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(x));};
  if(u.pathname==='/api/check-user')return json({user,session});
  if(u.pathname==='/api/session/status'||u.pathname==='/api/session/activity')return json(session);
  if(u.pathname==='/api/access/status')return json({enabled:true,mode});
  if(u.pathname==='/api/sidebar')return json({menus:[folder,child]});
  if(u.pathname==='/api/sidebar/manage')return json({menus:[folder,child],members:[],departments:[]});
  if(u.pathname==='/api/workspace/1')return json({success:true,folder,folders:[child],items,can_manage:true});
  const rename=u.pathname.match(/^\/api\/workspace\/1\/items\/(\d+)\/rename$/);
  if(rename&&req.method==='PUT'){
    let raw='';req.on('data',chunk=>raw+=chunk);req.on('end',()=>{
      const body=JSON.parse(raw),item=items.find(i=>i.id===Number(rename[1]));
      writes.push({id:item.id,...body});
      if(body.expected_name!==item.item_name||(item.item_type==='file'&&path.extname(item.item_name)!==path.extname(body.item_name))){
        res.statusCode=400;return json({success:false,message:'Invalid rename'});
      }
      item.item_name=body.item_name;json({success:true});
    });return;
  }
  if(u.pathname.startsWith('/api/'))return json({success:true});
  const file=path.join(root,u.pathname);
  if(!fs.existsSync(file)||!fs.statSync(file).isFile()){res.statusCode=404;return res.end();}
  res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':'application/octet-stream');res.end(fs.readFileSync(file));
});
(async()=>{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  let browser;
  try{
    browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),headless:true});
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    await page.route('https://**',r=>r.abort());
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto('http://127.0.0.1:'+server.address().port+'/dashboard.html?page=workspace&folder=1');
    const row=(type,id)=>page.locator('[data-workspace-entry-key="'+type+':'+id+'"]');
    const action=name=>page.locator('.workspace-context-panel [data-context-action="'+name+'"]');
    const dialog=page.locator('.workspace-item-properties');
    const input=dialog.locator('input[name="itemName"]');
    const suffix=dialog.locator('.workspace-properties-extension');
    const open=async(type,id,command='rename')=>{
      await row(type,id).click({button:'right'});await action(command).click();await dialog.waitFor();
    };
    const center=async()=>{
      const rect=await dialog.boundingBox(),view=page.viewportSize();
      assert.ok(Math.abs(rect.x+rect.width/2-view.width/2)<=2,'Dialog horizontally centered');
      assert.ok(Math.abs(rect.y+rect.height/2-view.height/2)<=2,'Dialog vertically centered');
      assert.ok(rect.x>=0&&rect.y>=0&&rect.x+rect.width<=view.width&&rect.y+rect.height<=view.height);
    };
    const renameItem=async(type,id,initial,ext,typed,expected)=>{
      await open(type,id);await center();
      assert.equal(await input.inputValue(),initial);
      assert.equal(await suffix.count(),ext?1:0);
      if(ext)assert.equal(await suffix.innerText(),ext);
      await input.fill(typed);await dialog.getByRole('button',{name:'Save changes'}).click();
      await dialog.waitFor({state:'hidden'});
      await row(type,id).getByText(expected,{exact:true}).waitFor();
      assert.equal(writes.at(-1).item_name,expected);
      assert.equal(writes.at(-1).expected_name,initial+ext);
    };
    await renameItem('file',20,'Sample','.pdf','Test Rename File','Test Rename File.pdf');
    await renameItem('file',21,'Drawing','.PNG','New image.png','New image.PNG');
    await renameItem('file',22,'archive.tar','.gz','archive.v2.tar','archive.v2.tar.gz');
    await renameItem('file',23,'README','','INSTRUCTIONS','INSTRUCTIONS');
    await renameItem('note',24,'Meeting.notes','','New.note','New.note');
    await open('file',20,'properties');assert.equal(await input.inputValue(),'Test Rename File');
    await page.setViewportSize({width:390,height:540});await center();
    await dialog.getByRole('button',{name:'Cancel'}).click();
    assert.equal(writes.length,5);
    await page.setViewportSize({width:1440,height:900});
    // Enable the existing Paste action by copying a file using the actual context menu.
    await row('file',20).click({button:'right'});await action('copy').click();
    const scroll=await page.locator('.workspace-list-scroll').boundingBox();
    await page.mouse.click(scroll.x+100,scroll.y+scroll.height-20,{button:'right'});
    const submenu=page.locator('.workspace-context-submenu');
    const newButton=action('new'),paste=action('paste'),refresh=action('refresh');
    await paste.waitFor();
    await newButton.hover();await submenu.waitFor();
    await action('folder').hover();await page.waitForTimeout(220);assert.equal(await submenu.isVisible(),true);
    await paste.hover();assert.equal(await submenu.isVisible(),false);
    await newButton.hover();await submenu.waitFor();
    await refresh.hover();assert.equal(await submenu.isVisible(),false);
    await newButton.hover();await submenu.waitFor();
    await page.mouse.move(20,20);await submenu.waitFor({state:'hidden'});
    assert.equal(await newButton.getAttribute('aria-expanded'),'false');
    await newButton.focus();await page.keyboard.press('ArrowRight');await submenu.waitFor();
    await page.keyboard.press('ArrowLeft');await submenu.waitFor({state:'hidden'});
    await page.mouse.click(20,20);await newButton.waitFor({state:'hidden'});
    // Permission changes remain enforced; view-only Properties has no Save action.
    mode='read_only';await page.locator('#workspaceRefresh').click();
    await page.locator('#workspaceUploadBtn').waitFor({state:'hidden'});
    await open('file',20,'properties');assert.equal(await input.getAttribute('readonly'),'');
    assert.equal(await dialog.getByRole('button',{name:'Save changes'}).isVisible(),false);
    await dialog.getByRole('button',{name:'Close',exact:true}).last().click();
    assert.equal(writes.length,5);assert.deepEqual(errors,[]);
    console.log('PASS: PDF, uppercase image, dotted name, extensionless file, note, desktop/mobile centering, Paste/Refresh/outside hover, keyboard and read-only Properties.');
  }finally{if(browser)await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
