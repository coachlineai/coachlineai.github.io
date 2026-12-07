import {restSession} from './client-greeting.ts';
const goalPurpose:Record<string,string>={
  'Lose weight':'as you work toward losing weight',
  'Gain weight':'as you work toward gaining weight',
  'Maintain':'while you work on maintaining your weight'
};

export function startingPhotoReminder(goal:string,missing:string[]){
  const views=['front','back','side'].filter(view=>missing.includes(view));
  if(!views.length)return '';
  const list=views.length===3?'front, back and side':views.join(' and ');
  return 'By the way, send your '+list+' starting '+(views.length===1?'photo':'photos')+
    ' so we can compare your progress '+(goalPurpose[goal]||'over time')+'. Caption each one with its view.';
}

const meals=['Breakfast','Lunch','Snack','Dinner'];
export function planReminder(question:string,check:any,rows:any[],mealPlan:string,weekday:string,photos:boolean,usedTracker=false){
  if(!check || check.mealPeriod==='overnight')return '';
  const day=rows.filter(r=>r.workout_date===check.date || !r.workout_date && r.localDay===check.date);
  const scheduled=check.scheduledWorkout;
  const workout=scheduled && !restSession(scheduled);
  const trainingQuestion=/\b(workout|train(?:ing)?|lift|sets?|reps?|squat|gym|cardio|strength|run|exercise|deadlift|bench)\b/i.test(question);
  const foodQuestion=/\b(meal|food|eat|protein|breakfast|lunch|dinner|snack|carbs?|calories)\b/i.test(question);
  function workoutPrompt(){
    if(!workout)return '';
    const missing=[];
    if(photos&&!day.some(r=>r.kind==='workout_snap'))missing.push('a workout photo');
    if(!day.some(r=>r.exercise_sets?.length) && !/walk|cardio|jog|run|swim|cycl|yoga|stretch/i.test(scheduled))missing.push('your actual sets and reps');
    if(!missing.length && check.workoutLogged)return '';
    const lead=check.workoutLogged?'By the way, your session is logged.':'By the way, when you finish today’s workout,';
    const prompt=missing.length?' send '+missing.join(' and ')+'.':check.workoutLogged?'':' let me know how it went.';
    const tracker=photos && !/\b(?:no tracker|don.t (?:have|use) (?:a |an )?(?:watch|tracker))\b/i.test(question) && !day.some(r=>r.kind==='burn'||r.kind==='burn_file')?(usedTracker?' You can share your tracker summary again if you like.':' If you use a tracker like an Apple Watch, you can also send its workout summary.') : '';
    return lead+prompt+tracker;
  }
  const line=mealPlan.split('\n').find(line=>line.startsWith(weekday+':'))||'';
  const available=meals.filter(slot=>line.includes(slot+':'));
  const due=meals.slice(0,meals.indexOf(check.mealPeriod)+1).reverse();
  const slot=due.find(s=>(s!=='Breakfast' || check.mealPeriod==='Breakfast') && available.includes(s) && !check.loggedMeals.includes(s));
  const mealPrompt=slot?'By the way, did you have '+slot.toLowerCase()+' yet?'+(photos?' If so, send a photo of your '+slot.toLowerCase()+' so I can estimate the calories and macros.':' You can log it on your dashboard.'):'';
  return trainingQuestion&&!foodQuestion ? workoutPrompt()||mealPrompt : mealPrompt||workoutPrompt();
}

export function mealPhotoSlot(text:string){
  const match=text.match(/(?:send a photo of your |LOG MEAL\s+)(breakfast|lunch|snack|dinner|first meal)\b/i);
  return match?.[1]?.toLowerCase()||null;
}
