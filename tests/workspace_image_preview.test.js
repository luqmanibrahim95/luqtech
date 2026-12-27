'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../routes/workspace.js'),'utf8');
const start=source.indexOf("router.get('/preview/:itemId'");
const end=source.indexOf('// GET /api/workspace/download',start);
const routeSource=source.slice(start,end);
function fixture({mime='image/png',user={id:1,company_id:2},allowed=true,found=true,exists=true,storage='image.png'}={}){
  let handler,accessCalls=0,queries=0;
  const row={id:10,menu_id:5,mime_type:mime,storage_path:storage};
  const context={router:{get:(route,fn)=>{assert.equal(route,'/preview/:itemId');handler=fn;}},
    getUser:async()=>user,pool:{query:async(sql,args)=>{
      queries++;assert.match(sql,/wi.item_type = 'file' AND sm.is_active = 1/);
      assert.deepEqual(Array.from(args),[10]);return [found?[row]:[]];}},
    access:{allowed:async(_pool,actor,menu)=>{accessCalls++;assert.equal(actor,user);assert.equal(menu,5);return allowed;}},
    path,fs:{existsSync:()=>exists},STORAGE_DIR:path.resolve('test-storage'),console};
  vm.runInNewContext(routeSource,context);
  const res={statusCode:200,headers:{},status(code){this.statusCode=code;return this;},
    send(body){this.body=body;return this;},set(values){this.headers={...values};return this;},
    sendFile(file){this.file=file;}};
  return {res,run:async(id='10')=>handler({params:{itemId:id}},res),counts:()=>({accessCalls,queries})};
}
test('PDF and already supported raster formats use the authenticated inline preview with exact MIME and no-store',async()=>{
  for(const mime of ['application/pdf','image/png','image/jpeg','image/webp']){
    const f=fixture({mime});await f.run();
    assert.equal(f.res.statusCode,200);
    assert.equal(f.res.headers['Content-Type'],mime);
    assert.equal(f.res.headers['Content-Disposition'],'inline');
    assert.equal(f.res.headers['X-Content-Type-Options'],'nosniff');
    assert.equal(f.res.headers['Cache-Control'],'private, no-store');
    assert.equal(f.res.file,path.resolve('test-storage/image.png'));
    assert.deepEqual(f.counts(),{accessCalls:1,queries:1});
  }
});
test('Unsupported or active document types are never served inline, regardless of extension',async()=>{
  for(const mime of ['image/svg+xml','text/html','application/octet-stream','image/gif','application/msword',null]){
    const f=fixture({mime});await f.run();
    assert.equal(f.res.statusCode,415);assert.equal(f.res.file,undefined);
  }
});
test('Guest, malformed ID, missing row, denied folder and missing physical file never receive preview bytes',async()=>{
  for(const [options,id,code] of [[{user:null},'10',401],[{},'bad',400],[{found:false},'10',404],
    [{allowed:false},'10',404],[{exists:false},'10',404]]){
    const f=fixture(options);await f.run(id);
    assert.equal(f.res.statusCode,code);assert.equal(f.res.file,undefined);
  }
  const f=fixture({allowed:false,mime:'image/svg+xml'});await f.run();
  assert.equal(f.res.statusCode,404,'Do not reveal type of inaccessible files');
});
