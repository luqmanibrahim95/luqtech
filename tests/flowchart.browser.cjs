// Optional local-only Chromium test. No Railway/Stripe/MySQL access.
// PLAYWRIGHT_MODULE=/path/to/playwright CHROMIUM_EXECUTABLE=/path/to/chromium node tests/flowchart.browser.cjs
'use strict';
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright'),assert=require('node:assert/strict'),{createServer}=require('node:http'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../public');
let diagram={version:1,nodes:[],edges:[]},revision=0,mode='full',menus=[],writes=0;
const user={id:1,fullname:'Test Engineer',company_id:5,company_name:'Fixture Company',is_admin:1,is_primary:true,can_manage_billing:true,module_permissions:{planning:'manage',forms:'manage',procedure:'manage'}};
const session={sessionMarker:'flowchart-fixture',serverNow:Date.now(),idleExpiresAt:Date.now()+3600000,absoluteExpiresAt:Date.now()+7200000,warningMs:60000};
const body=async req=>{let data='';for await(const c of req)data+=c;return JSON.parse(data);};
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost'),p=url.pathname;
 const json=(x,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(x));};
 if(p==='/api/check-user')return json({user,session});
 if(p==='/api/session/status'||p==='/api/session/activity')return json(session);
 if(p==='/api/access/status')return json({enabled:true,mode});
 if(p==='/api/sidebar')return json({menus});
 if(p==='/api/sidebar/manage')return json({menus,members:[{id:1,is_admin:1,first_name:'Test'}],departments:[]});
 if(p==='/api/sidebar/add'&&req.method==='POST'){const b=await body(req);assert.equal(b.menu_type,'flowchart');menus=[{...b,id:20,menu_type:'module',menu_icon:'flowchart',target_url:'/flowchart.html',is_active:1,parent_id:null,can_manage:true,can_manage_content:true}];return json({success:true,menu_id:20});}
 if(p==='/api/flowcharts/20'){
  if(req.method==='GET')return json({success:true,name:menus[0]?.menu_name||'Test process',diagram,revision,can_edit:mode==='full'});
  if(req.method==='PUT'){const b=await body(req);if(b.revision!==revision)return json({message:'Version conflict'},409);diagram=b.diagram;revision++;writes++;return json({success:true,revision});}
 }
 if(p.startsWith('/api/'))return json({success:true});
 const file=path.join(root,p);if(!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);return res.end();}
 res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':'application/octet-stream');res.end(fs.readFileSync(file));
});
(async()=>{await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),args:['--no-sandbox']});
 const page=await browser.newPage({viewport:{width:1440,height:900},acceptDownloads:true});page.setDefaultTimeout(8000);await page.route('https://**',r=>r.abort());const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const base='http://127.0.0.1:'+server.address().port;
 await page.goto(base+'/dashboard.html');await page.locator('#customMenuMoreBtn').click();await page.locator('#addFlowchartBtn').click();
 await page.getByRole('heading',{name:'Add Flowchart',exact:true}).waitFor();
 assert.equal(await page.locator('#customMenuType').inputValue(),'flowchart');
 await page.locator('[name="menu_name"]').fill('Panel testing process');
 await Promise.all([page.waitForURL('**/flowchart.html?id=20'),page.locator('#customMenuForm button[type="submit"]').click()]);
 await page.locator('#fc-app[aria-busy=false]').waitFor();
 await page.getByRole('button',{name:'Start / End',exact:true}).click();
 await page.getByRole('button',{name:'Process',exact:true}).click();
 assert.equal(await page.locator('[data-node]').count(),2);
 const second=page.locator('[data-node]').last();let box=await second.boundingBox();
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2+260,box.y+box.height/2+160,{steps:8});await page.mouse.up();
 const resize=page.locator('[data-node]').last().locator('[data-resize]');const rb=await resize.boundingBox();await page.mouse.move(rb.x+rb.width/2,rb.y+rb.height/2);await page.mouse.down();await page.mouse.move(rb.x+rb.width/2+30,rb.y+rb.height/2+20,{steps:4});await page.mouse.up();
 await page.locator('#fc-props textarea').fill('Routine testing');await page.locator('#fc-props textarea').press('Tab');
 await page.locator('[data-act="connect"]').click();
 await page.locator('[data-node]').first().locator('[data-port="bottom"]').click();
 await page.locator('[data-node]').last().locator('[data-port="top"]').click();
 await page.locator('#fc-props input[type=text]').fill('Pass');await page.locator('#fc-props input[type=text]').press('Tab');
 await page.waitForFunction(()=>document.getElementById('fc-status').textContent==='All changes saved');
 assert.equal(diagram.nodes.length,2);assert.equal(diagram.edges[0].label,'Pass');assert.ok(diagram.nodes[1].x>diagram.nodes[0].x);
 await page.locator('[data-act="undo"]').click();await page.locator('[data-act="redo"]').click();
 await page.waitForFunction(()=>document.getElementById('fc-status').textContent==='All changes saved');
 for(const ext of ['svg','png']){const [dl]=await Promise.all([page.waitForEvent('download'),page.locator('[data-act="'+ext+'"]').click()]);assert.ok(dl.suggestedFilename().endsWith('.'+ext));assert.ok(fs.statSync(await dl.path()).size>100);}
 await page.evaluate(()=>{window.print=()=>{};});await page.locator('[data-act=print]').click();await page.locator('#fc-print-style').selectOption('controlled');await page.locator('#fc-company').fill('Fixture Company');await page.locator('#fc-docno').fill('EN-FC-01');await page.getByRole('button',{name:'Continue',exact:true}).click();await page.waitForFunction(()=>document.getElementById('fc-print').textContent.includes('EN-FC-01'));const pdf=await page.pdf();assert.equal(pdf.subarray(0,4).toString(),'%PDF');
 if(process.env.FLOWCHART_SCREENSHOT)await page.screenshot({path:process.env.FLOWCHART_SCREENSHOT});
 await page.reload();await page.locator('#fc-app[aria-busy=false]').waitFor();assert.equal(await page.locator('[data-node]').count(),2);assert.equal(await page.locator('[data-edge]').count(),1);
 // Reopen and edit existing saved shapes and save without leaving the text input.
 const existing=diagram.nodes[0].id;
 await page.locator('[data-act=pan]').click();
 await page.locator('[data-act=select]').click();
 await page.locator('[data-node="'+existing+'"]').click();
 await page.locator('#fc-props textarea').fill('Reopened and edited');
 await page.locator('[data-act=save]').click();
 await page.waitForFunction(()=>document.getElementById('fc-status').textContent==='All changes saved');
 assert.equal(diagram.nodes[0].text,'Reopened and edited');
 await page.reload();await page.locator('#fc-app[aria-busy=false]').waitFor();
 await page.locator('[data-node="'+existing+'"]').click();
 assert.equal(await page.locator('#fc-props textarea').inputValue(),'Reopened and edited');
 await page.locator('[data-act=preview]').click();
 assert.equal(await page.locator('[data-act=save]').isDisabled(),true);
 await page.locator('[data-act=preview]').click();
 assert.equal(await page.getByRole('button',{name:'Process',exact:true}).isEnabled(),true);
 // V1.1: test cursor-anchored canvas-only zoom, native wheel, middle pan and double-middle fit.
 const nav=await page.locator('#fc-scroll').boundingBox(),mouse={x:nav.x+nav.width*.58,y:nav.y+nav.height*.45};
 const zoomValue=()=>page.locator('#fc-zoom').textContent();
 const pos=()=>page.evaluate(({x,y})=>{const svg=document.getElementById('fc-svg'),r=svg.getBoundingClientRect(),z=svg.getAttribute('width')/svg.viewBox.baseVal.width;return {x:(x-r.left)/z,y:(y-r.top)/z,dpr:devicePixelRatio,innerWidth};},mouse);
 const scrollPos=()=>page.locator('#fc-scroll').evaluate(el=>({x:el.scrollLeft,y:el.scrollTop}));
 const oldWrites=writes,fitZoom=await zoomValue(),before=await pos();
 await page.mouse.move(mouse.x,mouse.y);await page.keyboard.down('Control');await page.mouse.wheel(0,220);await page.keyboard.up('Control');await page.waitForFunction(v=>document.getElementById('fc-zoom').textContent!==v,fitZoom);
 const after=await pos();assert.ok(Math.abs(after.x-before.x)<2&&Math.abs(after.y-before.y)<2,JSON.stringify({before,after}));assert.equal(after.dpr,before.dpr);assert.equal(after.innerWidth,before.innerWidth);
 const zoomedOut=await zoomValue();await page.keyboard.down('Control');await page.mouse.wheel(0,-100);await page.keyboard.up('Control');await page.waitForFunction(v=>document.getElementById('fc-zoom').textContent!==v,zoomedOut);
 const wheelZoom=await zoomValue(),preWheel=await scrollPos();await page.mouse.wheel(0,100);await page.waitForFunction(v=>document.getElementById('fc-scroll').scrollTop!==v,preWheel.y);assert.equal(await zoomValue(),wheelZoom);
 const prePan=await scrollPos();await page.mouse.move(mouse.x,mouse.y);await page.mouse.down({button:'middle'});await page.mouse.move(mouse.x-90,mouse.y-55,{steps:5});await page.mouse.up({button:'middle'});const postPan=await scrollPos();assert.ok(postPan.x>prePan.x+50&&postPan.y>prePan.y+30,JSON.stringify({prePan,postPan}));
 await page.mouse.click(mouse.x,mouse.y,{button:'middle',clickCount:2});await page.waitForFunction(v=>document.getElementById('fc-zoom').textContent===v,fitZoom);
 await page.waitForTimeout(1050);assert.equal(writes,oldWrites,'View navigation must not change persisted diagram');
 await page.locator('.fc-back').click();await page.getByRole('button',{name:'Panel testing process'}).click();await page.locator('#fc-app[aria-busy=false]').waitFor();
 mode='read_only';await page.reload();await page.locator('#fc-app[aria-busy=false]').waitFor();assert.equal(await page.locator('[data-act="save"]').isDisabled(),true);assert.equal(await page.locator('[data-act="svg"]').isEnabled(),true);
 // Open a V1-shaped saved diagram (no schema migration) and align mismatched widths.
 mode='full';const common={type:'document',x:100,y:100,w:160,h:64,text:'Records into Incoming Inspection Report',fill:'#edf1f8',stroke:'#7186a4',textColor:'#26364d',fontSize:14,strokeWidth:2,align:'center'};
 diagram={version:1,nodes:[{...common,id:'doc'},{...common,id:'decision',type:'decision',x:100,y:220,w:180,h:110,text:'Decision'}],edges:[{id:'join',from:'doc',to:'decision',fromSide:'bottom',toSide:'top',label:'Yes',stroke:'#526980',strokeWidth:2}]};revision++;
 await page.reload();await page.locator('#fc-app[aria-busy=false]').waitFor();
 const layout=await page.locator('[data-node="doc"] svg').evaluate(el=>{const t=el.querySelector('text'),b=t.getBBox();return {font:Number(t.getAttribute('font-size')),box:{x:b.x,y:b.y,w:b.width,h:b.height},width:el.viewBox.baseVal.width,height:el.viewBox.baseVal.height,text:t.textContent};});
 assert.ok(layout.font<=14&&layout.box.y>=-1&&layout.box.y+layout.box.h<=layout.height+1,JSON.stringify(layout));assert.ok(layout.text.includes('Report'));assert.equal(diagram.nodes[0].fontSize,14);
 const d=page.locator('[data-node="decision"]');await d.click();await page.getByRole('button',{name:'Align vertical centers'}).click();
 await page.waitForFunction(()=>document.getElementById('fc-status').textContent==='All changes saved');
 assert.equal(diagram.nodes[1].x,90);assert.equal(diagram.nodes[0].x,100);
 const path=await page.locator('[data-edge="join"] path').nth(1).getAttribute('d');assert.match(path,/^M180 153\.12 L180 220$/);
 await page.locator('[data-act=undo]').click();await page.waitForFunction(()=>document.getElementById('fc-status').textContent==='All changes saved');assert.equal(diagram.nodes[1].x,100);
 assert.ok(writes>=1);assert.deepEqual(errors,[]);console.log('Flowchart browser regression passed.');
 }finally{if(browser)await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
