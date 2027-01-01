'use strict';
const access=require('../routes/workspace_access');
const MARKER='/document.html';
const isDocument=m=>m?.menu_type==='module'&&m.target_url===MARKER;
const SIZES=Object.freeze({A3:[297,420],A4:[210,297],A5:[148,210],Letter:[215.9,279.4],Legal:[215.9,355.6]});
const REGION_KEYS=['header','body','footer'];
const R=require('../public/js/document_rich');
const Naming=require('../public/js/document_naming');
const MAX_IMAGE_BYTES=300000,MAX_IMAGES=12,MAX_DOCUMENT_BYTES=1500000,MAX_IMAGE_DIMENSION=1600;
const DOCUMENT_CONTENT_TYPE='application/vnd.luqtech.document+json';
function blankDocument(){return {version:1,paper:'A4',orientation:'portrait',margins:{top:25.4,right:25.4,bottom:25.4,left:25.4},headerEnabled:true,footerEnabled:true,header:'',body:'',footer:''};}
function invalid(message){throw Object.assign(new Error(message),{status:400});}
// Read dimensions from raster headers only; no HTML, SVG, network URLs or external files.
function rasterDimensions(buf,mime){
  if(mime==='image/png'){
    if(buf.length<33||!buf.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||buf.readUInt32BE(8)!==13||buf.toString('ascii',12,16)!=='IHDR')return null;
    if(buf.toString('ascii',buf.length-8,buf.length-4)!=='IEND')return null;
    return [buf.readUInt32BE(16),buf.readUInt32BE(20)];
  }
  if(mime==='image/webp'){
    if(buf.length<25||buf.toString('ascii',0,4)!=='RIFF'||buf.readUInt32LE(4)!==buf.length-8||buf.toString('ascii',8,12)!=='WEBP')return null;
    let canvas=null,bitmap=null;
    for(let at=12;at+8<=buf.length;){
      const tag=buf.toString('ascii',at,at+4),len=buf.readUInt32LE(at+4),off=at+8,end=off+len;
      if(end>buf.length||end+(len%2)>buf.length)return null;
      if(tag==='VP8X'){
        if(at!==12||len!==10||buf[off]&2)return null; // no animation
        canvas=[buf.readUIntLE(off+4,3)+1,buf.readUIntLE(off+7,3)+1];
      }else if(tag==='VP8L'){
        if(bitmap||len<5||buf[off]!==0x2f)return null;
        const n=buf.readUInt32LE(off+1);bitmap=[(n&0x3fff)+1,((n>>>14)&0x3fff)+1];
      }else if(tag==='VP8 '){
        if(bitmap||len<10||buf[off+3]!==0x9d||buf[off+4]!==1||buf[off+5]!==0x2a)return null;
        bitmap=[buf.readUInt16LE(off+6)&0x3fff,buf.readUInt16LE(off+8)&0x3fff];
      }else if(tag==='ANIM'||tag==='ANMF')return null;
      at=end+(len%2);
      if(at===buf.length)return bitmap&&(!canvas||canvas[0]===bitmap[0]&&canvas[1]===bitmap[1])?bitmap:null;
    }
    return null;
  }
  if(mime==='image/jpeg'){
    if(buf.length<10||buf[0]!==0xff||buf[1]!==0xd8||buf[buf.length-2]!==0xff||buf[buf.length-1]!==0xd9)return null;
    for(let i=2;i+4<=buf.length;){
      if(buf[i++]!==0xff)return null;
      while(i<buf.length&&buf[i]===0xff)i++;
      const mark=buf[i++];if(mark===0xda||mark===0xd9||i+2>buf.length)return null;
      const len=buf.readUInt16BE(i);if(len<2||i+len>buf.length)return null;
      if([0xc0,0xc1,0xc2].includes(mark)&&len>=8)return [buf.readUInt16BE(i+5),buf.readUInt16BE(i+3)];
      i+=len;
    }
  }
  return null;
}
function validateImage(block){
  if(!block||block.type!=='image'||!['image/png','image/jpeg','image/webp'].includes(block.mime)||typeof block.data!=='string'||block.data.length>Math.ceil(MAX_IMAGE_BYTES/3)*4||!block.data.length||block.data.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(block.data))invalid('Invalid image data or image exceeds 300 KB.');
  const bytes=Buffer.from(block.data,'base64');
  if(bytes.length>MAX_IMAGE_BYTES||bytes.toString('base64')!==block.data)invalid('Invalid image encoding.');
  const dims=rasterDimensions(bytes,block.mime);
  if(!dims||dims.some(n=>!Number.isInteger(n)||n<1||n>MAX_IMAGE_DIMENSION))invalid('Only PNG, JPEG and WebP raster images up to 1600 pixels are supported.');
  if(typeof block.widthMm!=='number'||!Number.isFinite(block.widthMm)||block.widthMm<5||block.widthMm>400||Math.abs(block.widthMm*10-Math.round(block.widthMm*10))>1e-7)invalid('Image width must be 5–400 mm.');
  return {type:'image',mime:block.mime,data:block.data,widthMm:block.widthMm};
}
function validateDocument(d){
  if(!d||![1,2,3,4,5,6,7,8,9,10].includes(d.version)||typeof d.paper!=='string'||!Object.hasOwn(SIZES,d.paper)||!['portrait','landscape'].includes(d.orientation))invalid('Invalid paper settings.');
  const margins={};
  for(const side of ['top','right','bottom','left']){
    const v=d.margins?.[side];
    if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>200||Math.abs(v*10-Math.round(v*10))>1e-7)invalid('Margins must be between 0 and 200 mm, in 0.1 mm steps.');
    margins[side]=v;
  }
  const [w,h]=d.orientation==='portrait'?SIZES[d.paper]:[...SIZES[d.paper]].reverse();
  if(w-margins.left-margins.right<20||h-margins.top-margins.bottom<20)invalid('Leave at least 20 mm of body width and height.');
  if(typeof d.headerEnabled!=='boolean'||typeof d.footerEnabled!=='boolean')invalid('Invalid header/footer settings.');
  if(d.headerEnabled&&margins.top<10||d.footerEnabled&&margins.bottom<10)invalid('Enabled header/footer requires at least 10 mm of top/bottom margin.');
  const clean={version:d.version,paper:d.paper,orientation:d.orientation,margins,headerEnabled:d.headerEnabled,footerEnabled:d.footerEnabled};
  let images=0;
  let tableCount=0,cellCount=0,blockCount=0,runCount=0;
  if(d.version>=3){
    try{Object.assign(clean,R.regionSpacing(d));}catch(e){invalid(e.message);}
    for(const key of ['header','footer']){
      if(!['auto','fixed'].includes(d[key+'Mode']))invalid('Invalid header/footer sizing mode.');
      const height=d[key+'Height'];
      if(typeof height!=='number'||!Number.isFinite(height)||height<5||height>200||Math.abs(height*10-Math.round(height*10))>1e-7)invalid('Header/footer height must be 5–200 mm.');
      clean[key+'Mode']=d[key+'Mode'];clean[key+'Height']=height;
    }
  }
  const fieldIds=new Set();
  function richBlocks(value,allowTables){
    if(!Array.isArray(value)||value.length>R.MAX_BLOCKS)invalid('Invalid rich document blocks.');
    return value.map(b=>{
      if(++blockCount>R.MAX_BLOCKS||!b||typeof b!=='object')invalid('Document exceeds its block limit.');
      if(b.type==='image'){
        if(++images>MAX_IMAGES)invalid('A document can contain up to 12 images.');
        return validateImage(b);
      }
      if(b.type==='field'&&d.version>=4){
        let field;
        try{field=R.fieldDefinition(b);}catch(e){invalid(e.message);}
        if(field.kind==='system'&&d.version<8)invalid('System fields require the latest Document Designer. Refresh and try again.');
        if(R.Smart.signaturePolicy(field)&&d.version<5)invalid('Signature permissions require the latest Document Designer. Refresh and try again.');
        if(fieldIds.has(field.id)||fieldIds.size>=100)invalid('Fields must have unique IDs, up to 100 per document.');
        fieldIds.add(field.id);
        return field;
      }
      if(b.type==='paragraph'){
        if(!R.ALIGNS.includes(b.align)||!Array.isArray(b.runs)||b.runs.length>R.MAX_RUNS)invalid('Invalid paragraph.');
        return {type:'paragraph',align:b.align,runs:b.runs.map(run=>{
          if(++runCount>R.MAX_RUNS||!run||typeof run.text!=='string'||run.text.length>60000)invalid('Invalid text run.');
          const out={text:run.text};
          if(run.font!==undefined){if(!R.FONTS.includes(run.font))invalid('Unsupported font.');out.font=run.font;}
          if(run.size!==undefined){if(!R.SIZES.includes(run.size))invalid('Unsupported font size.');out.size=run.size;}
          for(const mark of ['bold','italic','underline'])if(run[mark]!==undefined){if(typeof run[mark]!=='boolean')invalid('Invalid text formatting.');if(run[mark])out[mark]=true;}
          return out;
        })};
      }
      if(b.type==='table'&&allowTables){
        if(++tableCount>R.MAX_TABLES||!Array.isArray(b.rows)||!b.rows.length||b.rows.length>R.MAX_ROWS||!Array.isArray(b.rows[0])||!b.rows[0].length||b.rows[0].length>R.MAX_COLS)invalid('Invalid table dimensions.');
        const cols=b.rows[0].length;
        let sizing,grid;try{sizing=R.tableSizing(b,b.rows.length,cols);grid=R.tableGrid(b);}catch(e){invalid(e.message);}
        const borders=R.borderEntries(grid);
        return {type:'table',...sizing,...(grid.merges.length?{merges:grid.merges}:{}),...(borders.length?{hiddenBorders:borders}:{}),rows:b.rows.map(row=>{
          if(!Array.isArray(row)||row.length!==cols)invalid('Table rows must have equal columns.');
          cellCount+=row.length;if(cellCount>R.MAX_CELLS)invalid('Document exceeds its table cell limit.');
          return row.map(cell=>richBlocks(cell,false));
        })};
      }
      invalid('Unsupported document block.');
    });
  }
  const textOnly={version:1,paper:clean.paper,orientation:clean.orientation,margins,headerEnabled:clean.headerEnabled,footerEnabled:clean.footerEnabled};
  for(const key of REGION_KEYS){
    const max=key==='body'?60000:2000;
    if(d.version===1){
      if(typeof d[key]!=='string'||d[key].length>max)invalid('Document text exceeds its limit.');
      clean[key]=textOnly[key]=d[key];
    }else if(d.version>=3){
      clean[key]=richBlocks(d[key],true);
      const text=R.regionText(clean[key]);if(text.length>max)invalid('Document text exceeds its limit.');textOnly[key]=text;
    }else{
      if(!Array.isArray(d[key])||!d[key].length||d[key].length>MAX_IMAGES*2+1||d[key].length%2!==1)invalid('Invalid document region.');
      let text='';
      clean[key]=d[key].map((block,i)=>{
        if(i%2===0){
          if(!block||block.type!=='text'||typeof block.text!=='string'||block.text.length>max)invalid('Invalid document text.');
          text+=block.text;return {type:'text',text:block.text};
        }
        if(++images>MAX_IMAGES)invalid('A document can contain up to 12 images.');
        return validateImage(block);
      });
      if(text.length>max)invalid('Document text exceeds its limit.');
      textOnly[key]=text;
    }
  }
  if(d.version>=3){try{R.Smart.validateDocument(clean);}catch(e){invalid(e.message);}}
  if(d.namingRule!==undefined){
    if(d.version<6)invalid('Naming rules require the latest Document Designer. Refresh and try again.');
    try{clean.namingRule=Naming.validateRule(d.namingRule,R.Smart.fields(clean));if(d.version<7&&clean.namingRule.components.some(p=>p.valueFormat))invalid('Value formatting requires the latest Document Designer. Refresh and try again.');if(d.version<9&&clean.namingRule.components.some(p=>p.sequenceScope!==undefined))invalid('Combined sequence scope and reset policy require the latest Document Designer. Refresh and try again.');}catch(e){invalid(e.message);}
  }
  if(d.formAccess!==undefined){
    if(d.version<10)invalid('Form permissions require the latest Document Designer.');
    try{clean.formAccess=require('../public/js/document_form_access').validate(d.formAccess);}catch(e){invalid(e.message);}
  }
  if(Buffer.byteLength(JSON.stringify(textOnly))>70000)invalid('Document text exceeds the 70 KB limit.');
  if(Buffer.byteLength(JSON.stringify(clean))>MAX_DOCUMENT_BYTES)invalid('Document images and text exceed the 1.5 MB limit.');
  return clean;
}
function readStoredDocument(value){if(Buffer.isBuffer(value))value=value.toString('utf8');return validateDocument(typeof value==='string'?JSON.parse(value):value);}
function permission(actor,menu,map){if(!isDocument(menu)||!access.treeVisible(actor,menu,map))return 'none';return access.treeContentManage(actor,menu,map)?'manage':'view';}
module.exports={MARKER,isDocument,SIZES,blankDocument,validateDocument,readStoredDocument,permission,DOCUMENT_CONTENT_TYPE,MAX_DOCUMENT_BYTES,MAX_IMAGE_BYTES,MAX_IMAGES,validateImage};
