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
