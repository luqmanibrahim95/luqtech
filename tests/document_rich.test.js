'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const R=require('../public/js/document_rich'),C=require('../public/js/document_content');
const {blankDocument,validateDocument,readStoredDocument}=require('../utils/document');
const {picture}=require('./document_image_fixture.cjs');
const paragraph=(text,marks={})=>({type:'paragraph',align:'left',runs:[{text,...marks}]});
test('V1 and V2 conversion preserves existing text, raster bytes, sizes and all layout settings',()=>{
 const old={...blankDocument(),header:'Company\n',body:'Engineering report\n<script>literal</script>\n',footer:'Revision 00',footerEnabled:false};
 const v1=R.convert(old);assert.deepEqual(validateDocument(v1),v1);
 for(const key of R.KEYS)assert.equal(R.regionText(v1[key]),old[key]);
 const image=picture(),model=C.insertImage(C.fromDocument(old),'header',0,3,image),v2=C.serialize(old,model);
 const snapshot=JSON.stringify(v2),v3=R.convert(v2);
 assert.equal(JSON.stringify(v2),snapshot);assert.deepEqual(v3.header.find(b=>b.type==='image'),image);
 for(const key of R.KEYS)assert.equal(R.regionText(v3[key]),old[key]);
 assert.deepEqual(v3.margins,old.margins);assert.equal(v3.footerEnabled,false);assert.equal(v3.headerMode,'auto');
 assert.deepEqual(readStoredDocument(JSON.stringify(v2)),v2);assert.deepEqual(readStoredDocument(JSON.stringify(v3)),v3);
});
test('Rich formatting, table content and pictures round-trip through structured JSON validation',()=>{
 const d=R.convert(blankDocument()),t=R.makeTable(3,2),image=picture();
 t.rows[0][1]=[paragraph('Voltage',{font:'Cambria',size:14,bold:true,italic:true,underline:true}),image];
 d.header=[t];d.body=[{...paragraph('hello'),align:'center'}];d.footerMode='fixed';d.footerHeight=15.5;
 assert.equal(R.validateSize(d),'');assert.deepEqual(validateDocument(d),d);
 assert.deepEqual(readStoredDocument(Buffer.from(JSON.stringify(d))),d);
 assert.deepEqual(R.convert(d),d);assert.notEqual(R.convert(d).header,d.header);
 assert.equal(R.count(d).images,1);assert.equal(R.count(d).cells,6);
});
test('Rich validator rejects malformed marks, invalid images, nested or oversized tables and unsupported fonts',()=>{
 const d=R.convert(blankDocument());const bad=body=>assert.throws(()=>validateDocument({...d,body}),e=>e.status===400);
 bad([paragraph('x',{font:'url(javascript:alert(1))'})]);bad([paragraph('x',{size:1000})]);bad([paragraph('x',{bold:'true'})]);
 bad([{type:'html',html:'<img onerror=alert(1)>'}]);bad([{type:'image',mime:'image/svg+xml',data:'AAAA',widthMm:10}]);
 bad([{type:'table',rows:[[[R.makeTable(1,1)]]]}]);bad([{type:'table',rows:[[[]],[[],[]]]}]);
 bad(Array.from({length:13},()=>R.makeTable(1,1)));bad(Array.from({length:13},()=>picture()));
 assert.throws(()=>validateDocument({...d,headerMode:'unknown'}));assert.throws(()=>validateDocument({...d,footerHeight:201}));assert.throws(()=>R.makeTable(21,1));
 const clean=validateDocument({...d,body:[{...paragraph('<script>text</script>'),html:'<script>bad</script>'}]});
 assert.equal(clean.body[0].runs[0].text,'<script>text</script>');assert.equal(clean.body[0].html,undefined);
});
test('Auto-fit and fixed height respect page geometry, disabled regions and minimum body height',()=>{
 const input={pageHeight:297,top:25.4,bottom:25.4,headerEnabled:true,footerEnabled:true,headerWanted:10,footerWanted:20};
 let f=R.fitRegions(input);assert.equal(f.bodyTop,25.4);assert.equal(f.bodyBottom,25.4);assert.equal(f.clipped,false);
 f=R.fitRegions({...input,headerWanted:60});assert.equal(f.headerHeight,60);assert.equal(f.bodyTop,64);
 f=R.fitRegions({...input,headerWanted:200,footerWanted:200});assert.equal(f.clipped,true);assert.ok(Math.abs(297-f.bodyTop-f.bodyBottom-20)<1e-8);
 f=R.fitRegions({...input,headerEnabled:false,headerWanted:200});assert.equal(f.headerHeight,0);assert.equal(f.bodyTop,25.4);
});

test('DOM codec renders text literally, preserves legacy image bytes and serializes table cells and marks',()=>{
 // Minimal DOM double: tests the application codec independently of a browser engine.
 class Element {
  constructor(tag,doc){this.ownerDocument=doc;this.tagName=tag.toUpperCase();this.nodeType=1;this.style={};this.dataset={};this.childNodes=[];this.colSpan=1;this.rowSpan=1;}
  append(n){n.parentNode=this;this.childNodes.push(n);}
  get children(){return this.childNodes.filter(n=>n.nodeType===1);}
  get firstChild(){return this.childNodes[0]||null;}
  insertBefore(n,before){n.parentNode=this;this.childNodes.splice(before?this.childNodes.indexOf(before):this.childNodes.length,0,n);}
  remove(){const a=this.parentNode?.childNodes;if(a)a.splice(a.indexOf(this),1);}
  get lastChild(){return this.childNodes.at(-1);}
  getAttribute(k){return this[k]??null;}
  set textContent(value){this.childNodes=[];if(value)this.append({nodeType:3,nodeValue:value});}
  createTBody(){const e=new Element('tbody',this.ownerDocument);this.append(e);return e;}
  insertRow(){const e=new Element('tr',this.ownerDocument);this.append(e);return e;}
  insertCell(){const e=new Element('td',this.ownerDocument);this.append(e);return e;}
  get rows(){return this.childNodes.flatMap(e=>e.tagName==='TBODY'?e.childNodes:e.tagName==='TR'?[e]:[]);}
  get cells(){return this.childNodes;}
 }
 const doc={createElement:t=>new Element(t,doc)},root=doc.createElement('div');
 const legacy={...blankDocument(),header:'Before\nAfter',body:'<script>literal</script>\nSecond line'};
 const v2=C.serialize(legacy,C.insertImage(C.fromDocument(legacy),'header',0,6,picture()));
 const rich=R.convert(v2);
 const table=R.makeTable(2,2);table.columnWidths=[6500,3500];table.rowHeights=[18.5,null];table.rows[0][1]=[paragraph('Ω',{font:'Cambria',size:18,bold:true,italic:true,underline:true}),picture()];
 rich.body.push(R.mergeCells(table,{row:0,col:0,rowSpan:1,colSpan:2}),{...paragraph('Centered'),align:'center'});
 for(const key of R.KEYS){
  const container=doc.createElement('div');R.renderBlocks(doc,container,rich[key]);
  assert.deepEqual(R.readBlocks(container),rich[key]);
 }
 // Chrome leaves an unmarked caret BR after a field inserted in a
 // previously empty cell. It must not serialize as an extra paragraph.
 const chip={type:'field',id:'f_supplier',name:'Supplier',placeholder:'',required:false};
 const cell=doc.createElement('td');R.renderBlocks(doc,cell,[chip]);cell.append(doc.createElement('br'));
 assert.deepEqual(R.readBlocks(cell,false),[chip]);
 // An explicitly inserted blank paragraph is different and is preserved.
 const intentional=doc.createElement('td');R.renderBlocks(doc,intentional,[chip,R.blank(),paragraph('Next line')]);
 assert.deepEqual(R.readBlocks(intentional,false),[chip,R.blank(),paragraph('Next line')]);
 const invalid=doc.createElement('img');invalid.src='https://example.invalid/picture.png';invalid.dataset.widthMm='25';root.append(invalid);
 assert.throws(()=>R.readBlocks(root),/unsupported picture/);
});

test('V1.3 field in a table survives save/reopen with original picture and distinct schema version',()=>{
 const image=picture(),field={type:'field',id:'f_title',name:'Title',placeholder:'Enter title',required:true};
 const doc=R.convert(blankDocument()),table=R.makeTable(1,2);
 table.rows[0][0]=[image];table.rows[0][1]=[field];
 doc.version=4;doc.body=[table];
 assert.deepEqual(readStoredDocument(JSON.stringify(doc)),doc);
 assert.deepEqual(R.convert(doc),doc);
 assert.throws(()=>validateDocument({...doc,version:3}));
 assert.throws(()=>validateDocument({...doc,footer:[field]}));
 assert.throws(()=>validateDocument({...doc,footer:[{...field,id:'f_other',required:'yes'}]}));
});

test('Optional table sizing survives server validation and old tables remain unchanged',()=>{
 const doc=R.convert(blankDocument()),table=R.makeTable(2,3);
 doc.body=[table];assert.deepEqual(validateDocument(doc),doc);
 table.columnWidths=[2000,4500,3500];table.rowHeights=[null,22.4];
 assert.deepEqual(validateDocument(doc),doc);
 for(const invalid of [{columnWidths:[2000,2000,2000]},{columnWidths:[0,5000,5000]},{columnWidths:['2000',4500,3500]},{rowHeights:[12]},{rowHeights:[null,201]},{rowHeights:[null,9.22]}]){
  assert.throws(()=>validateDocument({...doc,body:[{...table,...invalid}]}),e=>e.status===400);
 }
});

test('Merged spans validate, preserve fields and split without losing content; malformed spans rejected',()=>{
 const d=R.convert(blankDocument());d.version=4;
 const t=R.makeTable(3,3);t.columnWidths=[3000,4000,3000];t.rowHeights=[10,20,null];
 t.rows[0][0]=[paragraph('Title')];t.rows[1][1]=[{type:'field',id:'f_one',name:'One',placeholder:'',required:false}];
 const merged=R.mergeCells(t,{row:0,col:0,rowSpan:2,colSpan:2});
 assert.deepEqual(merged.rows[0][0],[...t.rows[0][0],...t.rows[1][1]]);
 assert.deepEqual(merged.merges,[{row:0,col:0,rowSpan:2,colSpan:2}]);
 d.body=[merged];assert.deepEqual(validateDocument(d),d);
 const split=R.splitCell(merged,0,0);assert.equal(split.merges,undefined);assert.deepEqual(split.rows[0][0],merged.rows[0][0]);
 const partition=R.splitCell(split,0,0,'col');assert.equal(partition.rows[0].length,4);assert.equal(R.tableGrid(partition).grid[1][0].colSpan,2);
 const vertical=R.splitCell(split,0,0,'row');assert.equal(vertical.rows.length,4);assert.equal(R.tableGrid(vertical).grid[0][1].rowSpan,2);
 const added=R.editTrack(merged,'col',1,true).block;assert.equal(added.merges[0].colSpan,3);
 const removed=R.editTrack(added,'col',0,false).block;assert.deepEqual(removed.rows[0][0],merged.rows[0][0]);assert.equal(removed.merges[0].colSpan,2);
 for(const merges of [[{row:0,col:0,rowSpan:9,colSpan:1}],[{row:0,col:0,rowSpan:2,colSpan:2},{row:1,col:1,rowSpan:2,colSpan:2}],[{row:0,col:0,rowSpan:1,colSpan:1}]]){
  assert.throws(()=>validateDocument({...d,body:[{...merged,merges}]}),e=>e.status===400);
 }
 assert.throws(()=>validateDocument({...d,body:[{...t,merges:[{row:0,col:0,rowSpan:2,colSpan:2}]}]}),e=>e.status===400);
});

test('Custom split refines mismatched column boundaries, preserves other rows and supports thirteen independent cells',()=>{
 const d=R.convert(blankDocument()),t=R.makeTable(2,3);t.columnWidths=[2000,5000,3000];
 t.rows[0][1]=[paragraph('Keep')];t.rows[1][0]=[paragraph('Sketch')];
 const merged=R.mergeCells(t,{row:1,col:0,rowSpan:1,colSpan:3});
 const result=R.partitionCell(merged,1,0,'col',13);
 const map=R.tableGrid(result),top=map.anchors.filter(a=>a.row===0),bottom=map.anchors.filter(a=>a.row===1);
 const width=a=>result.columnWidths.slice(a.col,a.col+a.colSpan).reduce((n,w)=>n+w,0);
 assert.deepEqual(top.map(width),[2000,5000,3000]);assert.equal(bottom.length,13);
 assert.ok(bottom.every(a=>Math.abs(width(a)-10000/13)<1));assert.deepEqual(result.rows[1][0],[paragraph('Sketch')]);
 assert.deepEqual(result.rows[0][top[1].col],[paragraph('Keep')]);
 d.body=[result];assert.deepEqual(validateDocument(d),d);
 const cut=R.partitionCell(merged,1,0,'col',2,.37);assert.deepEqual(R.tableGrid(cut).anchors.filter(a=>a.row===1).map(a=>cut.columnWidths.slice(a.col,a.col+a.colSpan).reduce((n,w)=>n+w,0)),[3700,6300]);
 const vertical=R.partitionCell(t,0,1,'row',3,null,[30,12]);assert.equal(R.tableGrid(vertical).grid[0][0].rowSpan,3);assert.equal(R.tableGrid(vertical).anchors.filter(a=>a.col===1&&a.row<3).length,3);
});

test('Adding rows follows the selected visible cell divisions, not hidden logical grid tracks',()=>{
 const t=R.makeTable(2,3);t.columnWidths=[2000,5000,3000];
 const merged=R.mergeCells(t,{row:1,col:0,rowSpan:1,colSpan:3});
 const split=R.partitionCell(merged,1,0,'col',13);
 const map=R.tableGrid(split),newTable=R.editTrack(split,'row',2,true,1).block,newMap=R.tableGrid(newTable);
 const visible=(m,r)=>m.anchors.filter(a=>a.row===r).map(a=>[a.col,a.colSpan]);
 assert.equal(visible(map,1).length,13);assert.deepEqual(visible(newMap,2),visible(map,1));
 assert.deepEqual(visible(newMap,0),visible(map,0));assert.ok(newTable.rows[2].every(c=>!c.length));
 const afterTop=R.editTrack(split,'row',1,true,0).block;assert.deepEqual(visible(R.tableGrid(afterTop),1),visible(map,0));
});

test('Dragging visible borders crosses narrow hidden tracks without moving disconnected rows',()=>{
 const t=R.makeTable(5,3);t.columnWidths=[2000,5000,3000];t.rowHeights=[null,10,15,null,20];
 t.rows[0][0]=[paragraph('Part No.')];t.rows[0][1]=[paragraph('Keep field')];
 t.rows[1][0]=[paragraph('Supplier')];t.rows[2][0]=[paragraph('Sketch')];t.rows[3][0]=[paragraph('Sample')];
 const merged=R.mergeCells(R.mergeCells(t,{row:2,col:0,rowSpan:1,colSpan:3}),{row:3,col:0,rowSpan:1,colSpan:3});
 const grid=R.partitionCell(merged,3,0,'col',13);
 const map=R.tableGrid(grid),boundary=map.grid[0][0].colSpan;
 const visible=(block,row)=>{
  const m=R.tableGrid(block),w=block.columnWidths||R.equalWidths(m.cols);
  return m.grid[row].filter((a,i,arr)=>i===0||a!==arr[i-1]).map(a=>({width:w.slice(a.col,a.col+a.colSpan).reduce((n,x)=>n+x,0),blocks:block.rows[a.row][a.col]}));
 };
 const snapshot=JSON.stringify(grid);
 const result=R.resizeColumnBoundary(grid,0,boundary,1300,350);
 assert.equal(result.position,3300);assert.equal(result.firstRow,0);assert.equal(result.lastRow,1);
 assert.deepEqual(visible(result.block,0).map(a=>a.width),[3300,3700,3000]);
 assert.deepEqual(visible(result.block,1).map(a=>a.width),[3300,3700,3000]);
 for(const row of [2,3,4])assert.deepEqual(visible(result.block,row),visible(grid,row));
 assert.deepEqual(visible(result.block,0).map(a=>a.blocks),visible(grid,0).map(a=>a.blocks));
 assert.deepEqual(result.block.rowHeights,t.rowHeights);assert.equal(JSON.stringify(grid),snapshot);
 const d=R.convert(blankDocument());d.body=[result.block];assert.deepEqual(validateDocument(d),d);
 const clamped=R.resizeColumnBoundary(grid,0,boundary,-9000,350);assert.equal(clamped.position,350);
 assert.equal(R.resizeColumnBoundary(grid,0,boundary,0,350).block,grid);
 // When the moved line exactly aligns with another row's edge, use one track.
 const aligned=R.resizeColumnBoundary(grid,0,boundary,308,350);
 assert.equal(aligned.position,2308);assert.equal(aligned.block.columnWidths.reduce((a,b)=>a+b),10000);
 for(const row of [2,3,4])assert.deepEqual(visible(aligned.block,row),visible(grid,row));
});

test('Border resize preserves rowspans, and uniform tables stay aligned',()=>{
 const t=R.makeTable(3,2);t.rows[0][0]=[paragraph('Merged')];
 const merged=R.mergeCells(t,{row:0,col:0,rowSpan:2,colSpan:1});
 const out=R.resizeColumnBoundary(merged,1,1,1000,200);
 assert.deepEqual(out.block.columnWidths,[6000,4000]);assert.deepEqual(out.block.merges,merged.merges);
 assert.deepEqual(out.block.rows[0][0],t.rows[0][0]);assert.equal(out.firstRow,0);assert.equal(out.lastRow,2);
 assert.equal(R.resizeColumnBoundary(merged,1,1,0,200).block,merged);
});

test('Unrelated hidden split tracks survive moving another border',()=>{
 const t=R.makeTable(2,4);t.columnWidths=[2000,3000,2500,2500];
 const merged=R.mergeCells(R.mergeCells(t,{row:0,col:0,rowSpan:1,colSpan:2}),{row:1,col:0,rowSpan:1,colSpan:2});
 const moved=R.resizeColumnBoundary(merged,0,3,500,100).block;
 assert.deepEqual(moved.columnWidths,[2000,3000,3000,2000]);
 assert.deepEqual(R.splitCell(moved,0,0).rows[0].length,4);
 assert.equal(R.tableGrid(moved).grid[0][0].colSpan,2);
});

test('A single vertical pen stroke divides multiple rows atomically without touching other rows',()=>{
 const t=R.makeTable(4,2);t.columnWidths=[3000,7000];t.rows[0][0]=[paragraph('Keep top')];t.rows[1][0]=[paragraph('Row two')];t.rows[2][0]=[paragraph('Row three')];
 let b=t;for(let row=1;row<4;row++)b=R.mergeCells(b,{row,col:0,rowSpan:1,colSpan:2});
 const snapshot=JSON.stringify(b),out=R.drawDivider(b,'col',4200,[{row:1,col:0},{row:2,col:0}]);
 const visible=r=>R.tableGrid(out).anchors.filter(a=>a.row===r).map(a=>out.columnWidths.slice(a.col,a.col+a.colSpan).reduce((x,y)=>x+y,0));
 assert.deepEqual(visible(0),[3000,7000]);assert.deepEqual(visible(1),[4200,5800]);assert.deepEqual(visible(2),[4200,5800]);assert.deepEqual(visible(3),[10000]);
 assert.deepEqual(out.rows[1][0],t.rows[1][0]);assert.deepEqual(out.rows[2][0],t.rows[2][0]);assert.equal(JSON.stringify(b),snapshot);
 const d=R.convert(blankDocument());d.body=[out];assert.deepEqual(validateDocument(d),d);
 const more=R.drawDivider(out,'col',4200,[{row:2,col:0},{row:3,col:0}]);assert.equal(R.tableGrid(more).anchors.filter(a=>a.row===3).length,2);
 assert.throws(()=>R.drawDivider(b,'col',50,[{row:1,col:0}]),/too close/);
});

test('Horizontal pen stroke divides multiple columns while unaffected cell spans both new rows',()=>{
 const t=R.makeTable(2,3);t.rowHeights=[20,15];t.rows[0][0]=[paragraph('Left')];t.rows[0][1]=[paragraph('Middle')];t.rows[0][2]=[paragraph('Keep')];
 const out=R.drawDivider(t,'row',100,[{row:0,col:0},{row:0,col:1}],[20,15]),g=R.tableGrid(out);
 assert.deepEqual(out.rowHeights,[10,10,15]);assert.equal(g.rows,3);assert.equal(g.grid[0][2],g.grid[1][2]);assert.notEqual(g.grid[0][0],g.grid[1][0]);
 assert.deepEqual(out.rows[0][2],t.rows[0][2]);assert.deepEqual(out.rows[0][1],t.rows[0][1]);
});

test('Distribution uses visible columns, preserves merged headers and unrelated rows; rows use measured average',()=>{
 let t=R.makeTable(4,3);t.columnWidths=[2000,5000,3000];t.rowHeights=[10,15,25,12];t.rows[1][0]=[paragraph('A')];t.rows[2][1]=[paragraph('B')];
 t=R.mergeCells(t,{row:0,col:0,rowSpan:1,colSpan:3});
 const result=R.distributeTracks(t,{row:0,col:0,rowSpan:3,colSpan:3},'col');
 const visible=(b,r)=>R.tableGrid(b).grid[r].filter((a,i,list)=>i===0||list[i-1]!==a).map(a=>b.columnWidths.slice(a.col,a.col+a.colSpan).reduce((x,y)=>x+y,0));
 assert.deepEqual(visible(result,0),[10000]);assert.deepEqual(visible(result,1),[3333,3334,3333]);assert.deepEqual(visible(result,2),[3333,3334,3333]);assert.deepEqual(visible(result,3),[2000,5000,3000]);
 assert.equal(R.regionText(result.rows[1][0]),'A');assert.equal(R.regionText(result.rows[2][R.tableGrid(result).grid[2].find(a=>a.col>0).col]),'B');
 const rows=R.distributeTracks(result,{row:1,col:0,rowSpan:2,colSpan:result.rows[0].length},'row',[10,15,25,12]);assert.deepEqual(rows.rowHeights,[10,20,20,12]);
 const d=R.convert(blankDocument());d.body=[rows];assert.deepEqual(validateDocument(d),d);
 let irregular=R.mergeCells(t,{row:3,col:0,rowSpan:1,colSpan:3});irregular=R.partitionCell(irregular,3,0,'col',2);
 assert.throws(()=>R.distributeTracks(irregular,{row:1,col:0,rowSpan:3,colSpan:irregular.rows[0].length},'col'),/aligned borders/);
});

test('Snap joins only on release: passing a neighboring edge does not move it until the next drag',()=>{
 let t=R.makeTable(2,2);t.columnWidths=[4000,6000];
 t=R.mergeCells(t,{row:1,col:0,rowSpan:1,colSpan:2});t=R.partitionCell(t,1,0,'col',2,.6);
 const boundary=R.tableGrid(t).grid[0][0].colSpan;
 const snapped=R.resizeColumnBoundary(t,0,boundary,1940,100,100);
 assert.equal(snapped.position,6000);assert.equal(snapped.snapped,true);assert.equal(snapped.lastRow,0);
 const bypass=R.resizeColumnBoundary(t,0,boundary,1940,100,0);assert.equal(bypass.position,5940);
 const pass=R.resizeColumnBoundary(t,0,boundary,2400,100,100);assert.equal(pass.position,6400);assert.equal(pass.lastRow,0);
 const joined=R.resizeColumnBoundary(snapped.block,0,R.tableGrid(snapped.block).grid[0][0].colSpan,500,100,100);
 assert.equal(joined.lastRow,1);assert.equal(joined.position,6500);assert.deepEqual(joined.block.columnWidths,[6500,3500]);
});

test('Border toggles share adjacent edges, preserve original cell geometry and round-trip JSON',()=>{
 let t=R.makeTable(3,3);t.columnWidths=[2500,3500,4000];t.rowHeights=[10,20,30];
 t.rows[1][1]=[paragraph('Keep this content')];
 const original=structuredClone(t),cell={row:1,col:1,rowSpan:1,colSpan:1},whole={row:0,col:0,rowSpan:3,colSpan:3};
 t=R.changeBorders(t,cell,'top');
 assert.deepEqual(t.hiddenBorders,[[0,1,4],[1,1,1]]);
 t=R.changeBorders(t,cell,'left');
 assert.deepEqual(t.hiddenBorders,[[0,1,4],[1,0,2],[1,1,9]]);
 assert.equal(R.borderState(t,cell,'left'),true);t=R.changeBorders(t,cell,'top');assert.equal(R.borderState(t,cell,'top'),false);
 const doc=R.convert(blankDocument());doc.body=[t];
 assert.deepEqual(readStoredDocument(JSON.stringify(doc)),doc);
 assert.deepEqual(R.changeBorders(t,whole,'all'),original);
 t=R.changeBorders(t,whole,'none');assert.equal(t.hiddenBorders.length,9);assert.ok(t.hiddenBorders.every(e=>e[2]===15));
 assert.deepEqual(R.changeBorders(t,whole,'all'),original);
 t=R.changeBorders(original,whole,'inside');assert.equal(R.tableGrid(t).grid[1][1].hidden,15);assert.equal(R.tableGrid(t).grid[0][0].hidden,6);
 t=R.changeBorders(t,whole,'outside');assert.ok(t.hiddenBorders.every(e=>e[2]===15));
 t=R.changeBorders(t,whole,'inside');assert.equal(R.tableGrid(t).grid[1][1].hidden,undefined);assert.equal(R.tableGrid(t).grid[0][0].hidden,9);
 assert.deepEqual(R.changeBorders(t,whole,'outside'),original);
 // Structural insertions into an entirely borderless table retain borderless appearance.
 const hidden=R.changeBorders(original,whole,'none');
 const added=R.editTrack(hidden,'row',2,true).block;
 assert.ok(R.tableGrid(added).anchors.every(a=>a.hidden===15));
});
test('Merged shared borders stay consistent across split, partition, move and row/column edits',()=>{
 let t=R.mergeCells(R.makeTable(2,3),{row:0,col:0,rowSpan:1,colSpan:3});
 const merged={row:0,col:0,rowSpan:1,colSpan:3},cell={row:1,col:1,rowSpan:1,colSpan:1};
 t=R.changeBorders(t,cell,'top');
 assert.deepEqual(t.hiddenBorders,[[0,0,4],[1,0,1],[1,1,1],[1,2,1]]);
 assert.deepEqual(R.changeBorders(t,merged,'bottom').hiddenBorders,undefined);
 t=R.changeBorders(t,merged,'none');
 const split=R.splitCell(t,0,0);assert.equal(R.tableGrid(split).grid[0][0].hidden,13);assert.equal(R.tableGrid(split).grid[0][1].hidden,5);assert.equal(R.tableGrid(split).grid[0][2].hidden,7);
 const original=R.changeBorders(R.makeTable(2,2),{row:0,col:0,rowSpan:1,colSpan:1},'none');
 const cut=R.partitionCell(original,0,0,'col',2);
 assert.equal(R.tableGrid(cut).grid[0][0].hidden,13);assert.equal(R.tableGrid(cut).grid[0][1].hidden,7);
 const moved=R.resizeColumnBoundary(original,0,1,1000).block;assert.equal(R.tableGrid(moved).grid[0][0].hidden,15);
 const d=R.convert(blankDocument());
 for(const bad of [null,[[0,0,0]],[[0,0,16]],[[0,0,1],[0,0,2]],[[9,0,1]],[[0,0,'1']]])assert.throws(()=>validateDocument({...d,body:[{...R.makeTable(2,2),hiddenBorders:bad}]}),e=>e.status===400);
 assert.throws(()=>validateDocument({...d,body:[{...t,hiddenBorders:[[0,1,1]]}]}),e=>e.status===400);
});
test('Optional gap spacing is backward compatible, compact layout can use exact gaps, and invalid values fail',()=>{
 const d=R.convert(blankDocument()),input={pageHeight:297,top:33.5,bottom:25.4,headerEnabled:true,footerEnabled:true,headerWanted:29,footerWanted:10};
 assert.equal(R.fitRegions(input).bodyBottom,25.4);
 const settings={headerGap:0,footerGap:1.5,regionSpacing:'compact'};
 const fit=R.fitRegions({...input,...settings});assert.equal(fit.bodyTop,31);assert.equal(fit.bodyBottom,13.5);
 assert.equal(fit.headerHeight,29);assert.equal(fit.footerHeight,10);assert.equal(fit.clipped,false);
 assert.deepEqual(validateDocument({...d,...settings}),{...d,...settings});
 assert.deepEqual(R.convert({...d,...settings}),{...d,...settings});
 const disabled=R.fitRegions({...input,...settings,footerEnabled:false});assert.equal(disabled.bodyBottom,25.4);
 const tall=R.fitRegions({...input,...settings,headerWanted:200,footerWanted:200});assert.equal(tall.clipped,true);assert.ok(Math.abs(297-tall.bodyTop-tall.bodyBottom-20)<1e-8);
 for(const bad of [{headerGap:-1},{footerGap:15.1},{headerGap:'2'},{footerGap:.01},{regionSpacing:'bad'}])assert.throws(()=>validateDocument({...d,...bad}),e=>e.status===400);
});

test('Footer defaults to the body-facing edge of the reserved margin without changing body capacity',()=>{
 const input={pageHeight:297,top:33.5,bottom:25.4,headerEnabled:true,footerEnabled:true,headerWanted:29,footerWanted:13.5,headerGap:0,footerGap:0};
 const fit=R.fitRegions(input),edge=R.fitRegions({...input,footerPlacement:'edge'});
 assert.equal(fit.bodyBottom,25.4);assert.equal(edge.bodyBottom,fit.bodyBottom);
 assert.equal(fit.footerHeight,23.4);assert.equal(edge.footerHeight,13.5);
 assert.equal(fit.bodyBottom-R.REGION_EDGE-fit.footerHeight,0);
 assert.equal(R.fitRegions({...input,footerWanted:19.3}).footerHeight,fit.footerHeight);
 assert.equal(R.fitRegions({...input,footerWanted:40}).bodyBottom,42);
 assert.equal(R.fitRegions({...input,footerEnabled:false}).footerHeight,0);
 const d=R.convert(blankDocument());assert.deepEqual(validateDocument({...d,footerPlacement:'edge'}),{...d,footerPlacement:'edge'});
 assert.throws(()=>validateDocument({...d,footerPlacement:'invalid'}),e=>e.status===400);
});

test('Header near-body positioning gives exact requested gap without changing body or fixed height',()=>{
 const d=R.convert(blankDocument()),input={pageHeight:297,top:33.5,bottom:25.4,headerEnabled:true,footerEnabled:true,headerWanted:29,footerWanted:13};
 const legacy=R.fitRegions(input);assert.equal(legacy.headerTop,2);
 for(const gap of [0,.1,2,5]){
  const near=R.fitRegions({...input,headerGap:gap,headerPlacement:'body'}),edge=R.fitRegions({...input,headerGap:gap,headerPlacement:'edge'});
  assert.equal(near.bodyTop,edge.bodyTop);assert.equal(near.bodyBottom,edge.bodyBottom);assert.equal(near.headerHeight,29);
  assert.ok(Math.abs(near.bodyTop-near.headerTop-near.headerHeight-gap)<1e-8);
  assert.equal(edge.headerTop,2);
 }
 const fixed=R.fitRegions({...input,headerGap:0});assert.equal(fixed.headerTop,4.5);assert.equal(fixed.bodyTop,33.5);
 const disabled=R.fitRegions({...input,headerGap:0,headerEnabled:false});assert.equal(disabled.headerHeight,0);assert.equal(disabled.bodyTop,33.5);
 assert.equal(R.headerPosition(d),'edge');assert.equal(R.headerPosition({...d,headerGap:0}),'body');
 assert.equal(R.headerPosition({...d,headerGap:0,headerPlacement:'edge'}),'edge');
 assert.deepEqual(validateDocument({...d,headerPlacement:'body'}),{...d,headerPlacement:'body'});
 assert.throws(()=>validateDocument({...d,headerPlacement:'bad'}),e=>e.status===400);
});
