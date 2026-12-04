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
