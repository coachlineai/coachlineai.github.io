import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {test} from 'node:test';
import vm from 'node:vm';

const source=readFileSync(new URL('../supabase/functions/creator-billing/live.ts', import.meta.url),'utf8')
  .replace(/^import .*;$/m,'').replace('export async function','async function');
const mathias='2f6745cc-a8bc-4cfc-a309-6d0a76983574';
const platform='acct_1UepI00MLlbZWRqc';

async function checkout(creator, plan, returnedAccount=platform, consent=true) {
  let fields, recorded;
  const db={
    auth:{admin:{getUserById:async()=>({data:{user:{email:'creator@example.test'}}})}},
    rpc(name,args){assert.equal(name,'record_coaching_consent');recorded=args;return {error:null}},
    from(table){return {
      select(){return this},eq(){return this},
      maybeSingle(){return {data:table==='creator_stripe_accounts' && creator!==mathias?{account_id:'acct_creator'}:null}},
      upsert(){return {error:null}}
    }}
  };
  const fetch=async (url,opts)=>{
    if(url.endsWith('/checkout/sessions')){
      fields=opts.body;
      return Response.json({livemode:true,id:'cs_live_fixture',url:'https://checkout.stripe.com/example'});
    }
    assert.equal(url,'https://api.stripe.com/v1/'+(creator===mathias?'account':'accounts/acct_creator'));
    return Response.json({id:returnedAccount,charges_enabled:true,payouts_enabled:true,capabilities:{transfers:'active'},
      settings:{payouts:{schedule:{interval:'monthly',monthly_anchor:15}}}});
  };
  const run=vm.runInNewContext(stripTypeScriptTypes(source)+'\nliveBilling',{
    createClient:()=>db,Response,URLSearchParams,fetch,crypto,TextEncoder,
    Deno:{env:{get:n=>n==='STRIPE_SECRET_KEY'?'sk_live_fixture':'fixture'}}
  });
  const response=await run(new Request('https://example.test'),{action:'intake-checkout',consent,liveConsent:true,plan,expectedCents:{once:9999,year:3199,week:799}[plan],creator_id:mathias},{creator_id:creator,phone:'fixture',client_key:'fixture'});
  return {status:response.status,fields,recorded};
}

test('Mathias coaching sales stay on the verified platform account',async()=>{
  for (const plan of ['week','year']){
    const {status,fields}=await checkout(mathias,plan);
    assert.equal(status,200);
    assert.equal(fields.get('metadata[creator_id]'),mathias);
    assert.equal(fields.get('subscription_data[trial_period_days]'),plan==='year'?'3':null);
    assert.ok(![...fields.keys()].some(key=>key.includes('transfer_data')));
  }
  assert.equal((await checkout(mathias,'week','acct_elsewhere')).status,409);
});

test('other creators retain destination charges even when the request claims to be Mathias',async()=>{
  for(const [plan,cents] of [['week','80'],['year','80']]){
    const {status,fields}=await checkout('other',plan);
    assert.equal(status,200);
    const prefix=plan==='once'?'payment_intent_data':'subscription_data';
    assert.equal(fields.get(prefix+'[transfer_data][destination]'),'acct_creator');
    assert.equal(fields.get(prefix+'[transfer_data]['+(plan==='once'?'amount':'amount_percent')+']'),cents);
  }
});

test('live trial checkout persists explicit coaching consent before returning the payment link',async()=>{
  const accepted=await checkout(mathias,'year');
  assert.equal(accepted.recorded.client,'fixture');
  assert.equal(accepted.recorded.enabled,true);
  assert.equal(accepted.recorded.handle,'live-checkout-cs_live_fixture');
  const declined=await checkout(mathias,'year',platform,false);
  assert.equal(declined.status,409);
  assert.equal(declined.recorded,undefined);
  assert.equal(declined.fields,undefined);
});
