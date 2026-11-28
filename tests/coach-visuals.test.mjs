import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mealVisualReply,offeredMealVisual} from '../supabase/functions/coach-inbound/visuals.ts';

test('a meal offer sends text first, then attaches the example to a yes reply',()=>{
  const offer=mealVisualReply('Try grilled chicken over greens.\nVISUAL: offer salad','What’s for lunch?');
  assert.equal(offer.photo,'');
  assert.equal(offeredMealVisual(offer.text),'salad');
  assert.match(mealVisualReply('Sure!', 'yes please', offer.text).photo,/demo-salad\.webp$/);
  assert.equal(mealVisualReply('Sure!\nVISUAL: show salad','no thanks',offer.text).photo,'');
  assert.equal(mealVisualReply('Great!\nVISUAL: show salad','yes','Does the plan fit?').photo,'');
});

test('a recipe video offer, exercise question, and unknown demo use the matching resources',()=>{
  const offer=mealVisualReply('Try cocoa oats.\nVISUAL: offer cocoa overnight oats','Breakfast idea?');
  assert.match(mealVisualReply('Okay','sure',offer.text).text,/shorts\/dDqtAlywpKU/);
  assert.match(mealVisualReply('Hold the weight at your chest.\nVISUAL: demo goblet squat','How do I do that?').text,/shorts\/B2TnP8s5Dkc/);
  assert.equal(mealVisualReply('Use your usual steps.\nVISUAL: demo unknown','Show me how').text,'Use your usual steps.');
});
