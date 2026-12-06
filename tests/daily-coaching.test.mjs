import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
import {gymConversation} from '../supabase/functions/coach-inbound/gym-locations.ts';
import {planReminder} from '../supabase/functions/_shared/follow-through.ts';
const source=readFileSync(new URL('../supabase/functions/coach-inbound/cycle.ts',import.meta.url),'utf8').replace(/^import .*;$/gm,'').replaceAll('export ','');
async function turn(step,message,model,prior={}){
 const calls=[],ctx=vm.createContext({URL,console,gymConversation});
 vm.runInContext(stripTypeScriptTypes(source),ctx);
 ctx.generate=async()=>model;ctx.currentPlans=async()=>({meal:'Monday: Lunch: beans',workout:'Monday: Rows'});
 const db={rpc(name,data){calls.push({name,...data});return {data:true}}};
 const result=await ctx.dailyConversation(db,{client_key:'test',daily_step:step,photo_saved_at:step==='photo'?null:'saved',daily_preferences:prior,food_allergies:['Peanuts']},message,'test-handle');
 return calls[0] && {...calls[0],reaction:result?.reaction};
}
test('photo skip keeps the gate open for questions until all views are saved',async()=>{
 const value=await turn('photo','skip');
 assert.equal(value.next_step,'photo');assert.match(value.payload.message,/keep chatting/);assert.equal(value.payload.allergyPrompt,undefined);assert.equal(value.payload.planPart,undefined);
});
test('confirmed allergies and meal pattern survive into meal planning',async()=>{
 const v=await turn('allergies','Peanuts, keto. I eat lunch and dinner.',{intent:'confirmed',restrictions:'peanuts',diet:'keto',slots:['Lunch','Dinner']});
 assert.equal(v.next_step,'meal_pending');assert.equal(v.preferences.restrictions,'peanuts');assert.deepEqual([...v.preferences.slots],['Lunch','Dinner']);
});
test('meal approval opens training setup and unrelated messages leave the step alone',async()=>{
 assert.equal((await turn('meal_review','looks good',{intent:'accepted'})).next_step,'training_setup');
 assert.equal(await turn('meal_review','What is a rep?',{intent:'unrelated'}),undefined);
});
test('training plans never send unconfirmed directions',async()=>{
 const common={intent:'confirmed',trainingTime:'6 PM',localTrainingHour:'18:00'};
 const home=await turn('training_setup','at home with bands',{...common,place:'home',equipment:'bands'});
 assert.equal(home.payload.directions,undefined);
 const gym=await turn('training_setup','Union Station to the Y',{...common,place:'gym',gym:'The Y, Baltimore',origin:'Union Station'});
 assert.equal(gym.payload.directions,undefined);assert.equal(gym.next_step,'workout_pending');
 assert.equal(gym.preferences.origin,undefined);
});
test('breakfast proof reminders stop at noon even when lunch is already logged',()=>{
 const reply=planReminder('how are you',{date:'2026-12-07',mealPeriod:'Lunch',loggedMeals:['Lunch']},[],'Monday: Breakfast: eggs | Lunch: rice','Monday',true);
 assert.equal(reply,'');
});

for(const part of ['meal','workout']){
 test(part+' review keeps feedback open until the revised list is accepted',async()=>{
   const refusal=await turn(part+'_review','nah, that won’t work',{intent:'declined',answer:'What would you like to swap?'});
   assert.equal(refusal.reaction,'😢');
   assert.equal(refusal.next_step,part+'_changes');
   const revision=await turn(refusal.next_step,'switch the first one',{intent:'revision'},refusal.preferences);
   assert.equal(revision.next_step,part+'_pending');assert.equal(revision.payload.planPart,part);
   assert.match(revision.payload.note,/swap.*\nswitch/s);
   const mixed=await turn(part+'_review','Looks good except Monday',{intent:'revision'});
   assert.equal(mixed.reaction,'😢');assert.equal(mixed.next_step,part+'_pending');
   const approved=await turn(part+'_review','I’m down for that',{intent:'accepted'});
   assert.equal(approved.reaction,'👍');assert.equal(approved.next_step,part==='meal'?'training_setup':'active');
   const question=await turn(part+'_review','Why Monday?',{intent:'clarify',answer:'Monday fits your schedule.'});
   assert.equal(question.next_step,part+'_review');assert.equal(question.reaction,undefined);
 });
}
