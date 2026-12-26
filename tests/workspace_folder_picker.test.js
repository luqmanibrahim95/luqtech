'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {buildIndex,PAGE_SIZE}=require('../public/js/workspace_folder_picker');

const company={menu_scope:'company',menu_type:'folder',can_manage:true,can_manage_content:true};
const folder=(id,menu_name,parent_id=null,patch={})=>({...company,id,menu_name,parent_id,...patch});

test('folder picker finds duplicate names by full path, groups siblings, and limits eligible locations',()=>{
  const menus=[
    folder(1,'Drawing'),folder(2,'Feeder Pillar',1),
    folder(3,'Technical Specifications'),folder(4,'TNB',3),folder(5,'Feeder Pillar',4),
    folder(6,'Product Brochures'),folder(7,'Feeder Pillar',6),
    folder(8,'SGP'),folder(9,'Obsolete SGP',8),
    folder(10,'Personal',null,{menu_scope:'personal'}),
    folder(11,'Restricted',null,{can_manage:false,can_manage_content:false}),
    folder(12,'Permitted child',11),folder(13,'Non-folder',null,{menu_type:'link'}),
    folder(14,'Orphan',999),folder(15,'Circular A',16),folder(16,'Circular B',15),
    folder(17,'Link child',13)
  ];
  const index=buildIndex(menus,{scope:'company',excludeId:8});
  assert.deepEqual(index.search('FEEDER PILLAR').map(m=>m.path),[
    'Drawing / Feeder Pillar','Product Brochures / Feeder Pillar','Technical Specifications / TNB / Feeder Pillar'
  ]);
  assert.deepEqual(index.search('tnb pillar').map(m=>m.id),['5']);
  assert.deepEqual(index.search('Drawing / Feeder').map(m=>m.id),['2']);
  assert.deepEqual(index.children.get('3').map(m=>m.id),['4']);
  assert.deepEqual(index.children.get('4').map(m=>m.id),['5']);
  assert.equal(index.rootAllowed,true);
  for(const id of ['8','9','10','11','13','14','15','16','17'])assert.equal(index.eligible.has(id),false,id);
  assert.equal(index.browse.has('11'),true); // browse-only ancestor
  assert.equal(index.children.get('11')[0].id,'12');
  for(const id of ['8','9','10','13','14','15','16','17'])assert.equal(index.browse.has(id),false,id);
  assert.equal(index.search('Restricted').length,1);
  const personal=buildIndex(menus,{scope:'personal'});
  assert.deepEqual([...personal.eligible.keys()],['10']);
});

test('delegated folder creation excludes root and configuration-only folders',()=>{
  const index=buildIndex([
    folder(1,'Parent',null,{can_manage:false,can_manage_content:false}),
    folder(2,'Allowed child',1,{can_manage:false,can_manage_content:true}),
    folder(3,'Disallowed',null,{can_manage:true,can_manage_content:false})
  ],{scope:'company',delegated:true});
  assert.equal(index.rootAllowed,false);
  assert.deepEqual([...index.eligible.keys()],['2']);
  assert.deepEqual([...index.browse.keys()],['1','2']);
});

test('large folder index is complete, numeric-sorted, and exposes bounded page size',()=>{
  const menus=[folder(1,'Root')];
  for(let i=1;i<=12000;i++)menus.push(folder(i+1,`Folder ${i}`,1));
  const index=buildIndex(menus,{scope:'company'});
  assert.equal(index.eligible.size,12001);
  assert.equal(index.children.get('1').length,12000);
  assert.deepEqual(index.children.get('1').slice(0,3).map(m=>m.name),['Folder 1','Folder 2','Folder 3']);
  assert.equal(index.search('folder 12000')[0].path,'Root / Folder 12000');
  assert.equal(index.search('folder').length,12000);
  assert.equal(PAGE_SIZE,60);
});
