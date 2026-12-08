import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs/promises';
import {PGlite} from '../../coachline-verified-takeover/node_modules/@electric-sql/pglite/dist/index.js';
import {createClientsBadge} from '../clients-sidebar-badge.js';
const id={a:'00000000-0000-0000-0000-000000000001',b:'00000000-0000-0000-0000-000000000002'};
test('an owner-scoped watermark clears only the sidebar and survives another session',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create schema auth;create schema private;create role anon;create role authenticated;
   create table auth.users(id uuid primary key);
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
   create function private.active_session() returns boolean language sql as $$select auth.uid() is not null and coalesce(current_setting('app.revoked',true),'off')<>'on'$$;
   create table coach_client_intake(client_key uuid, creator_id uuid, completed_at timestamptz);
   create table client_activity(id bigint,client_id uuid,seen bool);
   insert into auth.users values('${id.a}'),('${id.b}');
   insert into coach_client_intake values('${id.a}','${id.a}',now()),('${id.b}','${id.b}',now());
   insert into client_activity values(1,'${id.a}',false),(2,'${id.a}',false),(3,'${id.b}',false);`);
  await db.exec(await fs.readFile(new URL('../supabase/migrations/20261208164000_creator_clients_sidebar_badge.sql',import.meta.url),'utf8'));
  const rpc=async (a,through=null)=>{await db.exec("set app.uid='"+a+"';set role authenticated");const q=await db.query('select creator_clients_sidebar_badge($1) as v',[through]);await db.exec('reset role');return q.rows[0].v;};
  assert.deepEqual(await rpc(id.a),{unread:1,through_id:'2'});
  assert.deepEqual(await rpc(id.a,'2'),{unread:0,through_id:'2'});
  assert.deepEqual(await rpc(id.a),{unread:0,through_id:'2'});
  assert.deepEqual(await rpc(id.b),{unread:1,through_id:'3'});
  assert.equal((await db.query('select count(*)::int count from client_activity where not seen')).rows[0].count,3);
  await rpc(id.a,'999999'); // Cannot suppress future notifications or touch another creator.
  await db.query('insert into client_activity values(4,$1,false)',[id.a]);
  assert.deepEqual(await rpc(id.a),{unread:1,through_id:'4'});
  assert.equal((await db.query("select has_function_privilege('anon','creator_clients_sidebar_badge(text)','execute') allowed")).rows[0].allowed,false);
 }finally{await db.close();}
});
test('opening hides the badge immediately and new activity can reappear',async()=>{
 const label={text:'',setAttribute(_,v){this.text=v;}};
 const badge={parentElement:label,hidden:true,textContent:''};
 let ack,requests=[];
 const c=createClientsBadge(badge,async through=>{
   requests.push(through);
   if(through)return new Promise(resolve=>ack=resolve);
   return {data:{unread:4,through_id:'20'}};
 });
 await c.refresh();assert.equal(badge.textContent,4);
 const action=c.open();assert.equal(badge.hidden,true);assert.equal(label.text,'Clients');
 await Promise.resolve();
 ack({data:{unread:1,through_id:'21'}});await action;
 assert.equal(badge.hidden,false);assert.equal(badge.textContent,1);
 assert.deepEqual(requests,[undefined,'20']);
});
test('a deep link acknowledges the first snapshot and stale polls cannot revive an old count',async()=>{
 const badge={hidden:true,parentElement:{setAttribute(){}}};let resolveStale;
 let n=0;
 const c=createClientsBadge(badge,async through=>{
   ++n;
   if(n===1)return new Promise(resolve=>resolveStale=resolve);
   return {data:through?{unread:0,through_id:'20'}:{unread:2,through_id:'20'}};
 });
 const stale=c.refresh();await c.open();
 resolveStale({data:{unread:2,through_id:'20'}});await stale;
 assert.equal(badge.hidden,true);assert.equal(badge.textContent,'');
});
