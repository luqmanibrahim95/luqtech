// Real Chromium DOM regression, mock API/data only. No live account or Stripe.
// PLAYWRIGHT_MODULE=playwright CHROMIUM_EXECUTABLE=... node tests/workspace_multi_drag_sidebar.browser.cjs
'use strict';
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {createServer}=require('node:http');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../public');
const base={menu_type:'folder',menu_scope:'company',can_manage:true,can_manage_content:true,permission_mode:'custom',access_visibility:'all',manage_mode:'all',access_targets:'[]',manage_targets:'[]'};
const folder=(id,parent_id,menu_name,more={})=>({...base,id,parent_id,menu_name,...more});
let menus,items,mode='full',failId=null;
const calls=[];
function reset(){
  menus=[folder(1,null,'Source'),folder(2,null,'Sidebar destination'),folder(3,1,'Target'),folder(4,1,'Folder A'),folder(5,1,'Folder B'),folder(6,1,'View only',{can_manage:false,can_manage_content:false}),folder(7,4,'Descendant'),folder(8,null,'Root copy'),folder(9,null,'Foreign scope',{menu_scope:'personal'})];
  items=[20,21,22,23].map(id=>({id,menu_id:1,item_type:'file',item_name:'File '+id+'.pdf',mime_type:'application/pdf',file_size:5}));
  calls.length=0;mode='full';failId=null;
}
reset();
const user={id:1,fullname:'Test User',company_id:55,company_name:'Luqtech Test',is_admin:1,is_primary:1,can_manage_billing:true};
const session={sessionMarker:'test',serverNow:Date.now(),idleExpiresAt:Date.now()+3600000,absoluteExpiresAt:Date.now()+7200000,warningMs:60000};
const server=createServer(async(req,res)=>{
  const u=new URL(req.url,'http://localhost');
  const json=(data,status=200)=>{res.statusCode=status;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data));};
  if(u.pathname==='/api/check-user')return json({user,session});
  if(u.pathname==='/api/session/status'||u.pathname==='/api/session/activity')return json(session);
  if(u.pathname==='/api/access/status')return json({enabled:true,mode});
  if(u.pathname==='/api/sidebar')return json({menus});
  if(u.pathname==='/api/sidebar/manage')return json({menus,members:[],departments:[]});
  const browse=u.pathname.match(/^\/api\/workspace\/(\d+)$/);
  if(browse&&req.method==='GET'){
    const id=+browse[1],f=menus.find(m=>m.id===id);
    return f?json({success:true,folder:f,folders:menus.filter(m=>m.parent_id===id),items:items.filter(i=>i.menu_id===id),can_manage:f.can_manage_content}):json({success:false},404);
  }
  if(u.pathname.startsWith('/api/')&&['PUT','POST'].includes(req.method)){
    let raw='';for await(const c of req)raw+=c;
    const body=raw?JSON.parse(raw):{};
    if(/\/move(?:\/\d+)?$/.test(u.pathname)){
      const m=u.pathname.match(/\/api\/workspace\/items\/(\d+)\/move/);
      const id=m?+m[1]:+u.pathname.split('/').at(-1);
      calls.push({action:'move',id,body});
      if(id===failId)return json({success:false,message:'Permission denied by server'},403);
      if(m){const item=items.find(i=>i.id===id);assert.equal(item.menu_id,body.expected_menu_id);item.menu_id=body.menu_id;}
      else{const f=menus.find(m=>m.id===id);assert.equal(f.parent_id,body.expected_parent_id);assert.equal(body.confirm_move,true);f.parent_id=body.parent_id;}
      return json({success:true});
    }
    if(u.pathname.includes('/rename/')){
      const id=+u.pathname.split('/').at(-1);calls.push({action:'rename',id,body});
      menus.find(m=>m.id===id).menu_name=body.menu_name;return json({success:true});
    }
    if(u.pathname.endsWith('/copy-entries')){calls.push({action:'copy',body});return json({success:true,folders:1,items:0});}
    if(u.pathname.endsWith('/download-entries')){
      calls.push({action:'download',body});const b=Buffer.alloc(22);b.writeUInt32LE(0x06054b50);
      res.setHeader('Content-Type','application/zip');res.setHeader('X-Luqtech-Archive-Length',22);res.setHeader('X-Luqtech-Archive-Name','Folder.zip');return res.end(b);
    }
    if(u.pathname.endsWith('/delete-entry')){
      calls.push({action:'delete',body});menus=menus.filter(m=>m.id!==body.id);return json({success:true,folders:1,items:0,cleanup_warnings:0});
    }
  }
  if(u.pathname.startsWith('/api/'))return json({success:true});
  const f=path.join(root,u.pathname);
  if(!fs.existsSync(f)||!fs.statSync(f).isFile()){res.statusCode=404;return res.end();}
  res.setHeader('Content-Type',f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':f.endsWith('.html')?'text/html':'application/octet-stream');res.end(fs.readFileSync(f));
});
(async()=>{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(10000);
    await page.route('https://**',r=>r.abort());
    const errors=[],dialogs=[];let confirm=true;
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',async d=>{dialogs.push(d.message());if(!confirm)await d.dismiss();else await d.accept(d.type()==='prompt'?'Root renamed':undefined);});
    const url='http://127.0.0.1:'+server.address().port+'/dashboard.html?page=workspace&folder=1';
    const row=(type,id)=>page.locator('[data-workspace-entry-key="'+type+':'+id+'"]');
    const side=id=>page.locator('.custom-menu-item[data-menu-id="'+id+'"] > .custom-menu-row');
    const action=id=>page.locator('.workspace-context-panel [data-context-action="'+id+'"]');
    const open=async()=>{reset();await page.goto(url);await row('file',20).waitFor();};
    const pick=async(entries)=>{for(const [i,[type,id]] of entries.entries())await row(type,id).click({modifiers:i?['Control']:[]});};
    const moveStatus=async n=>{await page.waitForFunction(n=>document.querySelector('#workspaceStatus')?.textContent.includes(n===1?'berjaya dipindahkan':n+' items berjaya'),n);};
    const ids=()=>calls.filter(c=>c.action==='move').map(c=>c.id);
    await open();
    await page.evaluate(()=>{window.dragLabels=[];new MutationObserver(records=>{for(const record of records)for(const n of record.addedNodes){if(n.classList?.contains('luqtech-drag-ghost'))window.dragLabels.push(n.querySelector('.luqtech-drag-ghost-label').textContent);}}).observe(document.body,{childList:true});});
    await pick([['file',20],['file',21],['file',22]]);
    assert.equal(await page.locator('#workspaceSelectedCount').innerText(),'3 selected');
    await row('file',21).dragTo(row('folder',3));await moveStatus(3);
    assert.deepEqual(ids().sort(),[20,21,22]);assert.equal(items.filter(i=>i.menu_id===3).length,3);assert.ok((await page.evaluate(()=>window.dragLabels)).includes('3 items'));
    await open();await pick([['folder',4],['folder',5]]);
    await row('folder',4).dragTo(row('folder',3));await moveStatus(2);
    assert.deepEqual(ids().sort(),[4,5]);assert.equal(menus.find(m=>m.id===7).parent_id,4);
    await open();await pick([['folder',4],['folder',5]]);
    await row('folder',4).dragTo(page.locator('#customMenuHeading'));await moveStatus(2);
    assert.deepEqual(ids().sort(),[4,5]);assert.equal(menus.find(m=>m.id===4).parent_id,null);
    await open();await pick([['folder',4],['file',20],['file',21]]);
    await row('file',20).dragTo(side(2));await moveStatus(3);
    assert.deepEqual(ids().sort((a,b)=>a-b),[4,20,21]);assert.equal(menus.find(m=>m.id===4).parent_id,2);
    await open();await pick([['file',20],['file',21]]);
    await row('file',22).dragTo(row('folder',3));await moveStatus(1);
    assert.deepEqual(ids(),[22]);assert.equal(items.find(i=>i.id===20).menu_id,1);
    await open();await pick([['file',20],['folder',6]]);
    await row('file',20).dragTo(row('folder',3));assert.deepEqual(ids(),[]);
    await open();await pick([['folder',4],['folder',5]]);
    await row('folder',4).dragTo(row('folder',4));assert.deepEqual(ids(),[]);
    await row('folder',4).dragTo(side(9));assert.deepEqual(ids(),[]);
    confirm=false;await row('folder',4).dragTo(row('folder',3));assert.deepEqual(ids(),[]);confirm=true;
    await open();await pick([['file',20],['file',21],['file',22]]);failId=21;
    await row('file',20).dragTo(row('folder',3));
    await page.waitForFunction(()=>document.querySelector('#workspaceStatus')?.textContent.includes('1 of 3 moves confirmed'));
    assert.deepEqual(ids(),[20,21]);assert.equal(items.find(i=>i.id===22).menu_id,1);
    // Sidebar folders use the same folder menu, independent from main selection.
    await open();await side(8).click({button:'right'});
    assert.deepEqual(await page.locator('.workspace-folder-context button').allTextContents().then(a=>a.map(x=>x.slice(1))),['Open','Download','Rename','Cut','Copy','Paste','Delete','Properties']);
    await action('copy').click();await page.locator('#workspacePaste').click();
    await page.waitForFunction(()=>document.querySelector('#workspaceStatus')?.textContent.includes('Copy complete'));
    assert.deepEqual(calls.find(c=>c.action==='copy').body,{source_folder_id:8,entries:[{id:8,type:'folder',expected_name:'Root copy'}],self_folder:true});
    await side(8).click({button:'right'});await action('rename').click();await side(8).getByText('Root renamed').waitFor();
    await side(8).click({button:'right'});await action('download').click();
    await page.waitForFunction(()=>document.querySelector('#workspaceDownloadTitle')?.textContent==='ZIP ready');
    assert.equal(calls.find(c=>c.action==='download').body.self_folder,true);
    await side(8).click({button:'right'});await action('properties').click();await page.locator('#customMenuBackdrop:not([hidden])').waitFor();
    await page.keyboard.press('Escape');await page.locator('#customMenuBackdrop').waitFor({state:'hidden'});
    await side(8).click({button:'right'});await action('delete').click();await side(8).waitFor({state:'detached'});
    assert.deepEqual(calls.find(c=>c.action==='delete').body,{id:8,type:'folder',expected_name:'Root renamed',confirm_delete:true,self_folder:true});
    // Nested sidebar destinations preserve the correct parent and locked nodes do not fall back.
    await open();const expand=side(1).locator('.custom-menu-chevron-btn');if(await expand.getAttribute('aria-expanded')!=='true')await expand.click();await side(6).click({button:'right'});
    for(const id of ['rename','cut','copy','paste','delete','properties'])assert.equal(await action(id).isDisabled(),true);
    assert.equal(await action('download').isEnabled(),true);await page.keyboard.press('Escape');
    await row('file',20).dragTo(side(6));assert.deepEqual(ids(),[]);
    await side(4).dragTo(side(2));await moveStatus(1);assert.deepEqual(ids(),[4]);
    await open();menus.find(m=>m.id===1).can_manage=false;menus.find(m=>m.id===3).can_manage=false;await page.reload();await row('file',20).waitFor();
    await pick([['file',20],['file',21]]);await row('file',20).dragTo(row('folder',3));await moveStatus(2);assert.deepEqual(ids(),[20,21]);
    await open();mode='read_only';await page.reload();await row('file',20).waitFor();
    await side(8).click({button:'right'});for(const id of ['rename','cut','copy','paste','delete','properties'])assert.equal(await action(id).isDisabled(),true);
    assert.notEqual(await row('file',20).getAttribute('draggable'),'true');
    await page.keyboard.press('Escape');await row('file',20).click();assert.equal(await page.locator('#workspaceCutSelected').isDisabled(),true);
    // Cut does not mutate until Paste; multiple files move exactly once.
    await open();await pick([['file',20],['file',21]]);
    await page.keyboard.press('Control+x');
    assert.equal(await page.locator('#workspaceCutCount').isVisible(),true);
    assert.equal(await row('file',20).evaluate(e=>e.classList.contains('is-workspace-cut')),true);
    assert.equal(await row('file',21).evaluate(e=>e.classList.contains('is-workspace-cut')),true);
    assert.deepEqual(calls,[]);
    await side(2).locator('.custom-menu-main').click();
    await page.waitForFunction(()=>document.querySelector('.workspace-crumb[aria-current=page]')?.textContent.includes('Sidebar destination'));
    await page.keyboard.press('Control+v');await moveStatus(2);
    await page.locator('#workspaceCutCount').waitFor({state:'hidden'});
    assert.deepEqual(ids(),[20,21]);assert.equal(items.filter(i=>i.menu_id===2).length,2);
    await page.keyboard.press('Control+v');assert.deepEqual(ids(),[20,21]);
    // Mixed selection via right-click; paste directly into a target row.
    await open();await pick([['folder',4],['file',20],['file',21]]);
    await row('file',21).click({button:'right'});await action('cut').click();
    assert.deepEqual(calls,[]);await row('folder',3).click({button:'right'});await action('paste').click();
    await moveStatus(3);await page.locator('#workspaceCutCount').waitFor({state:'hidden'});
    assert.deepEqual(ids().sort((a,b)=>a-b),[4,20,21]);assert.equal(menus.find(m=>m.id===7).parent_id,4);
    // Notes use the item move API with their original ID.
    await open();items.push({id:24,menu_id:1,item_type:'note',item_name:'Example note',note_content:'Test'});
    await page.reload();await row('note',24).waitFor();await row('note',24).click({button:'right'});await action('cut').click();
    await row('folder',3).click({button:'right'});await action('paste').click();await moveStatus(1);
    assert.deepEqual(ids(),[24]);assert.equal(items.find(i=>i.id===24).menu_id,3);
    // Sidebar root folder cut and pasting into another folder, without opening it.
    await open();await side(8).click({button:'right'});await action('cut').click();
    assert.equal(await side(8).evaluate(e=>e.classList.contains('is-workspace-cut')),true);
    await side(2).click({button:'right'});await action('paste').click();await moveStatus(1);
    assert.deepEqual(ids(),[8]);assert.equal(menus.find(m=>m.id===8).parent_id,2);
    // Root paste supports folders but not loose files.
    await open();await pick([['folder',4],['folder',5]]);
    await page.locator('#workspaceCutSelected').click();
    await page.locator('.workspace-address-root').click({button:'right'});await action('paste').click();await moveStatus(2);
    assert.deepEqual(ids().sort(),[4,5]);assert.equal(menus.find(m=>m.id===4).parent_id,null);
    await open();await pick([['file',20],['file',21]]);await page.locator('#workspaceCutSelected').click();
    await page.locator('#customMenuHeading').click({button:'right'});assert.equal(await action('paste').isDisabled(),true);
    await page.keyboard.press('Escape');await page.keyboard.press('Escape');await page.locator('#workspaceCutCount').waitFor({state:'hidden'});
    assert.deepEqual(calls,[]);assert.equal(await row('file',20).evaluate(e=>e.classList.contains('is-workspace-cut')),false);
    // Locked and cross-scope destination paste blocked; no fallback navigation.
    await open();await pick([['file',20]]);await page.keyboard.press('Control+x');
    for(const id of [6,9]){if(id===6){const toggle=side(1).locator('.custom-menu-chevron-btn');if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();}
      await side(id).click({button:'right'});assert.equal(await action('paste').isDisabled(),true);await page.keyboard.press('Escape');}
    assert.deepEqual(calls,[]);
    // Cancel confirmation preserves clipboard; subsequent confirm moves once.
    await open();await pick([['folder',4],['folder',5]]);await page.keyboard.press('Control+x');confirm=false;
    await row('folder',3).click({button:'right'});await action('paste').click();
    assert.equal(await page.locator('#workspaceCutCount').isVisible(),true);assert.deepEqual(calls,[]);
    confirm=true;await row('folder',3).click({button:'right'});await action('paste').click();await moveStatus(2);
    assert.deepEqual(ids().sort(),[4,5]);
    // Partial errors leave untouched entries in source and clear the cut queue.
    await open();await pick([['file',20],['file',21],['file',22]]);await page.keyboard.press('Control+x');failId=21;
    await row('folder',3).click({button:'right'});await action('paste').click();
    await page.waitForFunction(()=>document.querySelector('#workspaceStatus')?.textContent.includes('1 of 3 moves confirmed'));
    await page.locator('#workspaceCutCount').waitFor({state:'hidden'});
    assert.deepEqual(ids(),[20,21]);assert.equal(items.find(i=>i.id===22).menu_id,1);
    // Copy replaces cut and retains copy semantics.
    await open();await pick([['file',20]]);await page.keyboard.press('Control+x');await pick([['file',21]]);
    await page.keyboard.press('Control+c');await page.locator('#workspaceCutCount').waitFor({state:'hidden'});
    await page.locator('#workspacePaste').click();
    await page.waitForFunction(()=>document.querySelector('#workspaceStatus')?.textContent.includes('Copy complete'));
    assert.deepEqual(ids(),[]);assert.equal(calls.find(c=>c.action==='copy').body.entries[0].id,21);
    // Both New submenu upload commands invoke their native chooser directly.
    await open();await side(2).locator('.custom-menu-main').click();
    await page.waitForFunction(()=>document.querySelector('.workspace-crumb[aria-current=page]')?.textContent.includes('Sidebar destination'));
    for(const choice of ['files','folder']){
      await page.locator('.workspace-list-scroll').click({button:'right',position:{x:50,y:150}});
      await action('new').hover();
      await action('upload').hover();
      const [chooser]=await Promise.all([page.waitForEvent('filechooser'),action('upload-'+choice).click()]);
      assert.equal(await chooser.element().getAttribute('id'),choice==='files'?'workspaceFileInput':'workspaceFolderInput');
      assert.equal(chooser.isMultiple(),true);assert.equal(await page.locator('#workspaceUploadMenu').isVisible(),false);
      if(choice==='files')await chooser.setFiles([]);
    }
    assert.deepEqual(calls,[]);
    assert.deepEqual(errors,[]);
    console.log('PASS: multi-file/folder/mixed drag, unselected drag, locked/invalid/cancelled/partial moves, sidebar root menu/copy/rename/download/properties/delete, locked nested folder, sidebar drag and read-only restrictions; Cut/Paste files, folders, notes, mixed selection, cancel/partial failure, Copy preservation, and direct native file/folder chooser.');
  }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);server.close();process.exitCode=1;});
