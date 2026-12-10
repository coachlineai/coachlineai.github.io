import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const checkout=readFileSync(new URL('../plans.js',import.meta.url),'utf8').replace(/^import .*;$/gm,'');
class Field {
  items=[];style={};nodes={};lastElementChild={style:{}};
  querySelector(key){return this.nodes[key]??=new Field();}
  append(...items){this.items.push(...items);}
  replaceChildren(){this.items=[];}
  after(){}
  setAttribute(){}
  insertBefore(item){this.reference=item.textContent;}
}
async function mount(terms='paid-today-v1',hash='#intake=11111111-1111-4111-8111-111111111111',quote={},storage=new Map()){
 const document=new Field(),requests=[];
 document.addEventListener=()=>{};
 document.createElement=()=>new Field();
 const fetch=async(_,options)=>{
   const body=JSON.parse(options.body);requests.push(body);
   if(['text-prices','intake-prices'].includes(body.action))return Response.json({live:true,billingTerms:terms,available:true,prices:{year:3199,week:799,reference:38388},...quote});
   return Response.json({error:'No real payments in tests'},{status:409});
 };
 vm.runInNewContext(checkout,{document,location:{hash},sessionStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},window:{addEventListener(){}},setInterval(){},URLSearchParams,URL,fetch});
 await new Promise(resolve=>setImmediate(resolve));
 return {get:s=>document.querySelector('#'+s),requests};
}
test('plan picker keeps crossed annual amount, paid terms, consent and correct weekly payload',async()=>{
 const {get,requests}=await mount();
 const cards=get('plans').items;
 assert.equal(cards.length,2);assert.equal(cards[0].querySelector('label').reference,'$383.88');
 assert.deepEqual(cards.map(c=>c.querySelector('.amount').items[0]),['$31.99','$7.99']);
 assert.equal(get('pay').disabled,true);assert.match(get('terms').textContent,/\$31\.99 billed today\. Renews annually/);
 assert.equal(get('starter-optin').hidden,true);
 get('agree').checked=true;get('agree').onchange();
 assert.equal(get('pay').disabled,false);
 cards[1].querySelector('input').onchange();
 assert.match(get('terms').textContent,/7.99 billed weekly starting today/);
 await get('pay').onclick();
 assert.equal(requests[1].expectedCents,799);assert.equal(requests[1].billingTerms,'paid-today-v1');
 assert.equal(requests[1].plan,'week');assert.equal(requests[1].liveConsent,true);
});
test('a quote with old or missing billing terms cannot reach checkout',async()=>{
 for(const quote of [{billingTerms:'trial'},{billingTerms:null},{billingTerms:undefined}]){
  const {get,requests}=await mount(undefined,undefined,quote);
  assert.equal(get('pay').disabled,true);assert.match(get('notice').textContent,/refresh/);
  get('agree').checked=true;get('agree').onchange();await get('pay').onclick();
  assert.equal(requests.length,1);
 }
});
test('ambiguous mode fails closed',async()=>{
 const {get}=await mount(undefined,undefined,{simulation:true,tester:true,live:true});
 assert.equal(get('pay').disabled,true);assert.match(get('notice').textContent,/unavailable/);
});

test('payment link and canceled checkout resume the same payment-only path with no onboarding redirect',async()=>{
 const key='11111111-1111-4111-8111-111111111111',storage=new Map();
 for(const hash of ['#pay='+key,'']){
   const {get,requests}=await mount(undefined,hash,{},storage);
   assert.equal(requests[0].action,'text-prices');assert.equal(requests[0].ticket,key);
   assert.equal(get('plans').items.length,2);
   get('agree').checked=true;get('agree').onchange();
   await get('pay').onclick();
   assert.equal(requests[1].action,'text-checkout');assert.equal(requests[1].expectedCents,3199);
   assert.equal(requests[1].billingTerms,'paid-today-v1');assert.equal(requests[1].ticket,key);assert.equal(requests[1].liveConsent,true);
 }
 assert.equal(storage.get('coachline-checkout-resume'),'');

});
test('a text payment link with missing permissions returns the client to Messages without opening a form',async()=>{
 const {get,requests}=await mount(undefined,'#pay=11111111-1111-4111-8111-111111111111',{reviewPhotos:true});
 assert.match(get('notice').textContent,/Messages and text JOIN/);
 assert.equal(get('pay').disabled,true);assert.equal(get('pay').hidden,true);
 assert.equal(requests.length,1);
});

test('an existing subscription never gets a second checkout prompt',async()=>{
 const {get,requests}=await mount(undefined,undefined,{active:true,billingTerms:undefined});
 assert.equal(get('pay').hidden,true);
 assert.match(get('notice').textContent,/active/);
 await get('pay').onclick();
 assert.equal(requests.length,1);
});

test('tester page only attempts a simulation',async()=>{
 const {get,requests}=await mount(undefined,'#pay=11111111-1111-4111-8111-111111111111',{simulation:true,tester:true,live:false,billingTerms:undefined});
 assert.match(get('terms').textContent,/No charge/);
 get('agree').checked=true;get('agree').onchange();
 await get('pay').onclick();
 assert.equal(requests[1].action,'text-simulate');assert.equal(requests[1].liveCheckout,false);
});
