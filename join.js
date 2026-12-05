import {db,publicDb} from './supabase-client.js';
import {normalizeCreatorPhone} from './creator-contact.js';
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
  if(directTicket){
    id('mobile-label').hidden=true;
    id('mobile').disabled=true;
    id('intro').textContent='You’ve already texted your coach. Confirm your age and messaging permission to start your personal onboarding.';
    id('submit').textContent='Continue to onboarding';
  }else prefillCreatorPhone().catch(() => {});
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
let timer;
let polls=0;
async function check(ref) {
  const {data:line} = await publicDb.rpc('client_registration_line',{browser_ref:ref});
  if (/^\+[1-9]\d{7,14}$/.test(line)) {
    const {data:greeting} = await (privateTest ? db : publicDb).rpc('client_registration_greeting',{browser_ref:ref});
    if (greeting) {
      id('status').textContent = 'Send “' + greeting + '” from the number you entered. Your coach will reply with your personal onboarding link.';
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
  if(directTicket){
    id('submit').disabled=true;
    try {
      const {data,error}=await publicDb.rpc('accept_direct_coaching_invite',{ticket:directTicket,page_slug:slug,consent:id('agree').checked,old_enough:id('age').checked});
      if(error||!data)throw Error();
      location.replace('./onboarding/#'+encodeURIComponent(data));
    }catch{
      id('status').textContent='Couldn’t open onboarding. Try again or text your coach for a fresh link.';
      id('submit').disabled=false;
    }
    return;
  }
  const mobile=normalizeCreatorPhone(id('mobile').value);
  if(!mobile){id('status').textContent='Enter a mobile number with its country code.';return;}
  id('submit').disabled=true;
  const ref=crypto.randomUUID();
  const {error}=await (privateTest?db:publicDb).rpc(privateTest?'request_creator_self_test':'request_client_messaging',{page_slug:slug,mobile,consent:id('agree').checked,old_enough:id('age').checked,browser_ref:ref});
  if(error){id('status').textContent=privateTest && error.message.includes('signup mobile')?'Use the mobile number registered with this creator account.':'Messaging setup could not start. Please try again.';id('submit').disabled=false;return;}
  id('signup').hidden=true;id('status').textContent='We’re setting up your number. Keep this page open until the Messages button appears.';
  clearTimeout(timer);await check(ref);
};
