/** Only persisted contact and explicit saved activity are proof. Never infer a finished session from chatter. */
export const reminderCooldownMs=60*60*1000;
export const mealSlots=['Breakfast','Lunch','Snack','Dinner'] as const;
export function reportedMealSlots(rows:any[]){
  const slots=new Set<string>();
  for(const e of rows){
    const raw=e.kind==='meal_done'?e.body:e.kind==='meal_log'?e.meal_nutrients?.slot:
      e.kind==='client_status'?String(e.body||'').match(/^Reported (Breakfast|Lunch|Snack|Dinner)$/i)?.[1]:null;
    const slot=mealSlots.find(s=>s.toLowerCase()===String(raw||'').trim().toLowerCase());
    if(slot)slots.add(slot.toLowerCase());
  }
  return slots;
}
export function nextAfterQuietContact(stamps:unknown[],now:number){
  const latest=stamps.map(x=>typeof x==='string'?Date.parse(x):NaN)
    .filter(x=>Number.isFinite(x)&&x<=now).reduce((m,x)=>Math.max(m,x),-Infinity);
  return latest+reminderCooldownMs>now?latest+reminderCooldownMs:null;
}
export function workoutMissingDetails({session,rows,turns,photos,pending}:{
  session:string,rows:any[],turns:any[],photos:boolean,pending:string[]
}){
  const conversation=turns.map(t=>String(t.question||'').replace(/[‘’]/g,"'").toLowerCase()).join('\n');
  // A request to omit an optional metric wins over asking again.
  const noTracker=/\b(?:no (?:watch|tracker)|(?:don.t|do not) (?:have|use|wear) (?:an? |my )?(?:apple watch|watch|(?:fitness )?tracker)|(?:don.t|do not) ask (?:me )?(?:about|for) (?:my )?(?:watch|tracker|active calories))\b/i.test(conversation);
  const noPhoto=/\b(?:no (?:workout )?photos|(?:don.t|do not) (?:ask (?:me )?for|want to (?:take|send)|send) (?:a |any )?(?:workout )?(?:photos?|pictures?))\b/i.test(conversation);
  const noReps=/\b(?:didn.t track (?:my )?(?:sets|reps)|(?:don.t|do not) (?:track|count) (?:my )?(?:sets|reps))\b/i.test(conversation);
  const hasPhoto=rows.some(e=>e.kind==='workout_snap');
  const hasActive=rows.some(e=>e.kind==='burn'||e.kind==='burn_file');
  const hasSets=rows.some(e=>Array.isArray(e.exercise_sets)&&e.exercise_sets.length);
  const clearlyStrength=/\b(?:sets?|reps?|weights?|resistance|dumbbells?|barbells?|squats?|lunges?|push.?ups?|pull.?ups?|bench press|leg press|deadlifts?|curls?|kettlebells?)\b|\b\d+\s*[x×]\s*\d+\b/i.test(session);
  const items=[...(!noReps && !hasSets && clearlyStrength?['your sets and reps']:[]),
    ...(!noReps && pending.length?['any sets and reps for the remaining exercises']:[]),
    ...(photos&&!noPhoto&&!hasPhoto?['a workout photo']:[]),
    ...(!noTracker&&!hasActive?['an active-calorie summary from your tracker']:[])];
  return items.length?' If you have '+new Intl.ListFormat('en',{style:'long',type:'disjunction'}).format(items)+', send it over so I can add it.':'';
}
