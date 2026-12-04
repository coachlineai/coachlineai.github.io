import {speak, voiceKey} from '../_shared/elevenlabs.ts';

// null means the reservation explicitly selected text. An unavailable lookup must be retried.
export async function selectReplyVoice(db:any,client:string,owner:string,service:unknown,eventKey:string):Promise<string|null|undefined>{
  if(String(service).toLowerCase()!=='imessage')return null;
  try{
    const {data,error}=await db.rpc('reserve_client_reply_voice',{client,owner_id:owner,event_key:eventKey});
    if(!error)return typeof data==='string'?data:null;
  }catch{/* Keep a failed lookup distinct from a text decision. */}
  console.warn('Voice routing lookup unavailable');
  return undefined;
}

// ElevenLabs mp3_44100_128 uses MPEG-1 Layer III frames. Skip an optional ID3 tag,
// then check the complete frame sequence so empty or truncated files never go to Messages.
export function mp3Duration(bytes:Uint8Array){
  let at=0;
  if(bytes[0]===73 && bytes[1]===68 && bytes[2]===51){
    if(bytes.length<10 || bytes.subarray(6,10).some(b=>b>127))throw Error('invalid mp3 header');
    at=10+bytes.subarray(6,10).reduce((size,b)=>size*128+b,0);
    if(bytes[3]===4 && (bytes[5]&16))at+=10;
  }
  const rates=[0,32,40,48,56,64,80,96,112,128,160,192,224,256,320];
  let frames=0;
  while(at+4<=bytes.length){
    if(bytes.length-at===128 && bytes[at]===84 && bytes[at+1]===65 && bytes[at+2]===71){at+=128;break;}
    const h=bytes[at+2], kbps=rates[h>>4];
    if(bytes[at]!==255 || (bytes[at+1]&254)!==250 || !kbps || (h&12)!==0)throw Error('invalid mp3 frame');
    at+=Math.floor(144000*kbps/44100)+((h>>1)&1);
    frames++;
  }
  if(at!==bytes.length || frames<2)throw Error('incomplete mp3');
  return frames*1152/44100;
}

export async function prepareVoiceNote(db:any,client:string,owner:string,voice:string,text:string){
  if(!text || !voice || !voiceKey())return null;
  const currentVoice = async () => {
    const {data,error} = await db.rpc('client_elevenlabs_voice',{client,owner_id:owner});
    if (error) throw Error('eligibility lookup failed');
    return typeof data === 'string' ? data : null;
  };
  let stage='eligibility',status=0;
  try{
    if(await currentVoice()!==voice)return null;
    stage='synthesis';
    const audio=await speak(voice,text,'mp3_44100_128');
    stage='audio validation';
    mp3Duration(audio);
    stage='eligibility';
    if(await currentVoice()!==voice)return null;
    stage='upload';
    const file=new FormData();
    file.append('file',new Blob([audio],{type:'audio/mpeg'}),'Coaching-reply.mp3');
    const uploaded=await fetch('https://api.sendblue.com/api/upload-file',{
      method:'POST',body:file,headers:{'sb-api-key-id':Deno.env.get('SENDBLUE_API_KEY_ID')!,'sb-api-secret-key':Deno.env.get('SENDBLUE_API_SECRET_KEY')!},
      signal:AbortSignal.timeout(16000)
    });
    status=uploaded.status;
    if(!uploaded.ok)throw Error('upload failed');
    const media=new URL((await uploaded.json()).media_url);
    const storageHost=media.hostname==='storage.googleapis.com' || media.hostname.endsWith('.storage.googleapis.com') ||
      media.hostname.endsWith('.sendblue.com') || media.hostname.endsWith('.sendblue.co');
    if(media.protocol!=='https:' || media.username || media.password || media.port || !storageHost ||
      !media.pathname.toLowerCase().endsWith('.mp3'))throw Error('invalid media URL');
    stage='hosted file validation';
    const served=await fetch(media,{redirect:'error',signal:AbortSignal.timeout(10000)});
    status=served.status;
    if(!served.ok || (served.headers.has('content-length') && Number(served.headers.get('content-length'))!==audio.length)){
      await served.body?.cancel();throw Error('unavailable attachment');
    }
    const reader=served.body?.getReader();
    if(!reader)throw Error('missing audio');
    let offset=0;
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      if(offset+value.length>audio.length || value.some((byte,i)=>byte!==audio[offset+i])){
        await reader.cancel();throw Error('changed audio');
      }
      offset+=value.length;
    }
    if(offset!==audio.length)throw Error('incomplete audio');
    stage='eligibility';
    return await currentVoice()===voice?media.href:null;
  }catch(error){
    const reason=error instanceof Error && /^(Check the ElevenLabs subscription|Check the ElevenLabs API key|ElevenLabs is busy|ElevenLabs requires voice verification)/.test(error.message) ? error.message : '';
    console.warn('Audio preparation failed',stage,status||'',reason);
    return null;
  }
}
