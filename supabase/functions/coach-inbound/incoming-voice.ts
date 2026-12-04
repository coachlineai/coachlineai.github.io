import {Buffer} from 'node:buffer';
import {unpackCaf} from './audio-caf.ts';
import {sendblueMediaUrl,mediaBytes} from './inbound-media.ts';

const extensions=/\.(?:caf|wav|wave|mp3|m4a|aac|ogg|oga|opus|flac|aif|aiff|amr|3ga|weba)$/i;
function audioType(bytes:Buffer,mime:string){
  const tag=bytes.toString('latin1',0,4), kind=bytes.toString('latin1',8,12);
  if(tag==='caff')return 'audio/x-caf';
  if(tag==='RIFF' && kind==='WAVE')return 'audio/wav';
  if(tag==='OggS')return 'audio/ogg';
  if(tag==='fLaC')return 'audio/flac';
  if(tag==='FORM' && ['AIFF','AIFC'].includes(kind))return 'audio/aiff';
  if(bytes.toString('ascii',4,8)==='ftyp' && (/^(?:M4A |M4B )$/.test(kind)||mime.startsWith('audio/')))return 'audio/m4a';
  if(bytes.toString('ascii',0,3)==='ID3' || bytes[0]===255 && (bytes[1]&224)===224){
    return bytes[0]===255 && (bytes[1]&246)===240?'audio/aac':'audio/mp3';
  }
  if(bytes[0]===26 && bytes[1]===69 && bytes[2]===223 && bytes[3]===163 && mime.startsWith('audio/'))return 'audio/webm';
  return '';
}
export async function isVoiceAttachment(raw:string,mime:string,mayInspect:boolean){
  if(!raw)return false;
  let url:URL;try{url=sendblueMediaUrl(raw);}catch{return false;}
  const name=decodeName(url.pathname);
  if(mime.startsWith('audio/') || extensions.test(name))return true;
  if(!mayInspect || mime.startsWith('image/') || /\.(?:jpe?g|png|gif|webp|heic|heif|avif|bmp|tiff?|svg|mov|mp4|pdf)$/i.test(name))return false;
  // Older callbacks may give an opaque file name and omit the media type.
  try{
    const res=await fetch(url,{redirect:'error',headers:{Range:'bytes=0-63'},signal:AbortSignal.timeout(4000)});
    if(!res.ok || !res.body){await res.body?.cancel();return false;}
    const type=(res.headers.get('content-type')||'').toLowerCase(),reader=res.body.getReader();
    try{
      if(type.startsWith('audio/'))return true;
      const prefix=Buffer.alloc(64);let size=0;
      while(size<64){const {done,value}=await reader.read();if(done)break;const n=Math.min(value.length,64-size);prefix.set(value.subarray(0,n),size);size+=n;}
      return !!audioType(prefix.subarray(0,size),type);
    }finally{await reader.cancel();}
  }catch{return false;}
}
function decodeName(value:string){try{return decodeURIComponent(value);}catch{return value;}}
export async function readVoiceAttachment(raw:string,hint=''){
  const url=sendblueMediaUrl(raw);
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(12000)});
  const bytes=Buffer.from(await mediaBytes(res));
  let mime=hint.startsWith('audio/')?hint:(res.headers.get('content-type')||'').toLowerCase();
  if(/\.(?:m4a|weba)$/i.test(decodeName(url.pathname)))mime='audio/'+(/\.m4a$/i.test(decodeName(url.pathname))?'m4a':'webm');
  const type=audioType(bytes,mime);
  if(!type)throw Error('Unsupported voice recording');
  const audio=type==='audio/x-caf'?unpackCaf(bytes):{bytes,mimeType:type};
  return {inlineData:{mimeType:audio.mimeType,data:audio.bytes.toString('base64')}};
}
