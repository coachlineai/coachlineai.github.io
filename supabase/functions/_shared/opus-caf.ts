// The voice API returns Ogg Opus. CAF stores the same packets and a packet-size table.
// ElevenLabs returns a single mono/stereo stream of fixed-duration Opus packets.
const ascii=(b:Uint8Array,p:number,n:number)=>String.fromCharCode(...b.subarray(p,p+n));
function join(parts:Uint8Array[]){
  const result=new Uint8Array(parts.reduce((total,p)=>total+p.length,0));
  let pos=0;
  for(const p of parts){result.set(p,pos);pos+=p.length;}
  return result;
}
function chunk(type:string,bytes:Uint8Array){
  const header=new Uint8Array(12);
  header.set(new TextEncoder().encode(type));
  new DataView(header.buffer).setBigUint64(4,BigInt(bytes.length));
  return join([header,bytes]);
}
function variableInt(n:number){
  const bytes=[n&127];
  while((n=Math.floor(n/128))>0)bytes.unshift(128|(n&127));
  return bytes;
}
export function packetFrames(packet:Uint8Array){
  const config=packet[0]>>3,code=packet[0]&3;
  const frame=config>=16?[120,240,480,960][config%4]:config>=12?[480,960][config%2]:[480,960,1920,2880][config%4];
  const count=code===0?1:code===3?(packet[1]&63):2;
  if(!count||frame*count>5760)throw Error('Unsupported Opus frame');
  return frame*count;
}
export function opusCaf(input:Uint8Array){
  if(input.length<50||input.length>4*1024*1024)throw Error('Invalid Opus length');
  const source=new DataView(input.buffer,input.byteOffset,input.byteLength);
  const packets:Uint8Array[]=[];
  let offset=0,pieces:Uint8Array[]=[],serial:number|undefined,sequence=0,granule=0,eos=false;
  let firstAudioEnd=0,firstAudioPackets=0;
  while(offset<input.length){
    if(eos||offset+27>input.length||ascii(input,offset,4)!=='OggS'||input[offset+4]!==0)throw Error('Expected Ogg Opus');
    const stream=source.getUint32(offset+14,true),flags=input[offset+5];
    if((serial!==undefined&&serial!==stream)||source.getUint32(offset+18,true)!==sequence++||Boolean(flags&1)!==Boolean(pieces.length))throw Error('Invalid Ogg sequence');
    serial=stream;eos=Boolean(flags&4);
    const segments=input[offset+26],table=offset+27;
    let pos=table+segments;
    if(pos>input.length)throw Error('Incomplete Ogg page');
    const size=source.getBigInt64(offset+6,true);if(size>=0n)granule=Number(size);
    for(let i=0;i<segments;i++){
      const len=input[table+i];
      if(pos+len>input.length)throw Error('Incomplete Opus packet');
      pieces.push(input.subarray(pos,pos+len));pos+=len;
      if(len<255){packets.push(join(pieces));pieces=[];}
    }
    // Ogg streams can start at a nonzero granule. Only an audio page
    // before EOS establishes its origin independently of end trimming.
    if(!eos && !firstAudioPackets && packets.length>2 && size>=0n){
      firstAudioEnd=Number(size);
      firstAudioPackets=packets.length-2;
    }
    offset=pos;
  }
  const head=packets.shift(),tags=packets.shift();
  if(!eos||pieces.length||!head||head.length<19||ascii(head,0,8)!=='OpusHead'||head[18]!==0||![1,2].includes(head[9])||!tags||ascii(tags,0,8)!=='OpusTags'||!packets.length)throw Error('Unsupported Opus stream');
  const frames=packetFrames(packets[0]);
  if(packets.some(p=>!p.length||packetFrames(p)!==frames))throw Error('Variable Opus duration');
  const skip=head[10]+(head[11]<<8),total=frames*packets.length;
  const origin=Math.max(0,firstAudioEnd-firstAudioPackets*frames);
  const duration=granule-origin;
  if(!Number.isSafeInteger(granule)||duration<=skip||duration>total)throw Error('Invalid duration');
  // Ogg granules always count 48 kHz samples. Messages' native voice-note
  // profile uses a mono Opus decoder clocked at 24 kHz (480 frames per 20 ms).
  // Opus decoders select their output rate and channel count at decode time.
  const playbackRate=24000, channels=1, framesPerPacket=frames*playbackRate/48000;
  const desc=new Uint8Array(32),d=new DataView(desc.buffer);
  d.setFloat64(0,playbackRate);
  desc.set(new TextEncoder().encode('opus'),8);
  d.setUint32(20,framesPerPacket);
  d.setUint32(24,channels);
  const table=new Uint8Array(24),t=new DataView(table.buffer);
  t.setBigUint64(0,BigInt(packets.length));
  t.setBigUint64(8,BigInt(framesPerPacket*packets.length));
  // Core Audio's Opus magic cookie, as written by Apple's afconvert.
  const cookie=new Uint8Array(28),settings=new DataView(cookie.buffer);
  settings.setInt32(0,2048); // OPUS_APPLICATION_VOIP
  settings.setInt32(4,playbackRate);
  settings.setInt32(8,framesPerPacket);
  settings.setInt32(12,-1000); // OPUS_AUTO
  settings.setInt32(16,channels);
  return join([Uint8Array.of(99,97,102,102,0,1,0,0),chunk('desc',desc),chunk('kuki',cookie),
    chunk('data',join([new Uint8Array(4),...packets])),chunk('pakt',join([table,Uint8Array.from(packets.flatMap(p=>variableInt(p.length)))]))]);
}
