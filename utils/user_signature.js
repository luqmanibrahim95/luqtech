'use strict';
// Profile signatures are private raster files, never static uploads. Form
// signing/approval is deliberately separate; later sign operations must
// snapshot the image, not retain a mutable reference to this profile file.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const sharp=require('sharp');
const MAX_UPLOAD_BYTES=3*1024*1024,MAX_SIGNATURE_BYTES=600*1024,MAX_PIXELS=8_000_000;
const formats={'image/png':'png','image/jpeg':'jpeg','image/webp':'webp'};
function invalid(message){throw Object.assign(Error(message),{status:400});}
function ownerKey(id){
 const s=typeof id==='string'||typeof id==='number'&&Number.isSafeInteger(id)?String(id):'';
 if(!/^[1-9]\d{0,19}$/.test(s))throw Object.assign(Error('Please sign in again.'),{status:401});
 return s;
}
async function normalizeSignature(file){
 if(!file?.buffer||!Buffer.isBuffer(file.buffer)||!file.buffer.length||file.buffer.length>MAX_UPLOAD_BYTES)invalid('Choose a PNG, JPG or WebP signature up to 3 MB.');
 if(!Object.hasOwn(formats,file.mimetype))invalid('Only PNG, JPG and WebP are supported.');
 try{
  const input=sharp(file.buffer,{limitInputPixels:MAX_PIXELS,failOn:'error'});
  const meta=await input.metadata();
  if(meta.format!==formats[file.mimetype]||!meta.width||!meta.height||meta.width*meta.height>MAX_PIXELS||
     meta.width>6000||meta.height>6000||(meta.pages||1)>1)invalid('Choose a single PNG, JPG or WebP image (maximum 8 megapixels).');
  // Orient, strip metadata, reduce large scans and convert to RGBA. Remove
  // white/near-white background while preserving the colour of the ink.
  const {data,info}=await input.rotate().resize({width:1200,height:480,fit:'inside',withoutEnlargement:true}).toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true});
  if(info.channels!==4)invalid('Unsupported image colour format.');
  let left=info.width,top=info.height,right=-1,bottom=-1,ink=0;
  for(let y=0;y<info.height;y++)for(let x=0;x<info.width;x++){
   const i=(y*info.width+x)*4,r=data[i],g=data[i+1],b=data[i+2],a=data[i+3];
   if(a<12||Math.min(r,g,b)>=245){data.fill(0,i,i+4);continue;}
   if(a>=24&&Math.min(r,g,b)<225)ink++;
   left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
  }
  if(ink<12||right<left||bottom<top)invalid('The image is blank. Draw or upload a visible signature.');
  const border=8;
  const output=await sharp(data,{raw:{width:info.width,height:info.height,channels:4}})
   .extract({left,top,width:right-left+1,height:bottom-top+1})
   .resize({width:984,height:344,fit:'inside',withoutEnlargement:true})
   .extend({top:border,bottom:border,left:border,right:border,background:{r:0,g:0,b:0,alpha:0}})
   .png({compressionLevel:9}).toBuffer();
  if(output.length>MAX_SIGNATURE_BYTES)invalid('The signature is too detailed. Use a simpler scan or drawing.');
  return output;
 }catch(error){
  if(error.status)throw error;
  invalid('Unable to read this image. Choose a valid PNG, JPG or WebP signature within the size limit.');
 }
}
function createSignatureStore(directory){
 const filename=id=>path.join(directory,'user-'+ownerKey(id)+'.png');
 async function read(id){
  const target=filename(id);let handle;
  try{
   handle=await fs.open(target,'r');
   const stat=await handle.stat();
   if(!stat.isFile()||stat.size<8||stat.size>MAX_SIGNATURE_BYTES)throw Error('Invalid stored signature.');
   const data=await handle.readFile();
   if(data.length!==stat.size)throw Error('Invalid stored signature size.');
   return {data,updatedAt:stat.mtime.toISOString()};
  }catch(error){if(error.code==='ENOENT')return null;throw error;}
  finally{if(handle)await handle.close();}
 }
 async function save(id,data){
  const target=filename(id);
  if(!Buffer.isBuffer(data)||!data.length||data.length>MAX_SIGNATURE_BYTES)throw Error('Invalid normalized signature.');
  await fs.mkdir(directory,{recursive:true,mode:0o700});
  const temp=path.join(directory,'.tmp-'+crypto.randomUUID());
  try{
   // A failed upload cannot corrupt the previously saved signature.
   await fs.writeFile(temp,data,{mode:0o600,flag:'wx'});
   await fs.rename(temp,target);
   return await read(id);
  }finally{await fs.unlink(temp).catch(error=>{if(error.code!=='ENOENT')throw error;});}
 }
 async function remove(id){try{await fs.unlink(filename(id));}catch(error){if(error.code!=='ENOENT')throw error;}}
 return {read,save,remove};
}
module.exports={createSignatureStore,normalizeSignature,MAX_UPLOAD_BYTES,MAX_SIGNATURE_BYTES,ownerKey};
