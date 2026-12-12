import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {test} from 'node:test';
import vm from 'node:vm';
import {unreportedExercises} from '../supabase/functions/_shared/follow-through.ts';
import {spokenReply,voiceLinks} from '../supabase/functions/_shared/reply-speech.ts';

const source = ['../_shared/client-greeting.ts','../_shared/personality.ts','cycle.ts','trainer.ts','index.ts'].map(name =>
  readFileSync(new URL('../supabase/functions/coaching-worker/'+name,import.meta.url),'utf8')
    .replace(/^import .*;$/gm,'').replaceAll('export ','')).join('\n');
async function check(slot,{greetings=[],logs=[],dailyStep=null,photoSet=null,clockDay='2026-11-30',clockWeekday='Monday',override=null,followup=false,date='2026-11-30',reminders=true,voiceSlot=false,brokenAudio=false,mediaPayloads=[],audioStatus=200,linkStatus=200,resume=null,steps=[],creatorJob=null,allowed=true,localTime=null,expectedState=null,missingViews=null,expectedSpeech=/Rows/}={}) {
  const sent=[], updates=[];
  const client={client_key:'client',creator_id:'trainer',phone:'fixture',completed_at:'2026-11-01',
    routine_zone:localTime?'America/New_York':null,daily_step:dailyStep,voice_imessage:voiceSlot,coaching_processing_consent_at:'yes',photo_consent_at:'yes',photo_consent_version:'progress-photos-v2',photo_saved_at:missingViews?null:'yes',routine_reminders:reminders,birth_date:'1990-01-01'};
  const db={from(table){
    const q={select(){return q},eq(){return q},order(){return q},in(){return {data:logs}},
      limit(){return {data:override?[{body:override}]:[]}},update(change){updates.push(change);return q},
      single(){return {data:table==='coach_client_intake'?client:{phone_line:'fixture'}}}};
    return q;
  },rpc(name,args){if(name==='daily_coaching_access')return {data:true};if(name==='coach_photo_set')return {data:typeof photoSet==='function'?photoSet():photoSet};if(name==='client_greetings_on'){assert.equal(args.member,'client');assert.equal(args.day,clockDay);return {data:typeof greetings==='function'?greetings():greetings}}if(name==='required_starting_views')return {data:missingViews};if(name==='client_elevenlabs_voice')return {data:'creator-voice'};if(name==='creator_delivery_allowed')return {data:allowed};if(name==='coaching_delivery_step')steps.push(args.idx);return {data:null}}};
  const context=vm.createContext({unreportedExercises,spokenReply,voiceLinks,selectReplyVoice:async(_db,client,owner,service,key)=>{
    assert.deepEqual([client,owner,service,key],['client','trainer','imessage','job:1:0']);return 'creator-voice';
  },prepareVoiceNote:async(_db,client,owner,voice,words)=>{
    assert.equal(voice,'creator-voice');assert.match(words,expectedSpeech);return brokenAudio?null:'https://example.invalid/AudioMessage.caf';
  },Buffer,URL,Response,AbortSignal,console,createClient:()=>db,
    Deno:{env:{get:()=>undefined},serve(){}},fetch:async(url,opt)=>{mediaPayloads.push(JSON.parse(opt.body));sent.push(JSON.parse(opt.body).content);return Response.json({message_handle:'fixture'},{status:JSON.parse(opt.body).media_url?audioStatus:JSON.parse(opt.body).content==='https://example.org/progress'?linkStatus:200});}});
  vm.runInContext(stripTypeScriptTypes(source),context);
  vm.runInContext(`canSend=async()=>true; progressLink=async()=>'https://example.org/progress';
    routineClock=()=>({day:${JSON.stringify(clockDay)},weekday:${JSON.stringify(clockWeekday)},meal:'Dinner',time:${JSON.stringify(localTime||'18:00')}});
    currentPlans=async()=>({meal:'Monday: Breakfast: eggs | Lunch: wrap | Snack: nuts | Dinner: beans',workout:'Monday: Rows, 3 sets'});`,context);
  await context.process(creatorJob||{id:1,job_key:'routine',kind:'reply',cursor_index:resume?1:0,messages:resume,attempts:0,client_id:'client',
    input:{routine:slot,day:date,followup,expires:new Date(Date.now()+60000).toISOString()}});
  assert.equal(updates.at(-1).state,expectedState || (!allowed?'skipped':linkStatus===429?'queued':'done'));
  if(linkStatus===429)return updates.find(update=>update.messages?.some(x=>x.linkOnly)).messages;
  return sent;
}

test('daily training is sent in advance, and rest days suppress proof reminders',async()=>{
  assert.match((await check('Training plan'))[0],/Rows, 3 sets/);
  assert.match((await check('Training plan',{override:'Rest day requested by client'}))[0],/Rest day/);
  assert.deepEqual(await check('Workout',{override:'Rest day requested by client',followup:true}),[]);
  assert.match((await check('Workout',{followup:true,logs:[{kind:'workout_done'}]}))[0],/active calories/);
  assert.match((await check('Workout',{followup:true,logs:[{kind:'burn'}]}))[0],/workout snap/);
  assert.deepEqual(await check('Workout',{followup:true,logs:[{kind:'burn'},{kind:'workout_snap'},{kind:'workout_details',exercise_sets:[{name:'Rows',reps:[8,8]}]}]}),[]);
});

test('dinner follow-up uses the client menu, and stops after logged nutrition or opt-out',async()=>{
  assert.match((await check('Dinner',{followup:true}))[0],/beans.*photo of your dinner/);
  assert.deepEqual(await check('Dinner',{followup:true,logs:[{kind:'meal_log',meal_nutrients:{slot:'Dinner'}}]}),[]);
  assert.deepEqual(await check('Dinner',{reminders:false}),[]);
  assert.deepEqual(await check('Dinner',{date:'2026-11-29'}),[]);
});

test('an eligible scheduled coaching note is delivered as native audio followed by its dashboard URL',async()=>{
  const mediaPayloads=[];
  const sent=await check('Training plan',{voiceSlot:true,mediaPayloads});
  assert.deepEqual(sent,[undefined,'https://example.org/progress']);
  assert.equal(mediaPayloads[1].media_url,undefined);
  assert.equal(mediaPayloads[0].media_url,'https://example.invalid/AudioMessage.caf');
});

test('a scheduled voice reply falls back to text and preserves its dashboard link',async()=>{
  for(const options of [{brokenAudio:true},{audioStatus:422}]){
    const texts=(await check('Training plan',{voiceSlot:true,...options})).filter(Boolean);
    assert.equal(texts.length,2);
    assert.match(texts[0],/Rows/);
    assert.equal(texts[1],'https://example.org/progress');
  }
});

test('retrying a rejected scheduled link starts after the accepted native note',async()=>{
  const steps=[];
  const saved=await check('Training plan',{voiceSlot:true,linkStatus:429,steps});
  assert.deepEqual(steps,[0]);
  const mediaPayloads=[];
  assert.deepEqual(await check('Training plan',{voiceSlot:true,resume:saved,mediaPayloads}),['https://example.org/progress']);
  assert.equal(mediaPayloads[0].media_url,undefined);
});

test('goal celebrations can stand on their own and respect clean language',async()=>{
  const prior=[];
  const query={select(){return query},eq(){return query},order(){return query},limit(){return {data:prior}}};
  const context=vm.createContext({createClient:()=>({from:()=>query}),Deno:{env:{get(){}},serve(){}},Response});
  vm.runInContext(stripTypeScriptTypes(source),context);
  const style={tone:['Hip'],styleNotes:'Celebrate a real goal with high energy.'};
  const words='Let’s fucking gooooo! You hit your first pull-up. I’m proud of you!';
  context.outcome=words;
  vm.runInContext('generate=async()=>({message:outcome})',context);
  const job={kind:'reply',input:{reportedWin:'I completed my first pull-up and hit my goal!',message:'Workout marked complete. Send a workout snap and the reps you did.'}};
  const client={creator_id:'trainer',phone:'fixture'};
  assert.equal((await context.messages(job,client,style))[0].body,words+' Workout marked complete.');
  prior.push({question:'Keep it clean please.'});
  assert.equal((await context.messages(job,client,style))[0].body,'You reached the goal you set. I’m proud of you! Workout marked complete.');
  context.outcome='';
  assert.equal((await context.messages(job,client,style))[0].body,job.input.message);
  assert.equal((await context.messages({input:{goalMilestone:true}},client,style))[0].body,'You reached the goal you set. I’m proud of you!');
});

test('creator broadcasts send native audio then the original Shopify link; takeover prevents delivery',async()=>{
  const link='https://shop.example.com/products/rows?variant=123';
  const job={id:1,job_key:'creator:fixture',kind:'creator_message',cursor_index:0,attempts:0,client_id:'client',
    input:{manual:false},messages:[{kind:'coach',body:'Rows gear is here. '+link}]};
  const payloads=[];
  assert.deepEqual(await check('',{voiceSlot:true,creatorJob:structuredClone(job),mediaPayloads:payloads}),[undefined,link]);
  assert.equal(payloads[0].media_url,'https://example.invalid/AudioMessage.caf');
  assert.deepEqual(await check('',{creatorJob:structuredClone(job),allowed:false}),[]);
  job.input.manual=true;job.messages=[{kind:'creator',body:'Here’s my reply.'}];
  assert.deepEqual(await check('',{creatorJob:job,voiceSlot:true}),['Here’s my reply.']);
});

for(const attachment of [null,'product.jpg','demo.mp4']){
  test('approved broadcast with '+(attachment||'no attachment')+' delivers native files and separate links in order',async()=>{
    const note='https://example.invalid/AudioMessage.caf';
    const links='https://youtube.com/watch?v=test\nhttps://store.example/products/drink?variant=33';
    const media=attachment?'https://example.invalid/'+attachment:null;
    const messages=[...(media?[{kind:'coach',hostedMedia:media,body:'Product'}]:[]),
      {kind:'coach',hostedMedia:note,body:'My new drink is here.'},{kind:'coach',linkOnly:true,body:links}];
    const job={id:1,job_key:'creator:sample',kind:'creator_message',cursor_index:0,attempts:0,client_id:'client',
      input:{manual:false,broadcastOwner:'trainer',broadcastVoice:'creator-voice'},messages};
    const expected=[media,note,...links.split('\n')].filter(Boolean);
    for(const cursor of [0,1]){
      const payloads=[];await check('',{voiceSlot:true,creatorJob:{...job,cursor_index:cursor},mediaPayloads:payloads});
      assert.deepEqual(payloads.map(p=>p.media_url||p.content),expected.slice(cursor));
      for(const p of payloads)assert.ok(!p.media_url||!p.content);
    }
    assert.deepEqual(await check('',{creatorJob:job,allowed:false}),[]);
  });
}

test('completed meals and a completed workout get a greeting and no repeat nudge',async()=>{
  const logs=['Breakfast','Lunch','Snack','Dinner'].map(body=>({kind:'meal_done',body}));
  logs.push({kind:'workout_done'});
  const [message]=await check('Dinner',{logs});
  assert.match(message,/checked off today’s goals/);
  assert.doesNotMatch(message,/photo|macros/);
  assert.deepEqual(await check('Dinner',{logs,followup:true}),[]);
});


test('queued reminders stay silent after good night and before 8 AM',async()=>{
  for(const localTime of ['21:00','23:59','05:00','07:59']){
    assert.deepEqual(await check('Workout',{localTime,expectedState:'queued'}),[]);
  }
});


test('morning greeting speaks the missing view and keeps it in the text fallback',async()=>{
  const creatorJob={id:1,job_key:'greeting',kind:'reply',cursor_index:0,client_id:'client',input:{boundary:'morning',day:'2026-11-30',message:'Good morning!'}};
  const opts={creatorJob,localTime:'08:00',missingViews:['side'],voiceSlot:true,expectedSpeech:/Good morning!.*side starting photo/};
  assert.deepEqual(await check('',opts),[undefined]);
  assert.deepEqual(await check('',{...opts,brokenAudio:true}),['Good morning! I’m still missing your side starting photo.']);
  assert.deepEqual(await check('',{...opts,voiceSlot:false,missingViews:null}),['Good morning!']);
});

test('client greetings suppress the matching scheduled hello and retain a due lunch',async()=>{
  const boundary=(period,time,greetings)=>check('',{localTime:time,greetings,creatorJob:{id:1,client_id:'client',cursor_index:0,job_key:'greeting',kind:'reply',input:{boundary:period,day:'2026-11-30',message:'Hello!'}}});
  assert.deepEqual(await boundary('morning','08:00',['morning']),[]);
  assert.deepEqual(await boundary('night','21:00',['night']),[]);
  assert.deepEqual(await boundary('morning','08:00',['afternoon']),['Hello!']);
  const lunch=await check('Lunch',{localTime:'12:15',greetings:['afternoon']});
  assert.match(lunch[0],/^Lunch check-in.*wrap/);
  assert.deepEqual(await check('Dinner',{localTime:'18:00',greetings:['night']}),[]);
});

test('a greeting received during voice preparation retires the unsent greeting',async()=>{
  let reads=0;
  const job={id:1,client_id:'client',cursor_index:0,job_key:'greeting',kind:'reply',input:{boundary:'morning',day:'2026-11-30',message:'Good morning!'}};
  assert.deepEqual(await check('',{localTime:'08:00',voiceSlot:true,creatorJob:job,expectedSpeech:/Good morning/,greetings:()=>++reads===1?[]:['morning']}),[]);
  assert.ok(reads>=2);
});

test('active recovery does not request workout proof or repeat completed check-ins',async()=>{
  assert.deepEqual(await check('Workout',{override:'Active recovery: easy walk',followup:true}),[]);
  const logs=['Breakfast','Lunch','Snack','Dinner'].map(body=>({kind:'meal_done',body}));
  assert.deepEqual(await check('Lunch',{localTime:'12:05',logs,override:'Recovery day',greetings:['afternoon']}),[]);
});

test('local noon and evening send one written greeting with the due meal, including in voice mode',async()=>{
  for(const [slot,time,period] of [['Lunch','12:00','afternoon'],['Dinner','18:00','evening']]){
    const opts={voiceSlot:true,localTime:time};
    const [due]=await check(slot,opts);
    assert.ok(due.startsWith('Good '+period+'! '+slot+' check-in'));
    const [settled]=await check(slot,{...opts,logs:[{kind:'meal_done',body:slot}]});
    assert.ok(settled.startsWith('Good '+period+'!'));
    assert.doesNotMatch(settled,/photo of your|check-in/);
    assert.deepEqual(await check(slot,{...opts,greetings:[period],logs:[{kind:'meal_done',body:slot}]}),[]);
  }
});

test('a partial exercise log names the remaining prescribed movements',async()=>{
  const session='Squats 3x8 | Rows 3x10 | Bench press 3x6';
  const rows=[{kind:'workout_details',exercise_sets:[{name:'Squat',reps:[8,8,8]}]}];
  const [reply]=await check('Workout',{override:session,logs:rows,followup:true});
  assert.match(reply,/update on Rows 3x10, Bench press 3x6/);
  assert.deepEqual(unreportedExercises(session,[...rows,{exercise_sets:[{name:'Rows',reps:[10]},{name:'Bench press',reps:[6]}]}]),[]);
});

test('Friday asks for outstanding weekly views once eligible and retires completed or stale requests',async()=>{
  const day='2026-12-11';
  const job={id:1,job_key:'friday:'+day,client_id:'client',kind:'friday',input:{},cursor_index:0};
  const opts={clockDay:day,clockWeekday:'Friday',localTime:'10:00',creatorJob:job};
  const [request]=await check('',{...opts,photoSet:{key:day,missing:['side']}});
  assert.match(request,/side progress photo so we can compare/);
  assert.doesNotMatch(request,/front|back/i);
  assert.deepEqual(await check('',{...opts,photoSet:{key:day,missing:[]}}),[]);
  let lookups=0;
  assert.deepEqual(await check('',{...opts,photoSet:()=>({key:day,missing:++lookups===1?['side']:[]})}),[]);
  assert.equal(lookups,2);
  assert.deepEqual(await check('',{...opts,clockDay:'2026-12-12',clockWeekday:'Saturday',expectedState:'expired'}),[]);
});

test('an evening check-in during setup names only the missing baseline view',async()=>{
  const [message]=await check('Dinner',{dailyStep:'photo',localTime:'18:00',missingViews:['back'],voiceSlot:true});
  assert.match(message,/^Good evening!.*back starting photo/);
  assert.doesNotMatch(message,/dinner check-in|front|side/i);
});

test('voice intro, every written plan item, and a separate feedback question reach the transport in order',async()=>{
  for(const [kind,items] of [['workout',['Goblet squat 3x8','Cable row 3x10','Lateral raise 2x12']],['meal',['Breakfast: oats','Lunch: lentils','Snack: berries','Dinner: rice']]]){
    const prompt='Does this plan work for you?';
    const job={id:1,client_id:'client',job_key:'plan',kind:'reply',input:{planPart:kind},cursor_index:0,
      messages:[{kind:'coach',body:'Your plan is ready.'},{kind,body:'Monday: '+items.join(' | '),textOnly:true},{kind:'coach',body:prompt,textOnly:true,planFeedback:true}]};
    const payloads=[];
    await check('',{creatorJob:job,voiceSlot:true,mediaPayloads:payloads,expectedSpeech:/Your plan is ready/});
    assert.equal(payloads[0].media_url,'https://example.invalid/AudioMessage.caf');
    assert.deepEqual(payloads[1].content.split('\n').filter(line=>line.startsWith('• ')),items.map(item=>'• '+item));
    assert.equal(payloads[2].content,prompt);
  }
});
