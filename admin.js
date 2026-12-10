import {db, requireUser, protectRestoredPage} from './supabase-client.js';
import {escapeHtml as esc} from './profile-render.js';

const by = id => document.getElementById(id);
const workspace = by('workspace');
const views = {
  Overview:'M3 10l9-7 9 7v10h-6v-7H9v7H3z',
  Clients:'M15 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0z M4 20v-2a8 8 0 0 1 16 0v2',
  Influencers:'M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z',
  Payments:'M3 6h18v13H3z M3 10h18 M15 15h3',
  Bugs:'M8 9h8v6a4 4 0 0 1-8 0z M10 9V7a2 2 0 0 1 4 0v2 M4 10l4 2 M20 10l-4 2 M4 16h4 M16 16h4 M6 21l3-3 M18 21l-3-3'
};
const icon = path => '<svg class="small-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" aria-hidden="true"><path d="'+path+'"/></svg>';
const date = v => v ? new Date(v).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'}) : '—';
const time = v => new Date(v).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const money = cents => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
const view = () => Object.keys(views).find(k=>k.toLowerCase()===location.hash.slice(1)) || 'Overview';
const go = name => {location.hash=name.toLowerCase(); closeMenu();};
const btn = (v,label) => '<button class="action-link" data-go="'+v+'">'+label+'</button>';
const stat = (title,value,note) => '<div class="stat"><span>'+title+'</span><strong>'+value+'</strong><small>'+note+'</small></div>';
const line = (label,value) => '<div class="split-row"><span>'+label+'</span><b>'+value+'</b></div>';
const empty = msg => '<p class="empty">'+msg+'</p>';
const stages=['Onboarding','Awaiting checkout','Live access','Tester','Sandbox'];
let snapshot, billing, billingState='loading', query='', stage='', bugFilter='All', loading=false;
const net = () => billing ? money(billing.net) : billingState==='loading' ? '…' : 'Unavailable';
function heading(title,subtitle) {
  return '<div class="topline"><div><h1>'+title+'</h1><p>'+subtitle+'</p></div><button class="outline" data-refresh>Refresh</button></div>';
}
function navigation() {
  const unread = snapshot.bugs.filter(b=>!b.read_at).length;
  by('navigation').innerHTML=Object.entries(views).map(([name,path])=>'<button data-go="'+name+'"'+(view()===name?' aria-current="page"':'')+'>'+icon(path)+name+
    (name==='Bugs' && unread?'<span class="pill-count" aria-label="'+unread+' unread">'+unread+'</span>':'')+'</button>').join('');
  by('crumb').textContent=view();
}
function investigation(b) {
  if (!b.investigation_id) return '';
  if (b.investigation_finished_at) return '<div class="investigation"><b>ChatGPT findings</b><p>'+esc(b.investigation_finding)+'</p><small>'+esc(time(b.investigation_finished_at))+'</small></div>';
  if (b.status!=='Investigating') return '';
  const status=b.investigation_started_at?'ChatGPT is investigating':'Queued for ChatGPT’s hourly review';
  return '<div class="investigation" role="status"><b>'+status+'</b><p>'+esc(b.investigation_check)+'</p><small>Requested '+esc(time(b.investigation_requested_at))+'</small></div>';
}
function bugRow(b,editable) {
  const title='<div class="bug-title"><b>'+esc(b.title)+'</b>'+(!b.read_at?'<i class="unread-dot" role="img" aria-label="Unread"></i>':'')+'<span class="tag">'+esc(b.status)+'</span></div>';
  const key=esc(b.fingerprint);
  const actions=editable?'<div class="bug-actions">'+(!b.read_at?'<button class="text-button" data-read="'+key+'">Mark read</button>':'')+
    (b.status!=='Investigating' || b.investigation_finished_at ? '<button class="action-link" data-investigate="'+key+'">'+(b.investigation_finished_at?'Investigate again':'Investigate')+'</button>':'')+
    '<select data-state="'+key+'" aria-label="Status for '+esc(b.title)+'">'+['Open','Investigating','Resolved'].map(s=>'<option'+(s===b.status?' selected':'')+'>'+s+'</option>').join('')+'</select></div>':'';
  return '<article class="bug-row"><span class="bug-icon">'+icon(views.Bugs)+'</span><div class="bug-content">'+title+'<p>'+esc(b.details)+'</p><div class="bug-meta">'+esc(b.source)+' · '+esc(b.severity)+' priority · '+esc(time(b.last_seen))+' · '+Number(b.occurrences)+' occurrence'+(b.occurrences===1?'':'s')+'</div>'+investigation(b)+'</div>'+actions+'</article>';
}
function overview() {
  const d=snapshot, open=d.bugs.filter(b=>b.status!=='Resolved');
  return heading('Platform overview','Updated '+esc(time(d.updated)))+'<section class="stat-grid" aria-label="Platform metrics">'+
    stat('Total users',d.clients+d.creators.length,d.clients+' clients · '+d.creators.length+' influencer'+(d.creators.length===1?'':'s'))+
    stat('Active users',d.activeClients+d.activeCreators,'Last 7 days')+stat('Client payments',net(),'Live USD · after refunds')+
    stat('Open bugs',open.length,'Includes issues under investigation')+'</section>'+
    '<div class="overview-grid"><section class="box account-card"><h2>Users by role</h2>'+
    line('<button data-go="Clients">Clients</button>',d.clients)+line('<button data-go="Influencers">Verified influencers</button>',d.creators.length)+
    '</section><section class="box"><h2>Activity this week</h2>'+line('Clients with coaching activity',d.activeClients)+line('Influencers who signed in',d.activeCreators)+'</section></div>'+
    '<div class="section-title"><h2>Recent bugs</h2>'+btn('Bugs','Open inbox')+'</div>'+
    (d.bugs.length?d.bugs.slice(0,3).map(b=>bugRow(b,false)).join(''):empty('No bugs recorded.'))+
    '<div class="section-title"><h2>Client registrations</h2>'+btn('Clients','View clients')+'</div><div class="box directory">'+clientTable(d.roster.slice(0,5))+'</div>';
}
function clientTable(rows) {
  if(!rows.length)return empty('No clients match this view.');
  return '<div class="table-wrap"><table><thead><tr><th>Client</th><th>Influencer</th><th>Stage</th><th>Joined</th><th>Last activity</th></tr></thead><tbody>'+
    rows.map(c=>{const name=c.name||'Client';return '<tr><td><div class="person"><span aria-hidden="true" class="avatar">'+esc(Array.from(name)[0]?.toUpperCase())+'</span><div><b>'+esc(name)+'</b><small>•• '+esc(c.digits)+'</small></div></div></td><td>'+esc(c.creator)+'</td><td><span class="tag">'+esc(c.stage)+'</span></td><td>'+date(c.joined)+'</td><td>'+date(c.activity)+'</td></tr>';}).join('')+'</tbody></table></div>';
}
function filteredClients(){
  return snapshot.roster.filter(c=>(!stage||c.stage===stage) && [c.name,c.creator,c.digits].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
}
function clients(){
  return heading('Clients','Registered clients, grouped by their coaching relationship.')+'<section class="box directory"><div class="search-bar"><label>Search clients<input type="search" id="search" value="'+esc(query)+'" placeholder="Name, influencer or last 4 digits"></label><label>Client stage<select id="stage"><option value="">All stages</option>'+stages.map(s=>'<option'+(s===stage?' selected':'')+'>'+s+'</option>').join('')+'</select></label></div><div id="client-list">'+clientTable(filteredClients())+'</div></section>';
}
function influencers(){
  return heading('Influencers','Verified creator accounts on Coachline.')+'<div class="box directory"><div class="table-wrap"><table><thead><tr><th>Influencer</th><th>Clients</th><th>Last sign-in</th></tr></thead><tbody>'+snapshot.creators.map(c=>'<tr><td><b>'+esc(c.name)+'</b></td><td>'+c.clients+'</td><td>'+date(c.lastLogin)+'</td></tr>').join('')+'</tbody></table></div></div>';
}
function payments(){
  const value=k=>billing?money(billing[k]):net();
  return heading('Payments','All-time live coaching payments in USD.')+'<section class="stat-grid">'+stat('Collected',value('captured'),'Successful captures')+
    stat('Refunded',value('refunded'),'Returned to clients')+stat('After refunds',net(),'Before fees and creator payouts')+
    stat('Payments',billing?billing.payments:net(),'Captured transactions')+'</section>'+(billingState==='error'?empty('Stripe could not be reached. Refresh to try again.'):'');
}
function bugs(){
  const rows=snapshot.bugs.filter(b=>bugFilter==='All'||(bugFilter==='Unread'?!b.read_at:b.status===bugFilter));
  return heading('Bugs','Messaging incidents and confirmed issues reported by ChatGPT.')+'<div class="section-title"><h2>Bug inbox</h2><button class="outline" data-read-all'+(snapshot.bugs.some(b=>!b.read_at)?'':' disabled')+'>Mark all as read</button></div>'+
    '<div class="filters">'+['All','Unread','Open','Investigating','Resolved'].map(s=>'<button data-filter="'+s+'" aria-pressed="'+(s===bugFilter)+'">'+s+'</button>').join('')+'</div>'+
    (rows.length?rows.map(b=>bugRow(b,true)).join(''):empty('No bugs in this view.'));
}
function render(){
  if(!snapshot)return;
  navigation();
  workspace.innerHTML=({Overview:overview,Clients:clients,Influencers:influencers,Payments:payments,Bugs:bugs})[view()]();
}
async function refresh(){
  if(loading)return;
  loading=true;
  by('feedback').textContent='';
  try {
    const {data,error}=await db.rpc('admin_workspace');
    if(error)throw error;
    snapshot=data;
    billing=null;billingState='loading';render();
    const result=await db.functions.invoke('admin-revenue',{body:{}});
    billing=result.error?null:result.data;billingState=billing?'ready':'error';
    if(['Payments','Overview'].includes(view()))render();
  } catch {
    snapshot=null;billing=null;by('navigation').replaceChildren();
    workspace.innerHTML='<h1>Workspace unavailable</h1><p>Check your admin session and connection.</p><button class="outline" data-refresh>Try again</button>';
  } finally {loading=false;}
}
async function triage(bug,action){
  by('feedback').textContent='';
  const result=await db.rpc('admin_triage',{bug,action});
  if(result.error){by('feedback').textContent='Unable to save the change. Refresh and try again.';render();return;}
  const {data,error}=await db.rpc('admin_workspace');
  if(error){by('feedback').textContent='Change saved. Refresh to see the latest status.';return;}
  snapshot=data;
  if(action==='Investigating' && !['All','Investigating'].includes(bugFilter))bugFilter='Investigating';
  render();
}
let checkingInvestigations=false;
async function checkInvestigations(){
  if(document.hidden || view()!=='Bugs' || loading || checkingInvestigations ||
    !snapshot?.bugs.some(b=>b.status==='Investigating' && b.investigation_id && !b.investigation_finished_at))return;
  const previous=snapshot;
  checkingInvestigations=true;
  try {
    const {data,error}=await db.rpc('admin_workspace');
    if(!error && previous===snapshot && view()==='Bugs' && JSON.stringify(data.bugs)!==JSON.stringify(snapshot.bugs)){
      snapshot=data;render();
    }
  } finally {checkingInvestigations=false;}
}
window.setInterval(checkInvestigations,30000);
document.addEventListener('visibilitychange',checkInvestigations);
function closeMenu(){document.body.classList.remove('menu-open');by('menu').setAttribute('aria-expanded','false');}
by('menu').onclick=()=>by('menu').setAttribute('aria-expanded',String(document.body.classList.toggle('menu-open')));
by('logout').onclick=async()=>{const {error}=await db.auth.signOut({scope:'local'});if(error)by('feedback').textContent='Sign-out failed. Try again.';else location.replace('signin.html');};
document.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.go)go(b.dataset.go);
  else if(b.hasAttribute('data-refresh'))refresh();
  else if(b.dataset.filter){bugFilter=b.dataset.filter;render();}
  else if(b.dataset.investigate){b.disabled=true;triage(b.dataset.investigate,'Investigating');}
  else if(b.dataset.read)triage(b.dataset.read,'read');
  else if(b.hasAttribute('data-read-all'))triage(null,'read_all');
});
workspace.addEventListener('input',e=>{if(e.target.id==='search'){query=e.target.value;by('client-list').innerHTML=clientTable(filteredClients());}});
workspace.addEventListener('change',e=>{
  if(e.target.id==='stage'){stage=e.target.value;by('client-list').innerHTML=clientTable(filteredClients());}
  if(e.target.dataset.state)triage(e.target.dataset.state,e.target.value);
});
window.addEventListener('hashchange',render);
try {
  const user=await requireUser();
  if(user?.app_metadata?.coachline_role==='admin'){protectRestoredPage();await refresh();}
  else if(user)workspace.innerHTML='<h1>Admin access required</h1><a class="back" href="dashboard.html">Return to creator dashboard</a>';
} catch {workspace.innerHTML='<h1>Unable to verify your account</h1><a href="signin.html">Sign in again</a>';}
