import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {test} from 'node:test';
import vm from 'node:vm';

const load=file=>readFileSync(new URL('../supabase/functions/coaching-worker/'+file,import.meta.url),'utf8');
const days=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const meals=days.map(day=>day+': Breakfast: oats | Lunch: rice and beans | Snack: fruit | Dinner: lentils').join('\n');
const workouts=days.map((day,i)=>day+': '+(i%2?'Rest day':'Easy strength, 30 minutes')).join('\n');
async function runStarter(saved,sex='Male',style={},incomplete=false){
  const indicators=[],deliveries=[],requests=[],stored=[],plans=[];
  const client={client_key:'client',creator_id:'creator',phone:'test-recipient',first_name:'Sam',photo_consent_at:'2026-11-26',photo_saved_at:saved?new Date().toISOString():null,sex,birth_date:'1994-04-03',completed_at:'2026-11-26',coaching_processing_consent_at:'2026-11-26',coaching_paused:false,food_allergies:['Peanuts'],workout_styles:['Free weights'],session_length:'30 minutes'};
  const job={id:1,job_key:saved?'after-baseline':'starter',kind:'starter',client_id:'client',cursor_index:0,input:{}};
  const db={from(table){
    const q={
      select(){return q},is(){return q},eq(){return q},in(){return q},order(){return q},limit(){return {data:[]}},
      update(values){stored.push(values);return q},upsert(row){plans.push(row);return {data:null}},
      single(){return {data:table==='coach_client_intake'?client:table==='coach_preview_sessions'?{phone_line:null,published_style:style}:{id:1}}}
    };return q;
  },rpc(name,args){if(name==='coaching_delivery_step' && ['meal','workout'].includes(args.ty))plans.push({kind:args.ty,body:args.msg});return {data:({client_baseline_step:{trainer:"Sam’s trainer",prompt:"Send a starting photo"},valid_coaching_worker:true,claim_coaching_job:[job],pilot_contact_line:'test-line',coach_has_paid_access:true,pilot_client_ready:true,issue_client_progress_link:'test-only',coaching_delivery_step:null})[name]}}};
  let handler;
  const ctx=vm.createContext({createClient:()=>db,Buffer,URL,Response,AbortSignal,console,
    Deno:{env:{get:()=>undefined},serve:fn=>handler=fn},
    fetch:async(url,opts)=>{if(url.endsWith("/send-typing-indicator")){indicators.push(JSON.parse(opts.body));throw Error("indicator unavailable");}deliveries.push(JSON.parse(opts.body));return Response.json({message_handle:'ok'})}});
  const script=['../_shared/personality.ts','cycle.ts','trainer.ts','index.ts'].map(load).join('\n')
    .replace(/^import .*;$/gm,'').replaceAll('export ','');
  vm.runInContext(stripTypeScriptTypes(script),ctx);
  ctx.capture=async(parts)=>{requests.push(JSON.parse(parts[0].text));return {meal:meals,workout:incomplete?'Monday: Squats':workouts,review:''}};
  vm.runInContext('generate=capture',ctx);
  const result=await handler(new Request('https://example.invalid',{method:'POST',headers:{'x-worker-token':'fixture'}}));
  assert.equal(indicators[0].state,"start");assert.equal(indicators[0].from_number,"test-line");assert.equal(result.status,204);return {requests,plans,deliveries,stored};
}
test('adult introduction explains the required starting set and links to the guide',async()=>{
  const {requests,plans,deliveries,stored}=await runStarter(false);
  assert.deepEqual(plans,[]);assert.deepEqual(requests,[]);
  assert.match(deliveries[0].content,/AI coach for Sam’s trainer/);
  assert.match(deliveries[0].content,/starting photos are required before we build/);assert.match(deliveries[0].content,/photo-guide/);assert.ok(deliveries.every(m=>!m.content?.includes('Reply SKIP')));assert.doesNotMatch(deliveries[0].content,/PLAN OK/);
  assert.equal(stored.at(-1).state,'done');
});
test('saved baseline releases the profile-based meal and workout walkthrough',async()=>{
  const {requests,plans,deliveries,stored}=await runStarter(true);
  assert.deepEqual(requests[0].profile.food_allergies,['Peanuts']);
  assert.equal(requests[0].profile.session_length,'30 minutes');assert.equal(requests[0].profile.phone,undefined);
  assert.ok(deliveries.every(d=>d.from_number==='test-line'));
  assert.deepEqual(plans.filter(p=>['meal','workout'].includes(p.kind)).map(p=>[p.kind,p.body]),[['meal',meals],['workout',workouts]]);
  const today=new Intl.DateTimeFormat('en-US',{weekday:'long',timeZone:'UTC'}).format(new Date());
  assert.ok(deliveries[1].content.startsWith('🍽️ Meal plan · '+today));
  assert.match(deliveries[1].content,/• Breakfast: oats[\s\S]*• Dinner: lentils/);
  assert.match(deliveries[2].content,/^Does this meal plan work/);
  assert.ok(deliveries[4].content.startsWith('💪 Workout plan · '+today));
  assert.match(deliveries[4].content,/• (?:Easy strength|Rest day)/);
  assert.equal(deliveries[1].content.match(/Meal plan ·/g).length,1);assert.match(deliveries[5].content,/^Does this workout plan work/);assert.equal(deliveries.length,6);
  assert.equal(stored.at(-1).state,'done');
});

test('the Hip introduction uses the onboarding answer and respects custom greetings', async () => {
  const style = {tone:['Hip'],greetingExample:'Hey, whassup!'};
  for (const [sex,expected] of [['Male','Whassup bro!'],['Female','Hey, whassup!'],[null,'Hey, whassup!']]) {
    const {deliveries}=await runStarter(false,sex,style);
    assert.ok(deliveries[0].content.startsWith(expected));
  }
  const {deliveries}=await runStarter(false,'Female',{tone:['Hip'],greetingExample:'Welcome to the team!'});
  assert.ok(deliveries[0].content.startsWith('Welcome to the team!'));
});

test('an incomplete initial week is retried before either plan is saved or sent',async()=>{
  const r=await runStarter(true,'Male',{},true);
  assert.deepEqual(r.plans,[]);assert.deepEqual(r.deliveries,[]);
  assert.equal(r.stored.at(-1).state,'queued');
});
