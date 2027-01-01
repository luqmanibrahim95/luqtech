'use strict';
const sharp=require('sharp');
const {ownerKey}=require('./user_signature');
// Compact raster snapshot, independent of future changes to My Signature.
// Preserve transparency and ink. The 45 KiB cap permits two signatures
// alongside a large existing sketch within the existing form byte limit.
async function createSnapshot(store,actor,clock=()=>new Date()){
 const user_id=ownerKey(actor.id);
 const signature=await store.read(user_id);
 if(!signature)throw Object.assign(Error('No saved signature. Set up My Signature in My Profile, then try again.'),{status:400});
 let bytes;
 for(const width of [700,560,420,320]){
  bytes=await sharp(signature.data,{limitInputPixels:1000000,failOn:'error'}).resize({width,height:Math.round(width*.36),fit:'inside',withoutEnlargement:true}).png({palette:true,quality:90,effort:6}).toBuffer();
  if(bytes.length<=45*1024)break;
 }
 if(!bytes||bytes.length>45*1024)throw Object.assign(Error('Signature image is too detailed. Save a simpler profile signature.'),{status:400});
 const text=(value,max)=>String(value??'').replace(/[\u0000-\u001f]/g,' ').trim().slice(0,max);
 const name=text([actor.first_name,actor.last_name].filter(Boolean).join(' '),200);
 if(!name)throw Object.assign(Error('Account name is unavailable. Refresh your profile.'),{status:409});
 return {mime:'image/png',data:bytes.toString('base64'),user_id,name,position:text(actor.position,120),signed_at:clock().toISOString()};
}
module.exports={createSnapshot};
