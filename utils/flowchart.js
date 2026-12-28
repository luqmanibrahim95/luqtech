'use strict';
const access=require('../routes/workspace_access');
const MARKER='/flowchart.html';
const isFlowchart=m=>m?.menu_type==='module'&&m.target_url===MARKER;
const TYPES=['terminator','process','decision','document','io','predefined','database','connector'];
const SIDES=['top','right','bottom','left'];
const idOk=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(v);
const color=v=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v);
const number=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const string=(v,max)=>typeof v==='string'&&v.length<=max;
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
function invalid(message='Invalid flowchart data.'){throw Object.assign(new Error(message),{status:400});}
function validateDiagram(d){
  if(!object(d)||d.version!==1||!Array.isArray(d.nodes)||!Array.isArray(d.edges)||d.nodes.length>300||d.edges.length>600)invalid();
  const ids=new Set(),edgeIds=new Set();
  const nodes=d.nodes.map(n=>{
    if(!object(n)||!idOk(n.id)||ids.has(n.id)||!TYPES.includes(n.type)||!number(n.x,0,10000)||!number(n.y,0,10000)||!number(n.w,40,1500)||!number(n.h,30,1500)||!string(n.text,500)||!color(n.fill)||!color(n.stroke)||!color(n.textColor)||!number(n.fontSize,8,48)||!number(n.strokeWidth,1,6)||!['left','center','right'].includes(n.align))invalid('Invalid shape.');
    ids.add(n.id);
    return {id:n.id,type:n.type,x:n.x,y:n.y,w:n.w,h:n.h,text:n.text,fill:n.fill,stroke:n.stroke,textColor:n.textColor,fontSize:n.fontSize,strokeWidth:n.strokeWidth,align:n.align};
  });
  const edges=d.edges.map(e=>{
    if(!object(e)||!idOk(e.id)||edgeIds.has(e.id)||ids.has(e.id)||!ids.has(e.from)||!ids.has(e.to)||e.from===e.to||!SIDES.includes(e.fromSide)||!SIDES.includes(e.toSide)||!string(e.label,120)||!color(e.stroke)||!number(e.strokeWidth,1,6))invalid('Invalid connector.');
    edgeIds.add(e.id);return {id:e.id,from:e.from,to:e.to,fromSide:e.fromSide,toSide:e.toSide,label:e.label,stroke:e.stroke,strokeWidth:e.strokeWidth};
  });
  const clean={version:1,nodes,edges};
  if(Buffer.byteLength(JSON.stringify(clean))>85000)invalid('Diagram exceeds the 85 KB limit.');
  return clean;
}
function readStoredDiagram(value){
  if(Buffer.isBuffer(value))value=value.toString('utf8');
  if(typeof value==='string')value=JSON.parse(value);
  return validateDiagram(value);
}
function permission(actor,menu,map){
  if(!isFlowchart(menu)||!access.treeVisible(actor,menu,map))return 'none';
  return access.treeContentManage(actor,menu,map)?'manage':'view';
}
module.exports={MARKER,isFlowchart,validateDiagram,readStoredDiagram,permission};
