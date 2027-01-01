// Shared, deterministic Smart Fields model for Designer, Viewer and Node.
// Formulas are parsed, bounded expressions, never executable JavaScript.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.LuqtechSmartFields=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const KINDS=['text','longtext','number','date','dropdown','checkbox','radio','image','signature','user','formula','system'];
 const LABELS={text:'Text',longtext:'Long text',number:'Number',date:'Date',dropdown:'Dropdown',checkbox:'Checkbox',radio:'Radio Button Group',image:'Image',signature:'Signature',user:'Signer Details',formula:'Formula',system:'System Field'};
 const ID=/^f_[a-zA-Z0-9_-]{1,64}$/,MAX_VALUE=1e12;
 const USER_ID=/^[1-9]\d{0,19}$/,MAX_SIGNERS=20;
 const signaturePolicy=f=>f.kind==='signature'&&(f.signerIds!==undefined||f.requiresSignature!==undefined);
 const numeric=f=>['number','formula'].includes(f?.kind);
 const kind=f=>f.kind===undefined?'text':f.kind;
 const ALIGNMENTS=Object.freeze(['left','center','right','justify']);
 const align=field=>field.align??'left';
 const fixedBox=field=>['image','signature'].includes(kind(field));
 function alignmentOffset(field,available,width){
  const extra=Math.max(0,available-width);
  return align(field)==='center'?extra/2:align(field)==='right'?extra:0;
 }
 function fail(message){throw Error(message);}
 function limited(value){if(!Number.isFinite(value)||Math.abs(value)>MAX_VALUE)fail('Number is outside the supported range (±1 trillion).');return value;}
 // Whitelisted functions and operators only. Double-quoted literals are
 // data, never code; doubled quotes inside a literal escape a quote.
 function parse(expression){
  if(typeof expression!=='string'||!expression.trim()||expression.length>1000)fail('Enter a formula (maximum 1000 characters).');
  const source=expression.trim().replace(/^=\s*/,'');let pos=0,token,count=0;const refs=new Set();
  function next(){
   while(pos<source.length&&/\s/.test(source[pos]))pos++;
   if(++count>256)fail('Formula is too complex.');
   if(pos===source.length){token={type:'end'};return;}
   const tail=source.slice(pos),n=tail.match(/^(?:\d+(?:\.\d*)?|\.\d+)/),ref=tail.match(/^\[([^\[\]]+)\]/);
   if(n){pos+=n[0].length;token={type:'n',value:limited(Number(n[0]))};return;}
   if(ref){if(!ID.test(ref[1]))fail('Use Insert field to select a numeric field.');pos+=ref[0].length;refs.add(ref[1]);token={type:'ref',value:ref[1]};return;}
   if(tail[0]==='"'){
    const literal=tail.match(/^"(?:[^"\r\n\u0000-\u001f]|"")*"/);
    if(!literal)fail('Close text with double quotes.');
    const value=literal[0].slice(1,-1).replace(/""/g,'"');
    if(value.length>200)fail('Formula text must be 200 characters or fewer.');
    pos+=literal[0].length;token={type:'text',value};return;
   }
   const ident=tail.match(/^[A-Za-z_][A-Za-z_0-9]*/);
   if(ident){
    const value=ident[0].toUpperCase();if(!['IF','SUM','AVERAGE'].includes(value))fail('Unsupported formula function. Use IF, SUM or AVERAGE.');
    pos+=ident[0].length;token={type:'fn',value};return;
   }
   const operator=tail.match(/^(?:>=|<=|<>|!=|==|[+−\-×*÷/()%,=<>≤≥≠])/);
   if(operator){const op=operator[0];pos+=op.length;token={type:({'−':'-','×':'*','÷':'/','≤':'<=','≥':'>=','≠':'<>','!=':'<>','==':'='})[op]||op};return;}
   fail('Unsupported formula syntax. Use numbers, fields, comparisons, IF, SUM and AVERAGE.');
  }
  function factor(depth){
   if(depth>32)fail('Formula nesting is too deep.');
   let node;
   if(token.type==='+'||token.type==='-'){const op=token.type;next();node={op:'unary'+op,a:factor(depth+1)};return node;}
   if(['n','ref','text'].includes(token.type)){node={op:token.type,value:token.value};next();}
   else if(token.type==='('){next();node=comparison(depth+1);if(token.type!==')')fail('Missing closing parenthesis.');next();}
   else if(token.type==='fn'){
    const op=token.value,args=[];next();if(token.type!=='(')fail('Expected ( after '+op+'.');next();
    if(token.type!==')'){
     args.push(comparison(depth+1));
     while(token.type===','){next();args.push(comparison(depth+1));}
    }
    if(token.type!==')')fail('Separate '+op+' arguments with commas and close the parentheses.');next();
    if(op==='IF'&&args.length!==3)fail('IF requires three arguments: condition, value if true, value if false.');
    if(op!=='IF'&&!args.length)fail(op+' requires at least one argument.');
    node={op,args};
   }else fail('Expected a number, field, function, quoted text or parenthesis.');
   if(token.type==='%'){node={op:'%',a:node};next();}
   return node;
  }
  function term(depth){let node=factor(depth);while(token.type==='*'||token.type==='/'){const op=token.type;next();node={op,a:node,b:factor(depth)};}return node;}
  function expr(depth){let node=term(depth);while(token.type==='+'||token.type==='-'){const op=token.type;next();node={op,a:node,b:term(depth)};}return node;}
  function comparison(depth){let node=expr(depth);if(['=','<>','<','>','<=','>='].includes(token.type)){const op=token.type;next();node={op,a:node,b:expr(depth)};}return node;}
  next();const tree=comparison(0);if(token.type!=='end')fail('Unexpected formula token.');return {tree,refs:[...refs]};
 }
 // References inside quoted text are literal, not dependencies.
 function replaceReferences(expression,replace){
  return expression.replace(/"(?:[^"\r\n]|"")*"|\[([^\[\]]+)\]/g,(raw,ref)=>ref===undefined?raw:replace(raw,ref));
 }
 function referenceLabel(field,list){
  // Duplicate/unsafe names remain unambiguous with stable ID notation.
  return /^[^\[\]]+$/.test(field.name)&&!ID.test(field.name)&&field.name.trim()===field.name&&list.filter(f=>f.name===field.name).length===1?field.name:field.id;
 }
 function compile(expression,list){
  if(typeof expression!=='string'||expression.length>1000)fail('Formula is too long.');
  const canonical=replaceReferences(expression.trim().replace(/^=\s*/,''),(_,raw)=>{
   const name=raw.trim(),byId=list.find(f=>f.id===name),matches=byId?[byId]:list.filter(f=>f.name===name);
   if(matches.length!==1)fail('Field "'+name+'" is missing or ambiguous. Select it from the field list.');
   if(!numeric(matches[0]))fail('Formula references must be Number or Formula fields.');
   return '['+matches[0].id+']';
  });
  parse(canonical);return canonical;
 }
 function friendly(expression,list){return replaceReferences(String(expression||''),(raw,id)=>{const field=list.find(f=>f.id===id);return field?'['+referenceLabel(field,list)+']':raw;});}
 function definition(field,clean){
  const k=kind(field);if(!KINDS.includes(k))fail('Unsupported field type.');
  // Omit the default to preserve Phase 5.3 signed document bytes and hashes.
  if(field.align!==undefined){
   if(!ALIGNMENTS.includes(field.align)||fixedBox(field)&&field.align==='justify')fail('Invalid field alignment.');
   if(field.align!=='left')clean.align=field.align;
  }
  if(k!=='signature'&&(field.signerIds!==undefined||field.requiresSignature!==undefined))fail('Signer rules require a Signature field.');
  if(k==='text')return clean;
  if(k==='image'){
   if(![field.widthMm,field.heightMm].every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=5&&n<=200&&Math.abs(n*10-Math.round(n*10))<1e-7))fail('Invalid image field dimensions (5–200 mm).');
   return {...clean,kind:k,widthMm:field.widthMm,heightMm:field.heightMm};
  }
  const out={...clean,kind:k};
  if(k==='signature'){
   if(![field.widthMm,field.heightMm].every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=5&&n<=200&&Math.abs(n*10-Math.round(n*10))<1e-7))fail('Invalid signature image dimensions (5–200 mm).');
   for(const key of ['showName','showDate','differentSigner'])if(field[key]!==undefined&&typeof field[key]!=='boolean')fail('Invalid signature field setting.');
   Object.assign(out,{widthMm:field.widthMm,heightMm:field.heightMm,showName:field.showName!==false,showDate:field.showDate!==false,differentSigner:field.differentSigner===true});
   // Absence preserves Phase 5.3/5.3.1 permissions and signed hashes.
   if(field.signerIds!==undefined){
    if(!Array.isArray(field.signerIds)||field.signerIds.length<1||field.signerIds.length>MAX_SIGNERS||
       field.signerIds.some(id=>typeof id!=='string'||!USER_ID.test(id))||
       new Set(field.signerIds).size!==field.signerIds.length)fail('Select 1–20 unique company members.');
    out.signerIds=[...field.signerIds].sort();
   }
   if(field.requiresSignature!==undefined){
    if(typeof field.requiresSignature!=='string'||!ID.test(field.requiresSignature)||field.requiresSignature===field.id)fail('Choose another Signature field as the prerequisite.');
    out.requiresSignature=field.requiresSignature;
   }
  }
  if(k==='system'){
   if(field.source!=='document_number'||field.required)fail('System fields must use Document Number and cannot be required inputs.');
   out.source=field.source;
  }
  if(k==='user'){
   if(typeof field.signatureId!=='string'||!ID.test(field.signatureId)||!['name','user_id','position','signed_at'].includes(field.property))fail('Choose a Signature field and signer detail.');
   Object.assign(out,{signatureId:field.signatureId,property:field.property});
  }
  if(k==='longtext'){
   const lines=field.lines??3;if(!Number.isInteger(lines)||lines<1||lines>10)fail('Long text lines must be 1–10.');out.lines=lines;
  }
  if(k==='number'){
   for(const key of ['min','max'])if(field[key]!==undefined){if(typeof field[key]!=='number')fail('Number limits must be numeric.');out[key]=limited(field[key]);}
   if(out.min!==undefined&&out.max!==undefined&&out.min>out.max)fail('Minimum cannot exceed maximum.');
  }
  if(k==='checkbox'&&field.showLabel!==undefined){
   if(typeof field.showLabel!=='boolean')fail('Invalid checkbox label setting.');
   if(field.showLabel){
    if(/[\r\n\u0000-\u001f]/.test(field.name))fail('Checkbox label must be a single line.');
    out.showLabel=true;
   }
  }
  if(k==='dropdown'||k==='radio'){
   const min=k==='radio'?2:1,label=k==='radio'?'radio group':'dropdown';
   if(!Array.isArray(field.options)||field.options.length<min||field.options.length>30)fail('Enter '+min+'–30 '+label+' options.');
   const options=field.options.map(v=>{if(typeof v!=='string'||!v.trim()||v.length>120||/[\r\n\u0000-\u001f]/.test(v))fail('Each '+(k==='radio'?'radio':'dropdown')+' option must be a single line, up to 120 characters.');return v.trim();});
   if(new Set(options).size!==options.length)fail((k==='radio'?'Radio group':'Dropdown')+' options must be unique.');out.options=options;
  }
  if(k==='formula'){
   parse(field.expression);
   if(!['none','nearest','up','down'].includes(field.rounding)||!Number.isInteger(field.decimals)||field.decimals<0||field.decimals>6)fail('Choose a rounding mode and 0–6 decimal places.');
   Object.assign(out,{expression:field.expression.trim(),rounding:field.rounding,decimals:field.decimals});
  }
  return out;
 }
 function fields(document,visibleOnly=true){
  const list=[];
  function visit(blocks){for(const b of blocks||[]){if(b.type==='field')list.push(b);else if(b.type==='table')for(const row of b.rows)for(const cell of row)visit(cell);}}
  for(const key of ['header','body','footer'])if(!visibleOnly||key==='body'||document[key+'Enabled'])visit(document[key]);
  return list;
 }
 function graph(list,visible=list){
  const map=new Map(),parsed=new Map(),active=new Set(visible.map(f=>f.id));
  for(const f of list){if(map.has(f.id))fail('Fields must have unique IDs.');map.set(f.id,f);}
  for(const f of list)if(f.kind==='user'){
   const target=map.get(f.signatureId);
   if(target?.kind!=='signature')fail('Signer details "'+f.name+'" reference a missing Signature field.');
   if(active.has(f.id)&&!active.has(target.id))fail('Signer details "'+f.name+'" reference a field in a hidden region.');
  }
  for(const f of list)if(f.kind==='formula'){
   const expr=parse(f.expression);parsed.set(f.id,expr);
   for(const ref of expr.refs){
    const target=map.get(ref);
    if(!numeric(target))fail('Formula "'+f.name+'" references a missing or non-numeric field.');
    if(active.has(f.id)&&!active.has(ref))fail('Formula "'+f.name+'" references a field in a hidden region.');
   }
  }
  for(const f of list)if(f.kind==='signature'&&f.requiresSignature){
   const target=map.get(f.requiresSignature);
   if(target?.kind!=='signature')fail('Signature "'+f.name+'" requires a missing Signature field.');
   if(active.has(f.id)&&!active.has(target.id))fail('Signature "'+f.name+'" requires a field in a hidden region.');
  }
  // Signature dependencies are independent of numerical formulas. Validate
  // every chain, even if the field is currently in a hidden region.
  const signedDone=new Set(),signedVisiting=new Set();
  function visitSignature(f){
   if(signedDone.has(f.id))return;
   if(signedVisiting.has(f.id))fail('Circular signature order. Check "'+f.name+'".');
   signedVisiting.add(f.id);if(f.requiresSignature)visitSignature(map.get(f.requiresSignature));
   signedVisiting.delete(f.id);signedDone.add(f.id);
  }
  for(const f of list)if(f.kind==='signature')visitSignature(f);
  const visiting=new Set(),done=new Set(),order=[];
  function visit(id){if(done.has(id))return;if(visiting.has(id))fail('Circular formula reference. Check "'+map.get(id).name+'".');visiting.add(id);for(const ref of parsed.get(id).refs)if(parsed.has(ref))visit(ref);visiting.delete(id);done.add(id);order.push(id);}
  for(const id of parsed.keys())visit(id);
  return {map,parsed,order};
 }
 function validateDocument(document){return graph(fields(document,false),fields(document));}
 function numberValue(value){
  if(typeof value!=='string'||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim()))fail('Enter a valid decimal number.');
  return limited(Number(value.trim()));
 }
 function validDate(v){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
  const [y,m,d]=v.split('-').map(Number);if(y<1||m<1||m>12||d<1)return false;
  const days=[31,y%4===0&&(y%100!==0||y%400===0)?29:28,31,30,31,30,31,31,30,31,30,31];return d<=days[m-1];
 }
 function checkValue(field,value,required=false){
  if(typeof value!=='string'||value.length>2000)fail('Each answer must be text up to 2000 characters.');
  const k=kind(field);
  if(k==='formula')return value;
  if(k==='checkbox'){if(value!==''&&value!=='true')fail('Invalid checkbox answer.');if(required&&field.required&&value!=='true')fail('Complete all required fields.');return value;}
  if(!value.trim()){if(required&&field.required)fail('Complete all required fields.');if(['number','date','dropdown','radio'].includes(k)&&value!=='')fail('Invalid empty answer.');return value;}
  if(k==='number'){
   const n=numberValue(value);if(field.min!==undefined&&n<field.min||field.max!==undefined&&n>field.max)fail('Number is outside the configured limits.');
  }else if(k==='date'&&!validDate(value))fail('Enter a valid date.');
  else if((k==='dropdown'||k==='radio')&&!field.options.includes(value))fail('Select an available '+(k==='radio'?'radio group':'dropdown')+' option.');
  return value;
 }
 // Store UTC; display a consistent Malaysia date/time for both Viewer and PDF.
 function signedDate(value){
  if(typeof value!=='string')return '';
  const ms=Date.parse(value);if(!Number.isFinite(ms))return '';
  const d=new Date(ms+8*3600000),pad=n=>String(n).padStart(2,'0');
  return pad(d.getUTCDate())+'/'+pad(d.getUTCMonth()+1)+'/'+d.getUTCFullYear()+' '+pad(d.getUTCHours())+':'+pad(d.getUTCMinutes());
 }
 function userValue(field,signature){
  if(!signature||typeof signature!=='object')return '';
  if(field.property==='signed_at')return signedDate(signature.signed_at);
  if(field.property==='user_id')return 'LQT-'+String(signature.user_id).padStart(6,'0');
  return String(signature[field.property]??'');
 }
 function signatureLines(field,value){
  const signed=!!value,lines=[];
  if(field.showName!==false)lines.push(signed?String(value.name||''):'');
  if(field.showDate!==false)lines.push(signed?signedDate(value.signed_at):'');
  return lines;
 }
 // This value is display-only: the server supplies it separately from answers.
 const systemFields=document=>fields(document).filter(f=>f.kind==='system');
 const systemValue=(field,number)=>field.kind==='system'&&field.source==='document_number'?(number||''):'';
 function display(field,value){
  if(field.kind==='checkbox')return (value==='true'?'☑':'☐')+(field.showLabel?' '+field.name:'');
  if(field.kind==='radio')return field.options.map(option=>(option===value?'☑':'☐')+' '+option).join('\n');
  if(field.kind==='date'&&value&&validDate(value)){const [y,m,d]=value.split('-');return d+'/'+m+'/'+y;}
  return value??'';
 }
 function rounding(n,field){
  if(field.rounding==='none')return String(Number(n.toPrecision(14)));
  const factor=10**field.decimals,abs=Math.abs(n)*factor;
  // Remove only the magnitude-scaled floating-point representation error.
  const x=Number(abs.toPrecision(15));
  const rounded=field.rounding==='up'?Math.ceil(x):field.rounding==='down'?Math.floor(x):Math.round(x);
  return limited(Math.sign(n)*rounded/factor).toFixed(field.decimals);
 }
 function evaluate(list,answers){
  const {map,parsed,order}=graph(list),values={},errors={},waiting={},typed=new Map();
  const BLANK=Symbol('blank');
  function asNumber(value){
   if(typeof value!=='number')fail('A numeric value is required for this calculation.');
   return limited(value);
  }
  function calc(node){
   if(node.op==='n'||node.op==='text')return node.value;
   if(node.op==='ref'){
    const f=map.get(node.value);
    if(errors[f.id])fail('Check "'+f.name+'".');
    const raw=f.kind==='formula'?values[f.id]:answers[f.id];
    if(raw===undefined||raw==='')throw BLANK;
    if(f.kind==='formula')return typed.get(f.id);
    checkValue(f,raw);return numberValue(raw);
   }
   // Evaluate only the selected branch. Dependencies in both branches
   // are still checked by graph() for invalid references and cycles.
   if(node.op==='IF')return calc(node.args[asNumber(calc(node.args[0]))!==0?1:2]);
   if(node.op==='SUM'||node.op==='AVERAGE'){
    const numbers=node.args.map(arg=>asNumber(calc(arg)));
    const total=numbers.reduce((sum,n)=>sum+n,0);
    return limited(node.op==='AVERAGE'?total/numbers.length:total);
   }
   if(['=','<>','<','>','<=','>='].includes(node.op)){
    let a=calc(node.a),b=calc(node.b);
    // Match the precision shown for unrounded numeric formula answers.
    if(typeof a==='number'&&typeof b==='number'){a=Number(a.toPrecision(14));b=Number(b.toPrecision(14));}
    if(node.op==='=')return Number(a===b);
    if(node.op==='<>')return Number(a!==b);
    a=asNumber(a);b=asNumber(b);
    return Number(node.op==='<'?a<b:node.op==='>'?a>b:node.op==='<='?a<=b:a>=b);
   }
   const a=asNumber(calc(node.a));
   if(node.op==='unary+')return a;if(node.op==='unary-')return -a;if(node.op==='%')return a/100;
   const b=asNumber(calc(node.b));if(node.op==='/'&&b===0)fail('Cannot divide by zero.');
   return limited(node.op==='+'?a+b:node.op==='-'?a-b:node.op==='*'?a*b:a/b);
  }
  for(const id of order){
   const f=map.get(id);try{
    const result=calc(parsed.get(id).tree);
    values[id]=typeof result==='string'?result:rounding(result,f);
    typed.set(id,typeof result==='string'?result:Number(values[id]));
   }catch(e){values[id]='';if(e===BLANK)waiting[id]=true;else errors[id]=e.message;}
  }
  return {values,errors,waiting};
 }
 return {KINDS,LABELS,ALIGNMENTS,USER_ID,MAX_SIGNERS,signaturePolicy,align,fixedBox,alignmentOffset,kind,numeric,definition,fields,graph,validateDocument,systemFields,systemValue,parse,compile,friendly,referenceLabel,checkValue,display,evaluate,signedDate,userValue,signatureLines};
});
