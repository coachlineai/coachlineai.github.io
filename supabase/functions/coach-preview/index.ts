import {spokenReply} from '../_shared/reply-speech.ts';
import {connectSendblueLine} from '../_shared/connect-sendblue.ts';
import {trainerInstructions} from '../_shared/trainer.ts';
import {createClient} from 'npm:@supabase/supabase-js@2.49.8';

const headers={'Access-Control-Allow-Origin':'https://coachlineai.github.io','Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type','Cache-Control':'no-store'};
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers});
const env=(name:string)=>Deno.env.get(name);
Deno.serve(async req=>{
  if(req.method==='OPTIONS') return new Response(null,{headers});
  if(req.method!=='POST') return reply({error:'POST required'},405);
  const db=createClient(env('SUPABASE_URL')!,env('SUPABASE_SERVICE_ROLE_KEY')!);
  const token=req.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if(!token) return reply({error:'Sign in to Coachline.'},401);
  const {data:{user}}=await db.auth.getUser(token);
  if(!user) return reply({error:'Session expired.'},401);
  const session=()=>db.from('coach_preview_sessions').select('history,published_style,phone_line,webhook_secret,last_preview_format').eq('creator_id',user.id).maybeSingle();
  const current=await session();
  if(current.error) return reply({error:'Preview storage unavailable.'},503);
  if(!current.data) return reply({error:'Private pilot only.'},403);
  const body=await req.json().catch(()=>null);
  if(body?.action==='status') return reply({history:current.data.history,replyFormat:current.data.last_preview_format,phoneLine:current.data.phone_line,publishedStyle:current.data.published_style,geminiConfigured:!!env('GEMINI_API_KEY')});
  if(body?.action==='publishStyle'){
    const source=body.style||{};
    const style:Record<string,unknown>={tone:['Motivating','Serious','Funny','Playful roast','Hip'].filter(t=>Array.isArray(source.tone)&&source.tone.includes(t))};
    for(const name of ['emoji','styleNotes','greetingExample','text','adjust']){
      if(typeof source[name]==='string') style[name]=source[name].slice(0,500);
    }
    const {error}=await db.from('coach_preview_sessions').update({published_style:style}).eq('creator_id',user.id);
    return reply(error?{error:'Could not publish coaching style.'}:{published:true});
  }
  if(body?.action==='connectPhone'){
    const line=current.data.phone_line;
    if(!line) return reply({error:'No pilot line assigned.'});
    const issue=await connectSendblueLine(env('SUPABASE_URL')!,line,current.data.webhook_secret);
    return reply(issue?{error:'Sendblue could not confirm this line ('+issue+').'}:{connected:true});
  }
  if(body?.action==='checkLine'){
    const id=env('SENDBLUE_API_KEY_ID'), secret=env('SENDBLUE_API_SECRET_KEY'), number=env('SENDBLUE_TEST_NUMBER');
    if(!id||!secret||!number) return reply({error:'Sandbox credentials are missing.'});
    try {
      const res=await fetch('https://api.sendblue.com/api/evaluate-service?'+new URLSearchParams({number}),{headers:{'sb-api-key-id':id,'sb-api-secret-key':secret},signal:AbortSignal.timeout(8000)});
      const result=await res.json();
      return res.ok && result.service ? reply({service:String(result.service)}) : reply({error:'Sendblue lookup returned HTTP '+res.status+'.'});
    } catch{return reply({error:'Sendblue is unavailable.'});}
  }
  const message=body?.message?.trim?.();
  const drafting=body?.action==='draft-broadcast';
  if((!drafting && body?.action!=='chat')||!message||message.length>1000) return reply({error:'Enter up to 1,000 characters.'},400);
  const key=env('GEMINI_API_KEY');
  if(!key) return reply({error:'Gemini setup is pending.'});
  const id=crypto.randomUUID();
  const reserved=await db.rpc('reserve_coach_preview',{owner_id:user.id,request_id:id});
  if(reserved.error||!reserved.data) return reply({error:'Another reply is pending or today’s 20 preview attempts have been used.'});
  try {
    const {data,error}=await session();
    if(error||!data) throw Error();
    const [voice,pref]=await Promise.all([
      db.from('creator_elevenlabs_voices').select('enabled').eq('creator_id',user.id).maybeSingle(),
      db.from('creator_reply_preferences').select('reply_mode').eq('creator_id',user.id).maybeSingle()
    ]);
    const asVoice=voice.data?.enabled && !pref.error && (pref.data?.reply_mode==='voice_only' || data.last_preview_format!=='voice');
    const turn={role:'user',parts:[{text:message}]};
    const history=drafting?[{role:'user',parts:[{text:'Previous draft: '+String(body.previous||'').slice(0,1500)+'\nRequest: '+message}]}]:[...data.history.slice(-14),turn];
    const style=data.published_style??body.style??{};
    const model=env('GEMINI_MODEL')||'gemini-3.1-flash-lite';
    const res=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':generateContent',{
      method:'POST',headers:{'x-goog-api-key':key,'Content-Type':'application/json'},signal:AbortSignal.timeout(25000),
      body:JSON.stringify({contents:history,systemInstruction:{parts:[{text:drafting?'Draft a short announcement for paying coaching clients from their trainer, based only on the request and prior draft in the user message. Return only the message to recipients. Speak naturally, under 55 words. Never invent discounts, product claims, URLs, or delivery status. The app attaches the exact links separately. Trainer tone: '+JSON.stringify(style?.tone||[]):trainerInstructions(style)+(asVoice?' This reply will be spoken. Use conversational sentences.':'')}]},generationConfig:{maxOutputTokens:512}})
    });
    if(!res.ok) return reply({error:res.status===429?'Gemini quota reached. Try again later.':'Gemini rejected the request. Check the key and model.'});
    const payload=await res.json();
    const answer=payload.candidates?.[0]?.content?.parts?.filter((p:{thought?:boolean})=>!p.thought).map((p:{text?:string})=>p.text||'').join('').trim();
    if(!answer) return reply({error:'Gemini returned no reply. Try another test message.'});
    if(drafting)return reply({draft:spokenReply(answer,Infinity).script});
    history.push({role:'model',parts:[{text:answer}]});
    const replyFormat=asVoice && spokenReply(answer).script?'voice':'text';
    const saved=await db.from('coach_preview_sessions').update({history,attempt:null,last_preview_format:replyFormat}).eq('creator_id',user.id).eq('attempt',id).select('creator_id').single();
    if(saved.error) throw Error();
    return reply({history,replyFormat});
  } catch{return reply({error:'Preview could not finish. Try again.'});}
  finally{await db.from('coach_preview_sessions').update({attempt:null}).eq('creator_id',user.id).eq('attempt',id);}
});
