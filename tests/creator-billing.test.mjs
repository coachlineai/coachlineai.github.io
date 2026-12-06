import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
const source=readFileSync(new URL('../supabase/functions/creator-billing/index.ts',import.meta.url),'utf8').replace(/^import .*;$/gm,'');
const ticket='11111111-1111-4111-8111-111111111111';
function fixture({ready=true,key='',record=true,birth='1994-01-01',photos=true,skipped=false,self=true}={}){
 let serve;const recorded=[],calls=[];
 const db={
   from(table){return {select(){return this},eq(){return this},not(){return this},gte(){return this},maybeSingle(){return {data:table==='coach_pricing'?null:record?{client_key:'client',creator_id:'creator',phone:'test',birth_date:birth,photo_consent_at:photos?'accepted':null,photo_skipped_at:skipped?'declined':null}:null}}}},
   rpc(name,args){if(name==='confirm_test_checkout')recorded.push(args);return {data:({launch_self_test:self,pilot_client_ready:ready,coach_has_paid_access:false,pilot_contact_line:'test-line',pilot_lifetime_quote:9999})[name]}}
 };
 const fetch=async(url,opts)=>{calls.push({url,opts});return Response.json({id:'cs_test_example',livemode:false,url:'https://checkout.stripe.com/c/pay/example'})};
 vm.runInNewContext(stripTypeScriptTypes(source),{liveBilling:()=>Response.json({live:true}),createClient:()=>db,fetch,URLSearchParams,Response,Deno:{env:{get:n=>n==='STRIPE_TEST_SECRET_KEY'?key:n==='STRIPE_TEST_WEBHOOK_SECRET'?'whsec_fixture':'sk_live_ignored'},serve:fn=>serve=fn}});
 return {recorded,calls,request:(action,extra={})=>serve(new Request('https://example.test',{method:'POST',body:JSON.stringify({ticket,action,plan:'year',expectedCents:3199,consent:true,...extra})}))};
}
test('only a completed, verified and consenting client can activate a sandbox plan',async()=>{
 for(const [settings,extra,status] of [[{record:false},{},403],[{ready:false},{},409],[{},{consent:false},409],[{},{expectedCents:1},409]]){
  const f=fixture(settings);assert.equal((await f.request('intake-simulate',extra)).status,status);assert.equal(f.recorded.length,0);
 }
 const f=fixture();assert.equal((await f.request('intake-simulate')).status,200);assert.equal(f.recorded[0].selected,'year');assert.equal(f.recorded[0].client,'client');assert.equal(f.calls.length,0);
});
test('hosted checkout uses a test key and the intake owner, equally for both recurring plans',async()=>{
 for(const [plan,expectedCents] of [['year',3199],['week',799]]){
  const f=fixture({key:'sk_test_fixture'});assert.equal((await f.request('intake-checkout',{plan,expectedCents,creator_id:'spoofed'})).status,200);
  const {opts}=f.calls[0];assert.equal(opts.headers.Authorization,'Bearer sk_test_fixture');assert.equal(opts.body.get('metadata[creator_id]'),'creator');assert.equal(opts.body.get('mode'),'subscription');assert.equal(f.recorded.length,0);
 }
});
test('live keys and legacy direct payment links cannot open checkout during the pilot',async()=>{
 const f=fixture({key:'sk_live_disabled'});
 for(const a of ['offer-checkout','intake-checkout'])assert.equal((await f.request(a)).status,409);
 assert.equal(f.calls.length,0);
});

test('checkout and payment simulation enforce adult eligibility and photo permission',async()=>{
 for(const action of ['intake-simulate','intake-checkout']){
   for(const settings of [{birth:null},{birth:new Date().toISOString().slice(0,10)},{photos:false}]){
     const f=fixture(settings);assert.equal((await f.request(action)).status,403);
     assert.equal(f.calls.length,0);assert.equal(f.recorded.length,0);
   }
 }
 assert.equal((await (await fixture({self:false,photos:false,skipped:true}).request('intake-prices')).json()).reviewPhotos,true);
 assert.deepEqual(await (await fixture({photos:false}).request('intake-prices')).json(),{reviewPhotos:true});
});

test('real clients must confirm live checkout, cannot simulate, and can request both recurring offers',async()=>{
 const f=fixture({self:false});
 assert.equal((await f.request('intake-simulate')).status,409);
 assert.equal((await f.request('intake-checkout')).status,409);
 for(const plan of ['year','week'])assert.equal((await (await f.request('intake-checkout',{plan,liveConsent:true})).json()).live,true);
 assert.equal(f.recorded.length,0);
});

test('retired lifetime checkout is blocked before contacting Stripe',async()=>{
 for(const self of [true,false]){const f=fixture({self}); assert.equal((await f.request('intake-checkout',{plan:'once',liveConsent:true})).status,400); assert.equal(f.calls.length,0);}
});

test('client-facing plans always request live billing, including a creator self-test number',async()=>{
 const f=fixture({self:true});
 assert.equal((await (await f.request('intake-prices',{liveCheckout:true})).json()).live,true);
 assert.equal((await f.request('intake-checkout',{liveCheckout:true})).status,409);
 assert.equal((await (await f.request('intake-checkout',{liveCheckout:true,liveConsent:true})).json()).live,true);
});
