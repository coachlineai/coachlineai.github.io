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
