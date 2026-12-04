import {showCreatorContact} from './creator-contact.js?v=clienttest1';
import {startCoachingCounts} from './coaching-feed.js?v=open-enrollment';
import {setupPrivateCall} from './creator-call.js?v=settings-2';
import {initSettings, showSettingsTab} from './settings.js?v=call-settings-2';
import {renderClientTest} from './client-test.js?v=draftqr1';
import {db,requireUser,accountPage,publicLink,protectRestoredPage} from './supabase-client.js';
import { initCoach } from './coach.js?v=call-settings-2';
import {initBilling} from './billing.js?v=open-enrollment';
import { initIncome } from './income.js?v=pilot8';
import { showClients } from './clients.js?v=coaching2';
const $=s=>document.querySelector(s);let user,page,profile;
function node(tag,text){const n=document.createElement(tag);n.textContent=text;return n;}
let playbook;
function routeDashboard() {
  if (!profile) return;
  const section = location.hash.split('/')[0].slice(1);
  const view = ['clients','income','coach','playbook','settings'].includes(section) ? section : 'home';
  const title = view === 'settings' ? 'Profile settings' : view === 'coach' ? 'AI Coach' : view[0].toUpperCase() + view.slice(1);
  for (const id of ['home','income','clients','coach','playbook','settings']) {
    $('#' + id + '-view').hidden = id !== view;
  }
  $('header b').textContent = title;
  document.title = title + ' | Coachline';
  $('#sidebar [aria-current]')?.removeAttribute('aria-current');
  const active = view === 'home' ? $('[data-home]') : $('#sidebar [data-open="' + title + '"]');
  active.setAttribute('aria-current','page');
  if (view === 'playbook') {
    playbook ??= import('./playbook.js?v=delete1').then(module => module.initPlaybook(db,user.id)).catch(() => {playbook=null; $('#pb-status').textContent='Could not load Playbook. Reopen it to retry.';});
  }
  if (view === 'settings') showSettingsTab(location.hash.split('/')[1]);
  if (view === 'clients') showClients(user.id);
  document.body.classList.remove('menu-open');
  $('#menu').setAttribute('aria-expanded', 'false');
  window.scrollTo(0, 0);
  if (view === 'income') $('#income-title').focus({preventScroll:true});
}
window.addEventListener('hashchange', routeDashboard);
function show(title){if(title==='Profile settings'){location.hash='settings/profile';return;}if(['Income','Clients','AI Coach','Playbook'].includes(title)){const hash='#'+(title==='AI Coach'?'coach':title.toLowerCase());if(location.hash===hash)routeDashboard();else location.hash=hash;return;}if(title==='My Page'){location.href='page-editor.html';return;}$('#panelTitle').textContent=title;const panel=$('#panel');panel.replaceChildren();panel.append(node('p',({Analytics:'Analytics will appear once tracking is connected.',Waitlist:$('#waiting').textContent+' people on your coaching waitlist.'})[title]||'This feature is not connected yet. You can edit and publish your creator page now.'));$('dialog').showModal();}
document.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>show(b.dataset.open));
document.querySelectorAll('[data-copy]').forEach(b=>b.onclick=async()=>{try{await navigator.clipboard.writeText(publicLink(page));$('#notice').textContent='Page link copied. Publish your page before sharing it.';}catch{$('#notice').textContent=publicLink(page);}});
$('#menu').onclick=()=>$('#menu').setAttribute('aria-expanded',document.body.classList.toggle('menu-open'));
$('[data-home]').onclick=()=>{location.hash='home';routeDashboard();};
$('#close').onclick=()=>$('dialog').close();$('#pageTab').onclick=()=>show('My Page');$('#coachTab').onclick=()=>show('AI Coach');
$('#logout').onclick=async()=>{const {error}=await db.auth.signOut({scope:'local'});if(error){$('#notice').textContent=error.message;return;}location.replace('signin.html');};
try{user=await requireUser();if(user){protectRestoredPage();
const recovery=await db.rpc('recover_reserved_creator_page');
if(recovery.error)throw recovery.error;
if(recovery.data==='verify_email'){
 const verify=node('button','Verify email to unlock your photo and 3D avatar');$('#notice').replaceChildren(verify);
 verify.onclick=async()=>{verify.disabled=true;const {error}=await db.auth.signInWithOtp({email:user.email,options:{shouldCreateUser:false,emailRedirectTo:new URL('./dashboard.html',location.href).href}});verify.textContent=error?'Try sending the verification email again':'Open the link in your email to unlock your media';verify.disabled=!error;};
}
const [ownedPage, result] = await Promise.all([
  accountPage(),
  db.from('profiles').select('full_name').eq('id', user.id).single()
]);
page = ownedPage;
const published = await db.from('published_pages').select('slug').eq('page_id', page.id).maybeSingle();
const slug = published.data?.slug;
for (const selector of ['#phone', '#coach-contact']) {
  renderClientTest($(selector), slug, Boolean(published.error), page.slug);
}
void showCreatorContact(db, $('#creator-contact'), slug);
if(result.error)throw result.error;profile=result.data;$('h1').textContent='Welcome back, '+profile.full_name;$('#queue').textContent='No connected conversations yet.';initSettings(user,profile);setupPrivateCall().catch(()=>{document.querySelector('#private-coach-call [role=status]').textContent='Could not load call settings. Refresh and try again.';});startCoachingCounts();const updateIncome=initIncome();initBilling(user,updateIncome);initCoach(user.id);routeDashboard();document.body.classList.remove('locked');}}catch(e){$('#notice').textContent=e.message;document.body.classList.remove('locked');document.querySelectorAll('[data-open],[data-copy]').forEach(b=>b.disabled=true);}
