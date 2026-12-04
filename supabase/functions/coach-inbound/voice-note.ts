import {speak, voiceKey} from '../_shared/elevenlabs.ts';
import {opusCaf} from '../_shared/opus-caf.ts';

export async function prepareVoiceNote(db: any, client: string, owner: string, service: unknown, text: string) {
  // Keep links, structured plans and longer replies readable in the thread.
  if (String(service).toLowerCase() !== 'imessage' || !voiceKey() || !text.trim() || text.length > 650 ||
      /https?:\/\/|www\.|^\s*(?:[-*•]|\d+[.)])\s/m.test(text)) return null;
  const currentVoice = async () => {
    const {data,error} = await db.rpc('client_elevenlabs_voice',{client,owner_id:owner});
    if (error) throw Error('Voice eligibility unavailable');
    return typeof data === 'string' ? data : null;
  };
  try {
    const voice = await currentVoice();
    if (!voice) return null;
    const audio = opusCaf(await speak(voice,text,'opus_48000_32'));
    if (await currentVoice() !== voice) return null;
    const file = new FormData();
    file.append('file',new Blob([audio],{type:'audio/x-caf'}),'AudioMessage.caf');
    const uploaded = await fetch('https://api.sendblue.com/api/upload-file',{
      method:'POST', body:file,
      headers:{'sb-api-key-id':Deno.env.get('SENDBLUE_API_KEY_ID')!, 'sb-api-secret-key':Deno.env.get('SENDBLUE_API_SECRET_KEY')!},
      signal:AbortSignal.timeout(12000)
    });
    if (!uploaded.ok) throw Error('Voice upload declined');
    const media = new URL((await uploaded.json()).media_url);
    if (media.protocol !== 'https:' || !media.pathname.toLowerCase().endsWith('.caf')) return null;
    return await currentVoice() === voice ? media.href : null;
  } catch {
    console.warn('Voice note unavailable; using the text reply.');
    return null;
  }
}
