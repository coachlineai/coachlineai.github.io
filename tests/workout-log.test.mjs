import test from 'node:test';
import assert from 'node:assert/strict';
import {workoutReport,dayInLogRange,validExercises} from '../supabase/functions/coach-inbound/workout-log.ts';
import {isRestDay,workoutSessions} from '../progress/workout.js';
import {coachingNutrition,nutritionEstimate,macroTargets} from '../supabase/functions/_shared/nutrition.js';
const day='2026-12-04';
const noModel=()=>{throw Error('unexpected inference')};
test('texting actual sets and finishing the session are separate actions',async()=>{
  const entry=await workoutReport('Squats 3x10',day,noModel);
  assert.deepEqual(entry.exercises,[{name:'Squats',reps:[10,10,10]}]);
  assert.equal(entry.status,'details');
  assert.equal((await workoutReport('Workout done! Squats 3x10',day,noModel)).status,'done');
  assert.equal(await workoutReport('Should I do squats 3x10?',day,noModel),null);
  assert.equal((await workoutReport('I don’t want to work out today.',day,noModel)).status,'skipped');
  assert.equal(await workoutReport('I did not do any squats or rows',day,async()=>({status:'none'})),null);
  assert.deepEqual(validExercises([{name:'Rows',reps:[-1,0]}]),[]);
  assert.equal(dayInLogRange('2026-02-30',day),false);
});
test('dashboard totals use reported reps, apply corrections once, and separate same-day sessions',()=>{
  const list=[{kind:'workout_done',day,session:'s1',exercises:[{name:'Squat',reps:[10,10,10]}]},
    {kind:'workout_details',day,session:'s1',exercises:[{name:'squat',reps:[10,8,8]}]},
    {kind:'workout_snap',day,session:'s1',id:1},{kind:'burn_file',day,session:'s1',id:2},
    {kind:'burn',day,session:'s1',kcal:210},{kind:'workout_details',day,session:'s2',exercises:[{name:'Row',reps:[6]}]}];
  const [first,second]=workoutSessions(list,day,e=>e.day);
  assert.equal(first.exercises.size,1);assert.equal(first.exercises.get('squat').reps.reduce((a,b)=>a+b),26);
  assert.equal(first.snaps.length,1);assert.equal(first.trackers.length,1);assert.equal(first.activeKcal,210);
  const more=workoutSessions([...list,{kind:'workout_details',day,session:'s1',exercises:[{name:'Squat',reps:[6],additional:true}]}],day,e=>e.day);
  assert.deepEqual(more[0].exercises.get('squat').reps,[10,8,8,6]);
  assert.equal(second.status,'In progress');assert.equal(second.activeKcal,null);
});
test('planned rest is recognized without treating workout instructions as rest days',()=>{
  for(const label of ['Rest','Rest day · light stretching','Active recovery: Walk','Recovery day','Day off'])assert.equal(isRestDay(label),true,label);
  for(const label of ['Rest 90 seconds between sets','Strength day','Bench press'])assert.equal(isRestDay(label),false,label);
});
test('machine calorie photos show on session cards without marking them complete',()=>{
  const [session]=workoutSessions([
    {kind:'burn_estimate',day,session:'s1',kcal:160,machineCalories:true},
    {kind:'burn_estimate',day,session:'s1',kcal:67,machineCalories:true},
    {kind:'burn_estimate',day,session:'s1',kcal:250,machineCalories:false}
  ],day,e=>e.day);
  assert.equal(session.activeKcal,227);
  assert.equal(session.status,'In progress');
});

test('Gemini gets the exact calorie and macro targets from the dashboard formula',()=>{
  const row={birth_date:'1996-02-01',completed_at:day,weight_kg:80,height_cm:180,workouts:'3–5',sex:'Male',coaching_goal:'Maintain',weekly_pace_lb:0};
  const profile={age:30,weightKg:80,heightCm:180,sex:'Male',workouts:'3–5',goal:'Maintain',losing:false};
  const kcal=nutritionEstimate(profile).intakeAt(0);
  assert.deepEqual(coachingNutrition(row),{dailyKcal:kcal,macroGrams:macroTargets(profile,kcal)});
  assert.equal(coachingNutrition({...row,birth_date:'2010-01-01'}),null);
});

import {captureCycle} from '../supabase/functions/coach-inbound/cycle.ts';
test('a workout photo or tracker reply goes to the same session and only a tracker schedules calorie extraction',async t=>{
  const db={
    from(){const q={select(){return q},eq(){return q},in(){return q},order(){return q},
      limit(){return {data:[{kind:'workout_done',workout_date:day,workout_session:day,created_at:new Date().toISOString()}]}},
      upsert(values){jobs.push(values);return {data:null}}};return q;},
    rpc(name,args){assert.equal(name,'record_workout_checkin');saved.push(args);return {data:day}},
    storage:{from:()=>({upload:async()=>({error:null})})}
  };
  let label='snap';const saved=[],jobs=[];
  const client={client_key:'member',creator_id:'trainer',coaching_processing_consent_at:'yes',photo_saved_at:'yes',
    photo_consent_at:'yes',photo_consent_version:'progress-photos-v2',birth_date:'1991-01-01',routine_zone:'UTC'};
  const previous=globalThis.Deno;globalThis.Deno={env:{get(){return undefined}}};
  t.after(()=>{if(previous===undefined)delete globalThis.Deno;else globalThis.Deno=previous});
  t.mock.method(globalThis,'fetch',async()=>Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({kind:label})}]}}]}));
  const photo=async()=>({inlineData:{data:btoa(label),mimeType:'image/png'}});
  await captureCycle(db,client,'','media','fixture1',photo);
  label='tracker';await captureCycle(db,client,'','media','fixture2',photo);
  label='other';assert.equal(await captureCycle(db,client,'','media','fixture3',photo),false);
  assert.deepEqual(saved.map(a=>[a.entry_kind,a.session_hint]),[['workout_snap',day],['burn_file',day]]);
  assert.deepEqual(jobs.map(j=>j.kind),['reply','read_burn']);
  assert.equal(jobs[1].input.session,day);
});
