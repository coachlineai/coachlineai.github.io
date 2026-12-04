import {createClient} from 'npm:@supabase/supabase-js@2.49.8';
import {elevenLabs} from '../_shared/elevenlabs.ts';
import {callTime,callWords} from '../_shared/call-script.ts';
import {trainerInstructions} from '../_shared/trainer.ts';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const headers = {'Access-Control-Allow-Origin':'https://coachlineai.github.io', 'Access-Control-Allow-Headers':'authorization, apikey, x-client-info, content-type', 'Access-Control-Allow-Methods':'POST, OPTIONS', 'Cache-Control':'no-store'};
const json = (value: unknown, status=200) => Response.json(value, {status, headers});
const settings = () => db.from('creator_live_calls');
const message = (err: unknown) => err instanceof Error ? err.message : 'Call setup temporarily unavailable.';

function checked<T>(result: {data:T, error:unknown}) {
  if (result.error) throw Error('Could not read or save call settings.');
  return result.data;
}

async function provider(path: string, body?: unknown) {
  const response = await elevenLabs('convai/' + path, body ? {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)
  } : {});
  if (!response.ok) {
    const detail = (await response.json().catch(() => ({}))).detail;
    const code = String(detail?.status || detail?.code || '');
    const reason = typeof detail?.message === 'string' ? detail.message : '';
    if (code === 'missing_permissions' || /permission/i.test(reason))
      throw Error('In ElevenLabs, give the Coachline API key ElevenAgents access to manage agents and start private conversations.');
    if (response.status === 401 || response.status === 403) throw Error('ElevenLabs denied access. Check the Coachline API key and ElevenAgents permissions.');
    if (response.status === 402 || response.status === 429) throw Error('ElevenLabs reached a plan or usage limit. Check your account and retry.');
    throw Error('ElevenLabs could not complete call setup (HTTP ' + response.status + ').');
  }
  return await response.json();
}

async function prepareAgent(owner: string, name: string, enrollment: string, voiceId: string, existing: string | null) {
  if (existing) return existing;
  const claim = crypto.randomUUID();
  const stale = new Date(Date.now() - 3 * 60_000).toISOString();
  const claimed = checked(await settings().update({claim, claimed_at:new Date().toISOString()})
    .eq('creator_id',owner).eq('enabled',true).is('agent_id',null)
    .or('claimed_at.is.null,claimed_at.lt.' + stale).select('creator_id').maybeSingle());
  if (!claimed) throw Error('Call setup is already in progress. Try again in a moment.');
  try {
    const agentName = 'Coachline / ' + name + ' / ' + enrollment;
    const search = await provider('agents?' + new URLSearchParams({search:agentName,page_size:'30'}));
    let id = search.agents?.find((agent: {name:string}) => agent.name === agentName)?.agent_id;
    if (!id) {
      const style = checked(await db.from('coach_preview_sessions').select('published_style').eq('creator_id',owner).maybeSingle());
      const result = await provider('agents/create', {
        name:agentName,
        conversation_config:{
          agent:{language:'en',first_message:callWords.hello(name),max_conversation_duration_message:callWords.goodbye,
            prompt:{built_in_tools:{end_call:{type:'system',name:'end_call',params:{system_tool_type:'end_call'}}},llm:'gemini-2.5-flash',prompt:trainerInstructions(style?.published_style) +
              '\nYou are ' + name + '’s AI fitness coach in a live voice call. Keep turns brief and natural. Never claim to see client records, send messages, or confirm a payment without a successful server result. In a private browser test introduce yourself as AI, discuss general fitness and never charge anyone. For a phone call, follow the verified call controller. While checking membership say: '+callWords.looking+' Ask only for missing contact details. Only use meal or workout records supplied for this verified caller. When the controller says hang up, say its goodbye once then use end_call.'}},
          tts:{voice_id:voiceId}, conversation:{max_duration_seconds:callTime.includedSeconds}
        },
        platform_settings:{auth:{enable_auth:true}, privacy:{record_voice:false,retention_days:0,delete_transcript_and_pii:true,delete_audio:true}}
      });
      id = result.agent_id;
    }
    if (typeof id !== 'string' || !id) throw Error('ElevenLabs did not return an agent.');
    const config = await provider('agents/' + encodeURIComponent(id));
    if (config.platform_settings?.auth?.enable_auth !== true || config.conversation_config?.tts?.voice_id !== voiceId ||
        config.conversation_config?.agent?.prompt?.llm !== 'gemini-2.5-flash') throw Error('The private agent’s settings do not match this saved voice and Gemini model.');
    checked(await settings().update({agent_id:id,claim:null,claimed_at:null}).eq('creator_id',owner).eq('claim',claim).select('creator_id').single());
    return id;
  } finally {
    await settings().update({claim:null,claimed_at:null}).eq('creator_id',owner).eq('claim',claim);
  }
}

async function phoneRouteStatus(owner: string, agent: string | null) {
  const line = checked(await db.from('coach_preview_sessions').select('phone_line').eq('creator_id',owner).maybeSingle())?.phone_line;
  if (!line || !/^\+[1-9]\d{7,14}$/.test(line) || !agent) return json({error:'Save a dedicated line and prepare the agent first.'},409);
  const id = Deno.env.get('SENDBLUE_API_KEY_ID');
  const secret = Deno.env.get('SENDBLUE_API_SECRET_KEY');
  if (!id || !secret) return json({error:'Sendblue credentials unavailable.'},503);
  const [inventory, forwarding] = await Promise.all([
    elevenLabs('convai/phone-numbers'),
    fetch('https://api.sendblue.co/api/lines/'+encodeURIComponent(line)+'/call-forwarding',{
      headers:{'sb-api-key-id':id,'sb-api-secret-key':secret},redirect:'error',signal:AbortSignal.timeout(12000)
    })
  ]);
  const numbers = inventory.ok ? await inventory.json() : null;
  const route = forwarding.ok ? await forwarding.json() : null;
  const hasRoute = route?.sendblue_number === line && 'forwarding_number' in route;
  const assigned = Array.isArray(numbers) ? numbers.filter(n => n.assigned_agent?.agent_id === agent) : null;
  return json({
    elevenLabsStatus:inventory.status, sendblueStatus:forwarding.status,
    workspaceNumbers:Array.isArray(numbers) ? numbers.length : null, agentNumbers:assigned?.length ?? null,
    hasLineForwarding:hasRoute ? !!route.forwarding_number : null,
    routesToSavedAgent:hasRoute && assigned ? assigned.some(n => n.phone_number === route.forwarding_number) : null,
    hasMemberTransportCredential:!!Deno.env.get('COACHLINE_CALL_TRANSPORT_SECRET'),
    hasTelnyxCredential:!!Deno.env.get('TELNYX_API_KEY')
  });
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null,{headers});
  if (req.method !== 'POST') return json({},405);
  try {
    const body=await req.json().catch(() => ({}));
    let owner: string;
    const provisioning = body.action === 'provision';
    const routeCheck = body.action === 'inspectPhoneRoute';
    if (provisioning || routeCheck) {
      // A single-use database dispatch can prepare the approved agent but never obtain a call URL.
      if (!/^[0-9a-f-]{36}$/.test(body.ticket || '')) return json({},403);
      const dispatch=checked(await settings().update({setup_ticket:null,ticket_until:null})
        .eq('setup_ticket',body.ticket).gt('ticket_until',new Date().toISOString())
        .eq('enabled',true).select('creator_id').maybeSingle());
      if (!dispatch) return json({},403);
      owner=dispatch.creator_id;
    } else {
      const token=req.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
      if (!token) return json({},401);
      const {data,error}=await db.auth.getUser(token);
      if (error || !data.user) return json({},401);
      owner=data.user.id;
    }
    const row=checked(await settings().select('display_name,enabled,agent_id').eq('creator_id',owner).maybeSingle());
    if (routeCheck && row?.enabled) return await phoneRouteStatus(owner,row.agent_id);
    if (body.action==='status' || (body.action==='setEnabled' && !row)) {
      const saved=checked(await db.from('creator_elevenlabs_voices').select('voice_id').eq('creator_id',owner).maybeSingle());
      if (body.action==='status') return json({available:!!saved?.voice_id,enabled:row?.enabled===true,prepared:!!row?.agent_id});
      if (!saved?.voice_id || body.enabled!==true) return json({error:'Save your coaching voice first.'},409);
      const profile=checked(await db.from('profiles').select('full_name').eq('id',owner).single());
      checked(await settings().upsert({creator_id:owner,display_name:(profile.full_name || 'Your coach').trim().split(/\s+/)[0],
        approved_at:new Date().toISOString(),approval_source:'Creator enabled live calls in Settings',enabled:true},
        {onConflict:'creator_id',ignoreDuplicates:true}));
      return json({enabled:true});
    }
    if (!row) return json({error:'Private call testing is unavailable for this creator.'},403);
    if (body.action==='setEnabled' && typeof body.enabled==='boolean') {
      checked(await settings().update({enabled:body.enabled}).eq('creator_id',owner).select('creator_id').single());
      return json({enabled:body.enabled});
    }
    if (!provisioning && body.action!=='test') return json({},400);
    if (!row.enabled) return json({error:'Turn on live calls first.'},409);
    const voice=checked(await db.from('creator_elevenlabs_voices').select('voice_id,enrollment').eq('creator_id',owner).single());
    if (!voice?.voice_id) return json({error:'Save a coaching voice first.'},409);
    const id=await prepareAgent(owner,row.display_name,voice.enrollment,voice.voice_id,row.agent_id);
    const result=await provider('conversation/get-signed-url?' + new URLSearchParams({agent_id:id}));
    if (typeof result.signed_url!=='string' || !result.signed_url.startsWith('wss://')) throw Error('ElevenLabs did not return a private call connection.');
    const active=checked(await settings().select('creator_id').eq('creator_id',owner).eq('agent_id',id).eq('enabled',true).maybeSingle());
    if (!active) return json({error:'Calling was turned off.'},409);
    return json(provisioning ? {ready:true} : {signedUrl:result.signed_url});
  } catch(err) {
    return json({error:message(err)},502);
  }
});
