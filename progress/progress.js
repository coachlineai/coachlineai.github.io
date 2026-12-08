import {dashboardOfferPreferences} from '../client-offer-preference.js?v=1';
import {isRestDay,workoutSessions} from './workout.js?v=rest-1';
import {renderJourney,renderPhotoGallery} from './journey.js?v=views3';
import {dailyTargets,formatTarget} from './nutrition.js?v=targets2';
const $=s=>document.querySelector(s);
const api='https://kvpngwwaemdjwchslcov.supabase.co/rest/v1/rpc/';
const key='sb_publishable_Ls2Da1rHiPIT8VR-9RbSGw_FkS_ofgL';
const valid=/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const params=new URLSearchParams(location.hash.slice(1));
const startingGallery=params.has('gallery');
let token=startingGallery?params.get('gallery'):params.get('access');
const preview=location.search==='?preview';
try {
 if(!startingGallery && token && valid.test(token)){sessionStorage.setItem('client-progress',token);params.delete('access');history.replaceState(null,'',location.pathname+location.search+(params.has('view')?'#view='+encodeURIComponent(params.get('view')):''));}
 else if(!startingGallery && !token)token=sessionStorage.getItem('client-progress');
}catch{}
const local=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const today=()=>local(new Date());
const date=s=>new Date(s+'T12:00:00');
function shift(s,n){const d=date(s);d.setDate(d.getDate()+n);return local(d);}
const fmt=(s,options)=>date(s).toLocaleDateString(undefined,options);
const eventDay=e=>e.day||local(new Date(e.at));
let offerFetched=false, offerState=null;
let selected=today(), tab=tabFrom(params),monthOpen=false,filter='All',data=null,entry=null,loading=false;
function el(parent,type,text,cls){const node=document.createElement(type);if(text!=null)node.textContent=text;if(cls)node.className=cls;parent.append(node);return node;}
function btn(parent,text,action,cls='soft'){const b=el(parent,'button',text,cls);b.type='button';b.onclick=action;return b;}
function card(parent){return el(parent,'section',null,'card');}
async function rpc(name,args){const response=await fetch(api+name,{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({ticket:token,...args})});if(!response.ok)throw Error('network');return response.json();}
function tabFrom(params){return ({progress:'Progress',calendar:'Calendar',photos:'Photos'})[params.get('view')]||'Today';}
function go(value,push=true){
 if(push && tab!==value)history.pushState(null,'',location.pathname+location.search+'#view='+value.toLowerCase());
 tab=value;document.body.classList.remove('menu-open');$('#menu').setAttribute('aria-expanded','false');
 render();window.scrollTo(0,0);
}
window.addEventListener('popstate',()=>go(tabFrom(new URLSearchParams(location.hash.slice(1))),false));
$('#menu').onclick=()=>$('#menu').setAttribute('aria-expanded',String(document.body.classList.toggle('menu-open')));
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>go(b.dataset.tab));
function rows(kind,day){return data.events.filter(e=>e.kind===kind&&(!day||eventDay(e)===day));}
function daily(view){
 const day=today(), meals=rows('meal_log',day),burn=[...rows('burn',day),...rows('burn_estimate',day)];
 const nutrition=data.profile&&dailyTargets({...data.profile,goal:data.goal});
 const targets=nutrition?.dailyKcal||[],macros=nutrition?.macroGrams||[];
 const show=!!nutrition;
 const box=card(view);box.classList.add('nutrition-card');
 const bar=el(box,'div',null,'journey-heading');el(bar,'h2','Daily nutrition');btn(bar,'Log a meal',()=>openMeal(day),'soft');
 const eaten=meals.reduce((sum,e)=>sum+Number(e.kcal||0),0);
 const hero=el(box,'div',null,'calorie-line');
 const number=el(hero,'div');el(number,'small','Calories eaten');el(number,'strong',eaten.toLocaleString());el(number,'span',show?'of '+formatTarget(targets)+' kcal target':'kcal logged');
 const active=el(hero,'div');el(active,'small','Calories burned');el(active,'strong',burn.length?burn.reduce((sum,e)=>sum+Number(e.kcal||0),0).toLocaleString():'—');el(active,'span',burn.some(e=>e.kind==='burn_estimate'&&!e.machineCalories)?'Workout kcal · includes estimate':'Active kcal logged');
 const baseTarget=targets[0];
 if(show){const ring=el(hero,'div',null,'kcal-ring');ring.style.setProperty('--fill',Math.min(100,eaten/baseTarget*100)+'%');ring.setAttribute('aria-hidden','true');el(ring,'b','kcal');}
 const g=el(box,'div',null,'macro-cards');
 for(const [k,label] of [['protein','Protein'],['carbs','Carbs'],['fat','Fat']]){
  const tile=el(g,'div',null,'macro '+k), value=meals.reduce((sum,e)=>sum+Number(e.macros?.[k]||0),0);
  el(tile,'small',label);el(tile,'strong',Number(value.toFixed(1))+' g');if(macros.length)el(tile,'span','of '+formatTarget(macros.map(row=>row[k]))+' g');
 }
 el(box,'p',meals.length+' meals logged','nutri-footer');
}
const days=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const slots=[['Breakfast','Morning'],['Lunch','Midday'],['Snack','Afternoon'],['Dinner','Evening']];
function routine(view,day,scope='All'){
 const box=card(view);el(box,'h3','Daily checklist');
 function dayPlan(kind){
  const weekly=rows(kind).filter(e=>eventDay(e)<=day).at(-1)?.body||'';
  const prefix=days[date(day).getDay()]+':';
  return weekly.split('\n').find(x=>x.trim().toLowerCase().startsWith(prefix.toLowerCase()))?.trim().slice(prefix.length).trim()||'';
 }
 const meal=dayPlan('meal');
 const scheduled=rows('workout_schedule',day).at(-1);
 const workout=scheduled?.body||dayPlan('workout');
 const sessionChecklist=scheduled?.session && /^(?:✅|⌛️)/u.test(workout);
 if(day===today()&&tab==='Today'){
  const settings=el(box,'details');el(settings,'summary','Daily text reminders');el(settings,'p','Breakfast at 8 AM, lunch at noon, snack at 3 PM, dinner at 6 PM, and a workout check at 8 PM in your local time.');
  btn(settings,data.reminders?'Turn reminders off':'Turn reminders on',async e=>{
   const b=e.currentTarget;b.disabled=true;
   try{
    if(!preview&&!await rpc('set_routine_reminders',{enabled:!data.reminders}))throw Error();
    data.reminders=!data.reminders;render();
   }catch{b.disabled=false;feedback.textContent='Couldn’t save reminder preferences. Refresh and try again.';}
  });
 }
 const feedback=el(box,'p','','muted');feedback.setAttribute('role','status');
 function task(label,detail,checked){
  const row=el(box,'div',null,'routine-row');
  const copy=el(row,'div');el(copy,'strong',label);if(detail)for(const line of detail.split('\n'))el(copy,'small',line);
  if(label!=='Workout'){
    const status=el(row,'span',checked?'✓ Logged':'—','muted');
    status.setAttribute('aria-label',checked?label+' logged':label+' not logged');
    return;
  }
  const button=btn(row,checked?'✓ Done':'Mark done',async()=>{
   button.disabled=true;
   try{
    if(preview)data.events.push({kind:label==='Workout'?'workout_done':'meal_done',at:new Date().toISOString(),day,body:label});
    else if(!(sessionChecklist && label==='Workout'?await rpc('finish_live_workout',{session:scheduled.session}):await rpc('check_client_task',{day,task:label})))throw Error();
    if(preview)render();else await refresh();
   }catch{feedback.textContent='Couldn’t save that check. Try again.';button.disabled=false;}
  });
  button.setAttribute('aria-label',label+(checked?' completed':' · Mark done'));button.disabled=checked||day>today()||day<shift(today(),-90);
 }
 if(scope!=='Workouts')for(const [slot,period] of slots){
  const item=meal.split('|').map(x=>x.trim()).find(x=>x.toLowerCase().startsWith(slot.toLowerCase()+':'));
  if(meal && !item)continue;
  task(slot,period+(item?' · '+item.slice(slot.length+1).trim():''),rows('meal_done',day).some(e=>e.body===slot)||rows('meal_log',day).some(e=>e.macros?.slot===slot));
 }
 if(scope!=='Meals'){
  const checked=sessionChecklist?rows('workout_done',day).some(e=>e.session===scheduled.session):rows('workout_done',day).length>0||rows('burn',day).length>0;
  const restDay=isRestDay(workout);
  if(restDay){
   const achieved=el(box,'section',null,'session-log');
   el(achieved,'h4','Achieved');
   el(achieved,'p',workout);
  }
  else if(workout||checked)task('Workout',[data.trainingTime,workout].filter(Boolean).join(' · '),checked);
  else el(box,'p','Your training session will appear here when your coach shares a plan.','muted');
  const sessions=workoutSessions(data.events,day,eventDay);
  sessions.forEach((session,index)=>{
    const log=el(box,'section',null,'session-log');
    el(log,'h4',(sessions.length>1?'Session '+(index+1):'Workout log')+' · '+session.status);
    let sets=0,reps=0;
    for(const ex of session.exercises.values()){
      sets+=ex.reps.length;reps+=ex.reps.reduce((sum,n)=>sum+n,0);
      el(log,'p',ex.name+' · '+ex.reps.join(' / ')+' reps');
    }
    if(sets)el(log,'strong',sets+' sets · '+reps+' total reps');
    if(session.activeKcal!==null)el(log,'p',session.activeKcal+' active kcal logged');
    if(session.status==='Skipped')return;
    if(!sets&&session.status==='Completed')el(log,'p','Strength workout? Text the exercise and reps you finished in each set.','muted');
    for(const [items,label,missing] of [[session.snaps,'Workout snap','Send a workout snap in Messages.'],[session.trackers,'Tracker screenshot','If you use a tracker, send its workout summary with active calories.']]){
      if(!items.length){if(session.status==='Completed')el(log,'p',missing,'muted');continue;}
      for(const item of items){
        const b=el(log,'button',label,'session-photo');b.type='button';b.setAttribute('aria-label','Open '+label.toLowerCase());
        loadPhoto(b,item.id,label);
      }
    }
  });
  if(workout&&!restDay&&!checked&&day<=today()&&day>=shift(today(),-7)&&!preview){
   const more=el(box,'details');el(more,'summary','Missed this session?');
   const label=el(more,'label','Which day works better?');const pick=el(label,'input');pick.type='date';pick.min=shift(today(),1);pick.max=shift(today(),14);pick.value=pick.min;
   btn(more,'Swap sessions',async e=>{const b=e.currentTarget;b.disabled=true;try{if(!await rpc('swap_client_workouts',{original:day,destination:pick.value}))throw Error();selected=pick.value;tab='Calendar';await refresh();}catch{feedback.textContent='Choose a future day with a scheduled session or rest day.';b.disabled=false;}});
  }
 }
}
function plan(view,kind,day){
 const seq=rows(kind).filter(e=>local(new Date(e.at))<=day),latest=seq.at(-1), box=card(view);
 el(box,'h3',kind==='meal'?'Meal plan':'Workout plan');
 if(!latest){el(box,'p','No plan shared by this date.','muted');return;}
 const weekday=days[date(day).getDay()];
 const dailyLine=latest.body.split('\n').find(line=>line.trim().toLowerCase().startsWith(weekday.toLowerCase()+':'));
 const override=kind==='workout'?rows('workout_schedule',day).at(-1)?.body:null;
 if(override||dailyLine)el(box,'p',override||dailyLine.trim().slice(weekday.length+1).trim().replaceAll(' | ','\n'),'copy');
 el(box,'small','Plan shared '+fmt(local(new Date(latest.at)),{month:'short',day:'numeric',year:'numeric'}),'date');
 if(dailyLine){const more=el(box,'details');el(more,'summary','Full weekly plan');el(more,'p',latest.body,'copy');}
 else el(box,'p',latest.body,'copy');
 const history=el(box,'details');el(history,'summary','Plan history ('+seq.length+')');
 for(const e of [...seq].reverse()){el(history,'p',fmt(local(new Date(e.at)),{month:'short',day:'numeric',year:'numeric'}),'date');el(history,'p',e.body,'copy');}
}
const labels={workout_details:'Exercises logged',workout_schedule:'Workout schedule',meal_done:'Meal completed',client_status:'Reported activity',progress:'Progress photo',meal_log:'Meal logged',workout_done:'Workout completed',burn:'Workout calories',burn_estimate:'Estimated workout calories',checkin_note:'Your check-in',review:'Coach feedback',friday:'Friday check-in',meal:'Meal plan updated',workout:'Workout plan updated'};
let unit='lb', weightEntry;
let photoObserver;
const photoUrls=new Map();
function clearPhotos(){
 photoObserver?.disconnect();
 for(const url of photoUrls.values())URL.revokeObjectURL(url);
 photoUrls.clear();
}
function loadPhoto(button,id,label){
 async function fetchThumb(){
  if(button.dataset.busy || !button.isConnected)return;
  button.dataset.busy='true';button.textContent='Loading…';
  try{
   const r=await fetch(api.replace('/rest/v1/rpc/','/functions/v1/client-progress-photo'),{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({ticket:token,eventId:id,gallery:startingGallery})});
   if(!r.ok)throw Error();
   const blob=await r.blob();if(!button.isConnected)return;
   const url=URL.createObjectURL(blob);photoUrls.set(id,url);
   const img=new Image();img.alt=label;img.src=url;await img.decode();
   if(!button.isConnected)return;
   button.replaceChildren(img);button.onclick=()=>{
    $('#photo-title').textContent=label;const full=$('#photo-viewer img');full.alt=label;full.src=url;$('#photo-viewer').showModal();
   };
  }catch{if(button.isConnected){const old=photoUrls.get(id);if(old)URL.revokeObjectURL(old);photoUrls.delete(id);button.textContent='Retry photo';delete button.dataset.busy;}}
 }
 button.onclick=fetchThumb;
 if(!photoObserver)photoObserver=new IntersectionObserver(entries=>{
   for(const e of entries)if(e.isIntersecting){photoObserver.unobserve(e.target);e.target.loadThumb();}
 },{rootMargin:'100px'});
 button.loadThumb=fetchThumb;photoObserver.observe(button);
}
function timeline(view,events){
 if(!events.length){el(view,'p','No entries yet.','muted');return;}
 for(const e of [...events].reverse()){
  const c=card(view);el(c,'small',fmt(eventDay(e),{month:'short',day:'numeric',year:'numeric'}),'date');el(c,'h3',e.machineCalories?'Machine workout calories':labels[e.kind]);el(c,'p',e.body,'copy');

  if(e.kind==='meal_log'&&data.adult&&e.kcal!=null){
   const nutrients=[e.kcal+' kcal'];
   for(const key of ['protein','carbs','fat'])if(e.macros?.[key]!=null)nutrients.push(e.macros[key]+' g '+key);
   el(c,'small',nutrients.join(' · '));
  }
  if(['burn','burn_estimate'].includes(e.kind)&&data.adult&&e.kcal!=null)el(c,'small',e.kcal+' active kcal');
 }
}
function calendar(view){
 const ctr=el(view,'div',null,'controls');
 function move(n){
  if(monthOpen){const d=date(selected);d.setDate(1);d.setMonth(d.getMonth()+n);selected=local(d);}
  else selected=shift(selected,n*7);
  render();
 }
 btn(ctr,'‹',()=>move(-1)).setAttribute('aria-label','Previous '+(monthOpen?'month':'week'));
 btn(ctr,fmt(selected,{month:'long',year:'numeric'})+(monthOpen?' ▴':' ▾'),()=>{monthOpen=!monthOpen;render()}).setAttribute('aria-expanded',String(monthOpen));
 btn(ctr,'›',()=>move(1)).setAttribute('aria-label','Next '+(monthOpen?'month':'week'));
 const grid=el(view,'div',null,monthOpen?'month':'days');
 const start=monthOpen?selected.slice(0,8)+'01':shift(selected,-date(selected).getDay());
 if(monthOpen){days.forEach(d=>el(grid,'small',d.slice(0,3)));for(let i=0;i<date(start).getDay();i++)el(grid,'span');}
 const count=monthOpen?new Date(date(start).getFullYear(),date(start).getMonth()+1,0).getDate():7;
 for(let i=0;i<count;i++){
  const s=shift(start,i),b=btn(grid,'',()=>{selected=s;render()},'daynum'+(s===selected?' selected':''));
  b.setAttribute('aria-label',fmt(s,{dateStyle:'full'}));b.setAttribute('aria-pressed',String(s===selected));
  if(!monthOpen)el(b,'small',fmt(s,{weekday:'short'}));el(b,'strong',date(s).getDate());
  if(data.events.some(e=>eventDay(e)===s))el(b,'i',null,'marker');
 }
 const bar=el(view,'div',null,'controls');el(bar,'h2',fmt(selected,{weekday:'short',month:'short',day:'numeric'}));const label=el(bar,'label','Show');const pick=el(label,'select');for(const f of ['All','Meals','Workouts'])el(pick,'option',f);pick.value=filter;pick.onchange=()=>{filter=pick.value;render()};
 routine(view,selected,filter);if(filter!=='Workouts')plan(view,'meal',selected);if(filter!=='Meals')plan(view,'workout',selected);
 el(view,'h2','Logged that day');timeline(view,data.events.filter(e=>eventDay(e)===selected&&(filter==='Meals'?['meal_log','meal_done']:filter==='Workouts'?['burn','burn_estimate','workout_done','workout_details','workout_schedule']:['workout_schedule','meal_done','meal_log','burn','burn_estimate','workout_done','workout_details','review','checkin_note']).includes(e.kind)));
}
function showOfferCard(view){
 if(preview||startingGallery||!data?.adult)return;
 if(offerState)view.append(dashboardOfferPreferences(offerState,async(p_action,p_disclosure)=>{
  const next=await rpc('client_creator_offer_preference',{p_source:'dashboard',p_action,p_disclosure});if(next)offerState=next;
  return next;
 }));
 else if(!offerFetched){
  offerFetched=true;
  void rpc('client_creator_offer_preference',{p_source:'dashboard',p_action:'read'}).then(state=>{
   if(!state)return;offerState=state;
   if(tab==='Today'){const slot=$('#offers-slot');if(slot?.isConnected)showOfferCard(slot);}
  }).catch(()=>{});
 }
}
function render(){
 clearPhotos();const view=$('#view');view.replaceChildren();$('#section').textContent=tab;
 for(const b of document.querySelectorAll('[data-tab]'))b.setAttribute('aria-current',b.dataset.tab===(tab==='Photos'?'Progress':tab)?'page':'false');
 if(!data){$('#mobile-message').hidden=true;return;}
 const link=$('#message');link.hidden=!/^\+[1-9]\d{7,14}$/.test(data.phone||'');const mobile=$('#mobile-message');mobile.hidden=link.hidden;if(!link.hidden){link.href='sms:'+data.phone;mobile.href=link.href;}
 const galleryUI={el,btn,card,unit,eventDay,loadPhoto,openGallery:()=>go('Photos')};
 if(tab==='Today'){el(view,'p',fmt(today(),{weekday:'long',month:'long',day:'numeric'}),'date');el(view,'h1',data.name?'Today, '+data.name:'Today');const offers=el(view,'div');offers.id='offers-slot';showOfferCard(offers);if(data.adult)daily(view);routine(view,today());
 if(data.goal)el(view,'p','Your goal · '+data.goal,'muted');if(data.adult)btn(view,'View weight and photos',()=>go('Progress'),'soft progress-shortcut');plan(view,'workout',today());plan(view,'meal',today());}
 else if(tab==='Calendar'){el(view,'h1','Calendar');calendar(view);}
 else if(tab==='Photos'&&data.adult){
  btn(view,'Back to progress',()=>go('Progress'),'soft');renderPhotoGallery(view,data,galleryUI,true);
  const notes=data.events.filter(e=>e.kind==='review' && e.body?.startsWith('Trainer feedback ('));
  if(notes.length){el(view,'h2','Your trainer’s feedback');timeline(view,notes);}
 }else{
  el(view,'h1','Your progress');
  if(data.adult)renderJourney(view,data,{...galleryUI,setUnit:value=>{unit=value;render();},openWeight,loadPhoto,eventDay});
  if(data.profile){
   const info=el(view,'details',null,'card');el(info,'summary','Onboarding profile');
   el(info,'p',[data.goal,data.profile.heightCm?data.profile.heightCm+' cm':null,data.profile.workouts?data.profile.workouts+' workouts per week':null].filter(Boolean).join(' · '));
  }
  el(view,'h2','Coaching history');timeline(view,data.events.filter(e=>e.kind!=='progress'));
 }
}
const form=$('dialog form');function openMeal(day){form.reset();form.elements.day.value=day;form.elements.day.max=today();form.querySelector('p').textContent='';entry=crypto.randomUUID();$('#meal').showModal();}
$('#cancel').onclick=()=>$('#meal').close();
form.onsubmit=async ev=>{ev.preventDefault();const f=new FormData(form),body={entry,meal:f.get('meal').trim(),day:f.get('day'),slot:f.get('slot')||null};
 for(const k of ['calories','protein','carbs','fat'])body[k]=Number(f.get(k));
 const save=form.querySelector('.primary');save.disabled=true;
 try{if(preview)data.events.push({kind:'meal_log',at:new Date().toISOString(),day:body.day,body:body.meal,kcal:body.calories,macros:body});
 else if(!await rpc('log_client_routine_meal',body))throw Error();
 $('#meal').close();if(!preview)await refresh();render();
 }catch{form.querySelector('p').textContent='Couldn’t save this meal. Check the entry or text PROGRESS for a fresh link.';}finally{save.disabled=false;}
};
const weigh=$('#weigh form');
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>document.getElementById(b.dataset.close).close());
function openWeight(){
 weigh.reset();weigh.elements.unit.value=unit;weigh.elements.day.max=today();weigh.elements.day.min=data.startDay||'';
 weigh.elements.day.value=today();weigh.querySelector('[role=status]').textContent='';weightEntry=crypto.randomUUID();$('#weigh').showModal();
}
weigh.onsubmit=async event=>{
 event.preventDefault();const f=new FormData(weigh),kg=Number(f.get('value'))*(f.get('unit')==='lb'?0.45359237:1),day=String(f.get('day'));
 const status=weigh.querySelector('[role=status]'),save=weigh.querySelector('.primary');save.disabled=true;
 try{
  if(kg<10||kg>650){status.textContent='Check the weight and unit, then try again.';return;}
  if(preview){data.weights=(data.weights||[]).filter(w=>w.day!==day).concat({kg,day}).sort((a,b)=>a.day.localeCompare(b.day));}
  else if(!await rpc('log_client_weight',{entry:weightEntry,day,kg}))throw Error();
  unit=f.get('unit');$('#weigh').close();if(preview)render();else await refresh();
 }catch{status.textContent='Couldn’t save your weigh-in. Check your connection or request a fresh dashboard link.';}
 finally{save.disabled=false;}
};
async function refresh(){
 if(loading)return;loading=true;
 try{
  if(!valid.test(token||''))throw Error('link');
  if(startingGallery){
    $('#menu').hidden=true;$('#sidebar').hidden=true;$('#section').textContent='Starting photos';
    const gallery=await rpc('start_gallery_entries',{});if(!gallery)throw Error('link');
    data=gallery;clearPhotos();const view=$('#view');view.replaceChildren();
    renderPhotoGallery(view,data,{card,el,btn,unit,eventDay,loadPhoto},true);
    const notes=gallery.events.filter(e=>e.kind==='review');
    if(notes.length){el(view,'h2','Your trainer’s feedback');timeline(view,notes);}
    $('#status').textContent='';return;
  }
  const d=await rpc('read_client_progress',{});if(!d)throw Error('link');
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  data=d;
  if(zone && d.zone!==zone && await rpc('set_client_routine_zone',{zone}).catch(()=>false)){
   data=await rpc('read_client_progress',{});if(!data)throw Error('link');
  }
  $('#status').textContent='';render();
 }catch(err){data=null;$('#message').hidden=true;document.querySelectorAll('dialog[open]').forEach(dialog=>dialog.close());render();$('#status').textContent=err.message==='link'?'Text PROGRESS to your Coachline number for a fresh private link.':'Couldn’t load your dashboard. Check your connection and refresh.';}
 finally{loading=false;}
}
if(preview){const stamp=new Date().toISOString();data={name:'Alex',startDay:shift(today(),-21),weights:[{day:shift(today(),-14),kg:77.6},{day:shift(today(),-7),kg:77.9},{day:today(),kg:77.2}],goal:'Lose weight',adult:true,phone:null,profile:{age:32,sex:'Male',workouts:'3–5',weightKg:78,heightCm:180,losing:true,targetKg:74,pace:0.75},events:[
 {kind:'meal',at:stamp,body:'Monday: Yogurt and berries, a chicken wrap, and bean chili.\nThursday: Oatmeal, a lentil bowl, and salmon with rice.'},
 {kind:'workout',at:stamp,body:'Monday: Strength session, 30 minutes.\nThursday: Walk for 25 minutes.'},
 {kind:'meal_log',at:stamp,day:today(),body:'Breakfast wrap',kcal:410,macros:{protein:24,carbs:47,fat:14}},
 {kind:'workout_done',at:stamp,day:today(),body:'Finished my workout',exercises:[{name:'Squats',reps:[10,8,8]}]},
 {kind:'workout_schedule',at:stamp,day:shift(today(),-1),body:'Rest day · Client skipped'},
 {kind:'burn',at:stamp,day:today(),body:'Active calories from a tracked workout.',kcal:240}]};$('#status').textContent='Preview · Sample client data';render();}
else{refresh();document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!document.querySelector('dialog[open]'))refresh()});setInterval(()=>{if(!document.hidden&&!document.querySelector('dialog[open]'))refresh()},60000);}
