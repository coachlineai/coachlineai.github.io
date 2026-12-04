import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {transform} from 'esbuild';
const script=await readFile(new URL('../supabase/functions/_shared/call-script.ts',import.meta.url),'utf8');
const moduleFor=async source=>import('data:text/javascript;base64,'+Buffer.from((await transform(source,{loader:'ts',format:'esm'})).code).toString('base64'));
const {clockAction,callTime}=await moduleFor(script);
const contact=await readFile(new URL('../supabase/functions/_shared/call-contact.ts',import.meta.url),'utf8');
const {callEmailTag}=await moduleFor(contact);
test('spoken and checkout emails match only within the same creator account',async()=>{
  const tag=await callEmailTag('creator-a',' Member@Example.COM ');
  assert.match(tag,/^[0-9a-f]{64}$/);
  assert.equal(tag,await callEmailTag('creator-a','member@example.com'));
  assert.notEqual(tag,await callEmailTag('creator-b','member@example.com'));
  for (const invalid of [null,{},'missing-domain@','two@@example.com']) assert.equal(await callEmailTag('creator-a',invalid),null);
});
test('call timer offers once the last thirty seconds begin and ends at the boundary',()=>{
  const end=callTime.includedSeconds*1000;
  assert.equal(clockAction(end,149999).action,'coach');
  assert.equal(clockAction(end,150000).action,'offer');
  assert.equal(clockAction(end,175000).action,'goodbye');
  assert.equal(clockAction(end,180000).action,'hang_up');
  assert.equal(clockAction(end+180000,180000).remaining,180);
});
const payment=await readFile(new URL('../supabase/functions/_shared/call-payment.ts',import.meta.url),'utf8');
const {paidCallOffer}=await moduleFor(payment.replace("import {callTime} from './call-script.ts';",script));
test('only an explicitly linked one-time USD 1.99 paid live checkout grants time',()=>{
 const id='2fb1c9f0-599a-43ff-b425-e106909884a5';
 const s={metadata:{coachline_call_offer:id},client_reference_id:id,livemode:true,mode:'payment',payment_status:'paid',currency:'usd',amount_total:199};
 assert.equal(paidCallOffer(s),id);
 for(const patch of [{metadata:{}},{livemode:false},{mode:'subscription'},{payment_status:'unpaid'},{currency:'cad'},{amount_total:198},{client_reference_id:'other'}]) assert.equal(paidCallOffer({...s,...patch}),null);
});
