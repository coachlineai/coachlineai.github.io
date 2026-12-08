export const scopes=[
 'https://www.googleapis.com/auth/calendar.events.owned',
 'https://www.googleapis.com/auth/calendar.freebusy'
];
const enc=new TextEncoder();
const toB64=b=>btoa(String.fromCharCode(...b)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const fromB64=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
export const randomCode=()=>toB64(crypto.getRandomValues(new Uint8Array(40)));
const digest=async s=>new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s)));
export const hexHash=async s=>Array.from(await digest(s),x=>x.toString(16).padStart(2,'0')).join('');
export async function authorizeUrl({clientId,redirect,state,verifier}){
 const u=new URL('https://accounts.google.com/o/oauth2/v2/auth');
 u.search=new URLSearchParams({client_id:clientId,redirect_uri:redirect,response_type:'code',scope:scopes.join(' '),state,access_type:'offline',prompt:'consent',code_challenge:toB64(await digest(verifier)),code_challenge_method:'S256'}).toString();
 return u.href;
}
async function encryptionKey(secret){
 const raw=fromB64(secret);
 if(raw.length!==32)throw Error('Bad encryption configuration');
 return crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
}
export async function seal(refresh,secret,owner,connectionId){
 const iv=crypto.getRandomValues(new Uint8Array(12)), additionalData=enc.encode(owner+':'+connectionId);
 const cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},await encryptionKey(secret),enc.encode(refresh)));
 return toB64(iv)+'.'+toB64(cipher);
}
export async function unseal(value,secret,owner,connectionId){
 const parts=value.split('.');
 if(parts.length!==2)throw Error('Invalid connection');
 const [iv,cipher]=parts.map(fromB64);
 return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:enc.encode(owner+':'+connectionId)},await encryptionKey(secret),cipher));
}
export class ProviderError extends Error{
 constructor(stage,status){super(stage);this.stage=stage;this.status=status;}
}
export function calendarGoogle({clientId,secret,redirect,fetcher=fetch}){
 const post=async (url,form)=>{
  const r=await fetcher(url,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(form),signal:AbortSignal.timeout(10000)});
  if(!r.ok)throw new ProviderError('authorization',r.status);
  return r;
 };
 const token=async params=>await (await post('https://oauth2.googleapis.com/token',{client_id:clientId,client_secret:secret,...params})).json();
 const request=async (path,key,{method='GET',data}={})=>{
  const r=await fetcher('https://www.googleapis.com/calendar/v3'+path,{
   method,headers:{authorization:'Bearer '+key,...(data?{'Content-Type':'application/json'}:{})},body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(12000)
  });
  return {status:r.status,body:await r.json().catch(()=>null)};
 };
 return {
  exchange:(code,verifier)=>token({grant_type:'authorization_code',code,redirect_uri:redirect,code_verifier:verifier}),
  refresh:async refresh=>{
   const r=await token({grant_type:'refresh_token',refresh_token:refresh});
   if(typeof r.access_token!=='string'||!r.access_token)throw new ProviderError('authorization',401);
   return r.access_token;
  },
  revoke:refresh=>post('https://oauth2.googleapis.com/revoke',{token:refresh}),
  find:(key,id)=>request('/calendars/primary/events/'+encodeURIComponent(id),key),
  busy:async (key,draft)=>{
   const r=await request('/freeBusy',key,{method:'POST',data:{timeMin:draft.start,timeMax:draft.end,items:[{id:'primary'}]}});
   const c=r.body?.calendars?.primary??Object.values(r.body?.calendars??{})[0];
   if(r.status!==200||!Array.isArray(c?.busy)||c?.errors?.length)throw new ProviderError('availability',r.status);
   return c.busy.length>0;
  },
  create:(key,id,draft)=>request('/calendars/primary/events?conferenceDataVersion=1&sendUpdates=none',key,{method:'POST',data:{
   id,summary:'Coachline pilot check-in',visibility:'private',
   start:{dateTime:draft.start,timeZone:draft.zone},end:{dateTime:draft.end,timeZone:draft.zone},
   conferenceData:{createRequest:{requestId:id,conferenceSolutionKey:{type:'hangoutsMeet'}}},
   extendedProperties:{private:{coachlinePilot:id}}
  }}),
  remove:(key,id)=>request('/calendars/primary/events/'+encodeURIComponent(id)+'?sendUpdates=none',key,{method:'DELETE'})
 };
}
export function liveMeeting(event,id){
 if(event?.id!==id||event?.extendedProperties?.private?.coachlinePilot!==id||event.status==='cancelled')return null;
 const link=event.conferenceData?.entryPoints?.find(p=>p.entryPointType==='video')?.uri;
 return {exists:true,meet:typeof link==='string'&&/^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(link)?link:null};
}
