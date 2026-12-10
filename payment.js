import {starterReceiptProof,starterRequest,validStarterOffer} from './starter-checkout.js?v=b000ea1b993c';
const el=id=>document.getElementById(id);
const params=new URLSearchParams(location.hash.slice(1));
const offers={
  once:{name:'Lifetime coaching',caption:'One payment for lifetime coaching access.',amount:9999},
  year:{name:'Annual coaching',caption:'Renews every year until canceled.',amount:3199},
  week:{name:'Weekly coaching',caption:'Renews every week until canceled.',amount:799}
};
const money=cents=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
const endpoint='https://kvpngwwaemdjwchslcov.supabase.co/functions/v1/checkout-status';
function button(label,handler){
  el('action').textContent=label;
  el('action').onclick=handler;
  el('action').hidden=false;
}
function order(plan,cents,preview,trial=false,starterOffer=null){
  const offer=offers[plan];
  if(!offer || !Number.isSafeInteger(cents))throw Error('Unknown plan');
  let rows;
  if(starterOffer){
    const {trialDays,firstCents,renewalCents}=starterOffer;
    if(plan!=='week'||preview||trialDays!==3||firstCents!==199||renewalCents!==799||
      (trial?cents!==0:![firstCents,renewalCents].includes(cents)))throw Error('Invalid starter payment');
    const first=money(firstCents), renewal=money(renewalCents);
    el('name').textContent=money(cents);
    if(trial){
      el('caption').textContent='No charge today. Cancel before your 3-day trial ends to avoid the first charge. Then '+first+' for the first paid week and '+renewal+'/week until canceled.';
      rows=[['3-day free trial',money(0)],['First paid week after trial',first],['Following weeks',renewal+' / week'],['Amount paid',money(0)]];
    }else{
      el('caption').textContent=cents===firstCents?first+' paid for the first paid week. Automatically renews at '+renewal+'/week until canceled.':renewal+' paid for this week. Automatically renews at '+renewal+'/week until canceled.';
      rows=[[cents===firstCents?'Weekly coaching · first paid week':'Weekly coaching · renewal',money(cents)],['Automatic renewal',renewal+' / week'],['Amount paid',money(cents)]];
    }
  }else{
    el('name').textContent=money(cents);
    el('caption').textContent=offer.caption;
    const launch=plan==='once' && cents===9999;
    rows=[[offer.name,launch?'$120.00':money(cents)]];
    if(launch)rows.push(['Launch discount','−$20.01']);
    rows.push([trial?'Due at signup':preview?'Demo total':'Amount paid',money(trial?0:cents)]);
    if(trial)el('caption').textContent='3 days free, then '+money(cents)+' per year until canceled.';
  }
  const list=el('totals');
  list.replaceChildren();
  for(const [name,amount] of rows){
    const row=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');
    dt.textContent=name;dd.textContent=amount;row.append(dt,dd);list.append(row);
  }
  list.hidden=false;
}
const intake=params.get('intake') || (params.has('preview') && sessionStorage.getItem('coachline-preview-line') ? sessionStorage.getItem('coachline-checkout-resume') : null);
const personalDemo=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(intake||'');
function publicDemoComplete(){
  el('heading').textContent='Checkout preview complete';
  el('message').textContent='Return to Messages and text JOIN for your personal payment link.';
  el('action').hidden=true;
  const coachLine=sessionStorage.getItem('coachline-preview-line');
  el('sms').href='sms:'+(/^\+[1-9]\d{7,14}$/.test(coachLine)?coachLine:'+16177106179');
  el('sms').hidden=false;
}
async function startDemoCoaching(){
  if(!el('consent').checked || el('action').disabled)return;
  el('action').disabled=true;
  el('message').textContent='Connecting your coaching conversation…';
  try{
    const response=await fetch('https://kvpngwwaemdjwchslcov.supabase.co/functions/v1/creator-billing',{
      method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',apikey:'sb_publishable_Ls2Da1rHiPIT8VR-9RbSGw_FkS_ofgL'},
      body:JSON.stringify({action:'intake-simulate',ticket:intake,consent:true,plan,expectedCents:Number(params.get('cents')||offers[plan].amount)})
    });
    const result=await response.json();
    if(!response.ok){el('message').textContent=result.error||'Couldn’t start your chat. Try again.';return;}
    const line=result.line;
    if(typeof line!=='string'||!/^\+[1-9]\d{7,14}$/.test(line))throw Error('link');
    el('heading').textContent='Your coaching chat is ready';
    el('message').textContent=result.active?'Your coaching plan is already active. You can return to Messages.':'Your coach is preparing your plan and will text you here when it’s ready. You can close this page. No charge was made.';
    el('action').hidden=true;
    el('consent-row').hidden=true;
    el('sms').href='sms:'+line;
    el('sms').hidden=false;
  }catch(error){
    el('message').textContent=error.message==='link'?'Open a fresh personal link from your coach to start this demo.':'Couldn’t connect your chat. Tap Simulate payment to try again.';
  }finally{el('action').disabled=false;}
}
async function confirmPayment(){
  el('action').hidden=true;
  el('heading').textContent='Checking your payment…';
  el('message').textContent='';
  try{
    const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',apikey:'sb_publishable_Ls2Da1rHiPIT8VR-9RbSGw_FkS_ofgL'},body:JSON.stringify({session:params.get('session')})});
    if(!response.ok)throw Error('Could not verify session');
    const result=await response.json();
    if(result.state==='active'){
      order(result.plan,result.amount,result.demo,result.trialing);
      if(result.introWeek===true&&result.plan==='week'&&!result.demo&&!result.trialing){
        if(result.amount===199)el('caption').textContent='$1.99 paid for the first week. Renews at $7.99 per week until canceled.';
        else if(result.amount===799)el('caption').textContent='$7.99 paid for this week. Renews weekly until canceled.';
      }
      if(result.demo){el('sample').hidden=false;el('back').href='./plans.html#preview';publicDemoComplete();return;}
      if(result.sandbox){
        el('heading').textContent='Test payment confirmed';
        el('message').textContent='Your coach will text you when your plan is ready. You can close this page. No money was charged.';
        if(/^\+[1-9]\d{7,14}$/.test(result.coachPhone)){el('sms').href='sms:'+result.coachPhone;el('sms').hidden=false;}
        return;
      }
      el('heading').textContent=result.trialing?'Your 3-day free trial has started':'Payment confirmed';
      el('message').textContent=result.refundByText===true && !result.trialing
        ? 'Text REFUND to your coach to get your latest payment back. Once refunded, your subscription ends and you’re back to 8 free AI replies a day.'
        : 'You’re on the team 🔥 Go back to Messages and tell your AI coach what you want to work on first.';
      if(/^\+[1-9]\d{7,14}$/.test(result.coachPhone)){
        el('sms').href='sms:'+result.coachPhone;el('sms').hidden=false;
      }
    }else if(result.state==='ended'){
      el('heading').textContent='This checkout is closed';
      el('message').textContent='You can review the available coaching plans.';
    }else{
      el('heading').textContent='Waiting for payment confirmation';
      el('message').textContent='Your payment is still processing. You can check its status here.';
      button('Check payment status',confirmPayment);
    }
  }catch{
    el('heading').textContent='Payment status unavailable';
    el('message').textContent='Check again before starting another payment.';
    button('Check again',confirmPayment);
  }
}
const starterSession=params.get('session');
let starterTicket=null;
try{starterTicket=starterReceiptProof(sessionStorage,starterSession);}catch{/* Preserve ordinary receipt when session storage is unavailable. */}
let starterStatus=null,starterBusy=false,cancelRequested=false;
const cancelPanel=el('starter-manage'),cancelOpen=el('starter-cancel'),cancelConfirm=el('starter-cancel-confirm'),cancelOkay=el('starter-cancel-ok');
function clearStarterReceipt(){
  starterStatus=null;
  el('action').hidden=true;el('sms').hidden=true;el('totals').hidden=true;el('starter-cancel-by-text').hidden=true;
  el('name').textContent='Coaching checkout';el('caption').textContent='';
  cancelPanel.hidden=true;cancelConfirm.hidden=true;cancelOpen.hidden=false;
}
function offerCancellation(status){
  if(status.canCancel!==true||!['pending','active'].includes(status.state))return;
  starterStatus=status;
  cancelOpen.textContent=status.state==='pending'?'Cancel starter setup online':'Cancel subscription online';
  cancelPanel.hidden=false;
}
async function displayStarterStatus(){
  clearStarterReceipt();
  el('heading').textContent=cancelRequested?'Checking cancellation…':'Checking starter checkout…';
  el('message').textContent='';
  try{
    const status=await starterRequest('status',{sessionId:starterSession,ticket:starterTicket},fetch);
    if(status.state==='ended'){
      el('heading').textContent=status.canceled===true?'Starter checkout canceled':'This starter checkout is closed';
      el('message').textContent=status.canceled===true
        ?'The cancellation is confirmed. No future starter charges will be made.'
        :'This starter checkout is no longer active.';
      return;
    }
    if(status.state==='pending'){
      el('heading').textContent=cancelRequested?'Cancellation not yet confirmed':'Finishing starter setup…';
      el('message').textContent=cancelRequested
        ?'Check your status before starting another checkout.'
        :'We’re verifying your starter setup. Your trial hasn’t been confirmed yet.';
      button('Check status again',checkStarterStatus);
      offerCancellation(status);
      return;
    }
    if(status.state!=='active'||status.plan!=='week'||!validStarterOffer(status.starterOffer))throw Error('Unverified starter status');
    if(status.trialing===true){
      if(!Number.isSafeInteger(status.trialEndsAt)||status.trialEndsAt<1||status.amount!==0)throw Error('Unverified trial');
    }else{
      const price=status.stage==='first_paid_week'?status.starterOffer.firstCents:status.stage==='weekly_renewal'?status.starterOffer.renewalCents:null;
      if(price===null||status.amount!==price)throw Error('Unverified charge');
    }
    order(status.plan,status.amount,false,status.trialing,status.starterOffer);
    el('heading').textContent=cancelRequested?'Cancellation not confirmed':status.trialing?'Your 3-day free trial has started':'Payment confirmed';
    const trialEnd=status.trialing?new Date(status.trialEndsAt*1000).toLocaleString(undefined,{dateStyle:'long',timeStyle:'short'}):null;
    el('message').textContent=cancelRequested
      ?'Your starter plan is still active. Check again before starting another checkout.'
      :trialEnd?'Your trial ends on '+trialEnd+'. Open Messages to talk with your AI coach.':'Open Messages to talk with your AI coach.';
    if(!cancelRequested&&/^\+[1-9]\d{7,14}$/.test(status.coachPhone||'')){
      el('sms').href='sms:'+status.coachPhone;el('sms').hidden=false;
    }
    el('starter-cancel-by-text').hidden=false;
    if(cancelRequested)button('Check cancellation status',checkStarterStatus);
    offerCancellation(status);
  }catch{
    clearStarterReceipt();
    el('heading').textContent=cancelRequested?'Cancellation could not be verified':'Starter checkout status unavailable';
    el('message').textContent='Check again before starting another checkout.';
    button('Check again',checkStarterStatus);
  }
}
async function checkStarterStatus(){
  if(starterBusy)return;
  starterBusy=true;
  try{await displayStarterStatus();}finally{starterBusy=false;}
}
cancelOpen.onclick=()=>{
  if(starterBusy||starterStatus?.canCancel!==true)return;
  cancelOpen.hidden=true;cancelConfirm.hidden=false;
  el('starter-cancel-details').textContent=starterStatus.state==='pending'
    ?'Cancel this setup so the starter trial does not begin.'
    :'Cancel future billing. Cancellation does not refund any payments already made.';
  cancelOkay.focus();
};
el('starter-cancel-keep').onclick=()=>{
  cancelConfirm.hidden=true;cancelOpen.hidden=false;cancelOpen.focus();
};
cancelOkay.onclick=async()=>{
  if(starterBusy||cancelConfirm.hidden||starterStatus?.canCancel!==true)return;
  starterBusy=true;cancelRequested=true;
  clearStarterReceipt();
  el('heading').textContent='Requesting cancellation…';
  el('message').textContent='We’ll check for confirmation before reporting that it’s canceled.';
  try{
    await starterRequest('cancel',{sessionId:starterSession,ticket:starterTicket,confirm:true},fetch).catch(()=>null);
    await displayStarterStatus();
  }finally{starterBusy=false;}
};
const plan=params.get('preview');
if(Object.hasOwn(offers,plan)){
  el('back').href='./plans.html#preview&plan='+plan;
  el('sample').hidden=false;
  order(plan,personalDemo?Number(params.get('cents')||offers[plan].amount):offers[plan].amount,true,false);
  el('heading').textContent='Preview your checkout';
  el('message').textContent='Try the confirmation step without entering payment details.';
  if(personalDemo){
    el('back').href='./plans.html#intake='+encodeURIComponent(intake);
    el('heading').textContent='Start your coaching demo';
    el('message').textContent='Simulate this payment to start your personalized coaching plan. No card or charge.';
    el('consent-row').hidden=false;
    button('Simulate payment',startDemoCoaching);
    el('action').disabled=!el('consent').checked;
    el('consent').onchange=()=>{el('action').disabled=!el('consent').checked;};
  }else button('Simulate payment',publicDemoComplete);
}else if(starterTicket)checkStarterStatus();
else if(params.has('session'))confirmPayment();
else{
  el('heading').textContent='Open your checkout link';
  el('message').textContent='Your payment confirmation is available from your completed checkout.';
}
