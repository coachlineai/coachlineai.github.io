export type DailyPlanPart='meal'|'workout';
export function existingPlanPieces(jobs:any[]){
  const have=new Set<DailyPlanPart>();
  for(const job of jobs){
    if(!Array.isArray(job.messages))continue;
    // If Sendblue acceptance was uncertain, don't auto-resend the in-flight piece.
    const end=Number(job.cursor_index||0)+(['review','sending'].includes(job.state)?1:0);
    for(const item of job.messages.slice(0,end)){
      for(const part of ['meal','workout'] as const){
        if(item.dailyPlanPart===part || item.kind===part ||
          item.kind==='coach' && item.textOnly && new RegExp('^'+part+' plan\\s*\\n','i').test(item.body))have.add(part);
      }
    }
  }
  return have;
}

export function planDateMatches(inputDay:unknown,localDay:string){
  return typeof inputDay==='string' && inputDay===localDay;
}
export function isOneTimePlanCatchup(key:string,input:any,clock:any){
  if(input?.oneTimePlanCatchup!==true || !clock || !planDateMatches(input.day,clock.day))return false;
  const hour=Number(clock.time.slice(0,2));
  return key==='daily-plans:'+clock.day+':catchup' && hour>=12 && hour<18;
}
