import omggif from 'npm:omggif@1.0.10';
import {PNG} from 'npm:pngjs@7.0.0';
import {Buffer} from 'node:buffer';

// Convert the first frame of GIFs and ordinary uncompressed Windows bitmaps.
export function rasterPng(bytes:Uint8Array):Buffer|null{
  const b=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const gif=/^GIF8[79]a$/.test(b.toString('ascii',0,6));
  if(!gif && b.toString('ascii',0,2)!=='BM')return null;
  const reader=gif?new omggif.GifReader(b):null;
  if(!reader && (b.length<54 || b.readUInt32LE(14)<40 || b.readUInt32LE(30)!==0 || ![24,32].includes(b.readUInt16LE(28))))return null;
  const w=reader?reader.width:b.readInt32LE(18);
  const h=reader?reader.height:Math.abs(b.readInt32LE(22));
  if(w<1||h<1||w*h>4000000)throw Error('photo too large');
  const data=Buffer.alloc(w*h*4);
  if(reader)reader.decodeAndBlitFrameRGBA(0,data);
  else{
    const start=b.readUInt32LE(10), step=b.readUInt16LE(28)/8, stride=Math.ceil(w*step/4)*4;
    if(start<54 || start+stride*h>b.length)throw Error('unsupported attachment');
    for(let y=0;y<h;y++){
      const row=start+(b.readInt32LE(22)>0?h-1-y:y)*stride;
      for(let x=0;x<w;x++){
        const src=row+x*step,dst=(y*w+x)*4;
        data[dst]=b[src+2];data[dst+1]=b[src+1];data[dst+2]=b[src];data[dst+3]=255;
      }
    }
  }
  return PNG.sync.write({width:w,height:h,data});
}
