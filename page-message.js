import {savedRegistration} from './registration-memory.js';
import {SUPABASE_URL,PUBLISHABLE_KEY,publicDb} from './supabase-client.js';

export function clientJoinPath(slug) {
  return './join.html?coach=' + encodeURIComponent(slug);
}

// Reuse the lead on this browser so reopening Messages or tapping the number
// and the main button does not count the same visit twice.
export function wirePageMessage(doc,slug,displayName,entry){
  let links=doc.querySelectorAll('.contact a[href^="sms:"]');
  if(!links.length){
    const contact=doc.querySelector('.contact');
    if(!contact)return;
    const cta=doc.createElement('a');cta.className='message';cta.textContent='Message '+(displayName?.split(/\s+/)[0]||'your coach');
    contact.replaceChildren(cta);links=[cta];
  }
  if(!links.length)return;
  const sms=messageHref(entry);
  if(!sms)void restoreMessagingLink(links,slug).catch(()=>{});
  const key='coachline-page-lead:'+slug;
  let id=crypto.randomUUID();
  try{
    const saved=localStorage.getItem(key);
    if(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(saved||''))id=saved;
    else localStorage.setItem(key,id);
  }catch{/* The link still works when storage is unavailable. */}
  for(const link of links){
    link.href=sms || clientJoinPath(slug);
    link.addEventListener('click',()=>{
      try { localStorage.setItem('coachline-last-page-click',id); } catch {}
      fetch(SUPABASE_URL+'/rest/v1/rpc/record_creator_page_click',{
        method:'POST',headers:{apikey:PUBLISHABLE_KEY,'Content-Type':'application/json'},
        body:JSON.stringify({page_slug:slug,click_id:id}),keepalive:true
      }).catch(()=>{});
    });
  }
}

// A returning, consented browser can reopen Messages directly. Resolve its
// current greeting again because another trainer may now share this line.
async function restoreMessagingLink(links,slug){
  const ref=savedRegistration(slug);
  if(!ref)return;
  const [line,greeting]=await Promise.all([
    publicDb.rpc('client_registration_line',{browser_ref:ref}),
    publicDb.rpc('client_registration_greeting',{browser_ref:ref})
  ]);
  if(!/^\+[1-9]\d{7,14}$/.test(line.data)||!greeting.data)return;
  for(const link of links)link.href='sms:'+line.data+'?body='+encodeURIComponent(greeting.data);
}

export function messageHref(entry){
  if(!/^\+[1-9]\d{7,14}$/.test(entry?.line) || !entry.greeting)return '';
  return 'sms:'+entry.line+'?body='+encodeURIComponent(entry.greeting);
}
