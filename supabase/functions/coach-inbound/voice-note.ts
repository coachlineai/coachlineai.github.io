import {opusCaf} from '../_shared/opus-caf.ts';
import {conciseSpeech,type GenerateSpeech} from '../_shared/reply-speech.ts';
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

export async function prepareVoiceNote(db:any,client:string,owner:string,voice:string,text:string,generate:GenerateSpeech,language?:string){
  if(!text || !voice || !voiceKey())return null;
  const currentVoice = async () => {
    const {data,error} = await db.rpc('client_elevenlabs_voice',{client,owner_id:owner});
    if (error) throw Error('eligibility lookup failed');
    return typeof data === 'string' ? data : null;
  };
  return renderVoiceNote(voice,text,generate,currentVoice,language);
}

// Setup uses a generic script and the creator's enabled voice before client intake.
export async function renderVoiceNote(voice:string,text:string,generate:GenerateSpeech,currentVoice:()=>Promise<string|null>,language?:string){
  if(!text || !voice || !voiceKey())return null;
  let stage='eligibility',status=0;
  try{
    if(await currentVoice()!==voice)return null;
    stage='spoken summary';
    const script=await conciseSpeech(text,generate);
    stage='synthesis';
    const opus=await speak(voice,script,'opus_48000_32',language,true);
    stage='audio validation';
    let audio:Uint8Array;
    try{audio=opusCaf(opus);}
    catch(formatError){
      // Regenerate once before any upload or delivery, so a malformed clip
      // does not send a live conversation into the background retry queue.
      console.warn('Retrying voice encoding',formatError instanceof Error?formatError.message:'invalid clip');
      if(await currentVoice()!==voice)return null;
      stage='retry synthesis';
      const retryFormat=formatError instanceof Error && formatError.message==='Invalid duration'?'opus_48000_64':'opus_48000_32';
      const replacement=await speak(voice,script,retryFormat,language,true);
      stage='retry audio validation';
      audio=opusCaf(replacement);
    }
    stage='eligibility';
    if(await currentVoice()!==voice)return null;
    stage='upload';
    const file=new FormData();
    file.append('file',new Blob([audio],{type:'audio/x-caf'}),'AudioMessage.caf');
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
      !media.pathname.toLowerCase().endsWith('.caf'))throw Error('invalid media URL');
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
