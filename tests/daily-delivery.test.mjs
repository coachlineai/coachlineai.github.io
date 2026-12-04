import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {test} from 'node:test';
import vm from 'node:vm';
import {spokenReply} from '../supabase/functions/_shared/reply-speech.ts';

const source = ['../_shared/personality.ts','cycle.ts','trainer.ts','index.ts'].map(name =>
  readFileSync(new URL('../supabase/functions/coaching-worker/'+name,import.meta.url),'utf8')
    .replace(/^import .*;$/gm,'').replaceAll('export ','')).join('\n');
async function check(slot,{logs=[],override=null,followup=false,date='2026-11-30',reminders=true,voiceSlot=false,brokenAudio=false,mediaPayloads=[]}={}) {
  const sent=[], updates=[];
  const client={client_key:'client',creator_id:'trainer',phone:'fixture',completed_at:'2026-11-01',
    voice_imessage:voiceSlot,coaching_processing_consent_at:'yes',photo_consent_at:'yes',photo_saved_at:'yes',routine_reminders:reminders,birth_date:'1990-01-01'};
  const db={from(table){
    const q={select(){return q},eq(){return q},order(){return q},in(){return {data:logs}},
      limit(){return {data:override?[{body:override}]:[]}},update(change){updates.push(change);return q},
      single(){return {data:table==='coach_client_intake'?client:{phone_line:'fixture'}}}};
    return q;
  },rpc(){return {data:null}}};
  const context=vm.createContext({spokenReply,selectReplyVoice:async(_db,client,owner,service,key)=>{
    assert.deepEqual([client,owner,service,key],['client','trainer','imessage','job:1:0']);return 'creator-voice';
  },prepareVoiceNote:async(_db,client,owner,voice,words)=>{
    assert.equal(voice,'creator-voice');assert.match(words,/Rows/);return brokenAudio?null:'https://example.invalid/note.mp3';
  },Buffer,URL,Response,AbortSignal,console,createClient:()=>db,
    Deno:{env:{get:()=>undefined},serve(){}},fetch:async(url,opt)=>{mediaPayloads.push(JSON.parse(opt.body));sent.push(JSON.parse(opt.body).content);return Response.json({message_handle:'fixture'});}});
  vm.runInContext(stripTypeScriptTypes(source),context);
  vm.runInContext(`canSend=async()=>true; progressLink=async()=>'fixture';
    routineClock=()=>({day:'2026-11-30',weekday:'Monday',meal:'Dinner'});
    currentPlans=async()=>({meal:'Monday: Breakfast: eggs | Lunch: wrap | Snack: nuts | Dinner: beans',workout:'Monday: Rows, 3 sets'});`,context);
  await context.process({id:1,job_key:'routine',kind:'reply',cursor_index:0,attempts:0,client_id:'client',
    input:{routine:slot,day:date,followup,expires:new Date(Date.now()+60000).toISOString()}});
  assert.equal(updates.at(-1).state,brokenAudio?'queued':'done');
  return sent;
}

test('daily training is sent in advance, and rest days suppress proof reminders',async()=>{
  assert.match((await check('Training plan'))[0],/Rows, 3 sets/);
  assert.match((await check('Training plan',{override:'Rest day requested by client'}))[0],/Rest day/);
  assert.deepEqual(await check('Workout',{override:'Rest day requested by client',followup:true}),[]);
  assert.match((await check('Workout',{followup:true,logs:[{kind:'workout_done'}]}))[0],/active calories/);
  assert.deepEqual(await check('Workout',{followup:true,logs:[{kind:'burn'}]}),[]);
});

test('dinner follow-up uses the client menu, and stops after logged nutrition or opt-out',async()=>{
  assert.match((await check('Dinner',{followup:true}))[0],/beans.*LOG MEAL DINNER/);
  assert.deepEqual(await check('Dinner',{followup:true,logs:[{kind:'meal_log',meal_nutrients:{slot:'Dinner'}}]}),[]);
  assert.deepEqual(await check('Dinner',{reminders:false}),[]);
  assert.deepEqual(await check('Dinner',{date:'2026-11-29'}),[]);
});

test('an eligible scheduled coaching note is delivered as audio without a duplicate text or dashboard caption',async()=>{
  const mediaPayloads=[];
  const sent=await check('Training plan',{voiceSlot:true,mediaPayloads});
  assert.deepEqual(sent,['']);
  assert.equal(mediaPayloads[0].media_url,'https://example.invalid/note.mp3');
});

test('a scheduled voice reply is retried as audio when its recording is unavailable',async()=>{
  assert.deepEqual(await check('Training plan',{voiceSlot:true,brokenAudio:true}),[]);
});
