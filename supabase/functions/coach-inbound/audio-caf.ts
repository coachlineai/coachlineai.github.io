// Apple voice messages use CAF. Preserve Opus packets in an Ogg container for Gemini.
import {Buffer} from 'node:buffer';
import {packetFrames} from '../_shared/opus-caf.ts';

const crcTable=Uint32Array.from({length:256},(_,i)=>{
  let c=i<<24;
  for(let bit=0;bit<8;bit++)c=(c<<1)^((c&0x80000000)?0x04c11db7:0);
  return c>>>0;
});
function oggPage(packet:Uint8Array,seq:number,granule:number,flags:number){
  const segments=Math.floor(packet.length/255)+1;
  if(segments>255)throw Error('Unsupported audio packet');
  const page=Buffer.alloc(27+segments+packet.length);
  page.write('OggS');page[5]=flags;page.writeBigInt64LE(BigInt(granule),6);
  page.writeUInt32LE(1,14);page.writeUInt32LE(seq,18);page[26]=segments;
  page.fill(255,27,27+segments-1);page[26+segments]=packet.length%255;
  page.set(packet,27+segments);
  let crc=0;
  for(const b of page)crc=((crc<<8)^crcTable[(crc>>>24)^b])>>>0;
  page.writeUInt32LE(crc,22);return page;
}
export function unpackCaf(bytes:Buffer){
  if(bytes.length<8 || bytes.toString('ascii',0,4)!=='caff' || bytes.readUInt16BE(4)!==1)throw Error('Invalid audio');
  const chunks=new Map<string,Buffer>();
  for(let at=8;at<bytes.length;){
    if(at+12>bytes.length)throw Error('Invalid audio header');
    const tag=bytes.toString('ascii',at,at+4), length=Number(bytes.readBigInt64BE(at+4));
    at+=12;
    const end=length===-1 && tag==='data'?bytes.length:at+length;
    if(end<at||end>bytes.length || !Number.isSafeInteger(end))throw Error('Incomplete audio');
    if(['data','desc','pakt'].includes(tag))chunks.set(tag,bytes.subarray(at,end));
    at=end;
  }
  const desc=chunks.get('desc'), data=chunks.get('data');
  if(!desc || desc.length!==32 || !data || data.length<=4)throw Error('Missing audio data');
  const audio=data.subarray(4), codec=desc.toString('ascii',8,12);
  const rate=desc.readDoubleBE(0), channels=desc.readUInt32BE(24), flags=desc.readUInt32BE(12);
  if(!Number.isInteger(rate)||rate<8000||rate>192000||![1,2].includes(channels))throw Error('Unsupported audio layout');
  if(codec==='lpcm' && desc.readUInt32BE(28)===16 && !(flags&1) && desc.readUInt32BE(16)===2*channels && audio.length%(2*channels)===0){
    const wav=Buffer.alloc(44+audio.length);
    wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
    wav.writeUInt16LE(1,20);wav.writeUInt16LE(channels,22);wav.writeUInt32LE(rate,24);
    wav.writeUInt32LE(rate*channels*2,28);wav.writeUInt16LE(channels*2,32);wav.writeUInt16LE(16,34);
    wav.write('data',36);wav.writeUInt32LE(audio.length,40);wav.set(audio,44);
    // CAF's LPCM flag 2 denotes little endian samples.
    if(!(flags&2))wav.subarray(44).swap16();
    return {bytes:wav,mimeType:'audio/wav'};
  }
  const table=chunks.get('pakt'),fixed=desc.readUInt32BE(16);
  if(codec!=='opus'||(!fixed && (!table||table.length<24)))throw Error('Unsupported CAF encoding');
  const count=table?Number(table.readBigInt64BE(0)):audio.length/fixed;
  if(!Number.isInteger(count)||count<=0||count>24000)throw Error('Invalid packet count');
  const scale=48000/rate;
  const skip=table?Math.round(table.readInt32BE(16)*scale):0;
  const tail=table?Math.round(table.readInt32BE(20)*scale):0;
  if(skip<0||skip>65535||tail<0)throw Error('Invalid audio timing');
  const head=Buffer.alloc(19);head.write('OpusHead');head[8]=1;head[9]=channels;
  head.writeUInt16LE(skip,10);head.writeUInt32LE(rate,12);
  const tags=Buffer.alloc(16);tags.write('OpusTags');
  const pages=[oggPage(head,0,0,2),oggPage(tags,1,0,0)];
  let at=0, pos=24, granule=0;
  for(let i=0;i<count;i++){
    let size=fixed;
    if(!size){
      let octet;
      do{
        if(!table||pos>=table.length||size>65535)throw Error('Invalid packet table');
        octet=table[pos++];size=size*128+(octet&127);
      }while(octet&128);
    }
    if(size<1 || size>65024 || at+size>audio.length)throw Error('Invalid audio packet');
    const packet=audio.subarray(at,at+size);at+=size;
    const frames=packetFrames(packet);granule+=frames;
    const last=i===count-1;
    if(last && (tail>frames || granule-tail<=skip))throw Error('Invalid audio duration');
    pages.push(oggPage(packet,i+2,granule-(last?tail:0),last?4:0));
  }
  if(at!==audio.length)throw Error('Incomplete packet table');
  return {bytes:Buffer.concat(pages),mimeType:'audio/ogg'};
}
