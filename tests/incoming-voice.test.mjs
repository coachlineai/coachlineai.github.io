import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {test} from 'node:test';
import vm from 'node:vm';
import {spokenReply,voiceLinks} from '../supabase/functions/_shared/reply-speech.ts';
import {unpackCaf} from '../supabase/functions/coach-inbound/audio-caf.ts';
import {isVoiceAttachment,readVoiceAttachment} from '../supabase/functions/coach-inbound/incoming-voice.ts';
import {captureCycle,consentCopy,read,modelProfile} from '../supabase/functions/coach-inbound/cycle.ts';

const nativeAudio=Buffer.from('Y2FmZgABAABkZXNjAAAAAAAAACBA53AAAAAAAG9wdXMAAAAAAAAAAAAAA8AAAAABAAAAAGRhdGEAAAAAAAAAEwAAAAD4//74//74//74//74//5wYWt0AAAAAAAAAB0AAAAAAAAABQAAAAAAAA8AAAABOAAAAogDAwMDAw==','base64');
const storage='https://storage.googleapis.com/inbound-file-store/';
const clip=storage+'AudioMessage.caf';

test('recognizes native and unnamed audio, preserves Opus packets and rejects malformed attachments',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',async()=>new Response(nativeAudio));
  assert.equal(await isVoiceAttachment(clip,'',false),true);
  assert.equal(await isVoiceAttachment(storage+'photo.jpg','',true),false);
  assert.equal(await isVoiceAttachment('https://example.com/not-ours.caf','audio/x-caf',true),false);
  assert.equal(await isVoiceAttachment(storage+'opaque','',false),false);
  assert.equal(fetch.mock.callCount(),0);
  assert.equal(await isVoiceAttachment(storage+'opaque','',true),true);
  const {inlineData}=await readVoiceAttachment(clip);
  assert.equal(inlineData.mimeType,'audio/ogg');
  assert.equal(Buffer.from(inlineData.data,'base64').subarray(0,4).toString(),'OggS');
  assert.throws(()=>unpackCaf(nativeAudio.subarray(0,-1)));
  fetch.mock.mockImplementation(async()=>new Response(nativeAudio,{headers:{'content-length':9*1024*1024}}));
  await assert.rejects(()=>readVoiceAttachment(clip));
});

const source=readFileSync(new URL('../supabase/functions/coach-inbound/index.ts',import.meta.url),'utf8');
const script=stripTypeScriptTypes(source.replace(/^import .*;$/gm,''));
const question='How many sets of squats should I do today?';
const sender='+12025550104',line='+12025550105',reply='Start with the two sets on your plan.';
async function incoming({words=question,content='',eligible=true,consent=true,age=30,paused=false,voice=false,brokenAudio=false,sendStatus=200,linkStatus=200,answer=reply,duplicate=false}={}){
  const updates=[],sent=[],captures=[],history=[],writes=[];
  const profile={client_key:'client',creator_id:'owner',birth_date:(2026-age)+'-01-01',coaching_paused:paused,
    voice_imessage:true,coaching_processing_consent_at:consent?'yes':null,photo_consent_at:null,photo_saved_at:null};
  let downloads=0,transcriptions=0,speech='';
  const db={
    from(table){
      const q={select(){return q},eq(){return q},in(){return q},order(){return q},limit(){return q},
        update(values){updates.push(values);return q},upsert(values){writes.push([table,values]);return q},
        single(){return Promise.resolve({data:table==='coach_client_intake'?profile:{handle:'msg'}})},
        maybeSingle(){return Promise.resolve({data:{creator_id:'owner',phone_line:line,published_style:{}}})},
        then(ok,fail){return Promise.resolve({data:[]}).then(ok,fail)}
      };return q;
    },
    rpc(name,args){
      if(name==='record_workout_checkin'){writes.push(['client_activity',{kind:args.entry_kind,body:args.summary}]);return Promise.resolve({data:args.training_day});}
      const answers={client_message_owner:'owner',pilot_client_ready:true,coach_has_paid_access:eligible,
        attributed_client_message_gate:{stage:'coach',ready:true,age},client_baseline_step:null,
        claim_client_chat_turn:duplicate?'duplicate':eligible?'claimed':'unpaid',issue_client_progress_link:'test'};
      assert.ok(Object.hasOwn(answers,name),'unexpected RPC '+name);
      return Promise.resolve({data:answers[name]});
    }
  };
  const ctx=vm.createContext({Buffer,Response,AbortSignal,URL,console,setTimeout,clearTimeout,
    Deno:{serve(){},env:{get(){return undefined}}},createClient:()=>db,modelProfile:()=>({age}),read,consentCopy,profileFields:'*',
    photoCaption:()=>null,modelRequest:async(_url,opts)=>{
      history.push(JSON.parse(opts.body).contents.at(-1).parts);
      return Response.json({candidates:[{content:{parts:[{text:answer}]}}]});
    },
    isVoiceAttachment,readVoiceAttachment:async()=>{downloads++;return {inlineData:{mimeType:'audio/ogg',data:'test'}}},
    generate:async parts=>{assert.equal(parts[0].inlineData.mimeType,'audio/ogg');transcriptions++;return {transcript:words}},
    captureCycle:async(...args)=>{captures.push(args[2]);return captureCycle(...args)},
    routineClock:()=>null,dailyAccountability:()=>null,currentPlans:async()=>({}),trainerInstructions:()=>'',visualInstructions:()=>'',
    mealVisualReply:text=>({text,photo:''}),formatCoachText:text=>text,spokenReply,voiceLinks,
    selectReplyVoice:async()=>voice?'trainer-voice':null,prepareVoiceNote:async(_db,_client,_creator,id,text)=>{
      assert.equal(id,'trainer-voice');speech=text;return brokenAudio?null:'https://example.org/AudioMessage.caf';
    },
    fetch:async(_url,options)=>{sent.push(JSON.parse(options.body));return Response.json({message_handle:'sent'},{status:sent.length===2?linkStatus:sendStatus})}
  });
  vm.runInContext(script,ctx);
  const req=new Request('https://example.org/webhook',{method:'POST',headers:{'sb-signing-secret':'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'},
    body:JSON.stringify({is_outbound:false,from_number:sender,to_number:line,content,media_url:clip,message_handle:'msg',service:'iMessage'})});
  const response=await ctx.handleInbound(req,async()=>{},async()=>{});
  assert.equal(response.status,204);
  return {downloads,transcriptions,updates,sent,captures,history,writes,speech};
}

test('a paid client can speak a coaching question with photo permissions off and get their chosen reply format',async()=>{
  for(const voice of [false,true]){
    const result=await incoming({voice,content:'Audio Message'});
    assert.equal(result.transcriptions,1);
    assert.equal(result.history[0][0].text,question);
    assert.equal(result.updates[0].question,question);
    assert.equal(result.updates.at(-1).answer,reply);
    assert.equal(result.sent.length,1);
    if(voice){assert.equal(result.sent[0].media_url,'https://example.org/AudioMessage.caf');assert.equal(result.speech,reply)}
    else assert.ok(result.sent[0].content.startsWith(reply));
  }
});

test('retains a typed caption as context and logs a clear spoken workout completion',async()=>{
  const caption=await incoming({content:'I only have dumbbells.'});
  assert.equal(caption.history[0][0].text,question+'\nCaption: I only have dumbbells.');
  const check=await incoming({words:'I finished my workout.'});
  assert.equal(check.writes.filter(([t,v])=>t==='client_activity' && v.kind==='workout_done').length,1);
  assert.equal(check.writes.filter(([t])=>t==='coaching_jobs').length,1);
  assert.equal(check.history.length,0);
});

test('unpaid, paused, underage, unconsented and duplicate messages never reach transcription',async()=>{
  for(const state of [{eligible:false},{paused:true},{age:16},{consent:false},{duplicate:true}]){
    const result=await incoming(state);
    assert.equal(result.downloads,0);
    assert.equal(result.transcriptions,0);
  }
});

test('inaudible audio requests a retry and old voice keywords explain the automatic format',async()=>{
  const quiet=await incoming({words:''});
  assert.match(quiet.sent[0].content,/couldn’t make out/);
  assert.equal(quiet.history.length,0);
  assert.equal(quiet.updates.at(-1).state,'generation_failed');
  const command=await incoming({words:'Voice yes.'});
  assert.match(command.sent[0].content,/applies automatically/);
  assert.doesNotMatch(command.sent[0].content,/type VOICE/);
  assert.equal(command.captures.length,0);
});

test('a voice slot queues the spoken answer after preparation or a definite send refusal',async()=>{
  for(const options of [{brokenAudio:true},{sendStatus:400}]){
    const r=await incoming({voice:true,...options});
    assert.ok(r.sent.every(m=>m.media_url && !m.content));
    assert.equal(r.writes.filter(([table])=>table==='coaching_jobs').length,1);
    const job=r.writes.find(([table])=>table==='coaching_jobs')[1];
    assert.equal(job.input.requireAudio,true);
    assert.equal(job.input.message,reply);
    assert.equal(r.updates.at(-1).state,'voice_queued');
  }
  const uncertain=await incoming({voice:true,sendStatus:503});
  assert.equal(uncertain.sent.length,1);
  assert.equal(uncertain.writes.filter(([table])=>table==='coaching_jobs').length,0);
  assert.equal(uncertain.updates.at(-1).state,'delivery_unconfirmed');
});

test('native voice precedes separate links and a declined link queues only the link',async()=>{
  const url='https://example.org/workout';
  for(const linkStatus of [200,429,503]){
    const r=await incoming({voice:true,answer:reply+' '+url,linkStatus});
    assert.equal(r.speech,reply);
    assert.equal(r.sent.length,2);
    assert.equal(r.sent[0].content,undefined);
    assert.match(r.sent[0].media_url,/\.caf$/);
    assert.equal(r.sent[1].content,url);
    assert.equal(r.sent[1].media_url,undefined);
    const jobs=r.writes.filter(([table])=>table==='coaching_jobs');
    assert.equal(jobs.length,linkStatus===200?0:1);
    if(jobs.length){
      assert.equal(jobs[0][1].input.linkOnly,true);
      assert.equal(jobs[0][1].state,linkStatus===429?'queued':'review');
    }
    assert.equal(r.updates.at(-1).state,'accepted');
  }
});
