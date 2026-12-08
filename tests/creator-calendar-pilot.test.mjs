import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {PGlite} from '../../coachline-verified-takeover/node_modules/@electric-sql/pglite/dist/index.js';
import {parseHTML} from '../../coachline-dashboard-fixtures/node_modules/linkedom/esm/index.js';
import {calendarDraftFrom,localToUtc,summary} from '../coach-calendar-flow.js';
import {mountCalendarChat} from '../coach-calendar-chat.js';
import {authorizeUrl,randomCode,seal,unseal,scopes} from '../supabase/functions/creator-calendar/google.mjs';
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [owner,other,page,draftId,connectionId,leaseA,leaseB]=[1,2,3,4,5,6,7].map(uid);
const sample={recipient:'Kenny',start:'2026-12-11T23:00:00.000Z',end:'2026-12-11T23:30:00.000Z',zone:'America/New_York'};
const key=btoa('x'.repeat(32));
const origin='https://pilot.example.test';

test('conversation asks for a.m./p.m., one attendee, and a valid time; shows the confirmed zone',()=>{
 const now=Date.parse('2026-12-08T17:00:00Z');
 let r=calendarDraftFrom('Book a call with Kenny Friday at 6',{},now);
 assert.match(r.question,/a\.m\. or p\.m\./);
 r=calendarDraftFrom('6 p.m. Eastern',r.values,now);
 assert.deepEqual(r.draft,sample);
 assert.match(summary(r.draft),/Kenny.*Friday.*6:00 PM EST.*30 min/);
 assert.match(calendarDraftFrom('Schedule a call with everyone',{},now).question,/one-on-one/);
 assert.equal(localToUtc('2026-03-08','02:30','America/New_York'),null);
 assert.equal(localToUtc('2026-11-01','01:30','America/New_York'),null);
 assert.equal(localToUtc('2026-02-29','13:00','America/New_York'),null);
});

test('OAuth uses Calendar-only scopes, PKCE, and tokens sealed to the creator and connection',async()=>{
 const state=randomCode(),verifier=randomCode();
 const url=new URL(await authorizeUrl({clientId:'pilot.apps.googleusercontent.com',redirect:origin+'/calendar-connect.html',state,verifier}));
 assert.equal(url.origin,'https://accounts.google.com');
 assert.equal(url.searchParams.get('code_challenge_method'),'S256');
 assert.equal(url.searchParams.get('state'),state);
 assert.deepEqual(url.searchParams.get('scope').split(' '),scopes);
 assert.ok(!url.href.includes(verifier));
 const cipher=await seal('synthetic-refresh-only',key,owner,connectionId);
 assert.ok(!cipher.includes('synthetic'));
 assert.equal(await unseal(cipher,key,owner,connectionId),'synthetic-refresh-only');
 await assert.rejects(unseal(cipher,key,other,connectionId));
 await assert.rejects(unseal(cipher,key,owner,draftId));
});

test('database enforces one-use OAuth state, owner isolation, connection binding, and booking lease',async()=>{
 const db=new PGlite();
 try{
   await db.exec(`create schema auth;create schema private;create role anon;create role authenticated;create role service_role;
    create table auth.users(id uuid primary key);
    create table creator_pages(id uuid primary key);create table page_members(page_id uuid,user_id uuid);
    insert into auth.users values ('${owner}'),('${other}');insert into creator_pages values ('${page}');
    insert into page_members values ('${page}','${owner}'),('${page}','${other}');`);
   await db.exec(await fs.readFile(new URL('../supabase/migrations/20261208173500_creator_calendar_pilot.sql',import.meta.url),'utf8'));
   const rpc=async (id,action,p={})=>(await db.query('select creator_calendar_pilot_store($1,$2,$3) as r',[id,action,p])).rows[0].r;
   const grant=(await db.query("select has_function_privilege('authenticated','creator_calendar_pilot_store(uuid,text,jsonb)','execute') as allowed")).rows[0];
   assert.equal(grant.allowed,false);
   const state_hash='a'.repeat(64),verifier=randomCode();
   assert.equal((await rpc(owner,'start',{state_hash,verifier})).ok,true);
   assert.equal(await rpc(other,'consume',{state_hash}),null);
   assert.equal((await rpc(owner,'consume',{state_hash})).verifier,verifier);
   assert.equal(await rpc(owner,'consume',{state_hash}),null);
   await rpc(owner,'connect',{connection_id:connectionId,sealed:'synthetic-only'});
   const data={id:draftId,draft:sample,google_id:'cl'+'e'.repeat(48)};
   assert.equal((await rpc(owner,'create_draft',data)).state,'draft');
   assert.equal(await rpc(other,'read_draft',{id:draftId}),null);
   assert.equal((await rpc(owner,'claim_draft',{id:draftId,lease:leaseA})).state,'draft');
   assert.equal(await rpc(owner,'claim_draft',{id:draftId,lease:leaseB}),null);
   assert.equal(await rpc(owner,'mark_booking',{id:draftId,lease:leaseB}),null);
   assert.equal((await rpc(owner,'mark_booking',{id:draftId,lease:leaseA})).state,'link_pending');
   assert.equal((await rpc(owner,'release_draft',{id:draftId,lease:leaseA})).ok,true);
   await rpc(owner,'connect',{connection_id:leaseB,sealed:'new-account'});
   assert.equal(await rpc(owner,'read_draft',{id:draftId}),null);
 }finally{await db.close();}
});

test('actual Edge handler verifies OAuth and only books a private event after explicit approval',async()=>{
 const tmp=await fs.mkdtemp(join(tmpdir(),'coach-calendar-api-'));const orig=globalThis.fetch;
 let handler,actor=owner,bookCreates=0,lookups=0,confirmed=false,conflicted=false,cancelled=0,state,connection=null,event=null,enabled=true;
 const drafts=new Map();
 const browser={auth:{getUser:async()=>({data:{user:{id:actor}}})},rpc:async()=>({data:true})};
 const admin={rpc:async(name,{p_owner,p_action,p_payload:p})=>{
   assert.equal(name,'creator_calendar_pilot_store');assert.equal(p_owner,owner);
   let record=drafts.get(p.id);
   switch(p_action){
     case 'read_connection':return {data:connection};
     case 'start':state=p;return {data:{ok:true}};
     case 'consume': {const found=p.state_hash===state?.state_hash?state:null;if(found)state=null;return {data:found};}
     case 'connect':connection=p;return {data:{ok:true}};
     case 'create_draft':record={...p,state:'draft'};drafts.set(p.id,record);return {data:record};
     case 'claim_draft':if(record?.lease)return {data:null};record.lease=p.lease;return {data:record};
     case 'mark_booking':assert.equal(record.lease,p.lease);record.state=p.meet_url?'booked':'link_pending';record.meet_url=p.meet_url;return {data:record};
     case 'cancel':assert.equal(record.lease,p.lease);record.state='cancelled';return {data:record};
     case 'release_draft':record.lease=null;return {data:{ok:true}};
     default:throw Error(p_action);
   }
 }};
 try{
  const raw=await fs.readFile(new URL('../supabase/functions/creator-calendar/index.ts',import.meta.url),'utf8');
  await fs.writeFile(join(tmp,'index.ts'),raw.replace(/^import .*?;\n/,'const createClient=(_,key)=>globalThis.calendarFixture[key];\n'));
  await fs.copyFile(new URL('../supabase/functions/creator-calendar/google.mjs',import.meta.url),join(tmp,'google.mjs'));
  globalThis.calendarFixture={anon:browser,service:admin};
  globalThis.Deno={env:{get:name=>({SUPABASE_URL:'https://db.example.test',SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'service',COACH_CALENDAR_APP_ORIGIN:origin,COACH_CALENDAR_PILOT_OWNER:owner,COACH_CALENDAR_PILOT_ENABLED:String(enabled),COACH_CALENDAR_GOOGLE_ID:'fake',COACH_CALENDAR_GOOGLE_SECRET:'fake',COACH_CALENDAR_TOKEN_KEY:key,COACH_CALENDAR_REDIRECT:origin+'/calendar-connect.html'})[name]},serve:h=>handler=h};
  globalThis.fetch=async (url,args)=>{
    const u=new URL(url);
    if(u.href==='https://oauth2.googleapis.com/token')return Response.json(args.body.get('grant_type')==='authorization_code'?{scope:scopes.join(' '),refresh_token:'synthetic-calendar-refresh'}:{access_token:'synthetic-access'});
    assert.equal(u.origin,'https://www.googleapis.com');
    if(u.pathname.endsWith('/freeBusy'))return Response.json({calendars:{primary:{busy:conflicted?[{}]:[]}}});
    if(u.pathname.endsWith('/events')&&args.method==='POST'){
      assert.equal(u.searchParams.get('sendUpdates'),'none');
      assert.equal(u.searchParams.get('conferenceDataVersion'),'1');
      const payload=JSON.parse(args.body);
      assert.equal(payload.visibility,'private');assert.equal(payload.attendees,undefined);assert.ok(!args.body.includes('Kenny'));
      bookCreates++;
      event={id:payload.id,extendedProperties:payload.extendedProperties,status:'confirmed'};
      return Response.json(event);
    }
    if(args.method==='DELETE'){cancelled++;event=null;return new Response(null,{status:204});}
    lookups++;
    if(!event||!u.pathname.endsWith(event.id))return new Response(null,{status:404});
    return Response.json({...event,...(confirmed?{conferenceData:{entryPoints:[{entryPointType:'video',uri:'https://meet.google.com/abc-defg-hij'}]}}:{})});
  };
  await import(pathToFileURL(join(tmp,'index.ts')).href);
  const call=(body,host=origin)=>handler(new Request('https://backend.example.test',{method:'POST',headers:{Origin:host,Authorization:'Bearer fixture-fixture-fixture','Content-Type':'application/json'},body:JSON.stringify(body)}));
  assert.equal((await call({action:'status'},'https://different.test')).status,403);
  actor=other;assert.equal((await call({action:'status'})).status,403);actor=owner;
  const grant=new URL((await (await call({action:'start'})).json()).url);
  const complete={action:'complete',code:'synthetic-oauth-only',state:grant.searchParams.get('state')};
  assert.equal((await call(complete)).status,200);
  assert.equal((await call(complete)).status,409);
  const starts=Date.now()+2*86400000;
  const testDraft={...sample,start:new Date(starts).toISOString(),end:new Date(starts+1800000).toISOString(),action:'draft'};
  assert.equal((await call({...testDraft,recipient:'All clients'})).status,400);
  assert.equal((await call({...testDraft,recipient:'Mathias'})).status,409);
  assert.equal((await call({...testDraft,recipient:'Kenny and Mathias'})).status,409);
  const created=await (await call({...testDraft,recipient:'Kenneth Okereke'})).json();
  assert.equal(created.privateTest,true);
  assert.equal(created.draft.recipient,'Kenny');
  const request={action:'book',id:created.id,confirm:true};
  assert.equal((await call({...request,confirm:false})).status,400);
  assert.equal(bookCreates,0);
  conflicted=true;assert.equal((await call(request)).status,409);assert.equal(bookCreates,0);conflicted=false;
  assert.equal((await (await call(request)).json()).status,'link_pending');
  assert.equal((await (await call(request)).json()).status,'link_pending');
  assert.equal(bookCreates,1);assert.ok(lookups>=3);
  confirmed=true;
  const check=await (await call({action:'check',id:created.id})).json();
  assert.equal(check.meetUrl,'https://meet.google.com/abc-defg-hij');assert.equal(check.notified,false);
  assert.equal((await call({action:'cancel',id:created.id})).status,400);
  const cancel={action:'cancel',id:created.id,confirm:true};
  assert.equal((await (await call(cancel)).json()).status,'cancelled');
  assert.equal((await (await call(cancel)).json()).status,'cancelled');
  assert.equal(cancelled,1);
  enabled=false;
  assert.equal((await call({action:'status'})).status,403);
  actor='2f6745cc-a8bc-4cfc-a309-6d0a76983574';
  assert.deepEqual(await (await call({action:'status'})).json(),{connected:false,rehearsal:true});
  for(const action of ['start','complete','draft','book','cancel','disconnect']){
   assert.equal((await call({action,id:created.id,confirm:true})).status,409);
  }
  assert.equal(bookCreates,1);
 }finally{globalThis.fetch=orig;delete globalThis.calendarFixture;delete globalThis.Deno;await fs.rm(tmp,{recursive:true,force:true});}
});

test('the chat picker opens the scheduling conversation and never sends on a draft alone',async()=>{
 const {document}=parseHTML('<div id="host"></div><button id="option" hidden>Schedule a call</button>');
 const prior=globalThis.document;globalThis.document=document;
 try{
  const log=[],host=document.querySelector('#host'),trigger=document.querySelector('#option');
  const app=mountCalendarChat({host,trigger,navigate(){throw Error('Must not navigate when connected');},show(){},scroll(){},tz:()=>sample.zone,invoke:async body=>{
   log.push(body);if(body.action==='status')return {connected:true};
   if(body.action==='draft')return {privateTest:true,id:draftId,draft:body};
   if(body.action==='book')return {status:'booked',meetUrl:'https://meet.google.com/abc-defg-hij'};
   throw Error('unexpected '+body.action);
  }});
  await new Promise(setImmediate);
  assert.equal(trigger.hidden,false);
  assert.equal(app.accepts('I want to book a call'),true);
  await trigger.onclick();
  assert.match(host.textContent,/One client or everyone eligible/);
  await app.submit('everyone');
  assert.match(host.textContent,/pilot is one-on-one/);
  assert.equal(log.some(x=>x.action==='draft'),false);
  await app.submit('one client');
  assert.match(host.textContent,/Which client/);
  await app.submit('Kenny tomorrow at 6');
  assert.match(host.textContent,/a\.m\. or p\.m\./);
  await app.submit('6 p.m. ET');
  assert.match(host.textContent,/Test audience: Kenny only/);
  assert.match(host.textContent,/Only your calendar. No invite or text/);
  assert.equal(log.some(x=>x.action==='book'),false);
  const book=[...host.querySelectorAll('button')].find(b=>b.textContent==='Book private test');
  await book.onclick();
  assert.deepEqual(log.at(-1),{action:'book',id:draftId,confirm:true});
  assert.match(host.textContent,/Nobody was notified/);
  await app.submit('Book a call with Kenny tomorrow at 6 p.m. ET');
  assert.equal(log.at(-1).action,'draft');
  const drafts=log.filter(x=>x.action==='draft');
  assert.equal(drafts.length,2);
  assert.deepEqual(drafts[0],drafts[1]);
  assert.equal(log.filter(x=>x.action==='book').length,1);
 }finally{globalThis.document=prior;}
});

test('rehearsal stays in the chat and never attempts to create a Google event or send a text',async()=>{
 const {document}=parseHTML('<div id="host"></div><button id="option" hidden>Schedule a call</button>');
 const prior=globalThis.document;globalThis.document=document;
 try{
  const seen=[],host=document.querySelector('#host'),trigger=document.querySelector('#option');
  const app=mountCalendarChat({host,trigger,navigate(){throw Error('Rehearsal must not navigate');},show(){},scroll(){},tz:()=>sample.zone,invoke:async body=>{
   seen.push(body);assert.equal(body.action,'status');return {rehearsal:true,connected:false};
  }});
  await new Promise(setImmediate);
  assert.equal(trigger.hidden,false);
  await trigger.onclick();
  await app.submit('all');
  assert.match(host.textContent,/pilot is one-on-one/);
  await app.submit('Mathias tomorrow at 6 p.m. ET');
  assert.match(host.textContent,/limited to Kenny/);
  await app.submit('Kenny');
  assert.match(host.textContent,/Test audience: Kenny only/);
  const simulate=[...host.querySelectorAll('button')].find(b=>b.textContent==='Simulate booking');
  simulate.onclick();
  assert.match(host.textContent,/No Calendar event, Meet link, or text was created/);
  assert.deepEqual(seen.map(x=>x.action),['status','status']);
 }finally{globalThis.document=prior;}
});

test('Coach Chat sends ordinary Gemini questions after rehearsing or booking in the same timeline',async()=>{
 const html=await fs.readFile(new URL('../dashboard.html',import.meta.url),'utf8');
 const chat=await fs.readFile(new URL('../creator-ai-chat.js',import.meta.url),'utf8');
 const tick=()=>new Promise(setImmediate);
 for(const rehearsal of [true,false]){
  const {document}=parseHTML(html);
  const oldDocument=globalThis.document,oldLocation=globalThis.location;
  globalThis.document=document;
  globalThis.location={search:''};
  const calendarCalls=[],chatCalls=[],history=[{id:'old',question:'Earlier question',answer:'Earlier reply'}];
  try{
   const {mountCalendarChat}=await import('../coach-calendar-chat.js');
   const calendarRequest=async body=>{
    calendarCalls.push(body.action);
    if(body.action==='status')return {connected:!rehearsal,rehearsal};
    if(body.action==='draft'&&!rehearsal)return {privateTest:true,id:'test',draft:{...body,recipient:'Kenny'}};
    if(body.action==='book'&&!rehearsal){await tick();return {status:'booked',meetUrl:'https://meet.google.com/abc-defg-hij'};}
    assert.fail('Unexpected Calendar request: '+body.action);
   };
   let failOnce=true,releaseReply;
   const db={functions:{invoke:async (name,{body})=>{
    assert.equal(name,'creator-ai-chat');chatCalls.push(body);
    if(body.action==='chat'){
     if(failOnce){failOnce=false;return {data:{error:'Please try again.'}};}
     if(body.message==='Slow question')await new Promise(resolve=>{releaseReply=resolve;});
     history.push({id:body.requestId,question:body.message,answer:'Of course! What’s up?'});
    }
    return {data:{history:[...history]}};
   }}};
   const code=chat.replace(/^import .*;$/gm,'').replaceAll('export function ','function ');
   new Function('db','mountCalendarChat','calendarRequest',code+'\nopenCreatorAiChat();')(db,mountCalendarChat,calendarRequest);
   await tick();
   const get=s=>document.querySelector('#creator-chat-'+s);
   const feed=get('messages'),form=get('form'),input=get('input'),send=get('send');
   const submit=()=>form.onsubmit({preventDefault(){}});
   const type=value=>{input.value=value;input.oninput();};
   const question='can i ask you a question';
   if(rehearsal){
    get('plus').onclick();
    await get('calendar').onclick();
    type('Kenny tomorrow at 6 p.m. Eastern');
   }else type('Book a call with Kenny tomorrow at 6 p.m. Eastern');
   await submit();
   const button=feed.querySelector(rehearsal?'.calendar-chat-simulate':'.calendar-chat-actions button');
   assert.ok(button);
   assert.equal(button.textContent,rehearsal?'Simulate booking':'Book private test');
   await button.onclick();
   assert.match(feed.textContent,rehearsal?/Rehearsal complete/:/Nobody was notified/);
   type(question);
   assert.equal(send.disabled,false);
   await submit();
   assert.equal(input.value,question);
   assert.equal(send.disabled,false);
   await submit();
   assert.equal(chatCalls.at(-1).message,question);
   assert.equal(chatCalls.at(-2).requestId,chatCalls.at(-1).requestId);
   assert.equal(input.value,'');
   assert.equal(feed.lastElementChild.querySelector('.coach-chat-bubble').textContent,'Of course! What’s up?');
   assert.match(feed.children[1].textContent,/Earlier reply/);
   assert.equal(feed.contains(button),true);
   assert.equal(get('plus').disabled,false);
   assert.deepEqual(calendarCalls,rehearsal?['status','status']:['status','status','draft','book']);
   type('Slow question');
   const pending=submit();
   assert.equal(input.disabled,false);
   assert.equal(send.disabled,true);
   type('Keep this next draft');
   await submit();
   assert.equal(chatCalls.at(-1).message,'Slow question');
   releaseReply();await pending;
   assert.equal(input.value,'Keep this next draft');
   assert.equal(send.disabled,false);
   type('Book a call with Kenny');
   await submit();
   assert.match(feed.textContent,/What day/);
   type('What should I focus on today?');
   await submit();
   assert.equal(chatCalls.at(-1).message,'What should I focus on today?');
   type('back to chat');
   await submit();
   assert.match(feed.textContent,/won’t book anything/);
   for(const message of ['How do I book a call?','Write a draft to schedule a call with Kenny but don’t book it']){
    const before=calendarCalls.length;
    type(message);await submit();
    assert.equal(chatCalls.at(-1).message,message);
    assert.equal(calendarCalls.length,before);
   }
  }finally{globalThis.document=oldDocument;globalThis.location=oldLocation;}
 }
});
