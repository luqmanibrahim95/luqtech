/* Original Luqtech native SVG geometry; no external diagram library. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.LuqFlowGeometry=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const dirs={top:[0,-1],right:[1,0],bottom:[0,1],left:[-1,0]};
function port(n,s){
 const [dx,dy]=dirs[s];
 // The document outline meets its bottom centre at 83% of the box height.
 return [n.x+n.w/2+dx*n.w/2,n.type==='document'&&s==='bottom'?n.y+n.h*.83:n.y+n.h/2+dy*n.h/2];
}
function textBox(n){
 // Conservative rectangles wholly inside each outline (including the document wave).
 const boxes={decision:[.26,.26,.48,.48],document:[.08,.09,.84,.57],database:[.08,.34,.84,.47],io:[.18,.12,.64,.76],predefined:[.15,.12,.70,.76],connector:[.18,.18,.64,.64],terminator:[.18,.18,.64,.64],process:[.08,.12,.84,.76]};
 const [x,y,w,h]=boxes[n.type]||boxes.process;
 const stroke=(n.strokeWidth||0)/2;
 return {x:n.x+n.w*x+stroke,y:n.y+n.h*y+stroke,w:Math.max(1,n.w*w-2*stroke),h:Math.max(1,n.h*h-2*stroke)};
}
function textLayout(n,measure){
 const box=textBox(n),limit=box.w,initial=Math.max(8,n.fontSize);
 function wrap(size){
  const result=[];const fits=t=>measure(t,size)<=limit;
  for(const paragraph of n.text.split('\n')){
   let line='';
   for(const word of paragraph.split(/\s+/)){
    if(!word)continue;
    if(line&&!fits(line+' '+word)){result.push(line);line='';}
    if(fits(word)){line+=(line?' ':'')+word;continue;}
    for(const ch of word){if(line&&!fits(line+ch)){result.push(line);line='';}line+=ch;}
   }result.push(line);
  }return result;
 }
 let size=initial,lines;
 for(;;){
  lines=wrap(size);
  if((lines.length*size*1.25<=box.h&&lines.every(t=>measure(t,size)<=limit))||size<=8)break;
  size=Math.max(8,size-0.5);
 }
 const max=Math.floor(box.h/(size*1.25));
 let truncated=lines.length>max||lines.some(t=>measure(t,size)>limit);
 if(max<1)lines=[];
 else if(truncated){
  lines=lines.slice(0,max);
  lines=lines.map((t,i)=>{if(measure(t,size)<=limit&&i!==lines.length-1)return t;let chars=Array.from(t);while(chars.length&&measure(chars.join('')+'…',size)>limit)chars.pop();return measure('…',size)<=limit?chars.join('')+'…':'';});
 }
 return {box,size,lines,lineHeight:size*1.25,truncated};
}
function alignPosition(n,target,axis){
 const v=axis==='x'?target.x+target.w/2-n.w/2:target.y+target.h/2-n.h/2;
 return v>=0&&v<=10000?v:null;
}
function centerSnap(v,size){return Math.round((v+size/2)/20)*20-size/2;}
function simplify(points){
 const result=[];
 for(const p of points){
  if(result.length&&p[0]===result.at(-1)[0]&&p[1]===result.at(-1)[1])continue;
  while(result.length>=2){const a=result.at(-2),b=result.at(-1);if((a[0]===b[0]&&b[0]===p[0]&&(b[1]-a[1])*(p[1]-b[1])>=0)||(a[1]===b[1]&&b[1]===p[1]&&(b[0]-a[0])*(p[0]-b[0])>=0))result.pop();else break;}
  result.push(p);
 }return result;
}
function route(a,b,e){
 const p=port(a,e.fromSide),q=port(b,e.toSide),d=dirs[e.fromSide],f=dirs[e.toSide],gap=24;
 const facing=d[0]===-f[0]&&d[1]===-f[1],forward=(q[0]-p[0])*d[0]+(q[1]-p[1])*d[1];
 if(facing&&forward>0&&((d[0]&&p[1]===q[1])||(d[1]&&p[0]===q[0])))return {points:[p,q],path:'M'+p.join(' ')+' L'+q.join(' '),label:[(p[0]+q[0])/2,(p[1]+q[1])/2]};
 // Never let opposing endpoint stubs cross in tight gaps.
 const stub=facing&&forward>0?Math.min(gap,forward/2):gap;
 const u=[p[0]+d[0]*stub,p[1]+d[1]*stub],v=[q[0]+f[0]*stub,q[1]+f[1]*stub];
 // Try several orthogonal paths and prefer a short path that does not cross
 // either endpoint shape. Other shapes are not obstacles in Phase 1.
 const xs=[(u[0]+v[0])/2,Math.min(a.x,b.x)-gap,Math.max(a.x+a.w,b.x+b.w)+gap,u[0],v[0]];
 const ys=[(u[1]+v[1])/2,Math.min(a.y,b.y)-gap,Math.max(a.y+a.h,b.y+b.h)+gap,u[1],v[1]];
 const candidates=[[[v[0],u[1]]],[[u[0],v[1]]],...xs.map(x=>[[x,u[1]],[x,v[1]]]),...ys.map(y=>[[u[0],y],[v[0],y]])];
 for(const x of xs)for(const y of ys){candidates.push([[x,u[1]],[x,y],[v[0],y]],[[u[0],y],[x,y],[x,v[1]]]);}
 const intersects=(s,t,n)=>s[0]===t[0]?s[0]>n.x&&s[0]<n.x+n.w&&Math.max(s[1],t[1])>n.y&&Math.min(s[1],t[1])<n.y+n.h:s[1]>n.y&&s[1]<n.y+n.h&&Math.max(s[0],t[0])>n.x&&Math.min(s[0],t[0])<n.x+n.w;
 const score=way=>{let cost=0;for(let i=1;i<way.length;i++){const s=way[i-1],t=way[i];cost+=Math.abs(s[0]-t[0])+Math.abs(s[1]-t[1])+6;if(i>1){const prev=way[i-2];if((s[0]-prev[0])*(t[0]-s[0])+(s[1]-prev[1])*(t[1]-s[1])<0)cost+=1000;}if(i>1&&i<way.length-1&&(intersects(s,t,a)||intersects(s,t,b)))cost+=1e6;}return cost;};
 const paths=candidates.map(mid=>[p,u,...mid,v,q].filter((pt,i,arr)=>!i||pt[0]!==arr[i-1][0]||pt[1]!==arr[i-1][1]));
 let points=paths[0],bestScore=score(points);for(const way of paths.slice(1)){const cost=score(way);if(cost<bestScore){points=way;bestScore=cost;}}
 points=simplify(points);
 let best=0,label=p;
 for(let i=1;i<points.length;i++){const x=points[i-1],y=points[i],len=Math.abs(x[0]-y[0])+Math.abs(x[1]-y[1]);if(len>best){best=len;label=[(x[0]+y[0])/2,(x[1]+y[1])/2];}}
 return {points,path:points.map((pt,i)=>(i?'L':'M')+pt.join(' ')).join(' '),label};
}
function bounds(d){
 if(!d.nodes.length)return {x:0,y:0,w:800,h:500};
 const xs=[],ys=[],map=new Map(d.nodes.map(n=>[n.id,n]));
 for(const n of d.nodes){xs.push(n.x,n.x+n.w);ys.push(n.y,n.y+n.h);}
 for(const e of d.edges){if(!map.has(e.from)||!map.has(e.to))continue;const r=route(map.get(e.from),map.get(e.to),e);for(const p of r.points){xs.push(p[0]);ys.push(p[1]);}if(e.label){xs.push(r.label[0]-e.label.length*7,r.label[0]+e.label.length*7);ys.push(r.label[1]-20,r.label[1]+20);}}
 const x=Math.min(...xs)-32,y=Math.min(...ys)-32;return {x,y,w:Math.max(...xs)+32-x,h:Math.max(...ys)+32-y};
}
return {dirs,port,route,bounds,textBox,textLayout,alignPosition,centerSnap};
});
