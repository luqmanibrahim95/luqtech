'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {createHash}=require('node:crypto'),{spawnSync}=require('node:child_process');
const {PDFDocument,PDFPage}=require('pdf-lib');
const N=require('../public/js/document_naming'),D=require('../utils/document'),R=require('../public/js/document_rich'),E=require('../utils/document_numbering'),F=require('../utils/luqform');
const {fixture,field}=require('./form_signer_fixture.cjs');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const text=t=>({type:'text',text:t});
const sequence=(scope,reset,digits=3,start=1)=>({type:'sequence',digits,start,sequenceScope:scope,reset});
const prefix=[text('APRSB-IIR-'),{type:'date',format:'YYMMDD'},text('-'),{type:'member_custom',fieldId:'12',fieldType:'Number'},text('-')];
const rule=(scope,reset,digits=3,start=1,parts=prefix)=>({version:1,components:[...parts,sequence(scope,reset,digits,start)]});
const legacy=(reset,parts=prefix)=>({version:1,components:[...parts,{type:'sequence',digits:3,start:1,reset}]});
const docFor=r=>{
 const d=R.convert(D.blankDocument());d.version=9;d.namingRule=N.validateRule(r);d.headerEnabled=false;d.footerEnabled=false;
 d.body=[field('docno','Doc. No.',{kind:'system',source:'document_number',required:false}),field('qty','Quantity',{kind:'number'})];return d;
};
const date='2027-01-02';
const ctx=staff=>({custom:new Map([['12',staff]]),member:{id:'LQT-000001'},company:null});
const prepared=(r,day=date,id=1,staff='009')=>E.prepare(r,[],{},ctx(staff),day,{id});
const clockAt=day=>new Date(day+'T00:00:00+08:00');
const baseNumber=(d,staff,n)=>'APRSB-IIR-'+d.slice(2).replaceAll('-','')+'-'+staff+'-'+String(n).padStart(3,'0');
test('Every legacy mode preserves exact stored representation and previous SHA-256 series key',()=>{
 const settings={never:['shared','never'],daily:['shared','daily'],monthly:['shared','monthly'],yearly:['shared','yearly'],member:['member','never'],prefix:['prefix','never']};
 const buckets={never:'all',daily:date,monthly:'2027-01',yearly:'2027',member:'1',prefix:'aprsb-iir-270102-009-'};
 for(const [old,[scope,reset]] of Object.entries(settings)){
  const oldRule=legacy(old),newRule=rule(scope,reset);
  assert.deepEqual(N.validateRule(newRule),oldRule);
  assert.deepEqual(N.sequenceSettings(oldRule.components.at(-1)),{scope,reset});
  const pattern=oldRule.components.map(p=>p.type==='sequence'?{type:p.type,reset:p.reset}:p);
  assert.equal(prepared(oldRule).key,hash([pattern,buckets[old]]));
  assert.equal(prepared(newRule).key,prepared(oldRule).key);
  assert.equal(prepared(newRule).make(1),baseNumber(date,'009',1));
 }
});
test('Independent scopes and reset periods: all 12 combinations, stable identity, date buckets, starts and widths',()=>{
 for(const scope of ['shared','member','prefix'])for(const reset of ['never','daily','monthly','yearly']){
  // No date in the resolved prefix for this matrix, so only the selected
  // calendar policy distinguishes periods. Member custom value can change.
  const parts=[text('IIR-'),{type:'member_custom',fieldId:'12',fieldType:'Number'},text('-')];
  const r=rule(scope,reset,3,1,parts),key=prepared(r).key;
  const same=(d,id,staff)=>prepared(r,d,id,staff).key===key;
  assert.equal(same(date,2,'009'),scope!=='member',scope+' actor');
  assert.equal(same(date,1,'002'),scope!=='prefix',scope+' custom field');
  assert.equal(same('2027-01-03',1,'009'),reset!=='daily',scope+' '+reset+' next day');
  assert.equal(same('2027-02-01',1,'009'),['never','yearly'].includes(reset),scope+' '+reset+' next month');
  assert.equal(same('2028-01-02',1,'009'),reset==='never',scope+' '+reset+' next year');
  assert.equal(prepared(rule(scope,reset,5,100,parts)).key,key);
  assert.equal(prepared(r).key.length,64);
  assert.equal(N.preview(r,[],['','009','','']),'IIR-009-001');
 }
 assert.equal(E.localDate(new Date('2027-01-02T15:59:59.999Z')),'2027-01-02');
 assert.equal(E.localDate(new Date('2027-01-02T16:00:00.000Z')),'2027-01-03');
 assert.notEqual(prepared(rule('prefix','never'),date).key,prepared(rule('prefix','never'),'2027-01-03').key,'date in prefix itself changes series');
 assert.notEqual(prepared(rule('member','daily')).key,prepared(rule('member','monthly')).key);
 assert.notEqual(prepared(rule('member','daily')).key,prepared(rule('prefix','daily')).key);
});
test('Version 9 document round trip, reject invalid sequence scope and stale version; no client sample allocation',()=>{
 const r=rule('member','daily'),clean=N.validateRule(r);
 assert.deepEqual(clean.components.at(-1),{type:'sequence',digits:3,start:1,reset:'daily',sequenceScope:'member'});
 assert.deepEqual(N.sequenceSettings(clean.components.at(-1)),{scope:'member',reset:'daily'});
 const d=docFor(r);assert.deepEqual(D.validateDocument(d),d);assert.deepEqual(R.convert(d),d);
 assert.deepEqual(F.readForm(F.serializeStored(F.snapshot(d))).document.namingRule,clean);
 assert.throws(()=>D.validateDocument({...d,version:8}),/latest Document Designer/);
 for(const s of ['all','__proto__',null,['member'],42])assert.throws(()=>N.validateRule(rule(s,'daily')),/scope/);
 for(const p of ['member','prefix','weekly','__proto__',null,['daily']])assert.throws(()=>N.validateRule(rule('member',p)),/reset/);
 assert.throws(()=>N.validateRule({version:1,components:[{type:'text',text:'X',sequenceScope:'member'}]}),/scope/);
});
async function setup(t,clock){
 const f=await fixture({numbering:true,clock});t.after(f.close);f.customValues.set(2,'002');
 // Explicit content permissions for both the administrator and ordinary
 // member. Other administrators/users are still denied as before.
 for(const menu of f.rows.filter(m=>[11,14].includes(m.id)))Object.assign(menu,{manage_mode:'selected',manage_targets:JSON.stringify(['1','2'])});
 return f;
}
async function publish(f,r,name='Inspection',format='lqform'){
 f.documents.set(10,{document_json:docFor(r),revision:2});
 const p=await f.req('/workspace/forms/publish','POST',{source_id:10,folder_id:11,name,revision:2,output:{format,mode:'copy',folder_id:14}},1,'full','application/json');
 assert.equal(p.status,200,p.data.message);
 const state=await f.req('/workspace/forms/'+p.data.id,'GET');assert.equal(state.status,200,state.data.message);
 assert.equal(state.data.document_number,null);
 return {id:p.data.id,revision:state.data.revision};
}
async function issue(f,gen,uid=1,qty='1'){
 const res=await f.req('/workspace/forms/'+gen.id,'PUT',{revision:gen.revision,answers:{f_qty:qty,f_docno:'FORGED'}},uid);
 assert.equal(res.status,200,res.data.message);return res.data.created;
}
test('Per-user daily with concurrent saves, MYT midnight, staff changes, and protected old record',async t=>{
 let now=new Date('2027-01-02T15:59:59.999Z');const f=await setup(t,()=>now);
 const gen=await publish(f,rule('member','daily'));assert.equal(f.numberRows.size,0);
 const denied=await f.req('/workspace/forms/'+gen.id,'PUT',{revision:gen.revision,answers:{f_qty:'1'}},3);assert.equal(denied.status,403);assert.equal(f.numberRows.size,0);
 const a=await issue(f,gen,1),b=await issue(f,gen,2);
 assert.equal(a.name,baseNumber(date,'009',1)+'.lqform');assert.equal(b.name,baseNumber(date,'002',1)+'.lqform');
 const c=await Promise.all([issue(f,gen,1),issue(f,gen,2),issue(f,gen,1),issue(f,gen,2)]);
 assert.deepEqual(c.filter(x=>x.name.includes('-009-')).map(x=>x.name).sort(),[baseNumber(date,'009',2)+'.lqform',baseNumber(date,'009',3)+'.lqform']);
 assert.deepEqual(c.filter(x=>x.name.includes('-002-')).map(x=>x.name).sort(),[baseNumber(date,'002',2)+'.lqform',baseNumber(date,'002',3)+'.lqform']);
 f.customValues.set(1,'099');const changed=await issue(f,gen,1);assert.equal(changed.name,baseNumber(date,'099',4)+'.lqform');
 const old=await f.req('/workspace/forms/'+a.id);assert.equal(old.data.document_number,baseNumber(date,'009',1));assert.equal(old.data.form.answers.f_docno,undefined);
 now=new Date('2027-01-02T16:00:00.000Z');
 const tomorrow=await issue(f,gen,1),tomorrow2=await issue(f,gen,2);
 assert.equal(tomorrow.name,baseNumber('2027-01-03','099',1)+'.lqform');
 assert.equal(tomorrow2.name,baseNumber('2027-01-03','002',1)+'.lqform');
 assert.equal(f.sequenceRows.size,4);
 assert.equal(f.numberRows.size,9);
});
test('Per-user never, monthly and yearly: independent users and exact period continuation',async t=>{
 let now=clockAt(date);const f=await setup(t,()=>now);
 for(const reset of ['never','monthly','yearly']){
  const parts=[text(reset.toUpperCase()+'-'),...prefix.slice(1)];
  const gen=await publish(f,rule('member',reset,3,1,parts),reset);
  const name=(day,staff,n)=>baseNumber(day,staff,n).replace('APRSB-IIR-',reset.toUpperCase()+'-')+'.lqform';
  now=clockAt(date);assert.equal((await issue(f,gen,1)).name,name(date,'009',1));assert.equal((await issue(f,gen,2)).name,name(date,'002',1));
  now=clockAt('2027-01-03');assert.equal((await issue(f,gen,1)).name,name('2027-01-03','009',2));
  now=clockAt('2027-02-01');assert.equal((await issue(f,gen,1)).name,name('2027-02-01','009',reset==='monthly'?1:3));
  now=clockAt('2028-01-01');assert.equal((await issue(f,gen,1)).name,name('2028-01-01','009',reset==='never'?4:1));
  assert.equal((await issue(f,gen,2)).name,name('2028-01-01','002',reset==='never'?2:1));
 }
});
test('A pre-existing shared sequence continues across old and new rule representations; switching mode does not rewrite old names',async t=>{
 const f=await setup(t,()=>clockAt(date));const old=await publish(f,legacy('never'),'Old shared');
 assert.equal((await issue(f,old,1)).name,baseNumber(date,'009',1)+'.lqform');
 const b=await issue(f,old,2);assert.equal(b.name,baseNumber(date,'002',2)+'.lqform');
 const c=await issue(f,old,1);assert.equal(c.name,baseNumber(date,'009',3)+'.lqform');
 const newer=await publish(f,rule('shared','never'),'New shared');assert.equal((await issue(f,newer,2)).name,baseNumber(date,'002',4)+'.lqform');
 assert.equal(f.sequenceRows.size,1);
 const perUser=await publish(f,rule('member','daily'),'Combined');
 assert.equal((await issue(f,perUser,2)).name,baseNumber(date,'002',1)+'.lqform');
 assert.equal((await issue(f,perUser,1)).name,baseNumber(date,'009',2)+'.lqform');
 // 003 remains reserved, even if its file is removed. New and old modes
 // cannot recycle it; the next shared counter also keeps its original key.
 f.items.delete(c.id);
 assert.equal((await issue(f,perUser,1)).name,baseNumber(date,'009',4)+'.lqform');
 assert.equal((await issue(f,old,1)).name,baseNumber(date,'009',5)+'.lqform');
 assert.equal(f.items.get(b.id).item_name,b.name);
 assert.equal(new Set([...f.numberRows.values()].map(n=>n.document_number)).size,8);
});
test('Across users/policies without distinct visible names, permanent ledger skips collisions; PDF text uses newly assigned number',async t=>{
 let now=clockAt(date);const f=await setup(t,()=>now);
 const gen=await publish(f,rule('member','daily',3,1,[text('COLLISION-')]),'PDF only','pdf');
 const drawn=[],draw=PDFPage.prototype.drawText;PDFPage.prototype.drawText=function(value,...rest){drawn.push(value);return draw.call(this,value,...rest);};
 let a,b,c;
 try{
  a=await issue(f,gen,1);b=await issue(f,gen,2);now=clockAt('2027-01-03');c=await issue(f,gen,1);
 }finally{PDFPage.prototype.drawText=draw;}
 assert.deepEqual([a.name,b.name,c.name],['COLLISION-001.pdf','COLLISION-002.pdf','COLLISION-003.pdf']);
 for(const r of [a,b,c]){
  const bytes=await fs.readFile(path.join(f.storage,f.items.get(r.id).storage_path));
  assert.equal((await PDFDocument.load(bytes)).getPageCount(),1);
  const stem=r.name.slice(0,-4);assert.ok(drawn.includes(stem));assert.ok(!drawn.includes('FORGED'));
  const extraction=spawnSync('pdftotext',['-layout','-','-'],{input:bytes,encoding:'utf8'});
  if(!extraction.error){assert.equal(extraction.status,0);assert.ok(extraction.stdout.includes(stem));}
 }
 assert.equal(f.numberRows.size,3);
});
test('Prefix plus daily groups by resolved text before the number, even across users, with date after increment',async t=>{
 let now=clockAt(date);const f=await setup(t,()=>now);
 f.customValues.set(2,'009'); // same visible prefix for two different actors
 const r={version:1,components:[text('PR-'),{type:'member_custom',fieldId:'12',fieldType:'Number'},text('-'),sequence('prefix','daily'),text('-'),{type:'date',format:'YYMMDD'}]};
 const gen=await publish(f,r,'Prefix daily');
 assert.equal((await issue(f,gen,1)).name,'PR-009-001-270102.lqform');
 assert.equal((await issue(f,gen,2)).name,'PR-009-002-270102.lqform');
 f.customValues.set(2,'002');assert.equal((await issue(f,gen,2)).name,'PR-002-001-270102.lqform');
 now=clockAt('2027-01-03');
 assert.equal((await issue(f,gen,1)).name,'PR-009-001-270103.lqform');
 assert.equal((await issue(f,gen,2)).name,'PR-002-001-270103.lqform');
 assert.equal(f.sequenceRows.size,4);
});
test('A failed combined-mode PDF write rolls back both counter and immutable ledger',async t=>{
 const f=await setup(t,()=>clockAt(date));const gen=await publish(f,rule('member','daily'),'Rollback PDF','pdf');
 const invalid=await f.req('/workspace/forms/'+gen.id,'PUT',{revision:gen.revision,answers:{f_qty:'1'},pdf_layout:{bad:true}});
 assert.equal(invalid.status,400,invalid.data.message);
 assert.equal(f.numberRows.size,0);assert.equal(f.sequenceRows.size,0);
 const out=await issue(f,gen,1);assert.equal(out.name,baseNumber(date,'009',1)+'.pdf');
 assert.equal(f.sequenceRows.size,1);assert.equal(f.numberRows.size,1);
});
