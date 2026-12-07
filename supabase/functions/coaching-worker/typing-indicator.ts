const freshMs=2*60_000;
const minVisibleMs=850;
export function eligibleWorkerTyping(job:any,client:any,now=Date.now()){
  // Live session jobs written by the database use an inbound handle rather than the chat timestamp.
  const fromMessageSession=job.input?.sessionId && /^live-turn:(?!dashboard:).+$/i.test(job.job_key||'');
  const received=job.input?.plainTypingAt ?? (fromMessageSession?Date.parse(job.created_at):undefined);
  return client.voice_imessage===true && job.attempts===1 && job.cursor_index===0 &&
    ['reply','revise'].includes(job.kind) && Number.isFinite(received) && received<=now && now-received<freshMs &&
    !job.input?.routine && !job.input?.liveCheck && !job.input?.voiceTurn && !job.input?.linkOnly;
}
export async function startWorkerTyping(number:string,line:string,fetchRequest:typeof fetch=fetch){
  const send=async(state:'start'|'stop')=>{
    try{
      const response=await fetchRequest('https://api.sendblue.com/api/send-typing-indicator',{
        method:'POST',signal:AbortSignal.timeout(1000),
        headers:{'Content-Type':'application/json','sb-api-key-id':Deno.env.get('SENDBLUE_API_KEY_ID')!,'sb-api-secret-key':Deno.env.get('SENDBLUE_API_SECRET_KEY')!},
        body:JSON.stringify({number,from_number:line,state,...(state==='start'?{max_duration_ms:25000}:{})})
      });
      const data=await response.json().catch(()=>null);
      if(response.ok && ['OK','QUEUED','ACCEPTED','SENT'].includes(String(data?.status).toUpperCase()))return 'accepted';
      return response.status>=500 || response.status===408?'uncertain':'declined';
    }catch{return 'uncertain';}
  };
  const started=await send('start');
  if(started==='declined')return;
  const due=Date.now()+(started==='accepted'?minVisibleMs:0);
  return {
    async beforeFirstSend(){const ms=due-Date.now();if(ms>0)await new Promise(resolve=>setTimeout(resolve,ms));},
    async stop(){await send('stop');}
  };
}
