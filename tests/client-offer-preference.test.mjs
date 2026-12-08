import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '../../coachline-verified-takeover/node_modules/@electric-sql/pglite/dist/index.js';
import {parseHTML} from '../../coachline-dashboard-fixtures/node_modules/linkedom/esm/index.js';
import {offerCopy,offerCheckbox,dashboardOfferPreferences} from '../client-offer-preference.js';
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [a,b,minor,unpaid,owner,page]=[1,2,3,4,10,15].map(uid);
const dashboard=n=>uid(n+20);
const intake=n=>uid(n+30);
const disclosure=offerCopy('Mathias');
test('only eligible ticket holders can change their own offer choice; audit writes no delivery jobs',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create schema private;create schema auth;create role anon;create role authenticated;create role service_role;
   create table auth.users(id uuid primary key);
   create table coach_client_intake(client_key uuid primary key,creator_id uuid,phone text,dash uuid,invite uuid,birth_date date default '1990-01-01',issued_at timestamptz default now(),completed_at timestamptz default now(),verified boolean default true);
   create table coaching_orders(creator_id uuid,client_phone text,session_id text,state text,plan text,paid_through timestamptz);
   create table private.client_contact_requests(creator_id uuid,phone text,page_id uuid,status text,bound_at timestamptz,consent_at timestamptz,request_id uuid);
   create table public.published_pages(page_id uuid,content jsonb);
   create function private.progress_client(ticket uuid) returns uuid language sql as $$select client_key from public.coach_client_intake where dash=ticket$$;
   create function private.creator_manual_verified(c coach_client_intake) returns boolean language sql as $$select c.verified$$;
   insert into auth.users values ('${owner}');
   insert into published_pages values ('${page}','{"name":"Mathias"}');`);
  for(const [idx,client] of [a,b,minor,unpaid].entries()){
   const phone='+1555000000'+idx;
   await db.query('insert into coach_client_intake(client_key,creator_id,phone,dash,invite) values($1,$2,$3,$4,$5)',[client,owner,phone,dashboard(idx),intake(idx)]);
   await db.query("insert into private.client_contact_requests values($1,$2,$3,'verified',now(),now(),$4)",[owner,phone,page,uid(90+idx)]);
   if(idx<3)await db.query("insert into coaching_orders values($1,$2,$3,'active','year',now()+interval '1 day')",[owner,phone,'cs_live_'+idx]);
  }
  await db.query("update coach_client_intake set birth_date=current_date where client_key=$1",[minor]);
  await db.exec(await fs.readFile(new URL('../supabase/migrations/20261208170400_creator_offer_preferences.sql',import.meta.url),'utf8'));
  const rpc=async(...args)=>(await db.query('select client_creator_offer_preference($1,$2,$3,$4) as result',args)).rows[0].result;
  assert.deepEqual(await rpc(dashboard(0),'dashboard','read',null),{creator:'Mathias',disclosure,enabled:false,dismissed:false});
  assert.equal(await rpc(dashboard(0),'onboarding','enable',disclosure),null);
  assert.equal(await rpc(intake(0),'dashboard','enable',disclosure),null);
  assert.equal(await rpc(dashboard(0),'dashboard','enable','Fused with reminders'),null);
  assert.equal(await rpc(dashboard(2),'dashboard','enable',disclosure),null);
  assert.equal(await rpc(dashboard(3),'dashboard','read',null),null);
  assert.equal(await rpc(uid(500),'dashboard','enable',disclosure),null);
  assert.equal((await rpc(dashboard(0),'dashboard','dismiss',null)).dismissed,true);
  assert.equal((await rpc(dashboard(0),'dashboard','read',null)).enabled,false);
  assert.equal((await rpc(intake(1),'onboarding','enable',disclosure)).enabled,true);
  assert.equal((await rpc(intake(1),'onboarding','enable',disclosure)).enabled,true);
  assert.equal((await rpc(dashboard(0),'dashboard','read',null)).enabled,false);
  assert.equal((await rpc(dashboard(1),'dashboard','disable',null)).enabled,false);
  await db.query("update coach_client_intake set issued_at=now()-interval '3 days' where client_key=$1",[unpaid]);
  assert.equal(await rpc(intake(3),'onboarding','enable',disclosure),null);
  const audit=(await db.query('select client_id,creator_id,disclosure,source,enabled,saved_at from private.creator_offer_preference_events order by id')).rows;
  assert.equal(audit.length,2);assert.ok(audit[0].saved_at);assert.equal(audit[0].disclosure,disclosure);assert.equal(audit[0].creator_id,owner);
  assert.deepEqual(audit.map(x=>[x.client_id,x.source,x.enabled]),[[b,'onboarding',true],[b,'dashboard',false]]);
  assert.equal((await db.query("select has_table_privilege('anon','private.creator_offer_preference_events','select') as visible")).rows[0].visible,false);
 }finally{await db.close();}
});
test('compact choices stay separate, and “Not now” hides the dashboard prompt without turning on offers',async()=>{
 const {document}=parseHTML('<html><body></body></html>');
 globalThis.document=document;
 try{
  let onboarding=false;
  const state={creator:'Jess',disclosure:offerCopy('Jess'),enabled:false,dismissed:false};
  const control=offerCheckbox('Jess',false,value=>{onboarding=value;});
  assert.equal(control.input.checked,false);
  assert.match(control.label.textContent,/Jess/);
  let actions=[];
  const panel=dashboardOfferPreferences(state,async (...args)=>{actions.push(args);return {...state,dismissed:true};});
  document.body.append(panel);
  assert.match(panel.textContent,/Want occasional offers from Jess/);
  const dismiss=[...panel.querySelectorAll('button')].find(b=>b.textContent==='Not now');
  await dismiss.onclick();
  assert.deepEqual(actions,[['dismiss',null]]);
  assert.equal(document.body.firstElementChild.localName,'details');
  assert.equal(document.body.querySelector('input').checked,false);
  assert.equal(onboarding,false);
  const onboardingHtml=await fs.readFile(new URL('../onboarding/index.html',import.meta.url),'utf8');
  assert.match(onboardingHtml,/title.textContent='Optional texts'/);
  assert.match(onboardingHtml,/group.append\(title,reminders\)/);
  assert.match(onboardingHtml,/group.append\(offerCheckbox/);
  assert.match(onboardingHtml,/if\(offerOptIn && assignedTrainer/);
 }finally{delete globalThis.document;}
});
