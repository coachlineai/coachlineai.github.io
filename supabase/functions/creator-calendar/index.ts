import {createClient} from 'npm:@supabase/supabase-js@2.49.8';
import {authorizeUrl,calendarGoogle,hexHash,liveMeeting,ProviderError,randomCode,scopes,seal,unseal} from './google.mjs';
const env=(key:string)=>Deno.env.get(key)||'';
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(v);
const str=(v:unknown,min:number,max:number):v is string=>typeof v==='string'&&v.length>=min&&v.length<=max;
const utc=(v:unknown):v is string=>str(v,20,24)&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(v)&&Number.isFinite(Date.parse(v));
const origin=env('COACH_CALENDAR_APP_ORIGIN')||'https://coachlineai.github.io';
// Verified owner of the published Mathias workspace; the rehearsal reaches nobody else.
const rehearsalOwner='2f6745cc-a8bc-4cfc-a309-6d0a76983574';
const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type','Cache-Control':'no-store','Vary':'Origin'};
const send=(data:unknown,status=200)=>Response.json(data,{status,headers});
const problem=(error:string,status:number)=>send({error},status);
Deno.serve(async req=>{
 if(req.headers.get('Origin')!==origin||!origin)return problem('Wrong workspace origin.',403);
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 const token=req.headers.get('Authorization')?.match(/^Bearer (\S{20,8000})$/i)?.[1];
 if(req.method!=='POST'||!token)return problem('Sign in to Coachline.',401);
 const url=env('SUPABASE_URL'), anon=env('SUPABASE_ANON_KEY');
 const browser=createClient(url,anon,{auth:{persistSession:false,autoRefreshToken:false},global:{headers:{Authorization:'Bearer '+token}}});
 const [session,member]=await Promise.all([browser.auth.getUser(token),browser.rpc('creator_ai_chat_access')]);
 const owner=session.data?.user?.id;
 const configuredPilot=env('COACH_CALENDAR_PILOT_OWNER');
 const clientId=env('COACH_CALENDAR_GOOGLE_ID'),secret=env('COACH_CALENDAR_GOOGLE_SECRET'),key=env('COACH_CALENDAR_TOKEN_KEY'),redirect=env('COACH_CALENDAR_REDIRECT');
 const live=env('COACH_CALENDAR_PILOT_ENABLED')==='true'&&uuid(configuredPilot)&&Boolean(clientId&&secret&&key)&&/^https:\/\//.test(origin)&&redirect===origin+'/calendar-connect.html';
 const pilot=live?configuredPilot:rehearsalOwner;
 if(!owner||member.data!==true||owner!==pilot)return problem('Calendar is limited to the approved pilot workspace.',403);
 const input=await req.json().catch(()=>null);
 if(!input||!str(input.action,3,25))return problem('Invalid calendar request.',400);
 if(!live){
  if(input.action==='status')return send({connected:false,rehearsal:true});
  return problem('Google is not configured. No calendar action was taken.',409);
 }
 const admin=createClient(url,env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
 const call=async (action:string,payload:Record<string,unknown>={})=>{
   const {data,error}=await admin.rpc('creator_calendar_pilot_store',{p_owner:owner,p_action:action,p_payload:payload});
   if(error)throw Error('Calendar storage unavailable');
   return data;
 };
 const provider=calendarGoogle({clientId,secret,redirect});
 const decode=(x:{sealed:string,connection_id:string})=>unseal(x.sealed,key,owner,x.connection_id);
 try{
  if(input.action==='start'){
    const state=randomCode(),verifier=randomCode();
    if(!await call('start',{state_hash:await hexHash(state),verifier}))return problem('Could not start Google connection.',503);
    return send({url:await authorizeUrl({clientId,redirect,state,verifier})});
  }
  if(input.action==='complete'){
    if(!str(input.code,8,4096)||!str(input.state,45,100))return problem('Invalid Google callback.',400);
    const grant=await call('consume',{state_hash:await hexHash(input.state)});
    if(!grant?.verifier)return problem('This connection request expired or belongs to another session. Start again.',409);
    const response=await provider.exchange(input.code,grant.verifier);
    const granted=new Set(typeof response.scope==='string'?response.scope.split(' '):[]);
    if(!str(response.refresh_token,10,4096)||scopes.some(s=>!granted.has(s)))return problem('Google did not grant both booking and availability permissions. Reconnect to continue.',409);
    const connection_id=crypto.randomUUID(),sealed=await seal(response.refresh_token,key,owner,connection_id);
    if(!await call('connect',{connection_id,sealed}))return problem('Could not save your Google connection.',503);
    return send({connected:true});
  }
  if(input.action==='disconnect'){
    const prior=await call('disconnect');
    if(!prior)return problem('A calendar action is in progress. Try disconnecting again shortly.',409);
    if(prior.sealed){
      try{await provider.revoke(await decode(prior));}
      catch{return send({connected:false,revokePending:true});}
    }
    return send({connected:false});
  }
  const connection=await call('read_connection');
  if(input.action==='status')return send({connected:Boolean(connection?.sealed)});
  if(!connection?.sealed)return problem('Connect Google Calendar first.',409);
  if(input.action==='draft'){
    const {start,end,zone,recipient}=input;
    if(!utc(start)||!utc(end)||!str(zone,3,70)||(!zone.includes('/')&&zone!=='UTC')||
       !str(recipient,1,60)||!/^[\p{L}\p{N}][\p{L}\p{N} .’'\-]{0,59}$/u.test(recipient)||/^(all|everyone|clients|group|all clients)$/i.test(recipient))
      return problem('Choose one test attendee and a date, time and time zone.',400);
    const name=recipient.trim().toLowerCase();
    if(!['kenny','kenneth','kenneth okereke'].includes(name))return problem('The test audience is Kenny only. No other clients can be selected.',409);
    try{new Intl.DateTimeFormat('en-US',{timeZone:zone}).format();}catch{return problem('Unknown time zone.',400);}
    const duration=Date.parse(end)-Date.parse(start),inFuture=Date.parse(start)-Date.now();
    if(duration<600000||duration>7200000||inFuture<60000||inFuture>90*86400000)return problem('Choose a 10–120 minute slot in the next 90 days.',400);
    const id=crypto.randomUUID(),google_id='cl'+(await hexHash(owner+':'+id)).slice(0,48);
    const draft=await call('create_draft',{id,google_id,draft:{start,end,zone,recipient:'Kenny'}});
    return draft?send({id:draft.id,draft:draft.draft,privateTest:true}):problem('Could not save a draft. Try again shortly.',409);
  }
  if(!['book','check','cancel'].includes(input.action)||!uuid(input.id))return problem('Invalid calendar action.',400);
  if((input.action==='book'||input.action==='cancel')&&input.confirm!==true)return problem('Review and confirm first.',400);
  const id=input.id,lease=crypto.randomUUID();
  const item=await call('claim_draft',{id,lease});
  if(!item)return problem('Draft unavailable or already processing. Check again in a moment.',409);
  try{
    if(item.state==='cancelled')return send({id,status:'cancelled',notified:false});
    if(item.state==='booked'&&input.action==='book')return send({id,status:'booked',meetUrl:item.meet_url,notified:false});
    // A reconnect after approval must never silently put the event on a different calendar.
    const latest=await call('read_connection');
    if(latest?.connection_id!==connection.connection_id)return problem('Calendar connection changed. Reopen the pilot.',409);
    const access=await provider.refresh(await decode(connection));
    let result=await provider.find(access,item.google_id);
    let existing=result.status===200?liveMeeting(result.body,item.google_id):null;
    if(result.status===200&&!existing&&result.body?.status!=='cancelled')return problem('Calendar returned an unexpected event. No changes made.',409);
    if(![200,404,410].includes(result.status))return problem('Could not verify the calendar event. Try checking again.',503);
    if(input.action==='cancel'){
      if(existing){
        const removed=await provider.remove(access,item.google_id);
        if(![204,404,410].includes(removed.status))return problem('Could not confirm cancellation. Check again before retrying.',503);
      }
      if(!await call('cancel',{id,lease}))return problem('Calendar changed. Check the result again.',409);
      return send({id,status:'cancelled',notified:false});
    }
    if(!existing){
      if(input.action==='check')return send({id,status:item.state==='draft'?'not_booked':'calendar_event_missing',notified:false});
      if(item.state!=='draft')return problem('The original event is no longer visible. It was not rebooked.',409);
      if(item.expired||Date.parse(item.draft.start)<=Date.now())return problem('This draft expired. Pick a new time.',409);
      if(await provider.busy(access,item.draft))return problem('That time is already busy. Pick another time.',409);
      result=await provider.create(access,item.google_id,item.draft);
      if(result.status===409)result=await provider.find(access,item.google_id);
      if(![200,201].includes(result.status))return problem('Could not confirm the booking. Check again before making a new draft.',503);
      existing=liveMeeting(result.body,item.google_id);
    }
    if(!existing)return problem('Could not verify the booking. Check again before retrying.',503);
    if(!await call('mark_booking',{id,lease,meet_url:existing.meet}))return problem('Calendar changed. Check the result again.',409);
    return send({id,status:existing.meet?'booked':'link_pending',meetUrl:existing.meet,notified:false});
  }finally{await call('release_draft',{id,lease}).catch(()=>{});}
 }catch(e){
   const auth=e instanceof ProviderError&&e.stage==='authorization';
   return problem(auth?'Google Calendar access could not be verified. Reconnect if it was revoked.':'Could not verify the calendar action. Check again before trying another booking.',503);
 }
});
