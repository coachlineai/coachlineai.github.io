import {planReminder,startingPhotoReminder} from './follow-through.ts';
import {addReminderOpener,hipGreeting} from './personality.ts';

export async function pendingPlanAside(db:any,c:any,style:any,clock:any,plans:{meal?:string,workout?:string},generate:any){
  if(!c.routine_reminders || !c.coaching_processing_consent_at || !clock)return '';
  let reminder='';
  if(!c.photo_saved_at){
    if(!c.photo_consent_at || c.photo_consent_version!=='progress-photos-v2')return '';
    const {data,error}=await db.rpc('required_starting_views',{client:c.client_key});
    if(!error && Array.isArray(data))reminder=startingPhotoReminder(c.coaching_goal,data);
  }else if(clock.meal!=='overnight'){
    const since=new Date(Date.now()-48*3600000).toISOString();
    const {data,error}=await db.from('client_activity').select('kind,body,meal_nutrients,exercise_sets,workout_date,created_at')
      .eq('client_id',c.client_key).in('kind',['meal_log','meal_done','workout_schedule','workout_done','burn','burn_file','workout_snap','workout_details'])
      .or('workout_date.eq.'+clock.day+',and(workout_date.is.null,created_at.gte.'+since+')').order('id',{ascending:false});
    if(error || !Array.isArray(data))return '';
    const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:c.routine_zone||'UTC',year:'numeric',month:'2-digit',day:'2-digit'});
    const rows=data.map(row=>({...row,localDay:row.workout_date||formatter.format(new Date(row.created_at))})).filter(row=>row.localDay===clock.day);
    const loggedMeals=rows.map(r=>r.kind==='meal_done'?r.body:r.kind==='meal_log'?r.meal_nutrients?.slot:null);
    const scheduled=rows.find(r=>r.kind==='workout_schedule')?.body || (plans.workout||'').split('\n').find(line=>line.startsWith(clock.weekday+':'))?.slice(clock.weekday.length+1).trim();
    const check={date:clock.day,mealPeriod:clock.meal,loggedMeals,scheduledWorkout:scheduled,workoutLogged:rows.some(r=>['workout_done','burn'].includes(r.kind))};
    reminder=planReminder('',check,rows,plans.meal||'',clock.weekday,!!c.photo_consent_at && c.photo_consent_version==='progress-photos-v2');
  }
  if(!reminder || !hipGreeting(style))return reminder;
  try{
    const result=await generate([{text:'Introduce a short accountability reminder after a plan.'}],
      'Write only a natural English segue of two to seven words. Sound like an upbeat, relaxed gym partner. Think “Oh, one more thing” or “By the way, real quick”. No names, tasks or claims.',
      {type:'OBJECT',properties:{opener:{type:'STRING'}},required:['opener']});
    if(typeof result.opener==='string' && result.opener.trim())return addReminderOpener(reminder,result.opener,null);
  }catch{/* The verified reminder also works on its own. */}
  return reminder;
}
