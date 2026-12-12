import {sendblueMediaUrl,mediaBytes} from '../supabase/functions/coach-inbound/inbound-media.ts';
import {clientGreeting,greetingCoaching,withoutRepeatedGreeting} from '../supabase/functions/_shared/client-greeting.ts';
import {hipGreeting,reportedGoal,reminderPreferences,repeatedRequest,repeatOpenerInstruction,addReminderOpener} from '../supabase/functions/_shared/personality.ts';
import {startingPhotoReminder,planReminder,mealPhotoSlot} from '../supabase/functions/_shared/follow-through.ts';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {test} from 'node:test';
import vm from 'node:vm';
import {spokenReply,voiceLinks} from '../supabase/functions/_shared/reply-speech.ts';
import {unpackCaf} from '../supabase/functions/coach-inbound/audio-caf.ts';
import {isVoiceAttachment,readVoiceAttachment} from '../supabase/functions/coach-inbound/incoming-voice.ts';
import {activity,captureCycle,consentCopy,read,modelProfile} from '../supabase/functions/coach-inbound/cycle.ts';

const nativeAudio=Buffer.from('Y2FmZgABAABkZXNjAAAAAAAAACBA53AAAAAAAG9wdXMAAAAAAAAAAAAAA8AAAAABAAAAAGRhdGEAAAAAAAAAEwAAAAD4//74//74//74//74//5wYWt0AAAAAAAAAB0AAAAAAAAABQAAAAAAAA8AAAABOAAAAogDAwMDAw==','base64');
const storage='https://storage.googleapis.com/inbound-file-store/';
const clip=storage+'AudioMessage.caf';
const salad=readFileSync(new URL('../assets/demo-salad.webp',import.meta.url));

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
async function incoming({words=question,content='',lang='en',localized='',eligible=true,consent=true,age=30,paused=false,voice=false,brokenAudio=false,sendStatus=200,linkStatus=200,answer=reply,duplicate=false,baseline=false,goal='Maintain',attached=clip,menu=false,lastAnswer='',food=false,style={},sex='Male',slowVoice=false,addCheckin=true,capturedReply=null,session='Squats'}={}){
  const instructions=[],updates=[],sent=[],captures=[],history=[],writes=[];
  const profile={client_key:'client',creator_id:'owner',birth_date:(2026-age)+'-01-01',coaching_paused:paused,
    voice_imessage:true,coaching_processing_consent_at:consent?'yes':null,photo_consent_at:(baseline||menu)?'yes':null,photo_consent_version:(baseline||menu)?'progress-photos-v2':null,photo_saved_at:menu?'yes':null,coaching_goal:goal,sex,routine_zone:menu?'UTC':null};
  let downloads=0,transcriptions=0,speech='',speechLanguage;
  const db={
    from(table){
      const q={select(){return q},eq(){return q},in(){return q},order(){return q},limit(){return q},gte(){return q},or(){return q},
        update(values){updates.push(values);return q},upsert(values){writes.push([table,values]);return q},
        single(){return Promise.resolve({data:table==='coach_client_intake'?profile:{handle:'msg'}})},
        maybeSingle(){return Promise.resolve({data:{creator_id:'owner',phone_line:line,published_style:style}})},
        then(ok,fail){return Promise.resolve({data:table==='coach_phone_turns' && lastAnswer?[{question:'Earlier',answer:lastAnswer,received_at:new Date().toISOString()}]:[]}).then(ok,fail)}
      };return q;
    },
    rpc(name,args){
      if(name==='record_client_greeting'){writes.push([name,args]);return Promise.resolve({data:null});}
      if(name==='record_workout_checkin'){writes.push(['client_activity',{kind:args.entry_kind,body:args.summary}]);return Promise.resolve({data:args.training_day});}
      const answers={route_creator_message:{action:'coach',owner:'owner'},client_message_owner:'owner',pilot_client_ready:true,coach_has_paid_access:eligible,
        attributed_client_message_gate:{stage:'coach',ready:true,age},client_baseline_step:baseline?{introduced:true}:null,coach_photo_set:{key:'starting',missing:['back','side']},claim_client_phone_turn:'claimed',
        claim_client_chat_turn:duplicate?'duplicate':eligible?'claimed':'unpaid',issue_client_progress_link:'test'};
      assert.ok(Object.hasOwn(answers,name),'unexpected RPC '+name);
      return Promise.resolve({data:answers[name]});
    }
  };
  let fireNotice;
  const ctx=vm.createContext({mediaBytes,sendblueMediaUrl,clientGreeting,greetingCoaching,withoutRepeatedGreeting,Buffer,Response,AbortSignal,URL,console,setTimeout:slowVoice?(fn)=>{fireNotice=fn;return 1}:setTimeout,clearTimeout,
    hipGreeting,reportedGoal,reminderPreferences,repeatedRequest,repeatOpenerInstruction,addReminderOpener,startingPhotoReminder,planReminder,mealPhotoSlot,Deno:{serve(){},env:{get(){return undefined}}},createClient:()=>db,modelProfile:()=>({age}),activity,read,consentCopy,profileFields:'*',
    photoCaption:()=>null,modelRequest:async(_url,opts)=>{
      instructions.push(JSON.parse(opts.body).systemInstruction.parts[0].text);
      history.push(JSON.parse(opts.body).contents.at(-1).parts);
      return Response.json({candidates:[{content:{parts:[{text:(!answer?'':'[[LANG:'+lang+']]')+answer+(answer && addCheckin?' [[ADD_CHECKIN]]':'')}]}}]});
    },
    isVoiceAttachment,readVoiceAttachment:async()=>{downloads++;return {inlineData:{mimeType:'audio/ogg',data:'test'}}},
    generate:async (parts,instruction)=>{if(instruction.startsWith('Detect the main language'))return {language:lang,text:localized};if(food && parts[0].inlineData?.mimeType==='image/webp'){
      assert.deepEqual(Buffer.from(parts[0].inlineData.data,'base64'),salad);
      return {identified:true,name:'Salad',kcal:180,protein:14,carbs:2,fat:12};
    }assert.equal(parts[0].inlineData.mimeType,'audio/ogg');transcriptions++;return {transcript:words}},
    captureCycle:async(...args)=>{captures.push(args[2]);return capturedReply ?? captureCycle(...args)},
    routineClock:()=>menu?{weekday:'Monday',day:'2026-12-07',meal:'Breakfast'}:null,dailyAccountability:()=>menu?{date:'2026-12-07',mealPeriod:'Breakfast',loggedMeals:[],scheduledWorkout:session,workoutLogged:false}:null,currentPlans:async()=>menu?{meal:'Monday: Breakfast: eggs | Lunch: rice',workout:'Monday: Squats'}:{},trainerInstructions:()=>'',visualInstructions:()=>'',
    mealVisualReply:text=>({text,photo:''}),formatCoachText:text=>text,spokenReply,voiceLinks,
    selectReplyVoice:async()=>voice?'trainer-voice':null,prepareVoiceNote:async(_db,_client,_creator,id,text,_generate,language)=>{speechLanguage=language;
      if(slowVoice)fireNotice();
      assert.equal(id,'trainer-voice');speech=text;return brokenAudio?null:'https://example.org/AudioMessage.caf';
    },
    fetch:async(_url,options)=>{
      if(food && !options.body && _url.hostname==='dashboard.sendblue.com')return new Response(salad);
      sent.push(JSON.parse(options.body));return Response.json({message_handle:'sent'},{status:sent.length===2?linkStatus:sendStatus})}
  });
  vm.runInContext(script,ctx);
  const req=new Request('https://example.org/webhook',{method:'POST',headers:{'sb-signing-secret':'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'},
    body:JSON.stringify({is_outbound:false,from_number:sender,to_number:line,content,media_url:attached,message_handle:'msg',service:'iMessage'})});
  const response=await ctx.handleInbound(req,async()=>{},async()=>{});
  assert.equal(response.status,204);
  return {instructions,downloads,transcriptions,updates,sent,captures,history,writes,speech,speechLanguage};
}

test('a paid client can speak a coaching question with photo permissions off and get their chosen reply format',async()=>{
  for(const voice of [false,true]){
    const result=await incoming({voice,content:'Audio Message'});
    assert.equal(result.transcriptions,1);
    assert.equal(result.history[0][0].text,question);
    assert.equal(result.updates[0].question,question);
    assert.equal(result.updates.at(-1).answer,reply);
    assert.equal(result.sent.length,voice?2:1);
    assert.match(result.sent.at(-1).content,/progress\/#access=test/);
    if(voice){assert.equal(result.sent[0].media_url,'https://example.org/AudioMessage.caf');assert.equal(result.speech,reply)}
    else assert.ok(result.sent[0].content.startsWith(reply));
  }
});

test('slow voice generation sends one heads-up before audio and dashboard link',async()=>{
  const {sent}=await incoming({voice:true,slowVoice:true});
  assert.equal(sent.length,3);
  assert.match(sent[0].content,/voice note/i);
  assert.ok(sent[1].media_url);
  assert.match(sent[2].content,/progress/);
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

test('voice preparation failure or a definite refusal sends the answer as text',async()=>{
  for(const options of [{brokenAudio:true},{sendStatus:400}]){
    const r=await incoming({voice:true,...options});
    assert.equal(r.sent.filter(m=>m.content?.includes(reply)).length,1);
    assert.equal(r.writes.filter(([table])=>table==='coaching_jobs').length,0);
    assert.equal(r.updates.at(-1).state,'accepted');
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
    assert.equal(r.sent.length,linkStatus===200?3:2);
    assert.equal(r.sent[0].content,undefined);
    assert.match(r.sent[0].media_url,/\.caf$/);
    assert.equal(r.sent[1].content,url);
    if(linkStatus===200)assert.match(r.sent[2].content,/coachlineai\.github\.io\/progress\/#access=test/);
    assert.equal(r.sent[1].media_url,undefined);
    const jobs=r.writes.filter(([table])=>table==='coaching_jobs');
    assert.equal(jobs.length,linkStatus===200?0:1);
    if(jobs.length){
      assert.equal(jobs[0][1].input.linkOnly,true);
      assert.deepEqual(Array.from(jobs[0][1].messages,m=>m.body),[url,'https://coachlineai.github.io/progress/#access=test&view=today']);
      assert.equal(jobs[0][1].state,linkStatus===429?'queued':'review');
    }
    assert.equal(r.updates.at(-1).state,'accepted');
  }
});

test('a baseline question is answered first and the remaining views match the onboarding goal in text and voice',async()=>{
  for(const [goal,purpose] of [['Lose weight','losing weight'],['Gain weight','gaining weight'],['Maintain','maintaining your weight']]){
    for(const voice of [true,false]){
      const r=await incoming({baseline:true,goal,voice});
      const answer=voice?r.speech:r.sent[0].content;
      assert.ok(answer.startsWith(reply));
      assert.match(answer,/back and side starting photos/);
      assert.ok(answer.includes(purpose));
      assert.equal(r.sent.filter(m=>m.content==='Reply SKIP to continue without starting photos.').length,1);
      assert.doesNotMatch(answer,/Reply SKIP/);
      assert.doesNotMatch(answer,/front|breakfast/);
    }
  }
});
test('a follow-up about the missing photo gets just the answer, while a meal plan can carry the reminder',async()=>{
  for(const voice of [true,false]){
    const photo=await incoming({baseline:true,voice,attached:'',content:'Does the side one have to be today?',lastAnswer:'Please send your side photo.',answer:'Tomorrow works.',addCheckin:false});
    assert.equal(photo.updates.at(-1).answer,'Tomorrow works.');
    assert.ok(!photo.sent.some(m=>m.content?.includes('Reply SKIP')));
    const plan=await incoming({baseline:true,voice,attached:'',content:'Can you give me a meal plan?',answer:'Here is a meal idea.'});
    assert.match(plan.updates.at(-1).answer,/^Here is a meal idea\..*back/is);
    assert.doesNotMatch(plan.updates.at(-1).answer,/\[\[/);
  }
});

test('after both plans, the selected follow-up stays in the voice note and urgent answers omit it',async()=>{
  const training=await incoming({menu:true,voice:true});
  assert.match(training.speech,/workout photo and your actual sets and reps/);
  assert.match(training.speech,/If you use a tracker/);
  const food=await incoming({words:'What can I eat with eggs?',menu:true,voice:true});
  assert.match(food.speech,/did you have breakfast yet/);
  const urgent=await incoming({menu:true,voice:true,answer:'Stop training and get help. [[NO_CHECKIN]]'});
  assert.equal(urgent.speech,'Stop training and get help.');
});
test('an uncaptioned requested meal photo logs the requested slot and replies using the creator format',async()=>{
  const r=await incoming({menu:true,food:true,voice:true,attached:storage+'food.jpg',lastAnswer:'Send a photo of your lunch so I can estimate its calories and macros.'});
  const logs=r.writes.filter(([table,row])=>table==='client_activity' && row.kind==='meal_log');
  assert.equal(logs.length,1);assert.equal(logs[0][1].meal_nutrients.slot,'Lunch');
  assert.equal(logs[0][1].kcal,180);assert.match(r.speech,/Logged Salad/);
});

test('a repeat reminder uses a varied Hip opener and asks only for outstanding views',async()=>{
 const earlier='By the way, send your front, back and side starting photos so we can compare your progress.';
 for(const [sex,opener] of [['Male','And whassup broooo!'],['Female','And whassup!'],[undefined,'Quick check-in!']]){
   const result=await incoming({baseline:true,voice:true,style:{tone:['Hip']},sex,lastAnswer:earlier,answer:reply+' [[OPENER: '+opener+']]' });
   assert.match(result.speech,/I’m still missing your back and side before photos/);
   assert.ok(result.speech.includes(opener));assert.doesNotMatch(result.speech,/front|\[\[/);
 }
 const first=await incoming({baseline:true,voice:true,style:{tone:['Hip']},answer:reply});
 assert.doesNotMatch(first.speech,/still missing/);
});
test('a reported win gets its own reply, while a future goal still receives its normal check-in',async()=>{
 const cheers='Let’s fucking gooooo! I’m proud of you for hitting your goal.';
 const won=await incoming({voice:true,words:'I finally hit my goal!',answer:cheers,menu:true});
 assert.equal(won.speech,cheers);
 const later=await incoming({voice:true,words:'I hope I hit my goal.',answer:'We can work toward that.',menu:true});
 assert.match(later.speech,/did you have breakfast/);
});

for(const [lang,words,localized] of [['es','¿Puedo caminar hoy?','Sí, puedes caminar hoy.'],['fr','Je peux marcher ce soir ?','Oui, tu peux marcher ce soir.']]){
  test(lang+' coaching text and voice use the same language for the transcript, synthesis and retry',async()=>{
    for(const attached of ['',clip]){
      const input={attached,content:attached?'Audio Message':words,words,voice:true,lang,localized};
      const result=await incoming(input);
      assert.equal(result.speech,localized);
      assert.equal(result.speechLanguage,lang);
      assert.equal(result.updates.at(-1).answer,localized);
      const retry=await incoming({...input,brokenAudio:true});
      assert.ok(retry.sent.some(m=>m.content?.includes(localized)));
    }
  });
}


test('a written activity check-in receives a spoken acknowledgment with text fallback',async()=>{
  const answer='Workout logged. Nice work today!';
  for(const brokenAudio of [false,true]){
    const r=await incoming({attached:'',content:'Finished my workout',voice:true,brokenAudio,capturedReply:answer});
    assert.equal(r.speech,answer);
    if(brokenAudio)assert.ok(r.sent[0].content.startsWith(answer));
    else assert.match(r.sent[0].media_url,/AudioMessage\.caf$/);
  }
});

test('a typed greeting with a question keeps the answer first and uses the saved rest day and goal',async()=>{
  const r=await incoming({attached:'',content:'Good afternoon coach, what should I focus on?',menu:true,goal:'Gain weight',session:'Active recovery',answer:'Good afternoon! How is your energy?',addCheckin:false});
  assert.equal(r.writes.find(([kind])=>kind==='record_client_greeting')[1].greeting_period,'afternoon');
  assert.match(r.instructions.at(-1),/rest or recovery/);
  assert.match(r.instructions.at(-1),/strength progression/);
  assert.match(r.sent[0].content,/^How is your energy/);
});

test('a spoken good night closes without a photo or meal reminder',async()=>{
  const r=await incoming({words:'Good night coach',menu:true,answer:'Good night! Sleep well.'});
  assert.equal(r.writes.find(([kind])=>kind==='record_client_greeting')[1].greeting_period,'night');
  assert.match(r.instructions.at(-1),/signing off/);
  assert.equal(r.sent[0].content,'Sleep well.');
});

test('an exercise name, a quoted greeting and a morning workout are not time-of-day greetings',()=>{
  for(const line of ['Good mornings with a barbell','Good morning exercise tips?','Morning workout plan?', 'She said good night'])assert.equal(clientGreeting(line),null);
  assert.equal(clientGreeting('Hey coach, good morning!'),'morning');
  assert.equal(clientGreeting('Buenas tardes!'),'afternoon');
  assert.equal(clientGreeting('Good evening!'),'evening');
  assert.match(greetingCoaching('morning','Rows',false,'Lose weight'),/hunger or energy/);
});
