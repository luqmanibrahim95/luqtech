// DOM double for draft-state logic where a browser executable is unavailable.
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const N=require('../public/js/document_naming'),Smart=require('../public/js/document_smart');
class Node{
 constructor(tag='div'){this.tag=tag;this.children=[];this.value='';this.checked=false;this.textContent='';this.disabled=false;this.attrs={};}
 append(...nodes){this.children.push(...nodes);}
 replaceChildren(...nodes){this.children=nodes;this.value=nodes[0]?.value??'';}
 add(option){this.children.push(option);if(this.children.length===1)this.value=option.value;}
 setAttribute(k,v){this.attrs[k]=v;}
 showModal(){this.open=true;}
 close(){this.open=false;}
}
class Option{constructor(text,value){this.textContent=text;this.value=value;}}
const ids=['naming-dialog','naming-components','naming-enabled','naming-rule-error','naming-preview','naming-preview-hint','naming-apply','naming-add','naming-add-type','naming-custom-controls','naming-source-status','naming-cancel','naming-settings'];
test('Naming modal applies only an explicit draft, supports adding/removing/reordering and can restore default',async()=>{
 const nodes=Object.fromEntries(ids.map(id=>[id,new Node()])),window={LuqtechDocumentNaming:N,LuqtechSmartFields:Smart},doc={headerEnabled:true,footerEnabled:true,header:[],body:[],footer:[]};
 vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/document_naming_designer'),'utf8'),{window,document:{getElementById:id=>nodes[id],createElement:t=>new Node(t)},Option});
 const e=window.LuqtechNamingDesigner.create({getDocument:()=>doc,getScope:()=> 'company',loadSources:async()=>({company:{code:'APRSB',name:'Anzeco'},memberCustomFields:[{id:'12',name:'Staff Number',field_type:'Number',example:'009'}]}),onApply:r=>{if(r)doc.namingRule=r;else delete doc.namingRule;}});
 const n=id=>nodes['naming-'+id],open=async()=>{e.show();await new Promise(r=>setImmediate(r));};
 await open();assert.equal(n('enabled').checked,false);n('enabled').checked=true;n('enabled').onchange();assert.equal(n('preview').textContent,'REPORT-001');
 const set=(el,v,event='oninput')=>{el.value=v;el[event]();};
 const row=i=>n('components').children[i],controls=i=>row(i).children[1].children.map(l=>l.children[1]);
 set(controls(0)[0],'APRSB-IIR-');set(controls(1)[0],'2');set(controls(1)[2],'prefix','onchange');
 const add=type=>{n('add-type').value=type;n('add').onclick();};
 add('date');set(controls(2)[1],'2027-01-01');row(2).children[0].children[2].onclick();
 add('text');row(3).children[0].children[2].onclick();
 add('member_custom');assert.equal(controls(4).at(-1).value,'009');set(controls(4).at(-1),'009');row(4).children[0].children[2].onclick();
 add('text');row(5).children[0].children[2].onclick();
 assert.equal(n('preview').textContent,'APRSB-IIR-270101-009-01');
 n('cancel').onclick();assert.equal(doc.namingRule,undefined);
 await open();n('enabled').checked=true;n('enabled').onchange();add('member_custom');set(controls(2)[1],'pad','onchange');set(controls(2).at(-1),'9');assert.equal(n('preview').textContent,'REPORT-001009');n('settings').onsubmit({preventDefault(){}});assert.equal(doc.namingRule.components[0].text,'REPORT-');assert.equal(doc.namingRule.components[2].valueFormat,'pad');assert.equal(doc.namingRule.components[2].minDigits,3);
 await open();assert.equal(n('enabled').checked,true);n('enabled').checked=false;n('enabled').onchange();n('settings').onsubmit({preventDefault(){}});assert.equal(doc.namingRule,undefined);
});

test('Scope and reset are independent; legacy equivalents round-trip without changing stored rule',async()=>{
 const legacy={version:1,components:[{type:'text',text:'IIR-'},{type:'sequence',digits:3,start:7,reset:'member'}]};
 const nodes=Object.fromEntries(ids.map(id=>[id,new Node()])),window={LuqtechDocumentNaming:N,LuqtechSmartFields:Smart},doc={headerEnabled:true,footerEnabled:true,header:[],body:[],footer:[],namingRule:structuredClone(legacy)};
 vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/document_naming_designer'),'utf8'),{window,document:{getElementById:id=>nodes[id],createElement:t=>new Node(t)},Option});
 const e=window.LuqtechNamingDesigner.create({getDocument:()=>doc,getScope:()=> 'personal',loadSources:async()=>({}),onApply:r=>{doc.namingRule=r;}});
 const controls=()=>nodes['naming-components'].children[1].children[1].children.map(l=>l.children[1]);
 const apply=()=>nodes['naming-settings'].onsubmit({preventDefault(){}});
 const change=(i,v)=>{const control=controls()[i];control.value=v;control.onchange();};
 e.show();assert.equal(controls()[2].value,'member');assert.equal(controls()[3].value,'never');
 apply();assert.deepEqual(doc.namingRule,legacy);
 e.show();change(3,'daily');assert.equal(controls()[2].value,'member');
 nodes['naming-cancel'].onclick();assert.deepEqual(doc.namingRule,legacy);
 e.show();change(3,'daily');apply();assert.deepEqual(doc.namingRule.components[1],{type:'sequence',digits:3,start:7,reset:'daily',sequenceScope:'member'});
 assert.equal(nodes['naming-preview'].textContent,'IIR-007');
 e.show();assert.equal(controls()[2].value,'member');assert.equal(controls()[3].value,'daily');
 change(2,'prefix');change(3,'monthly');apply();assert.deepEqual(doc.namingRule.components[1],{type:'sequence',digits:3,start:7,reset:'monthly',sequenceScope:'prefix'});
 e.show();change(2,'shared');apply();assert.deepEqual(doc.namingRule.components[1],{type:'sequence',digits:3,start:7,reset:'monthly'});
});
