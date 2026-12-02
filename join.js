import {db,publicDb} from './supabase-client.js';
import {normalizeCreatorPhone} from './creator-contact.js';
const id=s=>document.getElementById(s);
const params=new URLSearchParams(location.search);
const privateTest=params.has('test');
const slug=params.get(privateTest?'test':'coach');
if(privateTest && !(await db.auth.getUser()).data.user){
  location.replace('signin.html?test='+encodeURIComponent(slug||''));
}
const page=privateTest ? await db.from('creator_pages').select('draft').eq('slug',slug||'').maybeSingle()
  : await publicDb.from('published_pages').select('content').eq('slug',slug||'').maybeSingle();
const name=(privateTest?page.data?.draft:page.data?.content)?.name?.trim();
if(!name){id('signup').hidden=true;id('status').textContent=privateTest?'Sign in with the creator account that owns this QR code.':'Open the link on your coach’s published page.';}
else {
  id('heading').textContent = 'Start coaching with ' + name;
  prefillCreatorPhone().catch(() => {});
}

async function prefillCreatorPhone() {
  const session = await db.auth.getSession();
  if (!session.data.session) return;
  const owned = await db.from('creator_pages').select('id').eq('slug', slug).maybeSingle();
  if (!owned.data) return;
  const {data} = await db.auth.getUser();
  const phone = data.user?.user_metadata?.creator_contact_phone;
  const field = id('mobile');
  if (typeof phone === 'string' && !field.value && document.activeElement !== field)
    field.value = normalizeCreatorPhone(phone) || '';
}
let waitlist=false;
function showWaitlist(){
  waitlist=true;
  id('heading').textContent='Join the coaching waitlist';
  id('submit').textContent='Join waitlist';
  id('agree-copy').textContent=' I agree to let Coachline keep my number and contact me about an opening.';
  id('agree').checked=false;
  id('status').textContent='All eight spots are reserved. Joining the waitlist is free.';
}
if(name && !privateTest && (await publicDb.rpc('launch_is_full',{page_slug:slug})).data)showWaitlist();
let timer;
let polls=0;
async function check(ref) {
  const {data:line} = await publicDb.rpc('client_registration_line',{browser_ref:ref});
  if (/^\+[1-9]\d{7,14}$/.test(line)) {
    const {data:greeting} = privateTest ? {data:'ready @'+slug} : await publicDb.rpc('client_registration_greeting',{browser_ref:ref});
    if (greeting) {
      id('status').textContent = 'Send the suggested greeting from the number you entered. Your coach will reply with your personal onboarding link.';
      const message = id('message');
      message.href = 'sms:' + line + '?body=' + encodeURIComponent(greeting);
      message.textContent = 'Open Messages';
      message.onclick = null;
      try{sessionStorage.setItem('coachline-join:'+slug,ref);}catch{}
      message.hidden = false;
      return;
    }
  }
  if (++polls < 12) {
    timer = setTimeout(() => check(ref), 10000);
    return;
  }
  id('status').textContent = 'Messaging setup is taking longer than usual. Check again here or reopen this page and enter the same number.';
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
id('signup').onsubmit=async e=>{
  e.preventDefault();
  const mobile=normalizeCreatorPhone(id('mobile').value);
  if(!mobile){id('status').textContent='Enter a mobile number with its country code.';return;}
  id('submit').disabled=true;
  if(waitlist){
    const {data,error}=await publicDb.rpc('join_launch_waitlist',{page_slug:slug,mobile,consent:id('agree').checked,old_enough:id('age').checked});
    if(error && !privateTest && error.message.includes('pilot spots')){showWaitlist();id('submit').disabled=false;return;}
  if(error){id('status').textContent='Could not join the waitlist. Try again.';id('submit').disabled=false;return;}
    if(data==='waiting'){id('signup').hidden=true;id('status').textContent='You’re on the waitlist. No payment is due.';return;}
    waitlist=false;id('agree-copy').textContent=' I agree to messaging verification and coaching texts. I can text STOP anytime.';
    id('heading').textContent='Start coaching with '+name;id('agree').checked=false;id('submit').textContent='Set up messaging';id('submit').disabled=false;
    id('status').textContent='You can continue registration. Confirm messaging consent to proceed.';return;
  }
  const ref=crypto.randomUUID();
  const {error}=await (privateTest?db:publicDb).rpc(privateTest?'request_creator_self_test':'request_client_messaging',{page_slug:slug,mobile,consent:id('agree').checked,old_enough:id('age').checked,browser_ref:ref});
  if(error && !privateTest && error.message.includes('pilot spots')){showWaitlist();id('submit').disabled=false;return;}
  if(error){id('status').textContent=privateTest && error.message.includes('signup mobile')?'Use the mobile number registered with this creator account.':error.message.includes('pilot spots')?'All eight pilot spots have been reserved.':'Messaging setup could not start. Please try again.';id('submit').disabled=false;return;}
  id('signup').hidden=true;id('status').textContent='We’re setting up your number. Keep this page open until the Messages button appears.';
  clearTimeout(timer);await check(ref);
};
