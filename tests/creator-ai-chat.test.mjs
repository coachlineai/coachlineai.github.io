import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {PGlite} from '../../coachline-verified-takeover/node_modules/@electric-sql/pglite/dist/index.js';

const first='00000000-0000-4000-8000-000000000001';
const second='00000000-0000-4000-8000-000000000002';
const outsider='00000000-0000-4000-8000-000000000003';
const requestId='00000000-0000-4000-8000-000000000011';
const nonce='00000000-0000-4000-8000-000000000012';

test('real PostgreSQL storage isolates creators, rejects unrelated users and prevents replay',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create schema auth;create schema private;create role anon;create role authenticated;create role service_role;
    create table auth.users(id uuid primary key);create table creator_pages(id uuid);create table page_members(page_id uuid,user_id uuid);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
    create function private.active_session() returns boolean language sql as $$select auth.uid() is not null and coalesce(current_setting('app.revoked',true),'off')<>'on'$$;
    insert into auth.users values('${first}'),('${second}'),('${outsider}');insert into creator_pages values('${requestId}');
    insert into page_members values('${requestId}','${first}'),('${requestId}','${second}');`);
  await db.exec(await fs.readFile(new URL('../supabase/migrations/20261208164500_private_creator_ai_chat.sql',import.meta.url),'utf8'));
  const sql=async(...args)=>(await db.query('select creator_ai_chat_session($1,$2,$3,$4,$5) as v',args)).rows[0].v;
  const access=async uid=>{await db.exec("set app.uid='"+uid+"';set role authenticated");const a=(await db.query('select creator_ai_chat_access() as v')).rows[0].v;await db.exec('reset role');return a;};
  assert.equal(await access(first),true);
  assert.equal(await access(outsider),false);
  await db.exec("set app.revoked='on'");
  assert.equal(await access(first),false);
  await db.exec("set app.revoked='off'");
  assert.equal((await db.query("select has_function_privilege('authenticated','creator_ai_chat_session(uuid,text,uuid,text,text)','execute') allowed")).rows[0].allowed,false);
  assert.equal((await db.query("select has_function_privilege('anon','creator_ai_chat_access()','execute') allowed")).rows[0].allowed,false);
  assert.equal((await sql(outsider,'history',null,null,null)).state,'forbidden');
  assert.equal((await sql(first,'claim',requestId,'Workout?',null)).state,'claimed');
  assert.equal((await sql(first,'claim',nonce,'Second workout?',null)).state,'busy');
  assert.equal((await sql(first,'finish',nonce,'Workout?','Wrong lease')).state,'superseded');
  assert.equal((await sql(first,'finish',requestId,'Workout?','Plan a short warm-up.')).state,'ok');
  assert.equal((await sql(first,'claim',requestId,'Workout?',null)).state,'replayed');
  assert.equal((await sql(first,'history',null,null,null)).history.length,1);
  assert.deepEqual((await sql(second,'history',null,null,null)).history,[]);
  await db.query("update private.creator_ai_chat_sessions set uses=20 where owner_id=$1",[first]);
  assert.equal((await sql(first,'claim',nonce,'Another test',null)).state,'limit');
 }finally{await db.close();}
});

test('actual Edge handler only calls Gemini for an authorized creator and commits to that creator’s chat',async()=>{
 const tmp=await fs.mkdtemp(join(tmpdir(),'creator-chat-test-'));
 const orig=globalThis.fetch;
 let handler, active=true, actor=first, allow=true, calls=[], provider=[], providerUrls=[], rejectModel=false, providerSequence=[];
 const history=new Map();
 const user={auth:{getUser:async()=>({data:{user:active?{id:actor}:null},error:null})},rpc:async()=>({data:allow,error:null})};
 const admin={
   from(table){assert.equal(table,'coach_preview_sessions');return {select:()=>({eq:(name,id)=>({maybeSingle:async()=>{assert.equal(id,actor);return {data:{published_style:{tone:['Hip']}},error:null};}})})};},
   async rpc(name,args){
    assert.equal(name,'creator_ai_chat_session');assert.equal(args.p_owner,actor);calls.push(args.p_action);
    if(args.p_action==='finish')history.set(actor,[{id:args.p_request,question:args.p_question,answer:args.p_answer}]);
    return {data:{state:args.p_action==='claim'?'claimed':'ok',history:history.get(actor)??[]},error:null};
   }
 };
 try{
  await fs.copyFile(new URL('../supabase/functions/creator-ai-chat/media.ts',import.meta.url),join(tmp,'media.ts'));
  const file=join(tmp,'index.ts'), raw=await fs.readFile(new URL('../supabase/functions/creator-ai-chat/index.ts',import.meta.url),'utf8');
  await fs.writeFile(file,raw.replace(/^import .*?;\n/,'const createClient = (_,key) => globalThis.chatFixture[key];\n'));
  globalThis.chatFixture={anon:user,service:admin};
  globalThis.Deno={env:{get:k=>({SUPABASE_URL:'https://example.test',SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'service',GEMINI_API_KEY:'fixture'})[k]},serve:fn=>{handler=fn;}};
  globalThis.fetch=async (url,opts)=>{
    assert.match(String(url),/^https:\/\/generativelanguage.googleapis.com\//);
    provider.push(JSON.parse(opts.body));providerUrls.push(String(url));
    if(providerSequence.length){const next=providerSequence.shift();if(next)return next;}
    if(rejectModel)return new Response(null,{status:503});
    return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:'Try a short warm-up.'}]}}]});
  };
  await import(pathToFileURL(file).href);
  const send=(body,bearer='synthetic')=>handler(new Request('https://example.test',{method:'POST',headers:{Authorization:bearer?'Bearer '+bearer:'','Content-Type':'application/json'},body:JSON.stringify(body)}));
  const question={action:'chat',requestId,message:'Suggest a warm-up.',owner:outsider};
  assert.equal((await send(question,'')).status,401);assert.equal(provider.length,0);
  active=false;assert.equal((await send(question)).status,401);active=true;
  allow=false;assert.equal((await send(question)).status,403);allow=true;
  assert.equal((await send({...question,action:'publish-broadcast'})).status,400);
  assert.deepEqual(calls,[]);
  const ok=await send(question);assert.equal(ok.status,200);assert.match((await ok.json()).history[0].answer,/warm-up/);
  assert.deepEqual(calls,['claim','finish','release']);assert.equal(provider.length,1);
  assert.match(provider[0].systemInstruction.parts[0].text,/no real client records/);
  assert.match(provider[0].systemInstruction.parts[0].text,/one client or for everyone eligible/);
  assert.match(provider[0].systemInstruction.parts[0].text,/never approval to send/);
  assert.match(provider[0].systemInstruction.parts[0].text,/cannot read billing/);
  actor=second;
  assert.deepEqual((await (await send({action:'history'})).json()).history,[]);
  const media=new FormData();
  media.set('payload',JSON.stringify({...question,requestId:nonce}));
  media.set('file',new File([new Uint8Array([255,216,255,224,0,1])],'private.jpg',{type:'image/jpeg'}));
  const attached=await handler(new Request('https://example.test',{method:'POST',headers:{Authorization:'Bearer synthetic'},body:media}));
  assert.equal(attached.status,200);
  assert.equal(provider.at(-1).contents.at(-1).parts[1].inlineData.mimeType,'image/jpeg');
  assert.equal((await send({...question,action:'confirm-broadcast',approve:true})).status,400);
  actor=outsider;
  rejectModel=true;assert.equal((await send({...question,requestId:nonce})).status,503);
  assert.deepEqual(calls.slice(-2),['claim','release']);assert.equal(history.has(outsider),false);
  rejectModel=false;
  providerSequence=[Response.json({error:{status:'UNAVAILABLE'}},{status:503}),null];
  const before=provider.length;
  assert.equal((await send({...question,requestId:nonce})).status,200);
  assert.equal(provider.length,before+2);
  assert.notEqual(providerUrls.at(-2),providerUrls.at(-1));
  assert.equal(provider.at(-1).generationConfig.thinkingConfig.thinkingLevel,'minimal');
  providerSequence=[Response.json({candidates:[{finishReason:'SAFETY'}]}),null];
  const blocked=provider.length;
  assert.equal((await send({...question,requestId:requestId})).status,422);
  assert.equal(provider.length,blocked+1);
  providerSequence=[Response.json({error:{details:[{reason:'API_KEY_INVALID'}]}},{status:400}),null];
  const invalid=provider.length;
  assert.equal((await send({...question,requestId:requestId})).status,503);
  assert.equal(provider.length,invalid+1);

 }finally{globalThis.fetch=orig;delete globalThis.Deno;delete globalThis.chatFixture;await fs.rm(tmp,{force:true,recursive:true});}
});

test('creator-chat composer sends only private chat and keeps the request ID on retry',async()=>{
 const raw=await fs.readFile(new URL('../creator-ai-chat.js',import.meta.url),'utf8');
 const {createCreatorChat}=await import('data:text/javascript;base64,'+Buffer.from(raw.replace(/^import .*coach-calendar.*;\n/gm, '').replace(/^import .*?;\n/, 'const db={};\n')).toString('base64'));
 let fail=true;const acts=[],views=[];
 const c=createCreatorChat({uuid:()=>requestId,paint:s=>views.push(s),request:async req=>{
   acts.push(req);
   if(req.action==='history')return {history:[]};
   if(fail)throw Error('Timed out');
   return {history:[{question:req.message,answer:'Reply'}]};
 }});
 assert.equal(await c.submit('Not signed in'),false);
 await c.load();assert.equal(await c.submit('Test this'),false);assert.match(views.at(-1).error,/Timed out/);
 fail=false;assert.equal(await c.submit('Test this'),true);
 assert.deepEqual(acts[1],acts[2]);assert.deepEqual(acts.map(x=>x.action),['history','chat','chat']);
 assert.equal(views.at(-1).history[0].answer,'Reply');
 const html=await fs.readFile(new URL('../dashboard.html',import.meta.url),'utf8');
 const js=await fs.readFile(new URL('../dashboard.js',import.meta.url),'utf8');
 assert.match(html,/data-open="Coach Chat"/);
 assert.doesNotMatch(html,/href="#coach-chat\/broadcasts">Broadcasts/);
 assert.match(html,/Draft a client message/);
 assert.doesNotMatch(html,/<button data-open="Broadcasts"/);
 assert.doesNotMatch(html,/<header class="coach-chat-top"/);
 assert.match(js,/route === 'coach-chat' && subsection === 'broadcasts'/);
 assert.match(html,/id="broadcast-form"/);
 assert.match(js,/if\(view==='coach-chat'\)openCreatorAiChat/);
 assert.match(raw,/invoke\('creator-ai-chat'/);
});
