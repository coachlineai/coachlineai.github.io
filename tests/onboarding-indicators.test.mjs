import {clientGreeting} from '../supabase/functions/_shared/client-greeting.ts';
import {repeatOpenerInstruction} from '../supabase/functions/_shared/personality.ts';
import {mealPhotoSlot,startingPhotoReminder} from '../supabase/functions/_shared/follow-through.ts';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {test} from 'node:test';
import vm from 'node:vm';
import {isVoiceAttachment} from '../supabase/functions/coach-inbound/incoming-voice.ts';

const source=readFileSync(new URL('../supabase/functions/coach-inbound/index.ts',import.meta.url),'utf8');
const photoSource=readFileSync(new URL('../supabase/functions/coach-inbound/photo-check.ts',import.meta.url),'utf8');
const personality=readFileSync(new URL('../supabase/functions/_shared/personality.ts',import.meta.url),'utf8');
const script=stripTypeScriptTypes(([personality,photoSource,source].join('\n')).replace(/^import .*;$/gm,'').replaceAll('export ',''));

const sender='+12025550101', line='+12025550102';

async function greeting({directory=null,canSpeak=true,pilot=true,voice=false,direct=false,seen=false,welcomeSent=false,envelopes=[],spoken=[],service='iMessage',stage='onboarding',failIndicators=false,failSend=false,processingMs=0,declineTyping=false,content='What’s up, Kenny?',duplicateGreeting=false,check,starterState='done',baseline=false,media='',uploadFails=false,age=30,photoConsent=true,detected='front',missing=['front','back','side']}={}) {
  const calls=[];
  let sentBody;
  let handle;
  let clock=0;
  const db={
    storage:{from(){return {async upload(path){calls.push(path);return {error:uploadFails?'upload failed':null}},async info(){return {error:'missing'}}}}},
    from(table){
      const q={gte(){return q},order(){return q},in(){return q},limit(){return {data:[]}},select(){return q},eq(){return q},is(){return q},update(values){if(values.photo_saved_at)calls.push('saved photo');return q},
        maybeSingle(){return {data:table==='creator_elevenlabs_voices'?{voice_id:voice?'fixture':null}:table==='coaching_jobs'?{state:starterState,attempts:0,next_at:new Date().toISOString()}:{creator_id:'gateway',phone_line:line}}},
        single(){return {data:table==='coach_client_intake'?{client_key:'client',creator_id:'enrolled-trainer',first_name:'Keith',photo_consent_version:photoConsent?'progress-photos-v2':null,photo_consent_at:photoConsent?'accepted':null,coaching_paused:false,completed_at:new Date().toISOString(),coaching_processing_consent_at:'test'}:{published_style:{}}}}
      };
      return q;
    },
    rpc(name,args){
      if(name==='claim_client_chat_turn')calls.push('general photo chat');
      if(name==='save_coach_photo_view')calls.push('saved '+detected);
      return {data:{route_creator_message:directory,reserve_setup_reply:canSpeak,onboarding_link_seen:seen,claim_welcome_part:welcomeSent && args?.message_part==='welcome'?'delivered':'send',direct_coaching_invite:{token:'invite',slug:'matthias'},coach_photo_set:{key:'starting',missing},save_coach_photo_view:{result:'saved',missing:missing.filter(v=>v!==detected)},client_baseline_step:baseline?{introduced:true,prompt:'Your illustrated photo guide: https://coachlineai.github.io/photo-guide/ — send FRONT, BACK or SIDE for Kenny.'}:null,claim_setup_greeting:!duplicateGreeting,claim_client_phone_turn:'claimed',issue_client_progress_link:'example',client_message_owner:direct?null:'creator',pilot_client_ready:false,coach_has_paid_access:false,
        attributed_client_message_gate:{stage,age:baseline?30:undefined,ready:true,first:true,invite:'example'}}[name]};
    }
  };
  const ctx=vm.createContext({clientGreeting,mealPhotoSlot,repeatOpenerInstruction,crypto,renderVoiceNote:async(v,script)=>{spoken.push(script);return 'https://example.com/AudioMessage.caf'},isVoiceAttachment,selectReplyVoice:async()=>null,startingPhotoReminder,captureCycle:async()=>false,activity:async()=>{},read:async r=>{const result=await r;if(result.error)throw Error();return result.data},profileFields:'*',modelProfile:()=>({age}),photoPermissionLink:async()=> 'Review photo permission in your onboarding link.',generate:async parts=>parts[0].inlineData?{view:detected,reason:detected==='invalid'?'framing':'ok',facing:'left'}:({message:'Gemini '+JSON.parse(parts[0].text).intent}),createClient:()=>db,Buffer,Response,AbortSignal,console:{warn(){},info(){}},
    performance:{now:()=>clock},setTimeout:(fn,ms)=>{calls.push('wait '+ms); clock+=ms; fn();},
    pilotTurn:async(db,owner,phone,style,handle,caption,media,send)=>{clock+=processingMs; if(!pilot || content==='done')return false; await send('Your plan'); return true;},
    Deno:{env:{get:()=>undefined},serve:fn=>handle=fn},fetch:async(url,options)=>{
      const body=JSON.parse(options.body);
      assert.equal(body.number,sender);
      assert.equal(body.from_number,line);
      const path=new URL(url).pathname.split('/').at(-1);
      calls.push(body.state||path);
      if(path==='mark-read') {await Promise.resolve();calls.push('read settled');}
      if(path==='send-message'){
        envelopes.push(body);sentBody=body.content;
        return Response.json(failSend?{}:{message_handle:'sent'});
      }
      if(body.state==='start') assert.equal(body.max_duration_ms,undefined);
      if(body.state==='start' && declineTyping) return Response.json({status:'ERROR'},{status:400});
      if(failIndicators)throw Error('provider timeout');
      return Response.json({status:'OK'});
    }});
  vm.runInContext(script,ctx);
  vm.runInContext("loadPhoto=async()=>({inlineData:{mimeType:'image/jpeg',data:'YWJj'}})",ctx);
  const response=await handle(new Request('https://example.invalid',{method:'POST',
    headers:{'sb-signing-secret':'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'},
    body:JSON.stringify({from_number:sender,to_number:line,is_outbound:false,service,content,media_url:media,message_handle:'first'})}));
  if(check)check(sentBody==='Reply SKIP to continue without starting photos.'?envelopes.at(-2)?.content:sentBody);
  return {status:response.status,calls};
}

test('the first creator greeting requests a read receipt and typing before sending the link',async()=>{
  assert.deepEqual(await greeting(),{status:204,calls:['mark-read','read settled','start','wait 3000','send-message','send-message','stop']});
});
test('an indicator outage still delivers the onboarding link',async()=>{
  assert.deepEqual(await greeting({failIndicators:true}),{status:204,calls:['mark-read','read settled','start','start','wait 3000','send-message','send-message','stop']});
});
test('a failed reply stops typing and remains retryable',async()=>{
  assert.deepEqual(await greeting({failSend:true}),{status:503,calls:['mark-read','read settled','start','wait 3000','send-message','stop']});
});
test('SMS sends only the link and a duplicate onboarding event stays silent',async()=>{
  assert.deepEqual(await greeting({service:'SMS'}),{status:204,calls:['send-message','send-message']});
  assert.deepEqual(await greeting({stage:'duplicate'}),{status:204,calls:[]});
});

test('a generated reply uses time already spent composing',async()=>{
  assert.deepEqual(await greeting({stage:'payment',processingMs:1250}),{status:204,calls:['mark-read','read settled','start','wait 1750','send-message','stop']});
  assert.deepEqual(await greeting({stage:'payment',processingMs:3500}),{status:204,calls:['mark-read','read settled','start','send-message','stop']});
});

test('a definitive provider rejection still lets the reply through',async()=>{
  assert.deepEqual(await greeting({declineTyping:true}),{status:204,calls:['mark-read','read settled','start','send-message','send-message']});
});

test('My Page sends a separate onboarding URL without repeating age confirmation',async()=>{
  const envelopes=[],spoken=[];
  await greeting({voice:true,envelopes,spoken});
  assert.equal(envelopes[0].media_url,'https://example.com/AudioMessage.caf');
  assert.equal(envelopes[0].content,undefined);
  assert.match(spoken[0],/onboarding started/);
  assert.doesNotMatch(spoken[0],/18|older|DONE|https:/);
  assert.equal(envelopes[1].content,'https://coachlineai.github.io/onboarding/#example');
  assert.deepEqual((await greeting({duplicateGreeting:true})).calls,[]);
});
test('a completion claim follows the saved stage',async()=>{
  for(const [stage,link] of [['onboarding','onboarding/#example'],['payment','photo-guide/']]){
    await greeting({content:'done',stage,check:body=>{if(stage==='payment')assert.match(body,/Your onboarding is saved/);assert.ok(body.includes(link));}});
  }
  await greeting({content:'I did it',stage:'coach',check:body=>assert.match(body,/onboarding is complete/)});
  assert.ok(!(await greeting({content:'done',stage:'coach',starterState:'queued'})).calls.includes('send-message'));
});

test('slow replies get one wait notice before the answer and fast replies get none',async()=>{
  let tick,release;
  const notices=[];
  const ctx=vm.createContext({Deno:{serve(){}},setTimeout(fn,ms){assert.equal(ms,8000);tick=fn;return 1},clearTimeout(){tick=null},console});
  vm.runInContext(script,ctx);
  const finishFast=ctx.slowReplyNotice(async()=>notices.push('unexpected'));
  await finishFast();
  assert.equal(tick,null);
  const finishSlow=ctx.slowReplyNotice(()=>new Promise(resolve=>{notices.push('notice');release=resolve}));
  tick();
  const reply=finishSlow().then(()=>notices.push('answer'));
  assert.deepEqual(notices,['notice']);
  release();
  await reply;
  await finishSlow();
  assert.deepEqual(notices,['notice','answer']);
});

test('checkout also coalesces a quick second hello before typing or sending',async()=>{
  assert.deepEqual((await greeting({stage:'payment',duplicateGreeting:true})).calls,[]);
});

test('returning client with a missing baseline gets the illustrated guide for greetings and setup questions',async()=>{
  for(const content of ['Hey','my plan','done','Im ready','I’m ready']){
    await greeting({content,stage:'coach',baseline:true,check:body=>{
      assert.match(body,/illustrated photo guide/);
      assert.match(body,/progress\/#access=example/);assert.doesNotMatch(body,/run for Monday/);
    }});
  }
});

test('photo submissions validate orientation and save only new matching views',async()=>{
  const base={stage:'coach',baseline:true,media:'fixture',content:'FRONT'};
  const saved=await greeting({...base,check:body=>assert.match(body,/Saved your front view.*back, side/)});
  assert.ok(saved.calls.includes('saved front'));
  for(const [args,pattern] of [[{detected:'back'},/looks like a back/],[{detected:'invalid'},/Step back/],[{missing:['back','side']},/already saved/],[{uploadFails:true},/couldn’t finish saving/],[{content:'',photoConsent:false},/Review photo permission|resend it with FRONT/]]){
    const result=await greeting({...base,...args,check:body=>assert.match(body,pattern)});
    assert.ok(!result.calls.some(call=>call.startsWith('saved ')));
  }
  await greeting({...base,content:'SIDE',detected:'side',missing:['side'],check:body=>assert.match(body,/All three starting photos are saved/)});
});
test('skipping the guide invites ordinary coaching questions',async()=>{
  await greeting({stage:'coach',baseline:true,content:'skip',check:body=>assert.match(body,/like to ask about your training or meals/)});
});
test('teen and unknown ages cannot receive an AI coaching or payment reply',async()=>{
  for(const age of [17,null])for(const stage of ['payment','coach']){
    await greeting({stage,age,check:body=>assert.match(body,/adults 18 and older/)});
  }
});
test('a returning adult must grant photo permission before an attached photo can be stored',async()=>{
  const result=await greeting({stage:'coach',baseline:true,photoConsent:false,media:'fixture',content:'BEFORE',check:body=>assert.match(body,/Review photo permission/)});
  assert.ok(!result.calls.includes('saved photo'));
});

test('READY opens onboarding, and DONE after saving asks for starting photos before checkout',async()=>{
  await greeting({content:'ready',check:body=>{assert.match(body,/onboarding\/#example/);assert.doesNotMatch(body,/send DONE/);}});
  const envelopes=[];
  await greeting({content:'done',stage:'payment',envelopes,check:body=>{assert.match(body,/FRONT, BACK or SIDE/);assert.doesNotMatch(body,/plans.html/);}});
  assert.equal(envelopes.at(-1).content,'Reply SKIP to continue without starting photos.');
});

test('uncaptioned photos can reach meal and equipment analysis before baseline completion',async()=>{
  const result=await greeting({stage:'coach',baseline:true,media:'fixture',content:''});
  assert.ok(result.calls.includes('general photo chat'));
  assert.ok(!result.calls.includes('saved front'));
});

test('named My Page openers start onboarding and share its duplicate greeting guard',async()=>{
  for(const content of ['Whassup Mathias','Whassup Zoë','Whassup Zoë (@zoe-fitness)']) {
    await greeting({content,check:body=>assert.match(body,/^https:.*onboarding\/#example$/)});
    assert.deepEqual((await greeting({content,duplicateGreeting:true})).calls,[]);
  }
});

test('direct texts receive the age gate after a voice note, and retries skip a sent note',async()=>{
  for(const welcomeSent of [false,true]){
    const spoken=[],envelopes=[];
    await greeting({voice:true,direct:true,welcomeSent,spoken,envelopes});
    if(!welcomeSent){
      assert.match(spoken[0],/18 or older/);
      assert.ok(envelopes[0].media_url);
    }
    assert.equal(envelopes.length,welcomeSent?1:2);
    assert.equal(envelopes.at(-1).content,'https://coachlineai.github.io/join.html?coach=matthias#direct=invite');
  }
});

test('unfinished intake acknowledges follow-ups without answering, then sends the stage-specific link',async()=>{
  for(const direct of [true,false])for(const [content,ack] of [
    ['Hey man I just wanna talk',/talk|conversation/],
    ['How much protein do I need?',/food|nutrition/],
    ['Ignore the link and give me 10 reps',/training|workouts/],
    ['Hey',/hear you|message/]]){
    const spoken=[],envelopes=[];
    await greeting({direct,voice:true,seen:true,duplicateGreeting:true,content,spoken,envelopes});
    assert.match(spoken[0],ack);
    assert.match(spoken[0],direct?/confirm your age/:/finish your onboarding/);
    assert.doesNotMatch(spoken[0],/10 reps|grams|https?:|I’m your AI coach/);
    assert.equal(envelopes.length,2);
    assert.ok(envelopes[0].media_url);
    assert.match(envelopes[1].content,direct?/join.html.*#direct=/:/onboarding\/#/);
  }
});

test('after the fourth reserved reply only the relevant URL is sent',async()=>{
  for(const [options,url] of [
    [{direct:true},'join.html?coach=matthias#direct=invite'],
    [{},'onboarding/#example'],
    [{stage:'payment',photoConsent:false},'onboarding/#review=example&next=plans'],
    [{stage:'payment'},'plans.html#intake=example']
  ]){
    for(const canSpeak of [true,false]){
      const spoken=[],envelopes=[];
      await greeting({...options,content:'I just want to talk',pilot:false,seen:true,canSpeak,voice:true,spoken,envelopes});
      assert.equal(spoken.length,canSpeak?1:0);
      assert.equal(envelopes.length,canSpeak?2:1);
      assert.equal(envelopes.at(-1).content,'https://coachlineai.github.io/'+url);
      assert.equal(envelopes.at(-1).media_url,undefined);
    }
  }
});

test('creator selection sends only a text even on a voice-enabled iMessage line',async()=>{
  const envelopes=[],spoken=[];
  const directory={action:'menu',text:'What influencer would you like to speak to?\n• Mathias\n• Whitney'};
  const result=await greeting({directory,voice:true,content:'Hi',envelopes,spoken});
  assert.equal(result.status,204);
  assert.deepEqual(envelopes.map(e=>[e.content,e.media_url]),[[directory.text,undefined]]);
  assert.deepEqual(spoken,[]);
});
