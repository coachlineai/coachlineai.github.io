import test from 'node:test';
import assert from 'node:assert/strict';
import {trend} from '../progress/journey.js';
test('measured gains and losses use the latest dated point to recalculate the estimate',()=>{
  const input={goal:'Lose weight',profile:{weightKg:100,targetKg:95,pace:1},startDay:'2026-10-01',weights:[{day:'2026-10-08',kg:99},{day:'2026-10-15',kg:99.6}]};
  const v=trend(input);assert.equal(v.recorded.length,3);assert.equal(v.last.kg,99.6);assert.equal(v.projection.day,'2026-12-25');
  assert.equal(trend({...input,goal:'Maintain'}).projection,null);
  assert.equal(trend({...input,weights:[{day:'2026-10-15',kg:94}]}).projection,null);
  assert.equal(trend({...input,goal:'Gain weight',profile:{...input.profile,targetKg:102}}).projection.kg,102);
});
test('a same-day weigh-in updates the plotted point and retains the original starting weight',()=>{
  const v=trend({startDay:'2026-10-01',profile:{weightKg:80},weights:[{day:'2026-10-01',kg:79.8}]});
  assert.equal(v.recorded.length,1);assert.equal(v.last.kg,79.8);assert.equal(v.startPoint.kg,80);
});
