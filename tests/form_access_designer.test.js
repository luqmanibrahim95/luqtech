'use strict';
// DOM double tests the actual dialog's draft state and independent selections.
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const S=require('../public/js/document_form_access');
class Node{
 constructor(tag='div'){this.tag=tag;this.children=[];this.value='';this.checked=false;this.textContent='';this.attrs={};}
 append(...nodes){this.children.push(...nodes);}
 replaceChildren(...nodes){this.children=nodes;}
 add(option){this.children.push(option);}
 setAttribute(k,v){this.attrs[k]=v;}
 showModal(){this.open=true;}
 close(){this.open=false;}
}
class Option{constructor(text,value){this.textContent=text;this.value=value;}}
const ids=['form-access-dialog','form-access-rules','form-access-error','form-access-apply','form-access-cancel','form-access-settings'];
function setup(scope='company',policy){
 const nodes=Object.fromEntries(ids.map(id=>[id,new Node()])),window={LuqtechFormAccess:S};
 vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/document_form_access_designer'),'utf8'),{window,document:{getElementById:id=>nodes[id],createElement:t=>new Node(t)},Option});
 let saved=policy;
 const editor=window.LuqtechFormAccessDesigner.create({getPolicy:()=>saved,getScope:()=>scope,loadSources:async()=>({members:[{id:'1',name:'Luq'},{id:'2',name:'Aziela'}],departments:[{id:'31',name:'Engineering'}]}),onApply:p=>{saved=p;}});
 const row=i=>nodes['form-access-rules'].children[i],mode=(i,v)=>{row(i).children[1].value=v;row(i).children[1].onchange();};
 const tick=(i,j)=>{const cb=row(i).children[3].children[j].children[0];cb.checked=true;cb.onchange();};
 return {editor,mode,tick,row,saved:()=>saved,apply:()=>nodes['form-access-settings'].onsubmit({preventDefault(){}}),cancel:()=>nodes['form-access-cancel'].onclick(),error:()=>nodes['form-access-error'].textContent};
}
test('Form Permissions dialog defaults to all and maintains separate allowlists, validation, cancel and saved state',async()=>{
 const x=setup();await x.editor.show();assert.equal(x.row(0).children[1].value,'all');assert.equal(x.row(1).children[1].value,'all');
 x.mode(0,'members');x.apply();assert.match(x.error(),/Select at least/);assert.equal(x.saved(),undefined);
 x.tick(0,1);x.mode(1,'departments');x.tick(1,0);x.cancel();assert.equal(x.saved(),undefined);
 await x.editor.show();x.mode(0,'members');x.tick(0,1);x.mode(1,'departments');x.tick(1,0);x.apply();
 assert.deepEqual(x.saved(),{version:1,fill:{mode:'members',targets:['2']},export:{mode:'departments',targets:['31']}});
 await x.editor.show();assert.equal(x.row(0).children[1].value,'members');
 assert.equal(x.row(0).children[3].children[1].children[0].checked,true);x.mode(1,'manage');x.cancel();assert.equal(x.saved().export.mode,'departments');
});
test('Personal Workspace does not expose Company roles or allowlists',async()=>{
 const x=setup('personal');await x.editor.show();assert.deepEqual(x.row(0).children[1].children.map(o=>o.value),['all','manage']);
 x.apply();assert.deepEqual(x.saved(),S.defaults());
});
