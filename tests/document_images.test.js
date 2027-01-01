'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../public/js/document_content');
const {blankDocument,validateDocument,readStoredDocument}=require('../utils/document');
const {picture}=require('./document_image_fixture.cjs');
const legacy={...blankDocument(),header:'ABC\n',body:'First line\nSecond line 😁\n<script>literal</script>\n',footer:'Revision 00\n',paper:'Letter',orientation:'landscape',margins:{top:30,bottom:20,left:10,right:25.4}};
const image=picture();
const settings=({version,header,body,footer,...rest})=>rest;
const setup=()=>C.fromDocument(legacy);
test('unchanged legacy V1.0 documents remain exact through open and save; no automatic conversion',()=>{
 const model=setup();assert.deepEqual(C.serialize(settings(legacy),model),legacy);
 assert.deepEqual(readStoredDocument(JSON.stringify(legacy)),legacy);
 assert.deepEqual(validateDocument(C.serialize(settings(legacy),model)),legacy);
});
test('insert at cursor in all regions, resize, hide, reopen, and remove without losing any original text',()=>{
 let model=setup();
 for(const key of C.KEYS){const before=legacy[key];model=C.insertImage(model,key,0,Math.min(3,before.length),image);assert.equal(C.regionText(model.regions[key]),before);}
 const serialized=C.serialize({...settings(legacy),headerEnabled:false,footerEnabled:false},model);
 assert.equal(serialized.version,2);assert.equal(C.imageCount(model),3);
 assert.equal(serialized.header[0].text,'ABC');assert.equal(serialized.header[2].text,'\n');
 assert.deepEqual(readStoredDocument(JSON.stringify(serialized)),serialized);
 model=C.fromDocument(serialized);model.regions.body[1].widthMm=54.5;
 assert.equal(validateDocument(C.serialize(settings(legacy),model)).body[1].widthMm,54.5);
 for(const key of C.KEYS){model=C.removeImage(model,key,1);assert.equal(C.regionText(model.regions[key]),legacy[key]);}
 const removed=C.serialize(settings(legacy),model);
 assert.equal(removed.version,2);assert.equal(removed.body.length,1);assert.equal(removed.body[0].text,legacy.body);
 assert.deepEqual(validateDocument(removed),removed);
});
test('multiple pictures may be placed between text blocks, deletion concatenates adjoining text exactly',()=>{
 let model=setup();model=C.insertImage(model,'body',0,0,image);model=C.insertImage(model,'body',2,10,image);
 assert.deepEqual(model.regions.body.map(b=>b.type),['text','image','text','image','text']);
 model=C.removeImage(model,'body',1);model=C.removeImage(model,'body',1);assert.equal(C.regionText(model.regions.body),legacy.body);
 assert.throws(()=>C.insertImage(model,'body',5,1,image));
});
test('server rejects unsafe formats, data URL, malformed encoding, oversized or invalid image widths and regions',()=>{
 const rich=C.serialize(settings(legacy),C.insertImage(setup(),'body',0,2,image));
 const alter=props=>({...rich,body:[rich.body[0],{...rich.body[1],...props},rich.body[2]]});
 for(const d of [alter({mime:'image/svg+xml'}),alter({data:'https://example.org/image.png'}),alter({data:'data:image/png;base64,'+image.data}),alter({data:'AAAA'}),alter({data:image.data+'='}),alter({widthMm:0}),alter({widthMm:400.1}),alter({widthMm:5.55}),alter({mime:'image/jpeg'}),alter({data:Buffer.alloc(300001).toString('base64')}),{...rich,body:[rich.body[1]]},{...rich,body:[{type:'text',text:'x'.repeat(60001)}]}])assert.throws(()=>validateDocument(d),e=>e.status===400);
 const tooWide=picture(1601,1);assert.throws(()=>validateDocument(alter(tooWide)),/1600 pixels/);
 assert.equal(validateDocument(alter({onclick:'x',src:'https://bad.invalid'})).body[1].onclick,undefined);
});
test('aggregate limits prevent excessive images or large JSON; model enforces same limits',()=>{
 let model=setup();
 for(let i=0;i<8;i++)model=C.insertImage(model,'body',model.regions.body.length-1,0,image);
 assert.match(C.validateSize(settings(legacy),model),/1.5 MB/);
 assert.throws(()=>validateDocument(C.serialize(settings(legacy),model)),/1.5 MB/);
 const tiny=picture(1,1);model=setup();
 for(let i=0;i<12;i++)model=C.insertImage(model,'body',model.regions.body.length-1,0,tiny);
 assert.equal(C.imageCount(model),12);assert.doesNotThrow(()=>validateDocument(C.serialize(settings(legacy),model)));
 assert.throws(()=>C.insertImage(model,'body',model.regions.body.length-1,0,tiny),/12 images/);
});
