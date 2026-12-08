import {openClientChats} from './client-chats.js?v=takeover-availability-1';
import {db} from './supabase-client.js';

const by=id=>document.getElementById(id);
const node=(tag,text='')=>Object.assign(document.createElement(tag),{textContent:text});
function button(label,fn){
  const b=node('button',label);b.type='button';b.onclick=fn;return b;
}
async function call(name,args){
  const {data,error}=await db.rpc(name,args);
  if(error)throw Error(error.message);return data;
}
async function invoke(name,body){
  const {data,error}=await db.functions.invoke(name,{body});
  if(error){const detail=await error.context?.json?.().catch(()=>null);throw Error(detail?.error||error.message);}
  if(data?.error)throw Error(data.error);return data;
}
let view='',sequence=0,billing=null;
const dates=new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'});
const kindNames={joined:'Onboarding completed',client:'New client message',creator:'Creator message',coach:'Coach message',trial:'Free trial started',payment:'Payment activity',meal_log:'Meal logged',progress:'Progress photo',burn_file:'Workout tracker',workout_done:'Workout completed',client_status:'Client report',checkin_note:'Client check-in'};
let pageSize=50;
function incomeEvents(){
  return [...(billing?.trials||[]).map(t=>({...t,at:t.start,kind:'trial',body:'Free trial · '+(t.plan==='year'?'Annual':'Coaching')+' plan'})),
    ...(billing?.payments||[]).filter(p=>p.at).map(p=>({...p,kind:'payment',body:p.type+' · '+p.status}))]
    .map(r=>({at:r.at,kind:r.kind,name:r.client.name,client:r.client_id,digits:r.client.digits,body:r.body,destination:'income'}));
}
async function notices(token){
  const filter=by('notice-filter').value;
  const items=[];let more=false;
  if(filter!=='income'){
    for(let offset=0;offset<pageSize;offset+=50){
      const rows=await call('creator_activity_feed',{category:filter,page_offset:offset});if(token!==sequence)return;
      items.push(...rows.slice(0,50));more=rows.length>50;if(!more)break;
    }
  }
  if(filter==='income'||filter==='all')items.push(...incomeEvents());
  if(token!==sequence)return;
  const host=by('updates');host.replaceChildren();
  const sorted=items.sort((a,b)=>new Date(b.at)-new Date(a.at));
  const today=new Date().toDateString();let group='';
  for(const r of sorted.slice(0,pageSize)){
    const d=new Date(r.at),day=d.toDateString()===today?'Today':d.toLocaleDateString(undefined,{month:'long',day:'numeric',year:'numeric'});
    if(day!==group){group=day;host.append(node('h2',day));}
    const a=node('a');a.className='notice-row';
    const path=r.destination==='messages'?'client-chats/'+r.client:r.destination==='income'?'income/'+(r.client||'')+'/'+(r.digits||'')+'/'+r.kind+'/'+encodeURIComponent(r.at):'clients/'+r.destination+'/'+r.client;
    a.href='#'+path;const avatar=node('span',(r.name||'Client').slice(0,1).toUpperCase());avatar.className='notice-avatar';
    const body=node('span');body.className='notice-body';
    body.append(node('strong',(r.name||'Client')+' · '+(kindNames[r.kind]||r.kind.replaceAll('_',' '))),node('span',r.body),node('small',dates.format(d)));
    a.append(avatar,body,node('span','›'));host.append(a);
  }
  if(!items.length)host.append(node('p',filter==='income'&&!billing?'Loading billing activity…':'No activity in this view yet.'));
  if(more||sorted.length>pageSize)host.append(button('Show more',()=>{pageSize+=50;openHub(view);}));
}
by('notice-filter').onchange=()=>{pageSize=50;openHub(view);};

const attachments={visual:null,sound:null};
const links=new Set();
let request='',review=false,working=false,generated=null,listenUrl='',hasVoice=false,voiceDefaultApplied=false;
function linkList(text){
  const urls=[];
  for(const word of text.match(/(?:https?:\/\/|www\.)[^\s<>]+/gi)||[]){
    try{const u=new URL(word.startsWith('www.')?'https://'+word:word);if(!u.username&&!u.password)urls.push(u.href);}catch{}
  }return [...new Set(urls)];
}
function message(){
  const text=by('instruction').value.trim();
  const included=linkList(text);
  return [text,...[...links].filter(l=>!included.includes(l))].filter(Boolean).join('\n');
}
function validMessage(){return Boolean(message()||attachments.visual||attachments.sound);}
function audience(){return billing?.broadcastAudience;}
function refreshControls(){
  by('broadcast-audience').textContent=Number.isInteger(audience())?audience()+' eligible paid '+(audience()===1?'client':'clients'):billing?'Paid audience unavailable':'Checking paid audience…';
  by('broadcast-review').hidden=!review;by('use-ai-label').hidden=!hasVoice||Boolean(attachments.sound);
  by('listen-note').hidden=!by('use-ai-voice').checked;
  by('audience').textContent=audience()===0?'No opted-in clients with a collected payment yet.':by('broadcast-audience').textContent;
  for(const b of by('broadcast-form').querySelectorAll('button,input,textarea'))b.disabled=working;
  by('send-broadcast').disabled=working||!review||!audience();by('listen-note').disabled=working;
}
function clearAudio(){
  const player=by('broadcast-audio');player.pause();player.hidden=true;player.removeAttribute('src');
  if(listenUrl)URL.revokeObjectURL(listenUrl);listenUrl='';
}
function changed(){
  review=false;request='';generated=null;clearAudio();by('draft-status').textContent='';
  preview();refreshControls();
}
function externalCard(link){
  const a=node('a');a.href=link;a.target='_blank';a.rel='noopener noreferrer';a.className='external-card';
  const u=new URL(link);a.append(node('strong',u.hostname),node('span',u.pathname+u.search+u.hash),node('i','↗'));return a;
}
function preview(){
  const panel=by('broadcast-content');panel.replaceChildren();
  const copy=by('instruction').value.trim();if(copy)panel.append(node('p',copy));
  for(const u of new Set([...links,...linkList(copy)]))panel.append(externalCard(u));
  for(const item of Object.values(attachments)){
    if(!item)continue;
    const tag=item.kind==='sound'?'audio':/\.(mp4|mov)$/i.test(item.file.name)?'video':'img';
    const m=node(tag);m.src=item.url;if(tag==='img')m.alt='Selected broadcast photo';else m.controls=true;
    panel.append(m);
  }
  if(!panel.childElementCount)panel.append(node('small','Your message and attachments will appear here.'));
  by('link-list').replaceChildren(...[...links].map(l=>button('Remove '+new URL(l).hostname,()=>{links.delete(l);changed();})));
  by('asset-list').replaceChildren(...Object.values(attachments).filter(Boolean).map(a=>button('Remove '+a.file.name,()=>{clearFile(a.kind);changed();})));
}
function clearFile(kind){
  if(attachments[kind])URL.revokeObjectURL(attachments[kind].url);
  attachments[kind]=null;by(kind==='sound'?'broadcast-sound':'broadcast-file').value='';
}
function chooseFile(kind,input){
  const f=input.files[0];if(!f)return;
  if(!f.size||f.size>10*1024*1024||!(kind==='sound'?/\.(mp3|m4a)$/i:/\.(jpg|jpeg|png|mov|mp4)$/i).test(f.name)){
    clearFile(kind);changed();by('draft-status').textContent='Choose a supported file up to 10 MB.';return;
  }
  if(attachments[kind])URL.revokeObjectURL(attachments[kind].url);
  attachments[kind]={kind,file:f,url:URL.createObjectURL(f),id:null};
  if(kind==='sound')by('use-ai-voice').checked=false;changed();
}
by('broadcast-file').onchange=e=>chooseFile('visual',e.target);
by('broadcast-sound').onchange=e=>chooseFile('sound',e.target);
function addLink(){
  const input=by('broadcast-link');if(!input.value.trim())return true;
  try{
    const u=new URL(input.value.trim());
    if(!['https:','http:'].includes(u.protocol)||u.username||u.password)throw Error();
    links.add(u.href);input.value='';changed();return true;
  }catch{input.setCustomValidity('Enter an http or https link.');input.reportValidity();return false;}
}
by('add-link').onclick=addLink;
by('broadcast-link').oninput=e=>{e.target.setCustomValidity('');changed();};
by('instruction').oninput=changed;by('use-ai-voice').onchange=changed;
by('broadcast-form').onsubmit=e=>{
  e.preventDefault();if(working||!addLink())return;
  if(!validMessage()||message().length>1500){by('draft-status').textContent='Add text or a file and keep the message with links under 1,500 characters.';return;}
  if(by('use-ai-voice').checked&&!by('instruction').value.trim()){by('draft-status').textContent='Write a short script for the AI voice.';return;}
  review=true;request||=crypto.randomUUID();refreshControls();by('broadcast-review').scrollIntoView({block:'nearest'});
};
async function run(fn){
  if(working)return;working=true;refreshControls();
  try{await fn();}catch(e){by('draft-status').textContent=e.message;}finally{working=false;refreshControls();}
}
by('draft-ai').onclick=()=>run(async()=>{
  const instruction=by('instruction').value.trim();
  if(!instruction||instruction.length>1000)throw Error('Describe your announcement in up to 1,000 characters for the AI draft.');
  by('draft-status').textContent='Drafting…';
  const data=await invoke('coach-preview',{action:'draft-broadcast',message:instruction});
  if(!data.draft)throw Error('The AI could not draft that message.');
  for(const l of linkList(instruction))links.add(l);
  by('instruction').value=data.draft;changed();
});
by('listen-note').onclick=()=>run(async()=>{
  clearAudio();const blob=await invoke('creator-media',{action:'listen',message:message()});
  listenUrl=URL.createObjectURL(new Blob([blob],{type:'audio/mpeg'}));const player=by('broadcast-audio');player.src=listenUrl;player.hidden=false;await player.play().catch(()=>{});
});
async function upload(item){
  if(!item)return null;
  if(!item.id){
    const form=new FormData();form.append('purpose','broadcast');form.append('file',item.file);
    item.id=(await invoke('creator-media',form)).asset;
  }
  return item.id;
}
by('send-broadcast').onclick=()=>run(async()=>{
  if(!review||!request||!audience())return;
  by('draft-status').textContent='Preparing broadcast…';
  const media=await upload(attachments.visual);let audio=await upload(attachments.sound);
  if(by('use-ai-voice').checked){generated||=(await invoke('creator-media',{action:'render',message:message()})).asset;audio=generated;}
  const result=await invoke('creator-billing',{action:'publish-broadcast',request,message:message(),media,audio});
  if(!Number.isInteger(result.count))throw Error('Could not confirm the broadcast.');
  clearFile('visual');clearFile('sound');links.clear();by('instruction').value='';changed();
  by('draft-status').textContent='Queued for '+result.count+' paid '+(result.count===1?'client.':'clients.');
  await broadcast(sequence);
});
async function broadcast(token){
  const [history,voice]=await Promise.all([call('creator_send_history'),call('creator_voice_audience')]);
  if(token!==sequence)return;
  hasVoice=Boolean(voice?.voiceEnabled);
  if(!voiceDefaultApplied){by('use-ai-voice').checked=Boolean(hasVoice&&voice.voiceOnly&&!attachments.sound);voiceDefaultApplied=true;}
  refreshControls();const host=by('sent-history');host.replaceChildren();
  for(const h of history.filter(h=>!h.client)){
    const row=node('article');row.append(node('strong',h.message),node('small',dates.format(new Date(h.created_at))+' · '+h.sent+' sent · '+(h.total-h.sent-h.review-h.skipped)+' pending · '+h.skipped+' skipped · '+h.review+' need review'));host.append(row);
  }
  if(!host.childElementCount)host.append(node('p','Your sent broadcasts will appear here.'));
}
window.addEventListener('creator-billing-updated',e=>{billing=e.detail;refreshControls();if(view==='notifications')openHub(view);});
export function openHub(next){
  view=next;const token=++sequence;openClientChats(next);
  const fn={notifications:notices,chat:broadcast}[next];
  if(fn)fn(token).catch(()=>{if(token===sequence)by(next==='chat'?'draft-status':'updates').textContent='Couldn’t load the latest activity. Please refresh.';});
}
preview();refreshControls();
setInterval(()=>{if(!document.hidden&&!working&&['chat','notifications'].includes(view))openHub(view);},30000);
