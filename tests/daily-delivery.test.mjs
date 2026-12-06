import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {test} from 'node:test';
import vm from 'node:vm';
import {spokenReply,voiceLinks} from '../supabase/functions/_shared/reply-speech.ts';

const source = ['../_shared/wait-notice.ts','../_shared/personality.ts','cycle.ts','trainer.ts','index.ts'].map(name =>
  readFileSync(new URL('../supabase/functions/coaching-worker/'+name,import.meta.url),'utf8')
    .replace(/^import .*;$/gm,'').replaceAll('export ','')).join('\n');
async function check(slot,{logs=[],override=null,followup=false,date='2026-11-30',reminders=true,voiceSlot=false,brokenAudio=false,mediaPayloads=[],questionStatus=200,resume=null,steps=[],creatorJob=null,allowed=true,generated=null,slow=false}={}) {
  const sent=[], updates=[];let timer;
  const client={client_key:'client',creator_id:'trainer',phone:'fixture',completed_at:'2026-11-01',
    voice_imessage:voiceSlot,coaching_processing_consent_at:'yes',photo_consent_at:'yes',photo_saved_at:'yes',routine_reminders:reminders,birth_date:'1990-01-01'};
  const db={from(table){
    const q={select(){return q},is(){return q},maybeSingle(){return {data:{id:1}}},eq(){return q},order(){return q},in(){return {data:logs}},
      limit(){return {data:override?[{body:override}]:[]}},update(change){updates.push(change);return q},
      single(){return {data:table==='coach_client_intake'?client:{phone_line:'fixture'}}}};
    return q;
  },rpc(name,args){if(name==='client_elevenlabs_voice')return {data:'creator-voice'};if(name==='creator_delivery_allowed')return {data:allowed};if(name==='coaching_delivery_step')steps.push(args.idx);return {data:null}}};
  const context=vm.createContext({setTimeout(fn){timer=fn;return 1},clearTimeout(){timer=null},spokenReply,voiceLinks,selectReplyVoice:async(_db,client,owner,service,key)=>{
    assert.deepEqual([client,owner,service,key],['client','trainer','imessage','job:1:0']);return 'creator-voice';
  },prepareVoiceNote:async(_db,client,owner,voice,words)=>{
    if(slow)timer?.();assert.equal(voice,'creator-voice');assert.ok(words.trim());return brokenAudio?null:'https://example.invalid/AudioMessage.caf';
  },Buffer,URL,Response,AbortSignal,console,createClient:()=>db,
    Deno:{env:{get:()=>undefined},serve(){}},fetch:async(url,opt)=>{mediaPayloads.push(JSON.parse(opt.body));sent.push(JSON.parse(opt.body).content);return Response.json({message_handle:'fixture'},{status:JSON.parse(opt.body).content?.startsWith('Does this session work')?questionStatus:200});}});
  vm.runInContext(stripTypeScriptTypes(source),context);
  vm.runInContext(`canSend=async()=>true; progressLink=async()=>'https://example.org/progress';
    routineClock=()=>({day:'2026-11-30',weekday:'Monday',meal:'Dinner'});
    currentPlans=async()=>({meal:'Monday: Breakfast: eggs | Lunch: wrap | Snack: nuts | Dinner: beans',workout:'Monday: Rows, 3 sets'});`,context);
  if(generated)context.generate=async()=>generated;
  await context.process(creatorJob||{id:1,job_key:'routine',kind:'reply',cursor_index:resume?2:0,messages:resume,attempts:0,client_id:'client',
    input:{routine:slot,day:date,followup,expires:new Date(Date.now()+60000).toISOString()}});
  assert.equal(updates.at(-1).state,!allowed?'skipped':brokenAudio || questionStatus===429?'queued':'done');
  if(questionStatus===429)return updates.find(update=>update.messages?.some(x=>x.body.startsWith('Does this session work'))).messages;
  return sent;
}

test('daily training is sent in advance, and rest days suppress proof reminders',async()=>{
  assert.match((await check('Training plan'))[1],/Rows, 3 sets/);
  assert.match((await check('Training plan',{override:'Rest day requested by client'}))[1],/Rest day/);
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

test('an eligible scheduled coaching note is delivered as a voice intro, checklist and separate question',async()=>{
  const mediaPayloads=[];
  const sent=await check('Training plan',{voiceSlot:true,mediaPayloads});
  assert.equal(sent.length,3);assert.equal(sent[0],undefined);assert.match(sent[1],/Workout plan · Monday[\s\S]*• Rows, 3 sets/);assert.doesNotMatch(sent[1],/\?/);assert.equal(sent[2],'Does this session work for you, or would you like a change?');
  assert.equal(mediaPayloads[1].media_url,undefined);
  assert.equal(mediaPayloads[0].media_url,'https://example.invalid/AudioMessage.caf');
});

test('a scheduled voice reply is retried as audio when its recording is unavailable',async()=>{
  assert.deepEqual(await check('Training plan',{voiceSlot:true,brokenAudio:true}),[]);
});

test('retrying a declined review question sends only that question',async()=>{
  const steps=[];
  const saved=await check('Training plan',{voiceSlot:true,questionStatus:429,steps});
  assert.deepEqual(steps,[0,1]);
  const mediaPayloads=[];
  assert.deepEqual(await check('Training plan',{voiceSlot:true,resume:saved,mediaPayloads}),['Does this session work for you, or would you like a change?']);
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

for(const part of ['meal','workout'])for(const revision of [false,true]){
 test((revision?'revised ':'new ')+part+' sends the voice intro, written local day and approval question in three messages',async()=>{
   const body=part==='meal'?'Breakfast: oats | Lunch: beans | Snack: apple | Dinner: rice':'Rows 3×10 | Squats 3×8';
   const days=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
   const week=Object.fromEntries(days.map(d=>[d,part==='meal'?Object.fromEntries(body.split(' | ').map(item=>item.split(': '))):body.split(' | ')]));
   const job={id:1,job_key:'daily:sample',kind:'reply',input:{planPart:part,revision,directions:part==='workout'?'https://example.org/gym':''},cursor_index:0,attempts:0};
   const payloads=[];
   await check('',{voiceSlot:true,creatorJob:job,generated:{week,intro:'Rows are in the plan.'},mediaPayloads:payloads});
   assert.ok(payloads[0].media_url);assert.equal(payloads[0].content,undefined);
   assert.match(payloads[1].content,/Monday\n\n• .+\n• /);assert.doesNotMatch(payloads[1].content,/Tuesday|Sunday/);
   assert.equal(payloads.length,3);assert.doesNotMatch(payloads[1].content,/Does this/);
   assert.match(payloads[2].content,part==='meal'?/before we build your workout plan\? Tell me what you’d change\.$/:/workout plan work for you.*\?$/);
   assert.doesNotMatch(payloads[2].content,/https?:|•/);
   if(part==='workout')assert.match(payloads[1].content,/https:\/\/example.org\/gym/);
 });
}

test('skip coaching distinguishes one reported date from separate skipped days and honors clean language',async()=>{
  const dates=[],turns=[],instructions=[];
  const db={from(table){
    const q={select(){return q},eq(){return q},gte(){return q},lte(){return {data:dates.map(workout_date=>({workout_date}))}},order(){return q},limit(){return {data:turns}}};return q;
  }};
  const ctx=vm.createContext({createClient:()=>db,Deno:{env:{get(){}},serve(){}}});
  vm.runInContext(stripTypeScriptTypes(source),ctx);
  ctx.generate=async(parts,direction)=>{instructions.push(direction);assert.equal(JSON.parse(parts[0].text).goal,'Build strength');return {message:'Let’s fucking work!'}};
  const input={reportedSkip:'Missed my workout',skipDay:'2026-12-06',message:'Session marked skipped.'};
  const send=async()=>(await ctx.messages({input},{client_key:'fixture',coaching_goal:'Build strength'},{tone:['Hip']}))[0].body;
  dates.push('2026-12-06','2026-12-06');await send();assert.match(instructions.at(-1),/single skip/);
  dates.push('2026-12-04');await send();assert.match(instructions.at(-1),/Repeated skips are confirmed/);
  turns.push({question:'Keep it clean'});assert.equal(await send(),input.message);
});

test('queued replies send a wait text before slow audio; fast audio and a retry after the notice stay quiet',async()=>{
  const job={id:1,job_key:'daily:fixture',kind:'reply',client_id:'client',cursor_index:0,attempts:1,
    input:{message:'Rows are up next.',replyReceivedAt:Date.now()}};
  const fast=await check('',{creatorJob:job,voiceSlot:true});
  assert.deepEqual(fast,[undefined,'https://example.org/progress']);
  const delayed=await check('',{creatorJob:job,voiceSlot:true,slow:true});
  assert.deepEqual(delayed,['Got your message. Give me a moment for the voice note.',...fast]);
  assert.deepEqual(await check('',{creatorJob:{...job,wait_notice_claimed_at:'already sent'},voiceSlot:true,slow:true}),fast);
});

test('gym addresses and route links are separate plain texts even with voice enabled',async()=>{
  const job=input=>({id:1,job_key:'daily:gym',kind:'reply',cursor_index:0,attempts:0,input:{gymTurn:true,...input}});
  const list='1. Grant Avenue\n2801 Grant Ave\n\n2. South Philadelphia\n2425 S 24th St';
  assert.deepEqual(await check('',{voiceSlot:true,creatorJob:job({gymText:list})}),[list]);
  const route='https://www.google.com/maps/dir/?api=1&destination=Fusion';
  assert.deepEqual(await check('',{voiceSlot:true,creatorJob:job({gymLink:route})}),[route]);
});
