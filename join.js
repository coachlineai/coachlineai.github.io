import {messageHref} from './page-message.js?v=directory1';
import {savedRegistration,rememberRegistration,forgetRegistration} from './registration-memory.js';
import {db,publicDb} from './supabase-client.js';
import {countryOptions,registrationNumber} from './vendor/join-phone.js';
import {setupCountryPicker} from './join-country-picker.js';
const id=s=>document.getElementById(s);
const params=new URLSearchParams(location.search);
const privateTest=params.has('test');
const slug=params.get(privateTest?'test':'coach');
const directTicket=privateTest?null:new URLSearchParams(location.hash.slice(1)).get('direct');
if(privateTest && !(await db.auth.getUser()).data.user){
  location.replace('signin.html?test='+encodeURIComponent(slug||''));
}
const page=privateTest ? await db.from('creator_pages').select('draft').eq('slug',slug||'').maybeSingle()
  : await publicDb.from('published_pages').select('content').eq('slug',slug||'').maybeSingle();
const name=(privateTest?page.data?.draft:page.data?.content)?.name?.trim();
if(!name){id('signup').hidden=true;id('status').textContent=privateTest?'Sign in with the creator account that owns this QR code.':'Open the link on your coach’s published page.';}
else {
  id('heading').textContent = 'Start coaching with ' + name;
  id('signup').hidden=false;
  if(!privateTest){
    id('setup-reminder-copy').textContent='Text me up to two reminders if I don’t finish signing up for '+name+'’s coaching. Reply STOP anytime.';
    id('setup-reminder-choice').hidden=false;
    id('setup-reminders').checked=false;
  }
  if(directTicket){
    id('mobile-label').hidden=true;
    id('mobile').disabled=true;
    id('intro').textContent='You’ve already texted your coach. Confirm your age and messaging permission to start your personal onboarding.';
    id('submit').textContent='Continue to onboarding';
    id('country').disabled=true;
  }else{
    id('signup').hidden=Boolean(savedRegistration(slug,privateTest));
    setupCountryPicker(countryOptions());
    if(!privateTest && !id('signup').hidden){
      publicDb.rpc('page_message_entry',{page_slug:slug}).then(({data})=>{
        const href=messageHref(data);
        if(!href || id('signup').hidden)return;
        id('existing-chat').href=href;
        id('returning-client').hidden=false;
      }).catch(()=>{});
    }
  }
}

let timer;
let polls=0;
async function check(ref) {
  const {data:line} = await publicDb.rpc('client_registration_line',{browser_ref:ref});
  if (/^\+[1-9]\d{7,14}$/.test(line)) {
    const {data:greeting} = await (privateTest ? db : publicDb).rpc('client_registration_greeting',{browser_ref:ref});
    if (greeting) {
      id('status').textContent = 'Open Messages to continue with your coach.';
      const message = id('message');
      message.href = 'sms:' + line + '?body=' + encodeURIComponent(greeting);
      message.textContent = 'Open Messages';
      message.onclick = null;
      message.hidden = false;
      return;
    }
  }
  if (++polls < 12) {
    timer = setTimeout(() => check(ref), 10000);
    return;
  }
  id('status').textContent = 'Messaging setup is taking longer than usual. Check again here in a moment.';
  const retry = id('message');
  retry.textContent = 'Check messaging setup';
  retry.href = '#';
  retry.hidden = false;
  retry.onclick = event => {
    event.preventDefault();
    polls = 0;
    retry.hidden = true;
    check(ref);
  };
}
function resume(ref) {
  id('signup').hidden=true;
  id('intro').hidden=true;
  id('returning-client').hidden=true;
  id('switch-number').hidden=false;
  id('heading').textContent='Message '+name;
  id('status').textContent='Checking your messaging setup…';
  return check(ref);
}
id('switch-number').onclick=e=>{
  e.preventDefault();
  forgetRegistration(slug,privateTest);
  location.reload();
};
const saved=name && !directTicket && savedRegistration(slug,privateTest);
if(saved)void resume(saved);
id('signup').onsubmit=async e=>{
  e.preventDefault();
  const reminderChoice=!privateTest && id('setup-reminders').checked===true;
  const reminderArgs=reminderChoice?{reminder_version:'setup-reminders-v1'}:{};
  if(directTicket){
    id('submit').disabled=true;
    try {
      const ref=crypto.randomUUID();
      const {data,error}=await publicDb.rpc(reminderChoice?'accept_direct_invite_with_reminder_choice':'accept_direct_coaching_invite_with_visit',{browser_ref:ref,ticket:directTicket,page_slug:slug,consent:id('agree').checked,old_enough:id('age').checked,...reminderArgs});
      if(error||!data)throw Error();
      rememberRegistration(slug,ref);
      location.replace('./onboarding/#'+encodeURIComponent(data));
    }catch{
      id('status').textContent='Couldn’t open onboarding. Try again or text your coach for a fresh link.';
      id('submit').disabled=false;
    }
    return;
  }
  const mobile=registrationNumber(id('country').value,id('mobile').value);
  if(!mobile){id('status').textContent='Check the selected country and enter your mobile number.';return;}
  id('submit').disabled=true;
  const ref=crypto.randomUUID();
  const {error}=await (privateTest?db:publicDb).rpc(privateTest?'request_creator_self_test':reminderChoice?'request_client_messaging_with_reminder_choice':'request_client_messaging',{page_slug:slug,mobile,consent:id('agree').checked,old_enough:id('age').checked,browser_ref:ref,...reminderArgs});
  if(error){id('status').textContent=privateTest && error.message.includes('signup mobile')?'Use the mobile number registered with this creator account.':'Messaging setup could not start. Please try again.';id('submit').disabled=false;return;}
  rememberRegistration(slug,ref,privateTest);
  clearTimeout(timer);await resume(ref);
};
