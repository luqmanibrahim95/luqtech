'use strict';
(()=>{
const $=id=>document.getElementById(id),svg=$('fc-svg'),scroll=$('fc-scroll'),surface=$('fc-surface'),props=$('fc-props'),G=window.LuqFlowGeometry;
const NS='http://www.w3.org/2000/svg',types={terminator:['Start / End','#e1f2e9','#51836c'],process:['Process','#e8effb','#587aaf'],decision:['Decision','#fff2d2','#b38a39'],document:['Document','#edf1f8','#7186a4'],io:['Input / Output','#e8effb','#587aaf'],predefined:['Predefined process','#edf1f8','#7186a4'],database:['Database','#e5eff3','#507e8f'],connector:['Connector','#ffffff','#587aaf']};
const id=Number(new URLSearchParams(location.search).get('id'));let lastShapeClick=null,lastMiddleClick=null,padX=0,padY=0;let diagram={version:1,nodes:[],edges:[]},revision=0,name='Flowchart',editable=false,loaded=false,selected=null,tool='select',source=null,zoom=1,width=1600,height=1000,snap=true,preview=false,drag=null,clipboard=null,history=[],future=[],saved='',saving=false,timer=null,conflict=false;
const status=t=>$('fc-status').textContent=t,hint=t=>$('fc-hint').textContent=t,copy=v=>JSON.parse(JSON.stringify(v)),serialize=()=>JSON.stringify(diagram),dirty=()=>loaded&&serialize()!==saved;
const newId=()=>globalThis.crypto?.randomUUID?.()||'f'+Date.now().toString(36)+Math.random().toString(36).slice(2);
const clamp=(v,min,max)=>Math.min(max,Math.max(min,v)),grid=v=>snap?Math.round(v/20)*20:v,position=(v,size)=>clamp(snap?G.centerSnap(v,size):v,0,10000);
function node(tag,attrs={},text){const e=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));if(text!==undefined)e.textContent=text;return e;}
function shape(n){
 const {x,y,w,h}=n,a={fill:n.fill,stroke:n.stroke,'stroke-width':n.strokeWidth,'stroke-linejoin':'round'};
 switch(n.type){
 case 'terminator':return node('rect',{...a,x,y,width:w,height:h,rx:h/2});
 case 'decision':return node('path',{...a,d:`M ${x+w/2} ${y} L ${x+w} ${y+h/2} L ${x+w/2} ${y+h} L ${x} ${y+h/2} Z`});
 case 'document':return node('path',{...a,d:`M ${x} ${y} H ${x+w} V ${y+h*.83} Q ${x+w*.75} ${y+h*.65} ${x+w*.5} ${y+h*.83} T ${x} ${y+h*.83} Z`});
 case 'io':return node('path',{...a,d:`M ${x+w*.15} ${y} H ${x+w} L ${x+w*.85} ${y+h} H ${x} Z`});
 case 'predefined':{const g=node('g');g.append(node('rect',{...a,x,y,width:w,height:h}),node('path',{d:`M ${x+w*.12} ${y} V ${y+h} M ${x+w*.88} ${y} V ${y+h}`,fill:'none',stroke:n.stroke,'stroke-width':n.strokeWidth}));return g;}
 case 'database':{const r=h*.16,g=node('g');g.append(node('path',{...a,d:`M ${x} ${y+r} V ${y+h-r} A ${w/2} ${r} 0 0 0 ${x+w} ${y+h-r} V ${y+r} Z`}),node('ellipse',{...a,cx:x+w/2,cy:y+r,rx:w/2,ry:r}));return g;}
 case 'connector':return node('ellipse',{...a,cx:x+w/2,cy:y+h/2,rx:w/2,ry:h/2});
 default:return node('rect',{...a,x,y,width:w,height:h,rx:3});
 }
}
const measure=document.createElement('canvas').getContext('2d');
function textLayout(n){return G.textLayout(n,(text,size)=>{measure.font=size+'px Arial';return measure.measureText(text).width;});}
function drawNode(n,interactive){
 const g=node('g',interactive?{class:'fc-node','data-node':n.id}:{});g.append(shape(n));
 const layout=textLayout(n),{box,size,lines:ls,lineHeight}=layout,anchor=n.align==='left'?'start':n.align==='right'?'end':'middle',x=anchor==='start'?0:anchor==='end'?box.w:box.w/2;
 // A nested SVG clips any exotic glyph overhang to the shape's safe text area,
 // in the editor and every export, without changing the stored text/font size.
 const textArea=node('svg',{x:box.x,y:box.y,width:box.w,height:box.h,viewBox:`0 0 ${box.w} ${box.h}`,overflow:'hidden','pointer-events':'none'});
 const t=node('text',{x,y:box.h/2-(ls.length-1)*lineHeight/2,'font-family':'Arial, sans-serif','font-size':size,fill:n.textColor,'text-anchor':anchor,'dominant-baseline':'central','pointer-events':'none'});
 ls.forEach((l,i)=>t.append(node('tspan',{x,dy:i?lineHeight:0},l)));textArea.append(t);g.append(textArea);
 if(layout.truncated||layout.size<n.fontSize)g.append(node('title',{},n.text));
 if(interactive&&editable&&!preview&&(selected?.kind==='node'&&selected.id===n.id||tool==='connect')){
  if(selected?.id===n.id)g.append(node('rect',{x:n.x-4,y:n.y-4,width:n.w+8,height:n.h+8,fill:'none',stroke:'#3979cb','stroke-dasharray':'5 3','pointer-events':'none'}));
  for(const side of Object.keys(G.dirs)){const [cx,cy]=G.port(n,side);g.append(node('circle',{cx,cy,r:6,fill:source?.id===n.id&&source.side===side?'#ffbf39':'#fff',stroke:'#3476c9','stroke-width':2,class:'fc-port','data-port':side}));}
  if(selected?.id===n.id&&tool!=='connect')g.append(node('rect',{x:n.x+n.w-5,y:n.y+n.h-5,width:10,height:10,fill:'#3476c9',stroke:'#fff',class:'fc-resize','data-resize':'1'}));
 }
 return g;
}
function paint(target,interactive){
 target.replaceChildren();const map=new Map(diagram.nodes.map(n=>[n.id,n]));
 for(const e of diagram.edges){
  if(!map.has(e.from)||!map.has(e.to))continue;const r=G.route(map.get(e.from),map.get(e.to),e),g=node('g',interactive?{'data-edge':e.id,class:'fc-edge'}:{}),color=interactive&&selected?.id===e.id?'#3276cb':e.stroke;
  if(interactive)g.append(node('path',{d:r.path,stroke:'transparent','stroke-width':16,fill:'none'}));
  g.append(node('path',{d:r.path,stroke:color,'stroke-width':e.strokeWidth,fill:'none','stroke-linejoin':'round','stroke-linecap':'round'}));
  const end=r.points.at(-1),prev=r.points.at(-2)||end,dx=Math.sign(end[0]-prev[0]),dy=Math.sign(end[1]-prev[1]),len=Math.min(9+e.strokeWidth,Math.abs(end[0]-prev[0])+Math.abs(end[1]-prev[1])),half=Math.min(4+e.strokeWidth/2,len*.6);
  if(len>0)g.append(node('path',{d:`M ${end[0]} ${end[1]} L ${end[0]-dx*len-dy*half} ${end[1]-dy*len+dx*half} L ${end[0]-dx*len+dy*half} ${end[1]-dy*len-dx*half} Z`,fill:color}));
  if(e.label){measure.font='12px Arial';const w=measure.measureText(e.label).width+10;g.append(node('rect',{x:r.label[0]-w/2,y:r.label[1]-10,width:w,height:20,rx:3,fill:'#ffffff'}),node('text',{x:r.label[0],y:r.label[1],'text-anchor':'middle','dominant-baseline':'central','font-size':12,'font-family':'Arial, sans-serif',fill:'#34465c'},e.label));}target.append(g);
 }
 for(const n of diagram.nodes)target.append(drawNode(n,interactive));
}
function layoutCanvas(){
 width=Math.max(1600,...diagram.nodes.map(n=>n.x+n.w+100));height=Math.max(1000,...diagram.nodes.map(n=>n.y+n.h+100));
 padX=Math.ceil(scroll.clientWidth/2);padY=Math.ceil(scroll.clientHeight/2);surface.style.padding=`${padY}px ${padX}px`;
 svg.setAttribute('viewBox',`0 0 ${width} ${height}`);svg.setAttribute('width',width*zoom);svg.setAttribute('height',height*zoom);surface.style.backgroundSize=(20*zoom)+'px '+(20*zoom)+'px';
 $('fc-zoom').textContent=Math.round(zoom*100)+'%';
}
function render(){layoutCanvas();paint(svg,true);buttons();refreshFitNote();}
function selection(){return selected&&(selected.kind==='node'?diagram.nodes:diagram.edges).find(v=>v.id===selected.id);}
function buttons(){
 document.querySelectorAll('[data-edit]').forEach(b=>b.disabled=!loaded||!editable||preview);
 for(const [act,disabled] of [['undo',!history.length],['redo',!future.length],['copy',selected?.kind!=='node'],['paste',!clipboard],['delete',!selection()],['save',saving||conflict||!dirty()]]){const b=document.querySelector('[data-act="'+act+'"]');b.disabled=b.disabled||disabled;}
 document.querySelectorAll('[data-act="svg"],[data-act="png"],[data-act="print"],[data-act="preview"]').forEach(b=>b.disabled=!loaded);
 document.querySelector('[data-act="select"]').setAttribute('aria-pressed',String(tool==='select'&&!preview));
 document.querySelector('[data-act="connect"]').setAttribute('aria-pressed',String(tool==='connect'));
 document.querySelector('[data-act="pan"]').setAttribute('aria-pressed',String(tool==='pan'));
 document.body.classList.toggle('fc-pan',tool==='pan');document.body.classList.toggle('fc-preview',preview);
}
function select(kind,id){selected=kind?{kind,id}:null;render();properties();}
function refreshFitNote(){
 const info=props.querySelector('.fc-fit-note'),item=selection();
 if(!info||selected?.kind!=='node'||!item)return;
 const layout=textLayout(item);
 info.hidden=!(layout.truncated||layout.size<item.fontSize);
 info.textContent=layout.truncated?'Text exceeds the available area. Enlarge the shape or shorten the text; full text is retained.':'Text automatically fitted to '+layout.size+' px. Requested font size is retained.';
}
function properties(){
 props.replaceChildren();const item=selection();if(!item){props.textContent='Select a shape or connector.';return;}
 const title=document.createElement('strong');title.textContent=selected.kind==='node'?types[item.type][0]:'Connector';props.append(title);
 function field(label,key,kind,opts={}){
  const l=document.createElement('label');l.textContent=label;const el=document.createElement(kind==='textarea'?'textarea':kind==='select'?'select':'input');
  if(kind==='select')for(const value of opts.values){const op=document.createElement('option');op.value=value;op.textContent=value;el.append(op);}
  else if(kind!=='textarea')el.type=kind;
  for(const [k,v] of Object.entries(opts))if(k!=='values')el[k]=v;
  el.value=item[key];el.disabled=!editable||preview;l.append(el);props.append(l);
  const update=()=>{if(!editable||preview||selection()!==item)return;const before=serialize();let value=el.value;if(kind==='number'){if(!Number.isFinite(el.valueAsNumber)){el.value=item[key];return;}value=clamp(el.valueAsNumber,Number(el.min),Number(el.max));el.value=value;}item[key]=value;commit(before);};
  // Text edits are committed while typing so Save works before focus leaves the field.
  // Keep the property controls mounted; replacing them on blur swallowed the next click.
  el.addEventListener(kind==='textarea'||kind==='text'?'input':'change',update);
 }
 if(selected.kind==='node'){
  field('Text','text','textarea',{maxLength:500});field('Font size','fontSize','number',{min:8,max:48});field('Alignment','align','select',{values:['left','center','right']});field('Fill','fill','color');field('Text color','textColor','color');field('Width','w','number',{min:40,max:1500});field('Height','h','number',{min:30,max:1500});
  const info=document.createElement('p');info.className='fc-fit-note';props.append(info);refreshFitNote();
  if(diagram.nodes.length>1){
   const group=document.createElement('div');group.className='fc-align-group';const label=document.createElement('label');label.textContent='Align shape to';const target=document.createElement('select');target.setAttribute('aria-label','Align shape to');
   for(const n of diagram.nodes.filter(n=>n.id!==item.id)){const option=document.createElement('option');option.value=n.id;option.textContent=(n.text.replace(/\s+/g,' ').trim()||types[n.type][0]).slice(0,80);target.append(option);}
   const incoming=diagram.edges.find(e=>e.to===item.id),outgoing=diagram.edges.find(e=>e.from===item.id);if(incoming||outgoing)target.value=incoming?.from||outgoing.to;
   target.disabled=!editable||preview;label.append(target);group.append(label);
   for(const [axis,text] of [['x','Align vertical centers'],['y','Align horizontal centers']]){const b=document.createElement('button');b.type='button';b.textContent=text;b.dataset.align=axis;b.disabled=!editable||preview;b.addEventListener('click',()=>{if(!editable||preview||selection()!==item)return;const other=diagram.nodes.find(n=>n.id===target.value);if(!other)return;const next=G.alignPosition(item,other,axis);if(next===null){hint('Cannot align exactly beyond the canvas boundary.');return;}const before=serialize();item[axis]=next;commit(before);properties();hint('Shape centers aligned. Connected arrows updated.');});group.append(b);}props.append(group);
  }
 }else{field('Label (Yes / No, Pass / Fail)','label','text',{maxLength:120});field('Start port','fromSide','select',{values:Object.keys(G.dirs)});field('End port','toSide','select',{values:Object.keys(G.dirs)});}
 field('Border / line color','stroke','color');field('Line width','strokeWidth','number',{min:1,max:6});
}
function schedule(){clearTimeout(timer);if(!editable||conflict)return;if(dirty()){status('Unsaved changes');timer=setTimeout(save,900);}else status('All changes saved');buttons();}
function commit(before){if(before===serialize())return;const bytes=new TextEncoder().encode(serialize()).length;if(bytes>85000){diagram=JSON.parse(before);selected=null;status('Diagram limit reached (85 KB).');render();properties();return;}history.push(before);if(history.length>80)history.shift();future=[];render();schedule();}
function shapeSize(type){return {w:type==='connector'?80:type==='decision'?180:160,h:type==='decision'?110:type==='connector'?60:64};}
function add(type,x,y){if(!editable||preview||!types[type])return;if(diagram.nodes.length>=300){status('Maximum 300 shapes.');return;}const before=serialize(),{w,h}=shapeSize(type);
 const n={id:newId(),type,x:position(x,w),y:position(y,h),w,h,text:type==='terminator'?'START':types[type][0],fill:types[type][1],stroke:types[type][2],textColor:'#26364d',fontSize:14,strokeWidth:2,align:'center'};
 diagram.nodes.push(n);selected={kind:'node',id:n.id};commit(before);properties();
}
for(const [type,[label,fill,stroke]] of Object.entries(types)){
 const b=document.createElement('button');b.className='fc-shape';b.dataset.edit='';b.draggable=true;b.type='button';const mini=node('svg',{viewBox:'0 0 100 66','aria-hidden':'true'});mini.append(shape({type,x:6,y:6,w:88,h:54,fill,stroke,strokeWidth:2}));b.append(mini,document.createTextNode(label));b.onclick=()=>{const {w,h}=shapeSize(type);let x=Math.max(0,(scroll.scrollLeft+scroll.clientWidth/2-padX)/zoom-w/2),y=Math.max(0,(scroll.scrollTop+scroll.clientHeight/2-padY)/zoom-h/2);for(let i=0;i<50&&diagram.nodes.some(n=>x<n.x+n.w+20&&x+w+20>n.x&&y<n.y+n.h+20&&y+h+20>n.y);i++)y+=h+40;add(type,x,y);if(padY+y*zoom>scroll.scrollTop+scroll.clientHeight-80)scroll.scrollTop=Math.max(0,padY+y*zoom-scroll.clientHeight/2);};b.ondragstart=e=>{if(!editable||preview){e.preventDefault();return;}e.dataTransfer.setData('application/x-luqtech-flowshape',type);e.dataTransfer.effectAllowed='copy';};$('fc-shapes').append(b);
}
function point(e){const r=svg.getBoundingClientRect();return {x:(e.clientX-r.left)/zoom,y:(e.clientY-r.top)/zoom};}
surface.addEventListener('dragover',e=>{if(editable&&!preview&&Array.from(e.dataTransfer.types).includes('application/x-luqtech-flowshape'))e.preventDefault();});
surface.addEventListener('drop',e=>{if(!editable||preview)return;const type=e.dataTransfer.getData('application/x-luqtech-flowshape');if(!types[type])return;e.preventDefault();const p=point(e),{w,h}=shapeSize(type);add(type,p.x-w/2,p.y-h/2);});
function connect(id,side){
 if(!source){source={id,side};tool='connect';hint('Choose the destination port.');render();return;}
 if(source.id===id){source={id,side};render();return;}
 if(diagram.edges.length>=600){status('Maximum 600 connectors.');return;}
 const before=serialize(),edge={id:newId(),from:source.id,to:id,fromSide:source.side,toSide:side,label:'',stroke:'#526980',strokeWidth:2};diagram.edges.push(edge);source=null;tool='select';selected={kind:'edge',id:edge.id};hint('Connector created. Edit its label in Properties.');commit(before);properties();
}
surface.addEventListener('pointerdown',e=>{
 if(!loaded||drag)return;if(e.button!==1)lastMiddleClick=null;const n=e.target.closest('[data-node]'),edge=e.target.closest('[data-edge]'),port=e.target.dataset.port;
 if((tool==='pan'&&e.button===0)||e.button===1){e.preventDefault();drag={kind:'pan',middle:e.button===1,pointerId:e.pointerId,clientX:e.clientX,clientY:e.clientY,left:scroll.scrollLeft,top:scroll.scrollTop,moved:false};surface.classList.add('fc-grabbing');surface.setPointerCapture(e.pointerId);return;}
 if(e.button!==0||preview)return;
 if(n&&editable&&(port||tool==='connect')){e.preventDefault();connect(n.dataset.node,port||(source?'top':'bottom'));return;}
 if(n){const item=diagram.nodes.find(v=>v.id===n.dataset.node);if(!item)return;const resize=Boolean(e.target.dataset.resize);const double=!resize&&lastShapeClick?.id===item.id&&Date.now()-lastShapeClick.time<350;lastShapeClick={id:item.id,time:Date.now()};select('node',item.id);if(double&&editable){lastShapeClick=null;props.querySelector('textarea')?.focus();return;}if(editable){e.preventDefault();drag={kind:resize?'resize':'move',item,before:serialize(),p:point(e),x:item.x,y:item.y,w:item.w,h:item.h};drag.pointerId=e.pointerId;surface.setPointerCapture(e.pointerId);}return;}
 if(edge){select('edge',edge.dataset.edge);return;}select(null);
});
surface.addEventListener('pointermove',e=>{if(!drag||drag.pointerId!==e.pointerId)return;if(drag.kind==='pan'){const dx=e.clientX-drag.clientX,dy=e.clientY-drag.clientY;if(Math.abs(dx)+Math.abs(dy)>5){drag.moved=true;lastMiddleClick=null;}scroll.scrollLeft=drag.left-dx;scroll.scrollTop=drag.top-dy;return;}const p=point(e),dx=p.x-drag.p.x,dy=p.y-drag.p.y;if(Math.abs(dx)+Math.abs(dy)<0.5)return;if(drag.kind==='move'){drag.item.x=position(drag.x+dx,drag.item.w);drag.item.y=position(drag.y+dy,drag.item.h);}else{drag.item.w=clamp(grid(drag.w+dx),40,1500);drag.item.h=clamp(grid(drag.h+dy),30,1500);}render();});
function endDrag(e){
 if(!drag||drag.pointerId!==e.pointerId)return;const old=drag;drag=null;surface.classList.remove('fc-grabbing');
 if(old.kind==='pan'&&old.middle){
  if(e.type==='pointerup'&&!old.moved){
   const now=Date.now(),last=lastMiddleClick;
   if(last&&now-last.time<=400&&Math.hypot(e.clientX-last.x,e.clientY-last.y)<=12){lastMiddleClick=null;fit();hint('Diagram fitted to canvas.');}
   else lastMiddleClick={time:now,x:e.clientX,y:e.clientY};
  }else lastMiddleClick=null;
 }
 if(old.before){commit(old.before);properties();if(dirty()&&!saving)schedule();}
}
surface.addEventListener('pointerup',endDrag);surface.addEventListener('pointercancel',endDrag);surface.addEventListener('lostpointercapture',endDrag);
// Cancel native browser autoscroll / auxiliary click only within the drawing canvas.
surface.addEventListener('mousedown',e=>{if(e.button===1)e.preventDefault();});
surface.addEventListener('auxclick',e=>{if(e.button===1)e.preventDefault();});
svg.addEventListener('dblclick',e=>{if(editable&&e.target.closest('[data-node]'))props.querySelector('textarea')?.focus();});
function zoomTo(v,ax=scroll.clientWidth/2,ay=scroll.clientHeight/2){
 if(!loaded||drag)return;const next=clamp(v,.2,2.5);if(next===zoom)return;
 const cx=(scroll.scrollLeft+ax-padX)/zoom,cy=(scroll.scrollTop+ay-padY)/zoom;
 zoom=next;layoutCanvas();scroll.scrollLeft=padX+cx*zoom-ax;scroll.scrollTop=padY+cy*zoom-ay;
}
scroll.addEventListener('wheel',e=>{
 // Ordinary wheel keeps native scrolling. Ctrl+wheel (or Cmd+wheel) zooms
 // only the SVG, anchored at the pointer; external browser zoom is untouched.
 if(!e.ctrlKey&&!e.metaKey)return;e.preventDefault();if(!loaded||drag||!e.deltaY)return;
 const r=scroll.getBoundingClientRect(),delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?scroll.clientHeight:1);
 zoomTo(zoom*Math.exp(-clamp(delta,-240,240)*.0018),e.clientX-r.left,e.clientY-r.top);
},{passive:false});
function fit(){if(!loaded||drag)return;const b=G.bounds(diagram);zoom=clamp(Math.min((scroll.clientWidth-28)/b.w,(scroll.clientHeight-28)/b.h),.2,2.5);layoutCanvas();scroll.scrollLeft=padX+(b.x+b.w/2)*zoom-scroll.clientWidth/2;scroll.scrollTop=padY+(b.y+b.h/2)*zoom-scroll.clientHeight/2;}
function exported(){
 const b=G.bounds(diagram),out=node('svg',{xmlns:NS,viewBox:`${b.x} ${b.y} ${b.w} ${b.h}`,width:Math.ceil(b.w),height:Math.ceil(b.h)});paint(out,false);out.insertBefore(node('rect',{x:b.x,y:b.y,width:b.w,height:b.h,fill:'#fff'}),out.firstChild);return out;
}
function filename(ext){return (name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,100)||'flowchart')+'.'+ext;}
function download(blob,ext){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename(ext);a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);}
function svgBlob(out=exported()){return new Blob([new XMLSerializer().serializeToString(out)],{type:'image/svg+xml;charset=utf-8'});}
async function png(){const out=exported(),url=URL.createObjectURL(svgBlob(out));try{const img=new Image();img.src=url;await img.decode();const scale=Math.min(2,4096/img.width,4096/img.height),c=document.createElement('canvas');c.width=Math.max(1,Math.ceil(img.width*scale));c.height=Math.max(1,Math.ceil(img.height*scale));c.getContext('2d').drawImage(img,0,0,c.width,c.height);const blob=await new Promise(r=>c.toBlob(r,'image/png'));if(!blob)throw Error('PNG export failed.');download(blob,'png');}catch(e){status(e.message);}finally{URL.revokeObjectURL(url);}}
const printDialog=$('fc-print-dialog');$('fc-print-style').onchange=()=>{$('fc-print-meta').hidden=$('fc-print-style').value!=='controlled';};
printDialog.addEventListener('close',()=>{if(printDialog.returnValue!=='print')return;const area=$('fc-print');area.replaceChildren();if($('fc-print-style').value==='controlled'){const head=document.createElement('div');head.className='fc-print-header';const company=document.createElement('strong');company.textContent=$('fc-company').value;const title=document.createElement('h1');title.textContent=name;const detail=document.createElement('div');detail.textContent='Document No: '+$('fc-docno').value+'   |   Revision: '+$('fc-rev').value;head.append(company,title,detail);area.append(head);}area.append(exported());if($('fc-print-style').value==='controlled'){const table=document.createElement('table');table.className='fc-print-footer';const row=table.insertRow();for(const [label,key] of [['Prepared by','fc-prepared'],['Reviewed by','fc-reviewed'],['Approved by','fc-approved']])row.insertCell().textContent=label+': '+$(key).value;area.append(table);}window.print();});
async function save(){
 clearTimeout(timer);if(!editable||saving||conflict||!dirty()||(drag&&drag.kind!=='pan'))return;saving=true;const snapshot=serialize();status('Saving…');buttons();
 try{const response=await fetch('/api/flowcharts/'+id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision,diagram:JSON.parse(snapshot)})});const data=await response.json();if(!response.ok){if(response.status===409){conflict=true;throw Error(data.message||'Version conflict. Export before reload.');}if([401,402,403,404].includes(response.status)){editable=false;throw Error('Editing access lost. Export your unsaved work before leaving.');}throw Error(data.message||'Save failed. Retry.');}revision=data.revision;saved=snapshot;status(dirty()?'Unsaved changes':'All changes saved');}
 catch(e){status(e.message);if(!editable){$('fc-access').textContent='View only · Editing access lost';properties();}}
 finally{saving=false;buttons();if(!conflict&&editable&&dirty()&&saved===snapshot)schedule();}
}
function act(a){
 if(!loaded)return;
 if(['undo','redo','copy','paste','delete','connect','save'].includes(a)&&(!editable||preview))return;
 if(a==='undo'&&history.length){future.push(serialize());diagram=JSON.parse(history.pop());selected=null;render();properties();schedule();}
 if(a==='redo'&&future.length){history.push(serialize());diagram=JSON.parse(future.pop());selected=null;render();properties();schedule();}
 if(a==='copy'&&selected?.kind==='node'){clipboard=copy(selection());buttons();hint('Shape copied.');}
 if(a==='paste'&&clipboard&&diagram.nodes.length<300){const before=serialize(),n={...clipboard,id:newId(),x:clamp(clipboard.x+20,0,10000),y:clamp(clipboard.y+20,0,10000)};diagram.nodes.push(n);clipboard=copy(n);selected={kind:'node',id:n.id};commit(before);properties();}
 if(a==='delete'&&selection()){const before=serialize(),item=selection();if(selected.kind==='node'){diagram.nodes=diagram.nodes.filter(n=>n.id!==item.id);diagram.edges=diagram.edges.filter(e=>e.from!==item.id&&e.to!==item.id);}else diagram.edges=diagram.edges.filter(e=>e.id!==item.id);selected=null;commit(before);properties();}
 if(a==='select'){preview=false;tool='select';source=null;document.querySelector('[data-act="preview"]').textContent='Preview';hint('Select or double-click a shape to edit its properties.');render();properties();}
 if(a==='connect'){tool=tool==='connect'?'select':'connect';source=null;hint(tool==='connect'?'Choose a source port, then a destination port.':'Select a shape.');render();}
 if(a==='pan'){tool=tool==='pan'?'select':'pan';source=null;hint(tool==='pan'?'Drag canvas to pan.':'Select a shape.');render();}
 if(a==='plus')zoomTo(zoom+.15);if(a==='minus')zoomTo(zoom-.15);if(a==='fit')fit();
 if(a==='preview'){preview=!preview;tool='select';source=null;document.querySelector('[data-act="preview"]').textContent=preview?(editable?'Back to editing':'Exit preview'):'Preview';render();properties();fit();}
 if(a==='svg')download(svgBlob(),'svg');if(a==='png')png();if(a==='print'){printDialog.returnValue='';printDialog.showModal();}if(a==='save')save();
}
document.querySelectorAll('[data-act]').forEach(b=>b.addEventListener('click',()=>act(b.dataset.act)));
$('fc-snap').onchange=e=>{snap=e.target.checked;};
document.addEventListener('keydown',e=>{if(e.target.closest('input,textarea,select,dialog'))return;const key=e.key.toLowerCase();if(key==='escape'){source=null;tool='select';select(null);return;}if(key==='delete'){e.preventDefault();act('delete');}if(e.ctrlKey||e.metaKey){const a={z:e.shiftKey?'redo':'undo',y:'redo',c:'copy',v:'paste',s:'save'}[key];if(a){e.preventDefault();act(a);}}});
window.addEventListener('beforeunload',e=>{if(dirty()||saving){e.preventDefault();e.returnValue='';}});
(async()=>{buttons();if(!Number.isSafeInteger(id)||id<=0){status('Invalid flowchart ID. Return to Workspace.');return;}try{const sessionResponse=await fetch('/api/check-user',{cache:'no-store'});if(!sessionResponse.ok)throw Error('Please sign in again.');const account=await sessionResponse.json();if(!account.user?.id||!account.session)throw Error('Session unavailable.');window.luqSessionMonitor.start(account.session);const response=await fetch('/api/flowcharts/'+id,{cache:'no-store'});const data=await response.json();if(!response.ok)throw Error(data.message||'Unable to open flowchart.');// Only use the authorized numeric folder ID from the GET response.
const parentId=data.parent_folder_id,back=document.querySelector('.fc-back');
if(Number.isSafeInteger(parentId)&&parentId>0){back.href='/dashboard.html?page=workspace&folder='+parentId;back.title='Return to containing folder';}
else{back.href='/dashboard.html';back.title='Return to Workspace dashboard';}
diagram=data.diagram;revision=data.revision;name=data.name;editable=data.can_edit===true;loaded=true;saved=serialize();$('fc-name').textContent=name;$('fc-access').textContent=editable?'Editing · Select a shape to change its properties · Auto-save enabled':'View only · Manage permission or active access is required to edit';document.title=name+' | Luqtech Flowchart Designer';$('fc-app').setAttribute('aria-busy','false');status(editable?'All changes saved':'Read only');render();properties();fit();}catch(e){status(e.message);$('fc-name').textContent='Unable to open flowchart';}})();
})();
