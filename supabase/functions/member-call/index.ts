import {createClient} from 'npm:@supabase/supabase-js@2.49.8';
import {callWords,clockAction} from '../_shared/call-script.ts';
import {callEmailTag,contactEmail} from '../_shared/call-contact.ts';

// Server-to-server adapter. The phone transport must authenticate its carrier events,
// bind the original incoming numbers to the conversation, and enforce the returned deadline.
const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
function check<T>(r:{data:T,error:unknown}){if(r.error)throw Error('Storage unavailable');return r.data;}
async function send(phone:string,line:string,content:string){
  const id=Deno.env.get('SENDBLUE_API_KEY_ID'),key=Deno.env.get('SENDBLUE_API_SECRET_KEY');
  if(!id||!key)return false;
  const r=await fetch('https://api.sendblue.co/api/send-message',{method:'POST',headers:{'Content-Type':'application/json','sb-api-key-id':id,'sb-api-secret-key':key},body:JSON.stringify({number:phone,from_number:line,content}),signal:AbortSignal.timeout(9000)});
  const data=await r.json().catch(()=>({}));
  return r.ok && !!data.message_handle && !data.error_code && !['ERROR','FAILED','DECLINED'].includes(data.status);
}
Deno.serve(async req=>{
  const secret=Deno.env.get('COACHLINE_CALL_TRANSPORT_SECRET');
  if(req.method!=='POST'||!secret||req.headers.get('Authorization')!=='Bearer '+secret)return reply({},403);
  try{
    const b=await req.json();
    if(!/^\+[1-9]\d{7,14}$/.test(b.called)||!/^\+[1-9]\d{7,14}$/.test(b.caller)||typeof b.conversation!=='string'||!/^[-\w.]{6,160}$/.test(b.conversation))return reply({action:'registration',say:callWords.unknown},400);
    const line=check(await db.from('coach_preview_sessions').select('creator_id').eq('phone_line',b.called).maybeSingle());
    if(!line)return reply({action:'hang_up',say:callWords.unavailable});
    const config=check(await db.from('creator_live_calls').select('agent_id,display_name').eq('creator_id',line.creator_id).eq('enabled',true).maybeSingle());
    if(!config?.agent_id)return reply({action:'hang_up',say:callWords.unavailable});
    const reg=check(await db.rpc('call_registration',{owner_id:line.creator_id,sender:b.caller}));
    if(reg==='unknown'){
      if(!String(b.name||'').trim())return reply({action:'ask_name',say:callWords.hello(config.display_name)});
      if(!contactEmail(b.email))return reply({action:'ask_email',say:callWords.email});
      return reply({action:'hang_up',say:callWords.unknown});
    }
    if(reg!=='bound')return reply({action:'hang_up',say:'Go to my Coachline page and tap Message. Send the first text so I can get your setup link to you. Peace out!'});
    const client=check(await db.from('coach_client_intake').select('client_key,first_name,invite,issued_at,completed_at,coaching_paused,coaching_processing_consent_at,birth_date').eq('creator_id',line.creator_id).eq('phone',b.caller).maybeSingle());
    if(b.action==='end'){
      if(client)check(await db.from('member_call_sessions').update({ended_at:new Date().toISOString()}).eq('conversation_id',b.conversation).eq('creator_id',line.creator_id).eq('client_id',client.client_key).is('ended_at',null));
      return reply({action:'hang_up'});
    }
    // The transport supplies proof of phone ownership (e.g., a verified personal link).
    // Caller ID, spoken contact details, and agent tool arguments alone are insufficient.
    if(b.phoneVerified!==true)return reply({action:'verify_phone',say:'Let’s quickly verify the phone on your coaching account.'});
    const emailTag=await callEmailTag(line.creator_id,b.email);
    if(b.email && !emailTag)return reply({action:'ask_email',say:callWords.email});
    const contact=check(await db.rpc('member_call_contact',{
      owner_id:line.creator_id,sender:b.caller,spoken_name:typeof b.name==='string'?b.name:null,email_tag:emailTag
    }));
    if(contact==='ask_name')return reply({action:'ask_name',say:'What should I call you?'});
    if(contact==='ask_email')return reply({action:'ask_email',say:callWords.email});
    if(contact==='email_mismatch')return reply({action:'ask_email',say:'Could you spell the email you used for coaching? I couldn’t match that one.'});
    if(contact!=='ready')return reply({action:'hang_up',say:callWords.unavailable});
    if(client?.coaching_paused)return reply({action:'hang_up',say:'Coaching is paused on this account. You can pick it back up in your dashboard. Peace out!'});
    if(!client?.completed_at){
      if(b.action!=='send_onboarding')return reply({action:'offer_onboarding',say:callWords.onboarding});
      check(await db.rpc('coach_intake_gate',{owner_id:line.creator_id,sender:b.caller,handle:'voice-setup-'+b.conversation}));
      const fresh=check(await db.from('coach_client_intake').select('invite,issued_at').eq('creator_id',line.creator_id).eq('phone',b.caller).single());
      if(!fresh.invite || Date.parse(fresh.issued_at)<Date.now()-48*3600000)return reply({action:'hang_up',say:callWords.unsent});
      const sent=await send(b.caller,b.called,'Finish your Coachline onboarding: https://coachlineai.github.io/onboarding/#'+fresh.invite);
      return reply({action:'hang_up',say:sent?callWords.sent:callWords.unsent});
    }
    if(!client.coaching_processing_consent_at || !client.birth_date || new Date(client.birth_date)>new Date(new Date().setUTCFullYear(new Date().getUTCFullYear()-18)))return reply({action:'hang_up',say:'Check your eligibility and coaching permissions in your setup first. Talk soon.'});
    const paid=check(await db.rpc('coach_has_paid_access',{owner_id:line.creator_id,sender:b.caller}));
    if(!paid)return reply({action:'hang_up',say:callWords.unpaid});
    if(b.action==='lookup')return reply({action:'member',say:callWords.member});
    if(b.action==='start'){
      const c=check(await db.rpc('start_member_call',{cid:b.conversation,owner_id:line.creator_id,member_id:client.client_key}));
      if(c.ended_at || Date.parse(c.deadline)<=Date.now()) return reply({action:'hang_up',say:callWords.goodbye});
      const plans=check(await db.from('client_activity').select('kind,body,created_at').eq('client_id',client.client_key).in('kind',['meal','workout']).order('created_at',{ascending:false}).limit(10));
      return reply({agent:config.agent_id,deadline:c.deadline,...clockAction(Date.parse(c.deadline),Date.now()),plans:plans?.filter((p,i,all)=>all.findIndex(v=>v.kind===p.kind)===i).map(p=>({kind:p.kind,text:String(p.body).slice(0,3500)}))});
    }
    const c=check(await db.from('member_call_sessions').select('id,deadline,ended_at').eq('conversation_id',b.conversation).eq('creator_id',line.creator_id).eq('client_id',client.client_key).maybeSingle());
    if(!c || c.ended_at)return reply({action:'hang_up',say:callWords.goodbye});
    const clock=clockAction(Date.parse(c.deadline),Date.now());
    if(b.action==='send_offer' && clock.action==='offer'){
      check(await db.from('member_call_orders').upsert({call_id:c.id,offered_for:c.deadline},{onConflict:'call_id,offered_for',ignoreDuplicates:true}));
      const o=check(await db.from('member_call_orders').select('ticket').eq('call_id',c.id).eq('offered_for',c.deadline).single());
      const sent=await send(b.caller,b.called,'Add 3 minutes to your AI coaching call for $1.99 once: https://coachlineai.github.io/call-time/#offer='+o.ticket);
      return reply({action:'continue',say:sent?'I sent the payment link.':'I couldn’t send the payment link. Your included time is still available.',deadline:c.deadline});
    }
    return reply({...clock,deadline:c.deadline,say:clock.action==='offer'?callWords.offer:['goodbye','hang_up'].includes(clock.action)?callWords.goodbye:undefined});
  }catch{return reply({action:'hang_up',say:callWords.unavailable},503);}
});
