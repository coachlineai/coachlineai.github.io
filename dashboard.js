import {openCreatorAiChat} from './creator-ai-chat.js?v=calendar-rehearsal-3';
import {configureCalendarSettings} from './coach-calendar-chat.js?v=rehearsal-3';
import {calendarRequest} from './coach-calendar-api.js?v=1';
import {showCreatorContact} from './creator-contact.js?v=clienttest1';
import {acknowledgeClientsSidebar,startCoachingCounts} from './coaching-feed.js?v=client-badge-1';
import {setupPrivateCall} from './creator-call.js?v=settings-2';
import {initSettings, showSettingsTab} from './settings.js?v=call-settings-2';
import {renderClientTest} from './client-test.js?v=draftqr1';
import {db,requireUser,accountPage,publicLink,protectRestoredPage} from './supabase-client.js';
import { initCoach } from './coach.js?v=call-settings-2';
import {initBilling} from './billing.js?v=recurring-plans';
import { initIncome } from './income.js?v=workspace-3';
import { showClients } from './clients.js?v=trial-status1';
const $=s=>document.querySelector(s);let user,page,profile;
function node(tag,text){const n=document.createElement(tag);n.textContent=text;return n;}
import {openHub} from './creator-hub.js?v=takeover-availability-1';
async function refreshWorkouts(){
  if(!profile || document.hidden || $('#home-view').hidden)return;
  const {data,error}=await db.rpc('creator_working_out');
  const button=$('#live-workouts');
  button.hidden=!!error;
  if(!error)button.textContent='🔥 '+data+(Number(data)===1?' client working out':' clients working out');
}
setInterval(refreshWorkouts,60000);
function routeDashboard() {
  if (!profile) return;
  const [route, subsection] = location.hash.slice(1).split('/');
  const section = route === 'broadcasts' || (route === 'coach-chat' && subsection === 'broadcasts') ? 'chat' : route === 'inbox' ? 'client-chats' : route;
  const view = ['clients','income','coach','chat','coach-chat','client-chats','notifications','settings'].includes(section) ? section : 'home';
  const title = view === 'client-chats' ? 'Client Chats' : view === 'coach-chat' ? 'Coach Chat' : view === 'chat' ? 'Coach Chat / Broadcasts' : view === 'settings' ? 'Profile settings' : view === 'coach' ? 'AI Coach' : view[0].toUpperCase() + view.slice(1);
  for (const id of ['home','income','clients','coach','chat','coach-chat','client-chats','notifications','settings']) {
    $('#' + id + '-view').hidden = id !== view;
  }
  $('header b').textContent = title;
  document.title = title + ' | Coachline';
  $('#sidebar [aria-current]')?.removeAttribute('aria-current');
  const active = view === 'home' ? $('[data-home]') : $('#sidebar [data-open="' + (view==='chat'?'Coach Chat':title) + '"]');
  active.setAttribute('aria-current','page');
  openHub(view);
  if(view==='coach-chat')openCreatorAiChat();
  if(view==='home')void refreshWorkouts();
  if (view === 'settings') showSettingsTab(location.hash.split('/')[1]);
  if (view === 'clients') { void acknowledgeClientsSidebar(); showClients(user.id); }
  document.body.classList.remove('menu-open');
  $('#menu').setAttribute('aria-expanded', 'false');
  window.scrollTo(0, 0);
  if (view === 'income') { window.dispatchEvent(new Event('income-route')); $('#income-title').focus({preventScroll:true}); }
}
window.addEventListener('hashchange', routeDashboard);
function show(title){if(title==='Coach Chat'){if(location.hash==='#coach-chat')routeDashboard();else location.hash='coach-chat';return;}if(title==='Profile settings'){location.hash='settings/profile';return;}if(['Income','Clients','AI Coach','Broadcasts','Client Chats','Notifications'].includes(title)){const hash='#'+(title==='Client Chats'?'client-chats':title==='AI Coach'?'coach':title==='Broadcasts'?'coach-chat/broadcasts':title.toLowerCase());if(location.hash===hash)routeDashboard();else location.hash=hash;return;}if(title==='My Page'){location.href='page-editor.html';return;}$('#panelTitle').textContent=title;const panel=$('#panel');panel.replaceChildren();panel.append(node('p',({Analytics:'Analytics will appear once tracking is connected.'})[title]||'This feature is not connected yet. You can edit and publish your creator page now.'));$('dialog').showModal();}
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
if(result.error)throw result.error;profile=result.data;$('h1').textContent='Welcome back, '+profile.full_name;initSettings(user,profile);configureCalendarSettings($('#calendar-integration'),calendarRequest);setupPrivateCall().catch(()=>{document.querySelector('#private-coach-call [role=status]').textContent='Could not load call settings. Refresh and try again.';});startCoachingCounts();const updateIncome=initIncome();initBilling(user,updateIncome);initCoach(user.id);routeDashboard();document.body.classList.remove('locked');}}catch(e){$('#notice').textContent=e.message;document.body.classList.remove('locked');document.querySelectorAll('[data-open],[data-copy]').forEach(b=>b.disabled=true);}
