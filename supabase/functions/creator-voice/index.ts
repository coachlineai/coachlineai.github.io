import {createClient} from 'npm:@supabase/supabase-js@2.49.8';
import {elevenLabs, speak, voiceError, voiceKey} from '../_shared/elevenlabs.ts';

import {spokenReply} from '../_shared/reply-speech.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const headers = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Cache-Control':'no-store'};
const json = (data: unknown, status = 200) => Response.json(data, {status, headers});
const voices = () => db.from('creator_elevenlabs_voices');
const sampleScript='Hey, this is your AI coach. You showed up today. Let’s go! How did that last set feel?';
const audioReply=(audio:Uint8Array)=>new Response(audio,{headers:{...headers,'Content-Type':'audio/mpeg'}});
async function checked(query: any) {
  const {data, error} = await query;
  if (error) throw Error('Could not save voice settings. Refresh and try again.');
  return data;
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, {headers});
  if (req.method === 'GET') return json({provider:'elevenlabs',configured:!!voiceKey()});
  if (req.method !== 'POST') return json({}, 405);
  const authorization = req.headers.get('Authorization') || '';
  const token = authorization.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return json({}, 401);
  const auth = await db.auth.getUser(token);
  if (auth.error || !auth.data.user) return json({}, 401);
  const owner = auth.data.user.id;
  try {
    const upload = req.headers.get('Content-Type')?.startsWith('multipart/form-data');
    const body = upload ? null : await req.json();
    const action = upload ? 'create' : body?.action;
    const row = await checked(voices().select('voice_id,enrollment,previewed_at,enabled').eq('creator_id',owner).maybeSingle());
    const preferences=()=>db.from('creator_reply_preferences');
    if (action === 'status') {
      const settings=await checked(preferences().select('reply_mode').eq('creator_id',owner).maybeSingle());
      return json({configured:!!voiceKey(),exists:!!row,created:!!row?.voice_id,enabled:!!row?.enabled,
        previewed:!!row?.previewed_at,replyMode:settings?.reply_mode || 'mixed'});
    }
    if (action === 'setReplyMode') {
      if (!['mixed','voice_only'].includes(body?.mode)) return json({error:'Choose a listed reply format.'},400);
      await checked(preferences().upsert({creator_id:owner,reply_mode:body.mode},{onConflict:'creator_id'}));
      return json({replyMode:body.mode});
    }
    if (action === 'create') {
      if (!voiceKey()) return json({error:'Add the ElevenLabs API key in Coachline’s server settings first.'}, 503);
      if (row) return json({error:'A voice already exists. Refresh to preview or remove it.'}, 409);
      const caller = createClient(url,Deno.env.get('SUPABASE_ANON_KEY')!,{global:{headers:{Authorization:authorization}}});
      const slug = await checked(caller.rpc('creator_signup_slug'));
      if (!slug) {
        const line = await checked(db.from('coach_preview_sessions').select('phone_line').eq('creator_id',owner).maybeSingle());
        if (!line?.phone_line) return json({error:'Publish your Coachline creator page before adding a voice.'}, 403);
      }
      if (Number(req.headers.get('content-length')) > 7*1024*1024) return json({error:'Upload up to two minutes of audio.'}, 413);
      const form = await req.formData();
      const audio = form.get('sample');
      const saveForNotes=form.get('consent')==='my-own-voice-elevenlabs-notes-v1';
      if ((!saveForNotes && form.get('consent') !== 'my-own-voice-elevenlabs-v1') || !(audio instanceof File) || audio.size < 1000 || audio.size > 6*1024*1024)
        return json({error:'Record your own voice and confirm permission to use ElevenLabs.'}, 400);
      const header = new TextDecoder('ascii').decode(await audio.slice(0,12).arrayBuffer());
      if (!header.startsWith('RIFF') || !header.endsWith('WAVE')) return json({error:'Choose a readable recording.'}, 400);
      const reservation = await checked(voices().insert({creator_id:owner}).select('enrollment').single());
      let voice = '', requiresVerification=false;
      try {
        const fields = new FormData();
        fields.set('name','Coachline ' + owner.slice(0,8));
        fields.append('files',audio,'CoachSample.wav');
        const response = await elevenLabs('voices/add',{method:'POST',body:fields});
        if (!response.ok) throw await voiceError(response);
        const result = await response.json();
        if (typeof result.voice_id !== 'string' || !result.voice_id) throw Error('ElevenLabs did not return a voice ID.');
        voice = result.voice_id;
        await checked(voices().update({voice_id:voice}).eq('creator_id',owner).eq('enrollment',reservation.enrollment).select('creator_id').single());
        requiresVerification=result.requires_verification === true;
      } catch (err) {
        if (voice) await elevenLabs('voices/'+encodeURIComponent(voice),{method:'DELETE'}).catch(()=>{});
        await checked(voices().delete().eq('creator_id',owner).eq('enrollment',reservation.enrollment));
        throw err;
      }
      if (!saveForNotes || requiresVerification) return json({ok:true,saved:true,requiresVerification});
      // The clone is already durable. Retain its ID if verification, synthesis or activation needs a retry.
      try {
        const audio=await speak(voice,sampleScript,'mp3_44100_128');
        const current=await checked(voices().update({previewed_at:new Date().toISOString(),enabled:true})
          .eq('creator_id',owner).eq('enrollment',reservation.enrollment).is('previewed_at',null).select('creator_id').maybeSingle());
        if(!current)return json({saved:true,message:'Voice settings changed. Review the current settings below.'});
        return audioReply(audio);
      } catch (err) {
        const reason=err instanceof Error?err.message:'Try Preview AI voice again.';
        return json({saved:true,message:'Voice saved. '+reason});
      }
    }
    if (!row) return json({error:'Create your coaching voice first.'}, 409);
    const update = (values: Record<string, unknown>) => voices().update(values).eq('creator_id',owner).eq('enrollment',row.enrollment);
    if (action === 'disable' || action === 'remove') {
      await checked(update({enabled:false}));
      if (action === 'remove') {
        if (row.voice_id) {
          const response = await elevenLabs('voices/'+encodeURIComponent(row.voice_id),{method:'DELETE'});
          if (!response.ok && response.status !== 404) throw await voiceError(response);
        }
        await checked(voices().delete().eq('creator_id',owner).eq('enrollment',row.enrollment));
      }
      return json({ok:true});
    }
    if (!row.voice_id) return json({error:'Your voice is being created. Refresh in a moment.'}, 409);
    if(action==='replyNote'){
      if(!row.enabled)return json({error:'Enable your saved voice to hear this reply.'},409);
      const session=await checked(db.from('coach_preview_sessions').select('history').eq('creator_id',owner).single());
      const last=session?.history?.at(-1);
      const script=last?.role==='model' && last.parts?.[0]?.text;
      const speech=typeof script==='string' && script===body?.reply && spokenReply(script).script;
      if(!speech)return json({error:'Choose a current Gemini reply for a voice note.'},409);
      const audio=await speak(row.voice_id,speech,'mp3_44100_128');
      const stillEnabled=await checked(voices().select('creator_id').eq('creator_id',owner).eq('enrollment',row.enrollment).eq('enabled',true).maybeSingle());
      if(!stillEnabled)return json({error:'Voice notes were paused or the voice changed.'},409);
      return audioReply(audio);
    }
    if (action === 'preview') {
      const audio = await speak(row.voice_id,sampleScript, 'mp3_44100_128');
      await checked(update({previewed_at:new Date().toISOString()}).select('creator_id').single());
      return audioReply(audio);
    }
    if (action === 'enable' && row.previewed_at && voiceKey()) {
      await checked(update({enabled:true}).select('creator_id').single());
      return json({ok:true});
    }
    return json({error:'Preview your AI voice before enabling it.'}, 409);
  } catch (err) {
    return json({error:err instanceof Error ? err.message : 'Voice settings are temporarily unavailable.'}, 502);
  }
});
