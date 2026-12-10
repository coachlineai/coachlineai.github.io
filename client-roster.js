import {dailyTargets,formatTarget} from './supabase/functions/_shared/nutrition.js?v=targets2';
import {openCoachingFeed} from './coaching-feed.js?v=client-badge-1';
import {db} from './supabase-client.js';
import {escapeHtml as e} from './profile-render.js';

const labels={once:'Lifetime',week:'Weekly',year:'Annual'};
const price=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
let generation=0;
let timer,removeMark;
let query='',status='',sort='recent',view='overview';
let billing;
window.addEventListener('creator-billing-updated',event=>{billing=event.detail;});
export function rosterPayment(client,billing,now=Date.now()){
  if(client.payment!=='Paid'||client.plan!=='year')return client.payment;
  const matches=row=>row.client_id===client.id;
  if(billing?.trials?.some(t=>matches(t)&&t.plan===client.plan&&t.active&&Date.parse(t.end)>now))return 'Free trial';
  if(billing?.payments?.some(p=>matches(p)&&p.paid>p.refunded&&['Paid','Partially refunded'].includes(p.status)))return 'Paid';
  return 'Access active';
}
const label=text=>e(String(text??''));
export function leaveRoster(){generation++;clearInterval(timer);removeMark?.();}
export async function liveRoster(owner,preview){
  leaveRoster();
  const run=generation;
  const root=document.querySelector('#clients-view');
  root.innerHTML=`
    <div class="client-heading"><h1 tabindex="-1">Clients <span class="roster-count" data-count hidden></span></h1><button data-sample>Preview sample clients</button></div>
    <section class="roster-panel">
      <div class="roster-views" role="group" aria-label="Client information">
        <button data-view="overview">Overview</button><button data-view="nutrition">Nutrition</button>
      </div>
      <div class="roster-tools">
        <label>Search clients<input type="search" placeholder="Name or last 4 digits"></label>
        <label>Payment status<select data-filter><option value="">All clients</option><option>Tester</option><option>Sandbox payment</option><option>Paid</option><option>Free trial</option><option>Access active</option><option>Awaiting payment</option><option>Ended</option></select></label>
        <label>Sort by<select data-sort><option value="recent">Recently joined</option><option value="az">Name A to Z</option><option value="za">Name Z to A</option></select></label>
      </div>
      <div data-results aria-live="polite">Loading clients…</div>
    </section>`;
  root.querySelector('[data-sample]').onclick=preview;
  const out=root.querySelector('[data-results]');
  const search=root.querySelector('input'),filter=root.querySelector('[data-filter]'),ordering=root.querySelector('[data-sort]');
  const [,destination,clientId]=location.hash.split('/');
  if(clientId){query='';status='';view='overview';}
  search.value=query;filter.value=status;ordering.value=sort;
  const rows=[];
  const unread=new Set();
  let loaded=false;
  const viewButtons=root.querySelectorAll('[data-view]');
  function selectView(next){
    view=next;
    for(const button of viewButtons)button.setAttribute('aria-pressed',String(button.dataset.view===view));
  }
  selectView(view);
  for(const button of viewButtons)button.onclick=()=>{selectView(button.dataset.view);if(loaded)render();};
  function clientCell(c){
    const name=c.name||'Client';
    const initials=name.trim().split(/\s+/).slice(0,2).map(part=>Array.from(part)[0]).join('');
    const identity=`<b>${label(name)}</b>`;
    return `<th scope="row"><div class="roster-identity"><span class="roster-avatar" aria-hidden="true">${label(initials)}</span><div>${identity}${unread.has(c.id)?'<span class="client-unread">New</span>':''}<small>•• ${label(c.digits)} · ${c.onboarding_completed_at?'Joined':'Invited'} ${label(new Date(c.joined_at).toLocaleDateString())}</small></div></div></th>`;
  }
  const cell=(title,html)=>`<td data-label="${title}">${html}</td>`;
  function overviewCells(c){
    const payment=rosterPayment(c,billing);
    const tone=({'Paid':'paid','Awaiting payment':'pending','Tester':'sandbox','Sandbox payment':'sandbox'})[payment]||'neutral';
    const statusText=payment==='Awaiting payment'?'Pending':payment==='Sandbox payment'?'Sandbox':payment;
    const plan=c.plan?`<small>${label(labels[c.plan])} · ${label(price.format(c.amount/100))}${payment==='Free trial'?' after trial':''}</small>`:'';
    const pdf=c.onboarding_completed_at?`<button data-pdf="${label(c.id)}">Open PDF</button>`:
      '<button disabled aria-label="Open PDF unavailable until onboarding is complete">Open PDF</button><small>Onboarding incomplete</small>';
    const activity=c.report?`${label(c.report.status)}<small>${label(new Date(c.report.reported_at).toLocaleString())}</small>`:'—';
    const photo=c.photo==='Received'?`<button data-photo="${label(c.id)}">View photo</button>`:label(c.photo||'—');
    return cell('Coaching goal',label(c.mission||'—')+'<small>'+label(c.goal)+'</small>')+
      cell('Latest activity',activity+(c.energy?.burned!=null?'<small>🔥 '+label(c.energy.burned)+' kcal burned today'+(c.energy.estimated?' · estimated':'')+'</small>':'')+(c.onboarding_completed_at?`<small><button data-feed="${label(c.id)}">View activity</button></small>`:''))+cell('Payment',payment?`<span class="payment-tag ${tone}" title="${label(payment)}">${label(statusText)}</span>${plan}`:'—')+
      cell('Before photos',photo)+cell('Onboarding',pdf);
  }
  function nutritionCells(c){
    const eaten=c.energy?.eaten,burned=c.energy?.burned;
    return cell('Daily target',label(c.energyTarget))+cell('Macros',label(c.macroTarget||'—'))+
      cell('Food logged',eaten==null?'—':label(eaten)+' kcal')+
      cell('Active calories',burned==null?'—':label(burned)+' kcal'+(c.energy.estimated?' · estimated':''))+
      cell('Breakfast photo',c.energy?.breakfast_missing?'Unlogged':'—');
  }
  function render(){
    const matches=rows.filter(c=>(!status||rosterPayment(c,billing)===status) && (c.name+' '+c.digits).toLowerCase().includes(query.trim().toLowerCase()));
    if(sort!=='recent')matches.sort((a,b)=>(sort==='az'?1:-1)*String(a.name).localeCompare(String(b.name)));
    const count=root.querySelector('[data-count]');
    count.textContent=String(rows.length);count.hidden=false;
    if(!matches.length){out.innerHTML='<p class="client-empty">'+(rows.length?'No clients match your filters.':'Completed client profiles will appear here.')+'</p>';return;}
    const overview=view==='overview';
    const columns=overview?['Client','Coaching goal','Latest activity','Payment','Before photos','Onboarding']:
      ['Client','Daily target','Macros','Food logged','Active calories','Breakfast photo'];
    out.innerHTML=`<div class="client-table-scroll"><table class="registered-clients"><thead><tr>${columns.map(t=>'<th scope="col">'+t+'</th>').join('')}</tr></thead><tbody>${matches.map(c=>'<tr>'+clientCell(c)+(overview?overviewCells(c):nutritionCells(c))+'</tr>').join('')}</tbody></table></div>
      <p class="roster-total">${matches.length===rows.length?rows.length:matches.length+' of '+rows.length} ${rows.length===1?'client':'clients'}</p>`;

  }
  async function fetchRows(){
    const next=[];
    for(let start=0;;start+=250){
      const {data,error}=await db.rpc('creator_onboarding_roster').order('joined_at',{ascending:false}).order('id').range(start,start+249);
      if(run!==generation)return;
      if(error)throw error;
      next.push(...data);
      if(data.length<250)break;
    }
    const [alerts,statuses,energy]=await Promise.all([db.rpc('creator_unread_clients'),db.rpc('creator_reported_statuses'),db.rpc('creator_daily_energy')]);
    const reports=new Map((statuses.data||[]).map(s=>[s.client_id,s]));
    const totals=new Map((energy.data||[]).map(s=>[s.client_id,s]));
    for(const row of next){
      row.energy=totals.get(row.id);
      row.report=reports.get(row.id);
      const targets=dailyTargets(row.nutrition_profile);
      row.energyTarget=targets?formatTarget(targets.dailyKcal)+' kcal per day':'Target unavailable';
      row.macroTarget=(targets?.macroGrams.length?['protein','carbs','fat'].map(key=>formatTarget(targets.macroGrams.map(grams=>grams[key]))+' g '+key).join(' · '):'');
    }
    if(run!==generation)return;
    rows.splice(0,rows.length,...next);
    loaded=true;
    if(!alerts.error){unread.clear();for(const item of alerts.data)unread.add(item.id);}
    render();
  }
  try{
    await fetchRows();
    if(run!==generation)return;
    const mark=event=>{if(unread.delete(event.detail))render();};
    window.addEventListener('coaching-read',mark);
    const updateBilling=()=>{if(run===generation)render();};
    window.addEventListener('creator-billing-updated',updateBilling);
    removeMark=()=>{
      window.removeEventListener('coaching-read',mark);
      window.removeEventListener('creator-billing-updated',updateBilling);
    };
    timer=setInterval(()=>{if(!document.hidden&&!root.hidden&&!document.querySelector('dialog[open]'))fetchRows().catch(()=>{});},30000);
    search.oninput=()=>{query=search.value;render();};
    filter.onchange=()=>{status=filter.value;render();};
    ordering.onchange=()=>{sort=ordering.value;render();};
  }catch{out.textContent='Couldn’t load your clients. ';const retry=document.createElement('button');retry.textContent='Retry';retry.onclick=()=>liveRoster(owner,preview);out.append(retry);return;}
  out.onclick=async event=>{
    const b=event.target.closest('button');if(!b)return;
    const id=b.dataset.feed||b.dataset.pdf||b.dataset.photo,client=rows.find(c=>c.id===id);if(!client)return;
    if(b.dataset.feed){await openCoachingFeed(client);return;}
    const isPdf=Boolean(b.dataset.pdf);
    if(isPdf&&!client.onboarding_completed_at)return;
    const dialog=document.querySelector('#panel').closest('dialog');
    const panel=dialog.querySelector('#panel');
    dialog.querySelector('#panelTitle').textContent=(isPdf?'Onboarding summary':'Before photo')+' · '+client.name;
    dialog.classList.toggle('onboarding-report-dialog',isPdf);
    if(isPdf){
      dialog.addEventListener('close',()=>{if(!dialog.open){dialog.classList.remove('onboarding-report-dialog');panel.replaceChildren();}},{once:true});
    }
    const loading=document.createElement('p');loading.textContent='Loading…';panel.replaceChildren(loading);dialog.showModal();
    try{
      let blob;
      if(isPdf){
        const [result,{showReport}]=await Promise.all([db.rpc('creator_client_summary',{client:id}),import('./onboarding-report.js?v=1')]);
        if(!loading.isConnected||!dialog.open)return;
        if(result.error)throw Error();
        if(!result.data){loading.textContent='This completed onboarding report is unavailable for this account.';return;}
        await showReport(panel,dialog,result.data);
        return;
      }else{
        const file=await db.rpc('creator_start_photo',{client:id});
        if(file.error||!file.data)throw Error();
        const {data,error}=await db.storage.from('client-progress').download(file.data);
        if(error)throw error;blob=data;
      }
      if(!dialog.open||!loading.isConnected||run!==generation)return;
      const url=URL.createObjectURL(blob);
      const link=document.createElement('a');link.href=url;link.textContent='Download photo';link.download=(client.name||'Client')+' - before photo';
      const view=document.createElement('img');view.src=url;view.className='client-file';
      view.alt='Before photo shared by '+client.name;
      panel.replaceChildren(link,view);
      dialog.addEventListener('close',()=>{URL.revokeObjectURL(url);if(!dialog.open)panel.replaceChildren();},{once:true});
    }catch{
      if(!loading.isConnected||!dialog.open)return;
      loading.textContent='Couldn’t load this file. ';
      const retry=document.createElement('button');retry.textContent='Retry';retry.type='button';
      retry.onclick=()=>{dialog.close();setTimeout(()=>out.querySelector('['+(isPdf?'data-pdf':'data-photo')+'="'+CSS.escape(id)+'"]')?.click(),0);};
      loading.append(retry);
    }
  };
  if(clientId && !root.hidden && !document.querySelector('dialog[open]')){
    const row=rows.find(r=>r.id===clientId);
    if(row && destination==='reports')await openCoachingFeed(row);
    if(row && destination==='onboarding')out.querySelector('[data-pdf="'+CSS.escape(clientId)+'"]')?.click();
  }
}
