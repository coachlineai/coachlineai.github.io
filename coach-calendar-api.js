import {db} from './supabase-client.js';
export async function calendarRequest(body){
 const {data,error}=await db.functions.invoke('creator-calendar',{body});
 if(error){
  const issue=await error.context?.json?.().catch(()=>null);
  throw Error(issue?.error||'Couldn’t verify your calendar action.');
 }
 if(data?.error)throw Error(data.error);
 return data;
}
