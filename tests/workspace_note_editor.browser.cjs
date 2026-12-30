// Optional Chromium regression; uses mock HTTP and never touches a real database or Stripe.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {createServer}=require('node:http');
const {noteRevision}=require('../utils/workspace_entry_mutations');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../public');
const folder={id:1,parent_id:null,menu_name:'Type Test',menu_type:'folder',menu_scope:'company',can_manage:true,can_manage_content:true};
const user={id:1,fullname:'Test Engineer',company_id:55,company_name:'Fixture',is_admin:1,is_primary:true,can_manage_billing:true};
const session={sessionMarker:'note-test',serverNow:Date.now(),idleExpiresAt:Date.now()+3600000,absoluteExpiresAt:Date.now()+7200000,warningMs:60000};
let note={id:20,menu_id:1,item_type:'note',item_name:'Old Note',note_content:'Existing content'},mode='full',manage=true;
let writes=[];
const server=createServer(async(req,res)=>{
  const p=new URL(req.url,'http://localhost').pathname;
  const json=(x,status=200)=>{res.statusCode=status;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(x));};
  const writable=manage&&mode==='full';
  const currentFolder={...folder,can_manage_content:manage};
  if(p==='/api/check-user')return json({user,session});
  if(p==='/api/session/status'||p==='/api/session/activity')return json(session);
  if(p==='/api/access/status')return json({enabled:true,mode});
  if(p==='/api/sidebar'||p==='/api/sidebar/manage')return json({success:true,menus:[currentFolder],members:[],departments:[]});
  if(p==='/api/workspace/1')return json({success:true,folder:currentFolder,folders:[],items:[note],can_manage:writable});
  if(p==='/api/workspace/note/'+note.id)return json({success:true,note,revision:noteRevision(note),can_manage:manage});
  if((req.method==='POST'&&p==='/api/workspace/1/notes')||(req.method==='PUT'&&p==='/api/workspace/1/notes/'+note.id)){
    let data='';for await(const chunk of req)data+=chunk;const body=JSON.parse(data);
    writes.push({method:req.method,p,body});
    if(!writable)return json({success:false,message:'Manage permission required.'},403);
    if(req.method==='PUT'&&body.expected_revision!==noteRevision(note))return json({success:false,message:'This note has changed since it was opened.'},409);
    note={...note,id:req.method==='POST'?21:note.id,item_name:body.item_name,note_content:body.note_content};
    return json({success:true});
  }
  if(p.startsWith('/api/'))return json({success:true});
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
    const loc=id=>page.locator('#'+id),action=name=>page.locator('[data-context-action="'+name+'"]');
    const dialog=page.locator('.workspace-note-dialog'),name=loc('workspaceNoteName'),content=loc('workspaceNoteContent');
    const save=()=>dialog.locator('button[type=submit]');
    const open=async()=>{await page.goto(base+'/dashboard.html?page=workspace&folder=1');await loc('workspaceEntryList').waitFor();};
    const openNote=async()=>{await page.locator('[data-item-id="'+note.id+'"]').dblclick();await dialog.waitFor();};
    const blank=async()=>{const box=await page.locator('.workspace-list-scroll').boundingBox();await page.mouse.click(box.x+box.width-25,box.y+box.height-22,{button:'right'});};
    const checkVisible=async locator=>{
      const rect=await locator.boundingBox(),view=page.viewportSize();
      assert.ok(rect&&rect.x>=0&&rect.y>=0&&rect.x+rect.width<=view.width+1&&rect.y+rect.height<=view.height+1);
      assert.ok(await locator.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}));
    };
    const shot=async filename=>{if(process.env.NOTE_SCREENSHOT_DIR){fs.mkdirSync(process.env.NOTE_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.NOTE_SCREENSHOT_DIR,filename)});}};
    await open();
    // Toolbar flyout is initially hidden, then hover opens selectable native inputs.
    for(const choice of ['files','folder']){
      await loc('workspaceUploadBtn').click();assert.equal(await loc('workspaceUploadChoices').isVisible(),false);
      await loc('workspaceUploadChoiceBtn').hover();await checkVisible(loc('workspaceUploadChoices'));await shot('toolbar-upload.png');
      const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('[data-upload-choice="'+choice+'"]').click()]);
      assert.equal(await chooser.element().getAttribute('id'),choice==='files'?'workspaceFileInput':'workspaceFolderInput');
      assert.equal(await chooser.isMultiple(),true);
      assert.equal(await loc('workspaceUploadMenu').isVisible(),false);
      if(choice==='files')await chooser.setFiles([]);
    }
    // Both direction changes and viewport clamping work at the bottom-right edge.
    for(const choice of ['files','folder']){
      await blank();await action('new').hover();await action('upload').hover();
      await checkVisible(loc('workspaceContextUpload'));await shot('context-upload.png');
      const [chooser]=await Promise.all([page.waitForEvent('filechooser'),action('upload-'+choice).click()]);
      assert.equal(await chooser.element().getAttribute('id'),choice==='files'?'workspaceFileInput':'workspaceFolderInput');
      if(choice==='files')await chooser.setFiles([]);
    }
    await openNote();assert.equal(await content.inputValue(),'Existing content');
    await name.fill('Edited title');await content.fill('Line 1\n\nLine 3\n<script>plain text</script>');
    await shot('edit-note.png');await save().click();await dialog.waitFor({state:'hidden'});
    await page.getByText('Edited title',{exact:true}).waitFor();assert.equal(writes.at(-1).method,'PUT');
    assert.equal(note.id,20);assert.equal(note.note_content,'Line 1\n\nLine 3\n<script>plain text</script>');
    await openNote();assert.equal(await content.inputValue(),note.note_content);assert.equal(await save().isDisabled(),true);
    // Draft stays visible on conflict and cannot overwrite the newer note.
    await content.fill('My unsaved draft');note.note_content='Concurrent edit';
    await save().click();await dialog.getByRole('alert').waitFor();
    assert.equal(await content.inputValue(),'My unsaved draft');assert.equal(note.note_content,'Concurrent edit');
    assert.equal(await save().isDisabled(),true);
    page.once('dialog',d=>d.dismiss());await dialog.getByRole('button',{name:'Cancel'}).click();assert.equal(await dialog.isVisible(),true);
    page.once('dialog',d=>d.accept());await dialog.getByRole('button',{name:'Cancel'}).click();await dialog.waitFor({state:'hidden'});
    await loc('workspaceUploadBtn').click();await loc('workspaceNewNoteBtn').click();
    await name.fill('Meeting Notes');await content.fill('Agenda\n\n1. Testing\n2. Wiring');
    await shot('new-note.png');await page.keyboard.press('Control+s');await dialog.waitFor({state:'hidden'});
    await page.getByText('Meeting Notes',{exact:true}).waitFor();assert.equal(writes.at(-1).method,'POST');
    await openNote();assert.equal(await content.inputValue(),'Agenda\n\n1. Testing\n2. Wiring');
    await page.setViewportSize({width:390,height:540});await checkVisible(dialog);await shot('mobile-note.png');
    await dialog.getByRole('button',{name:'Cancel'}).click();
    await page.setViewportSize({width:1440,height:900});
    // Subscription and folder permissions independently preserve view-only opening.
    const count=writes.length;
    for(const condition of ['read_only','view_only']){
      mode=condition==='read_only'?'read_only':'full';manage=condition!=='view_only';
      await open();assert.equal(await loc('workspaceUploadBtn').isVisible(),false);
      await openNote();assert.equal(await content.getAttribute('readonly'),'');
      assert.equal(await save().isVisible(),false);await dialog.getByRole('button',{name:'Close',exact:true}).click();
    }
    assert.equal(writes.length,count);assert.deepEqual(errors,[]);
    console.log('PASS: toolbar & context native upload pickers, edit old note, multiline round-trip, conflict protection, discard confirmation, new note, mobile layout, and read-only access.');
  }finally{if(browser)await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
