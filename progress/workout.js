export const isRestDay = text => /^(?:rest(?:\s+day\b|\s*(?:$|[·—:–-]))|active\s+(?:rest|recovery)\b|recovery\s+day\b|day\s+off\b)/i.test((text||'').trim());

// A correction is a replacement for that exercise's set list within a session.
export function workoutSessions(events, day, eventDay) {
  const sessions=new Map();
  const kinds=['workout_done','workout_details','workout_snap','burn_file','burn','workout_schedule'];
  for(const event of events){
    const machine=event.kind==='burn_estimate' && event.machineCalories===true;
    if(eventDay(event)!==day || (!kinds.includes(event.kind) && !machine))continue;
    if(event.kind==='workout_schedule' && !/^rest day · client skipped/i.test(event.body))continue;
    const key=event.session||day;
    if(!sessions.has(key))sessions.set(key,{status:'In progress',exercises:new Map(),snaps:[],trackers:[],activeKcal:null});
    const session=sessions.get(key);
    if(event.kind==='workout_schedule')session.status='Skipped';
    if(event.kind==='workout_done'||event.kind==='burn')session.status='Completed';
    if(event.kind==='workout_snap')session.snaps.push(event);
    if(event.kind==='burn_file')session.trackers.push(event);
    if((event.kind==='burn'||machine) && Number.isFinite(event.kcal))session.activeKcal=(session.activeKcal||0)+event.kcal;
    for(const ex of event.exercises||[]){
      const name=ex.name.trim().toLowerCase(),prior=session.exercises.get(name);
      session.exercises.set(name,ex.additional && prior?{...ex,reps:[...prior.reps,...ex.reps]}:ex);
    }
  }
  return [...sessions.values()];
}
