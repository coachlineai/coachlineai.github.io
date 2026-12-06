import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
import {planReminder} from '../supabase/functions/_shared/follow-through.ts';
const source=readFileSync(new URL('../supabase/functions/coach-inbound/cycle.ts',import.meta.url),'utf8').replace(/^import .*;$/gm,'').replaceAll('export ','');
async function turn(step,message,model,prior={}){
 const calls=[],ctx=vm.createContext({URL,console});
 vm.runInContext(stripTypeScriptTypes(source),ctx);
 ctx.generate=async()=>model;
 const db={rpc(name,data){calls.push({name,...data});return {data:true}}};
 await ctx.dailyConversation(db,{client_key:'test',daily_step:step,daily_preferences:prior,food_allergies:['Peanuts']},message,'test-handle');
 return calls[0];
}
test('photo skip opens allergy confirmation and does not start either plan',async()=>{
 const value=await turn('photo','skip');
 assert.equal(value.next_step,'allergies');assert.equal(value.payload.allergyPrompt,true);assert.equal(value.payload.planPart,undefined);
});
test('confirmed allergies and meal pattern survive into meal planning',async()=>{
 const v=await turn('allergies','Peanuts, keto. I eat lunch and dinner.',{intent:'confirmed',restrictions:'peanuts',diet:'keto',slots:['Lunch','Dinner']});
 assert.equal(v.next_step,'meal_pending');assert.equal(v.preferences.restrictions,'peanuts');assert.deepEqual([...v.preferences.slots],['Lunch','Dinner']);
});
test('meal approval opens training setup and unrelated messages leave the step alone',async()=>{
 assert.equal((await turn('meal_review','looks good',{intent:'accepted'})).next_step,'training_setup');
 assert.equal(await turn('meal_review','What is a rep?',{intent:'unrelated'}),undefined);
});
test('only gym plans include an external directions link and volunteered origin',async()=>{
 const common={intent:'confirmed',trainingTime:'6 PM',localTrainingHour:'18:00'};
 const home=await turn('training_setup','at home with bands',{...common,place:'home',equipment:'bands'});
 assert.equal(home.payload.directions,'');
 const gym=await turn('training_setup','Union Station to the Y',{...common,place:'gym',gym:'The Y, Baltimore',origin:'Union Station'});
 const route=new URL(gym.payload.directions);assert.equal(route.searchParams.get('origin'),'Union Station');assert.equal(route.searchParams.get('destination'),'The Y, Baltimore');
 assert.equal(gym.preferences.origin,undefined);
});
test('breakfast proof reminders stop at noon even when lunch is already logged',()=>{
 const reply=planReminder('how are you',{date:'2026-12-07',mealPeriod:'Lunch',loggedMeals:['Lunch']},[],'Monday: Breakfast: eggs | Lunch: rice','Monday',true);
 assert.equal(reply,'');
});
