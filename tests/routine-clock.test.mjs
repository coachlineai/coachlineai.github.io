import {test} from 'node:test';
import assert from 'node:assert/strict';
import {routineClock as chat} from '../supabase/functions/coach-inbound/cycle.ts';
import {routineClock as worker} from '../supabase/functions/coaching-worker/cycle.ts';
test('chat and reminders use the client’s date and meal period across midnight and DST',()=>{
 for(const clock of [chat,worker]){
  const utc=new Date('2026-07-03T01:00:00Z');
  assert.deepEqual(clock('America/New_York',utc),{day:'2026-07-02',weekday:'Thursday',time:'21:00',meal:'Dinner'});
  assert.equal(clock('Asia/Tokyo',utc).meal,'Breakfast');
  assert.equal(clock(null,utc),null);
 }
});
import {dailyAccountability} from '../supabase/functions/coach-inbound/cycle.ts';
test('daily check-in credits logged meals and respects the latest workout swap across local midnight',()=>{
 const zone='America/New_York',clock=chat(zone,new Date('2026-07-03T01:00:00Z'));
 const rows=[
  {kind:'meal_log',meal_nutrients:{slot:'Dinner'},created_at:'2026-07-03T00:30:00Z'},
  {kind:'meal_done',body:'Lunch',workout_date:'2026-07-02'},
  {kind:'burn',workout_date:'2026-07-01'},
  {kind:'workout_schedule',body:'Rest day',workout_date:'2026-07-02'}
 ];
 assert.deepEqual(dailyAccountability(clock,zone,rows,'Thursday: Run'),{date:'2026-07-02',mealPeriod:'Dinner',loggedMeals:['Lunch','Dinner'],scheduledWorkout:'Rest day',workoutLogged:false});
 assert.equal(dailyAccountability(null,null,rows,''),null);
});

import {planReminder,mealPhotoSlot} from '../supabase/functions/_shared/follow-through.ts';
import {conciseSpeech} from '../supabase/functions/_shared/reply-speech.ts';
test('contextual reminders respect logged meals, rest days, photo preferences and local hours',()=>{
 const check={date:'2026-12-07',mealPeriod:'Breakfast',loggedMeals:[],scheduledWorkout:'Rest day',workoutLogged:false};
 const meal='Monday: Breakfast: oats | Lunch: lentils | Snack: berries | Dinner: rice';
 assert.match(planReminder('How many reps?',check,[],meal,'Monday',true),/breakfast/);
 assert.doesNotMatch(planReminder('Breakfast ideas?',check,[],meal,'Monday',false),/photo/);
 assert.equal(planReminder('',{...check,loggedMeals:['Breakfast']},[],meal,'Monday',true),'');
 assert.equal(planReminder('Gym?',{...check,mealPeriod:'overnight'},[],meal,'Monday',true),'');
 assert.equal(mealPhotoSlot('Send a photo of your first meal so I can estimate its calories.'),'first meal');
 const workout={...check,scheduledWorkout:'Squats',workoutLogged:true,loggedMeals:['Breakfast']};
 const seen=['workout_snap','workout_details','burn'].map(kind=>({kind,workout_date:check.date,exercise_sets:kind==='workout_details'?[{name:'Squat',reps:[8,8]}]:[]}));
 assert.equal(planReminder('Squats?',workout,seen,meal,'Monday',true),'');
});
test('shortening an answer preserves the exact requested photo step in the recorded script',async()=>{
 const reminder='By the way, send your side starting photo so we can compare your progress while you work on maintaining your weight.';
 const long='This is a longer answer about training. '.repeat(12)+reminder;
 assert.equal(await conciseSpeech(long,async()=>({script:'Take today as a rest day.'})),'Take today as a rest day. '+reminder);
});
