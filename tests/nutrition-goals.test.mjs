import test from 'node:test';
import assert from 'node:assert/strict';
import {macroTargets,nutritionEstimate} from '../progress/nutrition.js';

const profile={age:30,weightKg:80,heightCm:180,sex:'Male',workouts:'3–5',goal:'Maintain'};
test('goal changes the gram targets even at the same calorie budget',()=>{
  const grams=goal=>macroTargets({...profile,goal},[2200])[0];
  assert.deepEqual(['Maintain','Lose weight','Gain weight'].map(goal=>grams(goal).protein),[112,120,128]);
  assert.ok(grams('Maintain').carbs>grams('Lose weight').carbs);
  assert.ok(macroTargets({...profile,workouts:'6+'},[2200])[0].fat<grams('Maintain').fat);
  assert.ok(macroTargets({...profile,weightKg:85},[2200])[0].protein>grams('Maintain').protein);
});
test('targets match each displayed calorie estimate to within gram rounding',()=>{
  const range=nutritionEstimate({...profile,sex:'Unspecified'}).intakeAt(0);
  for(const weightKg of [45,80,180]){
    const macros=macroTargets({...profile,weightKg},range);
    assert.equal(macros.length,2);
    macros.forEach(({protein,carbs,fat},i)=>{
      assert.ok(Math.abs(protein*4+carbs*4+fat*9-range[i])<=8.5);
      assert.ok(carbs*4+2>=range[i]*.45 && carbs*4-2<=range[i]*.65+.0001);
    });
  }
});
test('incomplete profiles, teens and suppressed calorie targets have no numeric macro goal',()=>{
  for(const change of [{age:17},{weightKg:null},{goal:null},{workouts:'unknown'}])assert.deepEqual(macroTargets({...profile,...change},[2000]),[]);
  assert.deepEqual(macroTargets(profile,[]),[]);
});
