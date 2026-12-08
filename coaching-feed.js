import {db} from './supabase-client.js';
import {createClientsBadge} from './clients-sidebar-badge.js';
let clientBadge;
function clientsBadge(){
  const badge=document.querySelector('#clients-unread');
  if(!badge)return null;
  return clientBadge??=createClientsBadge(badge,cursor=>db.rpc('creator_clients_sidebar_badge',cursor===undefined?{}:{through_id:cursor}));
}
export function acknowledgeClientsSidebar(){return clientsBadge()?.open();}


const titles={
  meal_done:'Meal completed',workout_schedule:'Workout rescheduled',
  client_status:'Reported activity',dashboard:'Dashboard link',joined:'Onboarding', client:'Client', coach:'AI coach', meal:'Meal plan', meal_log:'Meal logged', workout:'Workout plan',
  friday:'Friday check-in', review:'Coach feedback', progress:'Progress photo', checkin_note:'Client check-in',
  workout_done:'Workout completed', burn:'Workout calories', burn_file:'Tracker screenshot',
  burn_review:'Screenshot needs clarification', attention:'Trainer review', allergies:'Food allergies'
};
const time=value=>new Date(value).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
function element(tag,text,className){
  const el=document.createElement(tag);
  el.textContent=text;
  if(className)el.className=className;
  return el;
}
export async function updateCoachingCounts(){
  void clientsBadge()?.refresh();
  const [{data,error},leads,pilot,energy]=await Promise.all([db.rpc('creator_coaching_counts'),db.rpc('creator_page_leads'),db.rpc('pilot_dashboard_counts'),db.rpc('creator_daily_energy')]);
  const breakfast=document.querySelector('#breakfast-alert');
  if(breakfast && !energy.error){const count=energy.data.filter(c=>c.breakfast_missing).length;breakfast.hidden=!count;breakfast.textContent='Breakfast photo unlogged · '+count+(count===1?' client':' clients');}
  const leadCount=document.querySelector('#page-leads');
  if(leadCount&&!leads.error){leadCount.textContent=leads.data+' pending page '+(leads.data===1?'lead':'leads');leadCount.hidden=false;}
  if(error||!data)return;
  const launch=await db.rpc('creator_launch_counts');
  if(!launch.error && launch.data){
    const signups=launch.data.signups;
    document.querySelector('#pilot-joined').textContent=signups+(signups===1?' registration':' registrations');
  }
  if(pilot.error || !pilot.data) return;
  document.querySelector('#creator-pilot-total').textContent=pilot.data.mine;
  document.querySelector('#active-clients').textContent=pilot.data.active;

}
export function startCoachingCounts(){
  updateCoachingCounts();
  window.addEventListener('focus',updateCoachingCounts);
  setInterval(()=>{if(!document.hidden)updateCoachingCounts();},30000);
}
export async function openCoachingFeed(client){
  const panel=document.querySelector('#panel'),dialog=panel.closest('dialog');
  document.querySelector('#panelTitle').textContent=client.name+' · Coaching';
  const root=element('div','','coaching-feed');
  const plans=element('section',''),feed=element('section',''),entries=element('div','');
  const more=element('button','Earlier activity'),status=element('p','Loading coaching records…');
  more.type='button';more.hidden=true;
  feed.append(element('h3','Messages and activity'),entries,more);
  const nutrition=element('section','');
  nutrition.append(element('h3','Daily nutrition targets'),element('strong',client.energyTarget||'Target unavailable'));
  if(client.macroTarget)nutrition.append(element('p',client.macroTarget));
  root.append(nutrition,plans,feed,status);panel.replaceChildren(root);dialog.showModal();
  let oldest=null,busy=false;
  const urls=new Set();
  const alive=()=>dialog.open&&root.isConnected;
  function entry(a){
    const card=element('article','','coaching-entry');
    const header=element('header','');
    header.append(element('strong',titles[a.kind]||'Activity'),element('time',time(a.created_at)));
    card.append(header,element('p',a.body));
    if(['burn','workout_schedule'].includes(a.kind)&&a.workout_date)card.append(element('small','Workout date · '+a.workout_date));
    if(a.kind==='meal_log' && a.meal_nutrients){
      const m=a.meal_nutrients;
      card.append(element('small',[m.slot,a.kcal+' kcal',m.protein+' g protein',m.carbs+' g carbs',m.fat+' g fat'].filter(Boolean).join(' · ')));
    }
    if(a.kind==='progress' && a.photo_view){
      const details=document.createElement('details'),form=document.createElement('form');
      details.append(element('summary','Leave feedback'));
      const label=element('label','Feedback for this client'),input=document.createElement('textarea');
      input.required=true;input.maxLength=1000;label.append(input);
      const submit=element('button','Share on client dashboard'),result=element('p','');
      result.setAttribute('role','status');
      const request=crypto.randomUUID();
      form.onsubmit=async event=>{
        event.preventDefault();
        if(!input.value.trim() || submit.disabled)return;
        submit.disabled=true;input.readOnly=true;
        try{
          const {error}=await db.rpc('leave_checkin_feedback',{photo_id:a.id,note:input.value.trim(),request_id:request});
          if(error)throw error;
          form.replaceChildren(element('p','Feedback shared on the client dashboard.'));
        }catch{submit.disabled=false;input.readOnly=false;result.textContent='Couldn’t save this feedback. Try again.';}
      };
      form.append(label,submit,result);details.append(form);card.append(details);
    }
    if(a.asset){
      const button=element('button',a.kind==='progress'?'View progress photo':'View workout screenshot');
      button.type='button';
      button.onclick=async()=>{
        button.disabled=true;
        const {data,error}=await db.storage.from('client-progress').download(a.asset);
        if(!alive())return;
        if(error){button.disabled=false;button.textContent='Retry image';return;}
        const img=document.createElement('img'),url=URL.createObjectURL(data);
        urls.add(url);img.src=url;img.alt=a.kind==='progress'?'Client progress photo':'Client workout screenshot';img.className='client-file';
        button.replaceWith(img);
      };
      card.append(button);
    }
    return card;
  }
  async function refresh(older=false){
    if(busy||!alive())return;
    busy=true;more.disabled=true;
    try{
      const [activity,latest]=await Promise.all([
        db.rpc('creator_client_activity',{client:client.id,before_id:older?oldest:null}),
        older?Promise.resolve(null):db.rpc('creator_current_plans',{client:client.id})
      ]);
      if(!alive())return;
      if(activity.error||latest?.error)throw Error();
      if(latest){
        plans.replaceChildren(element('h3','Current plans'),...latest.data.map(entry));
        if(!latest.data.length)plans.append(element('p','Plans appear here when the coach sends them.'));
      }
      const rows=activity.data;
      if(older)entries.append(...rows.map(entry));
      else{
        entries.replaceChildren(...rows.map(entry));
        if(!rows.length)entries.append(element('p','Client activity will appear here.'));
      }
      oldest=rows.at(-1)?.id||oldest;
      more.hidden=rows.length<50;
      status.textContent='';
      if(!older&&rows.length){
        const marked=await db.rpc('creator_read_activity',{client:client.id,through_id:rows[0].id});
        if(!marked.error){updateCoachingCounts();window.dispatchEvent(new CustomEvent('coaching-read',{detail:client.id}));}
      }
    }catch{if(alive())status.textContent='Couldn’t load coaching records. Reopen the client to retry.';}
    finally{busy=false;more.disabled=false;}
  }
  more.onclick=()=>refresh(true);
  // Preserve expanded photos and older pages while the trainer is reading.
  const refreshButton=element('button','Refresh activity');
  refreshButton.onclick=()=>refresh();root.prepend(refreshButton);
  const timer=setInterval(()=>{
    if(!document.hidden&&alive()&&!entries.querySelector('details[open]')&&!urls.size&&entries.children.length<=50)refresh();
  },30000);
  dialog.addEventListener('close',()=>{clearInterval(timer);urls.forEach(url=>URL.revokeObjectURL(url));root.remove();},{once:true});
  await refresh();
}
