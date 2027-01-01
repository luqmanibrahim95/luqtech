'use strict';
// Deterministically generated real PNG (no external asset or dependency).
const zlib=require('node:zlib');
function crc32(bytes){let crc=0xffffffff;for(const b of bytes){crc^=b;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
function chunk(type,data){const tag=Buffer.from(type),out=Buffer.alloc(data.length+12);out.writeUInt32BE(data.length,0);tag.copy(out,4);data.copy(out,8);out.writeUInt32BE(crc32(Buffer.concat([tag,data])),out.length-4);return out;}
function png(width=220,height=220){
 const raw=Buffer.alloc((1+width*3)*height);let rng=0x12345678;
 for(let y=0;y<height;y++)for(let x=1;x<=width*3;x++){rng^=rng<<13;rng^=rng>>>17;rng^=rng<<5;raw[y*(width*3+1)+x]=rng&255;}
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=2;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
const picture=(width=220,height=220)=>({type:'image',mime:'image/png',data:png(width,height).toString('base64'),widthMm:30});
module.exports={png,picture};
