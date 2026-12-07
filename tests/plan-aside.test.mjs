import assert from 'node:assert/strict';
import {test} from 'node:test';
import {pendingPlanAside} from '../supabase/functions/_shared/plan-aside.ts';

const clock={day:'2026-12-07',weekday:'Monday',meal:'Lunch'};
const client={client_key:'fixture',routine_zone:'UTC',routine_reminders:true,coaching_processing_consent_at:'yes',photo_saved_at:'yes',photo_consent_at:'yes',photo_consent_version:'progress-photos-v2'};
const plans={meal:'Monday: Lunch: rice',workout:'Monday: Rest day'};
const hip={tone:['Hip']};
const gemini=async()=>({opener:'Oh, one more thing'});
function fixture(rows){
  const query={select:()=>query,eq:()=>query,in:()=>query,or:()=>query,order:async()=>({data:rows})};
  return {from:()=>query,rpc:async()=>({data:['side']})};
}

test('a pending photo reminder uses the Hip segue and names only the missing view',async()=>{
  const line=await pendingPlanAside(fixture([]),{...client,photo_saved_at:null},hip,clock,plans,gemini);
  assert.match(line,/Oh, one more thing.*side before photo/);
  assert.doesNotMatch(line,/front|back/);
});

test('a post-plan reminder skips a logged meal and rest day, with a fallback when Gemini is unavailable',async()=>{
  const logged=[{kind:'meal_done',body:'Lunch',workout_date:clock.day}];
  assert.equal(await pendingPlanAside(fixture(logged),client,hip,clock,plans,gemini),'');
  const line=await pendingPlanAside(fixture([]),client,hip,clock,plans,async()=>{throw Error('unavailable')});
  assert.match(line,/By the way, did you have lunch yet/);
  assert.equal(await pendingPlanAside(fixture([]),{...client,routine_reminders:false},hip,clock,plans,gemini),'');
});
