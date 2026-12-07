import {read,routineClock} from './cycle.ts';

export function asksWorkoutPlanStatus(value:string){
  const text=value.toLowerCase().replace(/[’‘]/g,"'").replace(/\s+/g,' ').trim()
    .replace(/^(?:(?:hey|hi|yo|coach|quick question)[,!. ]+)+/,'');
  const plan=/(?:\b(?:workout|training) plan\b|\bplan for (?:my |today's )?(?:workout|training)\b)/;
  // Leave changes, new plan requests, and mixed-in safety concerns on their existing routes.
  if(!plan.test(text) || /\b(?:add|change|swap|replace|revise|make|build|skip|cancel|stop|adjust|resend|hurt|pain|injur\w*|sick|dizzy|emergency)\b/.test(text))return false;
  return /^(?:when (?:will|can|should|do|is|are)|where(?:'s| is)|what happened to|what(?:'s| is) (?:the|my) status|(?:any )?(?:update|status) (?:on|of|for)|(?:did|has|have) (?:you|it|the coach)|is (?:my |the |today's )?(?:workout|training) plan\b|(?:i )?(?:didn't|haven't|have not|did not|never|still (?:haven't|have not|didn't|did not|don't|no))\b|still (?:waiting|no)\b)/.test(text)
    || /^(?:i (?:already )?(?:got|received)|you (?:already )?sent)\b.*\b(?:meal|nutrition) plan\b.*\b(?:but|where|when|still|no)\b/.test(text);
}

export function requestsWorkoutNow(value:string){
  const text=value.toLowerCase().replace(/[’‘]/g,"'").replace(/\s+/g,' ').trim();
  return /^(?:(?:hey(?: coach)?[, ]+|please\s+|can you\s+|could you\s+))*(?:(?:send|text|give|show)(?: me)?|i (?:want|need)) (?:today's |my |the )?(?:workout|training)(?: plan)?(?: for today)?(?: right now| now| please)?[.!?]*$/.test(text);
}
export function canStartWorkoutNow(facts:string){
  return !/already sent|can't confirm whether|can’t confirm whether|queued|waiting to be sent|local time zone/i.test(facts);
}
// Gemini chooses phrasing, while the allowed versions all preserve the server-verified facts.
export async function styleWorkoutStatus(status:string,style:string,generate:(parts:any[],instruction:string,schema:any,timeout:number)=>Promise<any>){
  const openers=['I got you.', 'Quick update.', 'Here’s where we’re at.', 'Let me catch you up.', 'Real quick.'];
  const fallback=status.includes('already sent')?'I got you.':'Quick update.';
  const casual=status
    .replace('Today’s workout plan is queued, but it isn’t ready yet.','I’ve got today’s workout in the queue. It’s not ready yet.')
    .replace('Today’s workout plan is ready and waiting to be sent.','Your workout’s ready. It just hasn’t gone out yet.')
    .replace('I hit a snag making today’s workout plan, so it hasn’t been sent.','I ran into a snag building today’s workout, so it hasn’t gone out yet.')
    .replace('I already sent today’s workout plan as a separate text.','Your workout already went out in its own text.')
    .replace('I don’t have a confirmed send time yet.','No confirmed send time yet.');
  const versions=[...new Set([status,casual])];
  let opener=fallback,update=status;
  try{
    const result=await generate([{text:JSON.stringify({openers,versions})}],style+' Choose a short, casual lead-in and one of the supplied versions of this verified workout update. Sound like a coach texting a client, not a notification. Return the exact choices. Don’t add facts, promises, questions, or instructions.',
      {type:'OBJECT',properties:{opener:{type:'STRING',enum:openers},update:{type:'STRING',enum:versions}},required:['opener','update']},1900);
    if(openers.includes(result?.opener) && versions.includes(result?.update)){
      opener=result.opener;update=result.update;
    }
  }catch{/* Use the same quick local response when Gemini is unavailable. */}
  return opener+' '+update;
}

type Job={state:string,cursor_index:number,next_at?:string,messages?:any[],input?:{dailyPlanErrors?:{workout?:string}}};
const isWorkout=(part:any)=>part && !part.saveOnly && (part.dailyPlanPart==='workout' || part.kind==='workout' ||
  part.kind==='coach' && part.textOnly===true && /^workout plan\s*\n/i.test(String(part.body||'')));
export function workoutPlanStatusReply(jobs:Job[],savedWorkout:string,scheduledAttempt:(job:Job)=>string|null=()=>null){
  const cursor=(job:Job)=>Math.max(0,Number(job.cursor_index)||0);
  const messages=(job:Job)=>Array.isArray(job.messages)?job.messages:[];
  if(jobs.some(job=>messages(job).slice(0,cursor(job)).some(isWorkout))){
    return 'I already sent today’s workout plan as a separate text.';
  }
  if(jobs.some(job=>['sending','review'].includes(job.state) && isWorkout(messages(job)[cursor(job)]))){
    return 'I can’t confirm whether today’s workout text reached you yet. I won’t send a duplicate while I’m checking.';
  }
  const pending=jobs.find(job=>['queued','working','sending'].includes(job.state) &&
    (messages(job).slice(cursor(job)).some(isWorkout) || !messages(job).length && !job.input?.dailyPlanErrors?.workout));
  if(pending){
    const attempt=scheduledAttempt(pending);
    const lead=savedWorkout || messages(pending).slice(cursor(pending)).some(isWorkout)
      ? 'Today’s workout plan is ready and waiting to be sent.'
      : 'Today’s workout plan is queued, but it isn’t ready yet.';
    return lead+(attempt?' The next attempt is set for '+attempt+' your time. I can’t promise exactly when it’ll land.':' No exact time yet.');
  }
  if(savedWorkout)
    return 'Today’s workout is on your dashboard. I can’t confirm that it was sent by text.';
  if(jobs.some(job=>job.input?.dailyPlanErrors?.workout)){
    return 'I ran into a snag building today’s workout. It hasn’t gone out yet.';
  }
  return 'Today’s workout isn’t ready yet.';
}
export async function lookupWorkoutPlanStatus(db:any,id:string,zone:string|null,now=new Date()){
  const clock=routineClock(zone,now);
  if(!clock)return 'I can’t confirm the status of today’s workout plan because I don’t have your local time zone.';
  const [jobs,schedule,weekly]=await Promise.all([
    read(db.from('coaching_jobs').select('state,cursor_index,next_at,messages,input').eq('client_id',id)
      .eq('input->>day',clock.day)
      .or('job_key.like.greeting:%:morning,job_key.like.requested-plans:%,job_key.like.daily-plans:%')
      .order('id',{ascending:false})),
    read(db.from('client_activity').select('body').eq('client_id',id).eq('workout_date',clock.day)
      .eq('kind','workout_schedule').order('id',{ascending:false}).limit(1)),
    read(db.from('client_activity').select('body').eq('client_id',id).eq('kind','workout')
      .order('id',{ascending:false}).limit(1)),
  ]);
  const template=String(weekly?.[0]?.body||'').split('\n').map(line=>line.trim())
    .find(line=>line.startsWith(clock.weekday+':'))?.slice(clock.weekday.length+1).trim()||'';
  return workoutPlanStatusReply(jobs||[],String(schedule?.[0]?.body||'').trim()||template,job=>{
    if(job.state!=='queued' || !job.next_at)return null;
    const next=new Date(job.next_at);
    if(!Number.isFinite(next.getTime()) || next.getTime()<=now.getTime()+60_000 || routineClock(zone,next)?.day!==clock.day)return null;
    return new Intl.DateTimeFormat('en-US',{timeZone:zone!,hour:'numeric',minute:'2-digit'}).format(next);
  });
}
