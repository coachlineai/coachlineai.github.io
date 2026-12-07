type BurnRow={kind:string,kcal?:number,event_key?:string,workout_date?:string|null,workout_session?:string|null,created_at?:string|null};

export function explicitSeparateWorkout(value:string){
  const text=value.toLowerCase().replace(/[’‘]/g,"'").trim().replace(/[.!]+$/,'').trim();
  return /^(?:(?:this|that|it) (?:is|was) |(?:from|for) )?(?:an? )?(?:another |(?:different|separate|second) )(?:workout|session)(?: from (?:my |the )?(?:earlier |previous )?(?:workout|session|one))?$/.test(text);
}

export function workoutBurnHistory(rows:BurnRow[],day:string){
  const bySession=new Map<string|null,BurnRow[]>();
  for(const row of rows){
    if(row.workout_date!==day || !['burn','burn_estimate'].includes(row.kind) ||
      typeof row.kcal!=='number' || !Number.isFinite(row.kcal) || row.kcal<0)continue;
    const key=row.workout_session||null;
    if(!bySession.has(key))bySession.set(key,[]);
    bySession.get(key)!.push(row);
  }
  const sessions=[];
  for(const [key,items] of bySession){
    const tracker=items.filter(item=>item.kind==='burn');
    const machine=items.filter(item=>item.kind==='burn_estimate' && item.event_key?.startsWith('machine-burn:'));
    const included=tracker.length?tracker:machine.length?items.filter(item=>!item.event_key?.startsWith('estimated-burn:')):items;
    sessions.push({sessionNumber:sessions.length+1,assigned:key!==null,kcal:included.reduce((n,item)=>n+item.kcal!,0),
      includesEstimate:included.some(item=>item.kind==='burn_estimate')});
  }
  return {day,sessions,loggedActiveKcal:sessions.reduce((n,session)=>n+session.kcal,0)};
}
