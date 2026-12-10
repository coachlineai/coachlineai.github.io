// Starter release freeze: ordinary checkout must not wait on a disabled offer.
const STARTER_OFFER_PUBLISHED=false;
import {rememberStarterReceipt,starterRequest,supportsStarterReceipts,validStarterOffer,validStarterTicket} from './starter-checkout.js?v=b000ea1b993c';
const billingTerms='paid-today-v1';
const params=new URLSearchParams(location.hash.slice(1));
const plans=document.querySelector('#plans'), pay=document.querySelector('#pay'), note=document.querySelector('#notice');
const demo=document.createElement('section');
demo.id='tester-preview';
demo.hidden=true;
demo.setAttribute('aria-label','Simulated checkout');
demo.innerHTML=`<div><small>TESTER</small><strong>Demo card •••• 4242</strong></div>
<div><span>Example price</span><span id="example-price"></span></div>
<div><strong>Amount due</strong><strong>$0.00</strong></div>`;
plans.after(demo);
const legacy=params.has('week');
const receiptStorage=()=>{try{return sessionStorage;}catch{return null;}};
let paymentOnly=params.has('pay');
let ticket=paymentOnly?params.get('pay'):params.get('intake'), offer=paymentOnly?null:params.get('offer');
try {
  if(ticket||offer){
    sessionStorage.setItem('coachline-text-payment',paymentOnly?ticket:'');
    sessionStorage.setItem('coachline-checkout-resume',paymentOnly?'':ticket||'');
    sessionStorage.setItem('coachline-offer-resume',offer||'');
  }else if(!location.hash || params.has('preview')){
    const resume=!params.has('preview')&&sessionStorage.getItem('coachline-text-payment');
    paymentOnly=!!resume;
    ticket=resume||sessionStorage.getItem('coachline-checkout-resume');
    offer=paymentOnly?null:sessionStorage.getItem('coachline-offer-resume');
  }
} catch { /* Personal links still work when browser storage is unavailable. */ }
let needsConsent=false, submitting=false, tester=false;
const consent=document.querySelector('#agree'), starterConsent=document.querySelector('#starter-agree');
const starterOptIn=document.querySelector('#starter-optin'), starterAck=document.querySelector('#starter-ack');
consent.onchange=starterConsent.onchange=()=>showTerms();
const requestedPlan=params.get('plan');
let weekOffer=null;
let prices, starterOffer=null, available=false, selected=requestedPlan==='week'?'week':'year', selectedByClient=false;
const currency=cents=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
const titles={year:'Annual coaching',week:'Weekly coaching'};
function checkoutUrl(value){
  try{const url=new URL(value);return url.origin==='https://checkout.stripe.com' && /^\/(c|g)\/pay\/[^/]+/.test(url.pathname) ? url.href : null;}catch{return null;}
}
async function billing(action,extra={}){
  const r=await fetch('https://kvpngwwaemdjwchslcov.supabase.co/functions/v1/creator-billing',{
    method:'POST',headers:{'Content-Type':'application/json',apikey:'sb_publishable_Ls2Da1rHiPIT8VR-9RbSGw_FkS_ofgL'},
    body:JSON.stringify({action:(paymentOnly?'text-':offer?'offer-':'intake-')+action,ticket,offer,liveCheckout:true,...extra})
  });
  const data=await r.json();
  if(!r.ok)throw Object.assign(new Error(data.error||'Couldn’t load your coach’s plans.'),{changed:data.changed});
  return data;
}
// Only the checkout service can authorize this price on a personal text link.
// Unrecognized terms block checkout instead of silently switching to the regular amount.
function readWeekOffer(result){
  const q=result.weekOffer;
  if(q==null)return null;
  if(!paymentOnly||result.prices?.week!==799||q.approved!==true||q.firstCents!==199||
     q.days!==7||q.currency!=='usd'||q.trialDays!==0||typeof q.afterWeek!=='string'||
     !/^((Then |Automatically )?renews at \$7\.99 (a|per) week until cancel(?:l)?ed\.|Access ends after (seven|7) days\. No automatic renewal\.)$/i.test(q.afterWeek))
    throw Error('These terms have changed. Ask your coach for a new link.');
  return q;
}
const selectedWeek=()=>selected==='week'?weekOffer:null;
const selectedStarter=()=>selected==='week'?starterOffer:null;
function canCheckout(){return available&&!submitting&&(!needsConsent||consent.checked)&&(!(selectedStarter()||(!tester&&selectedWeek()))||starterConsent.checked);}
function showTerms(){
  if(!prices)return;
  const starter=selectedStarter();
  const amount=currency(prices[selected]);
  const terms=document.querySelector('#terms');
  const intro=selectedWeek();
  starterOptIn.hidden=(!starter&&!intro)||!available||tester;
  if(tester){
    starterAck.textContent='';
    terms.textContent='Demo only. No charge today and no subscription or renewal.';
    document.querySelector('#example-price').textContent=intro?'$1.99 first week (example only)':amount+(selected==='year'?' / year':' / week');
    pay.textContent='Simulate payment';
  }else if(intro){
    terms.textContent='$1.99 due today for seven days. '+intro.afterWeek;
    starterAck.textContent='I agree to pay $1.99 today. '+intro.afterWeek;
    pay.textContent='Continue to Stripe · $1.99 today';
  }else if(starter){
    const first=currency(starter.firstCents), renewal=currency(starter.renewalCents);
    terms.textContent='3 days free, $0 today. Card required. Cancel before the trial ends to avoid the first charge. Then '+first+' for the first paid week and '+renewal+'/week after that until canceled.';
    starterAck.textContent='I agree to start a 3-day free trial with a card on file. Unless I cancel before it ends, I’ll pay '+first+' for the first paid week, then '+renewal+' every week until I cancel. Text CANCEL SUBSCRIPTION to your coach’s number to cancel.';
    pay.textContent='Start 3 days free ($0 today)';
  }else{
    starterAck.textContent='';
    terms.textContent=selected==='year'?amount+' billed today. Renews annually until canceled.':amount+' billed weekly starting today. Renews until canceled.';
    pay.textContent='Continue to payment';
  }
  pay.disabled=!canCheckout();
}
function draw(){
  plans.replaceChildren();
  for(const id of ['year','week']){
    const starter=id==='week'?starterOffer:null;
    const amount=prices[id];
    if(!Number.isInteger(amount)||amount<50)continue;
    const card=document.createElement('div');
    card.className='card';
    card.innerHTML='<label><input type="radio" name="plan"><strong></strong><small></small><b class="amount"></b></label>';
    card.querySelector('strong').textContent=titles[id];
    const label=card.querySelector('label');
    const detail=card.querySelector('small');
    detail.textContent=tester?'Example price':starter?'3 days free. Card required. '+currency(starter.firstCents)+' for the first paid week, then '+currency(starter.renewalCents)+'/week until canceled.':id==='year'?'Billed yearly':'Billed weekly';
    const intro=id==='week'?weekOffer:null;
    if(intro)detail.textContent=tester?'Example only. No charge or renewal.':intro.afterWeek;
    if(id==='year'){
      detail.className='annual';
      if(!tester&&Number.isInteger(prices.reference) && prices.reference>amount){
        const reference=document.createElement('s');
        reference.setAttribute('aria-label','Annual reference price '+currency(prices.reference));
        reference.textContent=currency(prices.reference);
        label.insertBefore(reference,label.lastElementChild);
      }
    }else label.lastElementChild.style.marginTop='auto';
    const unit=document.createElement('span');
    unit.textContent=intro?' first week':starter?' today':id==='year'?' / year':' / week';
    card.querySelector('.amount').append(intro?'$1.99':starter?'$0':currency(amount),unit);
    const radio=card.querySelector('input');
    radio.value=id;
    radio.checked=id===selected;
    radio.onchange=()=>{selected=id;selectedByClient=true;starterConsent.checked=false;showTerms();};
    plans.append(card);
  }
  showTerms();
}
let waitingForVerification=false;
let checkingVerification=false;
async function refreshVerification(){
  if(!waitingForVerification || checkingVerification || document.hidden)return;
  checkingVerification=true;
  try{await load();}catch{note.textContent='Couldn’t check verification. We’ll try again shortly.';}
  finally{checkingVerification=false;}
}
setInterval(refreshVerification,15000);
document.addEventListener('visibilitychange',refreshVerification);
async function load(){
  available=false;pay.disabled=true;
  if(legacy){
    throw Error('Text JOIN for your current payment link.');
  }else if(ticket||offer){
    const result=await billing('prices');
    const simulation=result.tester===true && result.simulation===true && result.live!==true;
    if(simulation!==tester)consent.checked=false;
    tester=simulation;
    demo.hidden=!tester;
    document.querySelector('h1').textContent=tester?'Tester checkout':'Choose your plan';
    waitingForVerification=Boolean(result.verificationPending);
    document.querySelector('#retry').hidden=!waitingForVerification;
    if(result.reviewPhotos){
      if(!paymentOnly){location.replace('./onboarding/#review='+encodeURIComponent(ticket)+'&next=plans');return 'redirecting';}
      available=false;pay.hidden=true;pay.disabled=true;
      note.textContent='Return to Messages and text JOIN for a fresh payment link.';return;
    }
    const messages=document.querySelector('#messages');
    const hasLine=/^\+[1-9]\d{7,14}$/.test(result.coachPhone);
    if(hasLine)messages.href='sms:'+result.coachPhone;
    if(result.active){
      available=false;prices=null;starterOffer=null;starterOptIn.hidden=true;
      document.querySelector('#optin').hidden=true;plans.replaceChildren();pay.hidden=true;
      document.querySelector('#terms').textContent='';
      note.textContent='Your coaching plan is active. Return to your conversation to get started.';
      messages.hidden=!hasLine;return;
    }
    if(!tester && (result.live!==true || result.tester || result.simulation))throw Error('Checkout is unavailable. Reopen your personal link from Messages.');
    if(!tester && result.billingTerms!==billingTerms){
      available=false;prices=null;pay.disabled=true;consent.checked=false;
      plans.replaceChildren();document.querySelector('#terms').textContent='';
      throw Error('Please refresh to see the latest prices before paying.');
    }
    // Leave ordinary pricing intact; only the private Edge Function can authorize this offer.
    let nextStarter=null;
    if(!paymentOnly&&!tester&&STARTER_OFFER_PUBLISHED&&!offer&&validStarterTicket(ticket)&&result.available===true&&!result.verificationPending&&result.prices?.week===799&&supportsStarterReceipts(receiptStorage())){
      const starterQuote=await starterRequest('quote',{ticket},fetch).catch(()=>null);
      if(starterQuote?.eligible!==false&&validStarterOffer(starterQuote?.starterOffer))nextStarter=starterQuote.starterOffer;
    }
    const nextWeek=readWeekOffer(result);
    if(nextWeek?.afterWeek!==weekOffer?.afterWeek){
      starterConsent.checked=false;
      consent.checked=false;
      if(nextWeek&&!selectedByClient)selected='week';
    }
    weekOffer=nextWeek;
    prices=result.prices;available=result.available;
    if(Boolean(nextStarter)!==Boolean(starterOffer))starterConsent.checked=false;
    if(!selectedByClient&&!requestedPlan&&!starterOffer&&nextStarter)selected='week';
    starterOffer=nextStarter;
    needsConsent=available;document.querySelector('#optin').hidden=!needsConsent;
    if(result.verificationPending){note.textContent='Your number is still being verified. Your checkout will unlock here automatically.';document.querySelector('#retry').hidden=false;draw();return;}
    document.querySelector('#messages').hidden=available||!hasLine;
    note.textContent=tester?'Example checkout only. No card information is collected.':available?'Secure payment through Stripe.':(ticket?'Your profile is saved. ':'')+'Your coach is still setting up payments.';
  }else{
    document.querySelector('main').innerHTML='<header><div><h1>Open your personal payment link</h1><p>Return to your coaching conversation in Messages and tap the link from your coach to continue.</p></div></header>';
    return;
  }
  draw();
}
pay.onclick=async()=>{
  if(!canCheckout())return;
  const starter=selectedStarter();
  const intro=selectedWeek();
  const quoteFields=intro?{billingTerms:'text-seven-days-v1',expectedCents:199,expectedAfterWeek:intro.afterWeek,weekConsent:tester||starterConsent.checked}:{expectedCents:prices[selected]};
  const request={billingTerms,plan:selected,...quoteFields,consent:consent.checked,liveConsent:consent.checked,
    ...(starter?{starter:true,expectedTrialDays:starter.trialDays,expectedFirstCents:starter.firstCents,starterConsent:starterConsent.checked}:{})};
  submitting=true;pay.disabled=true;plans.disabled=true;note.textContent=tester?'Simulating payment…':'Opening Stripe…';
  try{
    if(tester){
      const result=await billing('simulate',{plan:selected,...quoteFields,consent:consent.checked,liveCheckout:false});
      if(result.simulation!==true || result.confirmed!==true || result.chargedCents!==0)throw Error('Couldn’t confirm the simulation. Try again.');
      available=false;pay.hidden=true;
      document.querySelector('#optin').hidden=true;
      document.querySelector('h1').textContent='Simulation complete';
      document.querySelector('#terms').textContent='No payment or subscription was created.';
      note.textContent='You paid $0.00. Return to Messages to continue coaching.';
      const messages=document.querySelector('#messages');
      if(/^\+[1-9]\d{7,14}$/.test(result.line)){messages.href='sms:'+result.line;messages.hidden=false;}
      return;
    }
    const storage=starter?receiptStorage():null;
    if(starter&&!supportsStarterReceipts(storage))throw Error('This tab can’t save your starter receipt. Allow session storage before opening Stripe.');
    const result=starter?await starterRequest('open',{ticket,...request},fetch):await billing('checkout',request);
    const url=checkoutUrl(result.url);if(!url)throw Error('Ask your coach for a new checkout link.');
    if(starter){
      const hostedSession=new URL(url).pathname.split('/')[3];
      if(result.state!=='setup'||hostedSession!==result.sessionId||!rememberStarterReceipt(storage,result.sessionId,ticket)){
        throw Error('Couldn’t save your private starter receipt. No checkout was opened.');
      }
    }
    location.assign(url);
  }catch(err){
    if(err.changed){
      available=false;consent.checked=false;starterConsent.checked=false;
      await load().catch(()=>{document.querySelector('#retry').hidden=false;});
      if(starter&&!selectedStarter())consent.checked=false;
    }
    note.textContent=err.message;submitting=false;plans.disabled=false;showTerms();
  }
};
window.addEventListener('pageshow',event=>{
  if(event.persisted && available){
    submitting=false;starterConsent.checked=false;showTerms();plans.disabled=false;note.textContent='';
  }
});
load().catch(err=>{
  note.textContent=err.message;
  document.querySelector('#retry').hidden=false;
  pay.disabled=true;
}).then(state=>{
  if(state==='redirecting')return;
  document.querySelector('#loading').hidden=true;
  document.querySelector('main').hidden=false;
});
