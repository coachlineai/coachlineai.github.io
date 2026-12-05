import assert from 'node:assert/strict';
import {test} from 'node:test';
import {restorePublishedStyle} from '../coach-style.js';
import {trainerInstructions as inbound} from '../supabase/functions/coach-inbound/trainer.ts';
import {trainerInstructions as preview} from '../supabase/functions/_shared/trainer.ts';
import {trainerInstructions as worker} from '../supabase/functions/coaching-worker/trainer.ts';

test('published Hip appears on a fresh dashboard and preserves pending local edits', () => {
  const defaults={tone:['Motivating'],greetingExample:'',styleNotes:''};
  const live={tone:['Hip'],greetingExample:'Hey, whassup!',styleNotes:'Celebrate the win.'};
  const fresh={...defaults};
  restorePublishedStyle(fresh,live,null,defaults);
  assert.deepEqual(fresh,live);
  const draft={...defaults,tone:['Motivating','Funny'],styleNotes:'My new notes'};
  const current={...draft};
  restorePublishedStyle(current,live,draft,defaults);
  assert.deepEqual(current,{...live,tone:['Funny','Hip'],styleNotes:'My new notes'});
  const disabled={...live,tone:[]};
  restorePublishedStyle(disabled,live,{...disabled},live);
  assert.deepEqual(disabled.tone,[]);
});

test('preview and live coach use Hip only when selected and adapt address to the client', () => {
  for (const instructions of [inbound,preview,worker]) {
    assert.doesNotMatch(instructions({tone:['Funny']}),/Whassup bro|Hip tone/);
    assert.match(instructions({tone:['Hip']},'Male'),/That’s cool, man!/);
    for(const sex of ['Female','Prefer not to say',undefined]) {
      const prompt=instructions({tone:['Hip']},sex);
      assert.match(prompt,/Hey, whassup!/);
      assert.doesNotMatch(prompt,/Whassup bro|That’s cool, man/);
      assert.match(prompt,/Respect how the client asks to be addressed/);
    }
  }
});

import {addReminderOpener,repeatedRequest,repeatOpenerInstruction} from '../supabase/functions/_shared/personality.ts';
import {mealPhotoSlot} from '../supabase/functions/_shared/follow-through.ts';
import {conciseSpeech} from '../supabase/functions/_shared/reply-speech.ts';
test('a Hip reminder preserves the requested meal and accepts neutral address by default',async()=>{
 const meal='By the way, did you have lunch yet? If so, send a photo of your lunch so I can estimate the calories and macros.';
 assert.ok(repeatedRequest(meal,[{answer:meal,received_at:'2026-12-04T15:00:00Z'}],'2026-12-04','America/New_York'));
 assert.equal(repeatedRequest(meal,[{answer:meal,received_at:'2026-12-03T15:00:00Z'}],'2026-12-04','America/New_York'),false);
 assert.equal(repeatedRequest(meal,[{answer:'Send a photo of your dinner'}]),false);
 assert.equal(repeatOpenerInstruction({tone:['Serious']},'Male'),'');
 for(const sex of ['Female',undefined]){
   const next=addReminderOpener(meal,'Whassup broooo!',sex);
   assert.doesNotMatch(next,/bro/i);assert.equal(mealPhotoSlot(next),'lunch');
 }
 const repeated=addReminderOpener(meal,'Checking in!',undefined,['Checking in!']);
 assert.equal(repeated.startsWith('Checking in!'),false);
 const long='Here is a longer answer about technique. '.repeat(16)+'And whassup! Did you have lunch yet? If so, send a photo of your lunch.';
 assert.equal(await conciseSpeech(long,async()=>({script:'Focus on form.'})),'Focus on form. And whassup! Did you have lunch yet? If so, send a photo of your lunch.');
});

test('a client can opt out of bro and strong language',async()=>{
 const {reminderPreferences}=await import('../supabase/functions/_shared/personality.ts');
 assert.deepEqual(reminderPreferences('Male',[{question:'Please don’t call me bro. No swearing.'}]),{address:undefined,clean:true});
 assert.deepEqual(reminderPreferences('Male',[{question:'Bro, how many reps today?'}]),{address:'Male',clean:false});
});
