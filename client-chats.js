import {db} from './supabase-client.js';

const by=id=>document.getElementById(id);
const view=by('client-chats-view'),list=by('threads'),stream=by('message-stream');
const drafts=new Map();
const recentPreviews=new Map();
const pendingPreviews=new Set();
let fetchingPreviews=0, previewObserver;
function applyPreview(row){
  const m=recentPreviews.get(row.id)?.message;
  if(!m||row.preview&&Date.parse(m.at)<Date.parse(row.latest))return;
  row.preview=m.body;row.speaker=m.role;row.latest=m.at;
}
function fetchVisiblePreviews(){
  while(active&&fetchingPreviews<2&&pendingPreviews.size){
    const id=pendingPreviews.values().next().value;
    pendingPreviews.delete(id);
    if(Date.now()-(recentPreviews.get(id)?.checked||0)<60000)continue;
    const entry={...recentPreviews.get(id),checked:Date.now()};
    recentPreviews.set(id,entry);fetchingPreviews++;
    db.functions.invoke('creator-chat-history',{body:{client:id,offset:0,preview:true}}).then(({data})=>{
      if(!data?.preview)return;
      entry.message=data.preview;
      const row=rows.find(r=>r.id===id);
      if(active&&row){
        applyPreview(row);
        const item=list.querySelector('[data-client="'+CSS.escape(id)+'"]');
        if(item){
          item.querySelector('.chat-snippet').textContent=previewText(row);
          item.querySelector('small').textContent=previewTime(row.latest);
        }
      }
    }).catch(()=>{}).finally(()=>{fetchingPreviews--;fetchVisiblePreviews();});
  }
}
let active=false, selected='', explicit=false, detail=null, rows=[], listPage=0, mine=false;
let listVersion=0, threadVersion=0, busy=false, searchTimer;
let offset=0, source='auto', more=false, currentSource='', canCompare=false;
const localTime=at=>new Date(at).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
const localDate=at=>new Date(at).toLocaleDateString([], {month:'short',day:'numeric',year:'numeric'});
const initials=name=>name.trim().split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toUpperCase();
function element(tag,cls,text){
  const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;
}
function action(text,fn){const b=element('button','',text);b.type='button';b.onclick=fn;return b;}
function feedback(text){by('chat-feedback').textContent=text;}
async function rpc(name,args){
  const {data,error}=await db.rpc(name,args);if(error)throw Error(error.message);return data;
}
function speaker(role){return ({client:'Client',creator:'You',coach:'AI coach',line:'Coaching line'})[role]||'Coachline';}
function previewText(row){return row.preview?(row.speaker==='client'?'':speaker(row.speaker)+': ')+row.preview:'No messages recorded';}
function previewTime(at){
  if(!at)return '';
  return localDate(at)===localDate(Date.now())?localTime(at):new Date(at).toLocaleDateString([],{month:'short',day:'numeric'});
}
function renderList(){
  const fragment=document.createDocumentFragment();
  previewObserver?.disconnect();
  previewObserver??=new IntersectionObserver(entries=>{
    for(const e of entries)if(e.isIntersecting)pendingPreviews.add(e.target.dataset.client);
    fetchVisiblePreviews();
  },{root:list});
  for(const r of rows){
    const b=action('',()=>{location.hash='client-chats/'+r.id;});
    b.dataset.client=r.id;b.className='chat-list-item';b.setAttribute('aria-current',String(r.id===selected));
    const avatar=element('span','chat-avatar',initials(r.name));avatar.setAttribute('aria-hidden','true');
    const info=element('span','chat-list-info');
    const title=element('span','chat-list-title');
    title.append(element('strong','',r.name),element('small','',previewTime(r.latest)));
    info.append(title,element('span','chat-snippet',previewText(r)));
    const meta=element('span','chat-row-meta','•• '+r.digits);
    if(r.manual)meta.append(element('span','manual-flag','Taken over'));
    info.append(meta);b.append(avatar,info);fragment.append(b);
  }
  if(!rows.length)fragment.append(element('p','chat-empty',by('thread-query').value||mine?'No matching conversations.':'No client conversations yet.'));
  list.replaceChildren(fragment);
  for(const row of list.querySelectorAll('.chat-list-item'))previewObserver.observe(row);
}
async function refreshList(){
  const token=++listVersion;
  try{
    const data=await rpc('creator_chat_list',{query_text:by('thread-query').value.trim(),only_manual:mine,page_offset:listPage*40});
    if(!active||token!==listVersion)return;
    rows=data.slice(0,40);rows.forEach(applyPreview);renderList();
    const paging=by('list-paging');paging.replaceChildren();
    if(listPage)paging.append(action('Previous',()=>{listPage--;refreshList();}));
    if(data.length>40)paging.append(action('Next',()=>{listPage++;refreshList();}));
    if(!selected&&rows.length&&matchMedia('(min-width:761px)').matches)select(rows[0].id,false);
  }catch{
    if(!active||token!==listVersion)return;
    list.replaceChildren(element('p','chat-empty','Couldn’t load conversations.'),action('Retry',refreshList));
  }
}
function blank(text){
  by('thread-open').hidden=true;
  const placeholder=by('thread-placeholder');
  placeholder.hidden=false;placeholder.textContent=text;
  if(selected&&explicit){
    const back=action('Back to client list',()=>{location.hash='client-chats';});
    back.className='chat-placeholder-back';placeholder.prepend(back);
  }
}
function select(id,fromLink){
  selected=id;explicit=fromLink;threadVersion++;offset=0;source='auto';currentSource='';canCompare=false;more=false;
  detail=null;stream.replaceChildren();feedback('');blank(id?'Opening conversation…':'Choose a client to open their conversation.');
  view.classList.toggle('reading-chat',Boolean(id&&explicit));
  renderList();
  if(id)refreshThread();
}
function takeoverControl(chat,busy){
  if(chat.manual)return {label:'Resume AI replies',disabled:busy};
  if(chat.verified===false)return {label:'Takeover unavailable',disabled:true};
  if(chat.eligible!==true)return {label:'Waiting for client text',disabled:true};
  return {label:'Take over to reply',disabled:busy};
}
function updateControls(){
  const d=detail;if(!d)return;
  by('chat-name').textContent=d.name||'Client';
  by('chat-initials').textContent=initials(d.name||'Client');
  by('chat-mode').textContent=d.manual?'You’re handling this chat':'AI coach is replying';
  by('chat-mode').className=d.manual?'manual-mode':'ai-mode';
  const control=takeoverControl(d,busy);
  by('chat-takeover').textContent=control.label;
  by('chat-takeover').disabled=control.disabled;
  by('chat-takeover').setAttribute('aria-pressed',String(d.manual));
  const writable=Boolean(d.manual&&d.eligible);
  by('reply-text').disabled=!writable||busy;
  by('send-direct').disabled=!writable||busy||!by('reply-text').value.trim();
  by('reply-hint').textContent=d.verified===false?'Takeover requires a verified number with texting permission.':!d.eligible?(d.manual?'The AI is paused. Resume AI replies, or wait for this client to text asking for help.':'You can take over and reply after this client texts asking for help. AI replies stay on until then.'):d.manual?'The AI is paused for this client.':'Take over this chat to reply yourself.';
}
function renderMessages(messages,prepend){
  const scroller=stream.parentElement,oldHeight=scroller.scrollHeight,oldTop=scroller.scrollTop;
  const firstRender=!stream.querySelector('.chat-message');
  const seen=new Set(prepend?Array.from(stream.querySelectorAll('.chat-message'),b=>b.dataset.key):[]);
  const atBottom=oldHeight-oldTop-scroller.clientHeight<48;
  if(!prepend)stream.replaceChildren();
  const frag=document.createDocumentFragment();
  for(const m of messages){
    const key=JSON.stringify([m.sort||'',m.role,m.at,m.body]);
    if(seen.has(key))continue;
    seen.add(key);
    const incoming=m.role==='client';
    const bubble=element('div','chat-message '+(incoming?'incoming':'outgoing'));
    bubble.dataset.key=key;
    const author=incoming?detail.name||'Client':speaker(m.role);
    bubble.append(element('span','bubble-who',author),element('p','',m.body));
    const stamp=element('time','',localTime(m.at));stamp.dateTime=m.at;
    bubble.dataset.day=localDate(m.at);
    if(m.status && ['ERROR','DECLINED'].includes(m.status))stamp.append(' · Delivery failed');
    bubble.append(stamp);frag.append(bubble);
  }
  if(prepend)stream.prepend(frag);else stream.append(frag);
  for(const divider of stream.querySelectorAll('.chat-day,.chat-empty'))divider.remove();
  let day='';
  for(const bubble of stream.querySelectorAll('.chat-message')){
    if(day!==bubble.dataset.day){day=bubble.dataset.day;bubble.before(element('div','chat-day',day));}
  }
  if(!stream.children.length)stream.append(element('p','chat-empty','No messages in this conversation yet.'));
  if(prepend)scroller.scrollTop=oldTop+scroller.scrollHeight-oldHeight;
  else if(atBottom||firstRender)scroller.scrollTop=scroller.scrollHeight;
}
async function refreshThread(older=false){
  const id=selected,token=++threadVersion;if(!id)return;
  const next=older?offset+50:0;
  by('older-chats').disabled=true;
  const wantProvider=source!=='recorded'&&(!older||currentSource==='sendblue');
  const provider=wantProvider?db.functions.invoke('creator-chat-history',{body:{client:id,offset:next}}).catch(()=>({data:null,error:true})):null;
  try{
    const [d,remote]=await Promise.all([rpc('creator_inbox',{client:id,page_offset:next}),provider]);
    if(!active||token!==threadVersion||selected!==id)return;
    if(!d){blank('This conversation is unavailable.');return;}
    if(older&&currentSource==='sendblue'&&(remote?.error||remote?.data?.source!=='sendblue'))throw Error('History unavailable');
    const feed=remote?.data;
    const useProvider=feed?.source==='sendblue'&&(older||feed.messages.length||feed.more);
    const messages=useProvider?feed.messages:d.messages;
    if(!older && currentSource && currentSource!==(useProvider?'sendblue':'recorded'))stream.replaceChildren();
    detail=d;by('thread-placeholder').hidden=true;by('thread-open').hidden=false;
    by('reply-text').value=drafts.get(id)?.text||'';updateControls();
    offset=next;currentSource=useProvider?'sendblue':'recorded';more=useProvider?feed.more:messages.length===50;
    if(useProvider)canCompare=true;
    by('older-chats').hidden=!more;by('older-chats').disabled=false;
    const swap=by('history-source');swap.hidden=!canCompare;
    swap.textContent=useProvider?'Saved transcript':'Sendblue history';
    renderMessages(messages,older);
    if(!older&&useProvider&&messages.length){
      const last=messages.at(-1),r=rows.find(row=>row.id===id);
      if(r&&(!r.latest||Date.parse(last.at)>=Date.parse(r.latest))){r.preview=last.body;r.speaker=last.role;r.latest=last.at;renderList();}
    }
    if(remote?.error)feedback('Sendblue history is unavailable. Showing the saved conversation.');
    else if(by('chat-feedback').textContent.startsWith('Sendblue history is unavailable'))feedback('');
  }catch{
    if(!active||token!==threadVersion)return;
    by('older-chats').disabled=false;
    if(!detail){
      blank('Couldn’t load the conversation. ');
      by('thread-placeholder').append(action('Retry',()=>refreshThread()));
    }else feedback('Couldn’t refresh the messages. Try again shortly.');
  }
}
by('thread-back').onclick=()=>{location.hash='client-chats';};
by('thread-query').oninput=()=>{clearTimeout(searchTimer);++listVersion;listPage=0;searchTimer=setTimeout(refreshList,180);};
by('thread-filters').onclick=e=>{
  const b=e.target.closest('[data-managed]');if(!b)return;
  mine=b.dataset.managed==='mine';listPage=0;
  for(const item of by('thread-filters').children)item.setAttribute('aria-pressed',String(item===b));
  refreshList();
};
by('older-chats').onclick=()=>{if(more)refreshThread(true);};
by('history-source').onclick=()=>{source=currentSource==='sendblue'?'recorded':'auto';refreshThread();};
by('reply-text').oninput=e=>{const text=e.target.value;drafts.set(selected,{text});updateControls();};
by('chat-takeover').onclick=async()=>{
  if(!detail||takeoverControl(detail,busy).disabled)return;
  const id=selected,manual=!detail.manual;
  busy=true;threadVersion++;updateControls();feedback('');
  try{
    await rpc('creator_set_takeover',{client:id,manual});
    if(active&&selected===id){if(detail)detail.manual=manual;feedback(manual?'Takeover active.':'AI replies resumed.');await refreshThread();}
    if(active)await refreshList();
  }catch{if(active&&selected===id)feedback('Couldn’t change who is replying. Try again.');}
  finally{busy=false;updateControls();}
};
by('direct-reply').onsubmit=async e=>{
  e.preventDefault();if(busy||!detail?.manual||!detail.eligible)return;
  const id=selected,draft=drafts.get(id);if(!draft?.text.trim())return;
  draft.request??=crypto.randomUUID();busy=true;threadVersion++;updateControls();
  try{
    await rpc('creator_queue_message',{client:id,message:draft.text.trim(),request:draft.request});
    drafts.delete(id);
    if(active&&selected===id){by('reply-text').value='';feedback('Reply queued for delivery.');await refreshThread();}
  }catch{if(active&&selected===id)feedback('Couldn’t queue this reply. Your draft is saved here.');}
  finally{busy=false;updateControls();}
};
export function openClientChats(next){
  if(next!=='client-chats'){
    if(active){active=false;previewObserver?.disconnect();pendingPreviews.clear();listVersion++;threadVersion++;clearTimeout(searchTimer);selected='';rows=[];detail=null;}
    return;
  }
  const id=location.hash.split('/')[1]||'';
  active=true;select(id,Boolean(id));refreshList();
}
setInterval(()=>{
  if(!active||document.hidden||busy)return;
  refreshList();
  if(selected&&!offset&&!by('older-chats').disabled&&document.activeElement!==by('reply-text'))refreshThread();
},20000);
