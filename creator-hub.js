import {db} from './supabase-client.js';

const by=id=>document.getElementById(id);
const time=value=>new Date(value).toLocaleString();
let view='', selected='', epoch=0, threadPage=0, inboxPage=0, noticePage=0;
let draftId='',draftValue='',draftLinks=[],manualRequest=null;
const size=50;
async function rpc(name,args={}) {
  const {data,error}=await db.rpc(name,args);
  if(error)throw Error(error.message);
  return data;
}
function el(tag,text=''){const n=document.createElement(tag);n.textContent=text;return n;}
function button(text,fn){const n=el('button',text);n.type='button';n.className='soft';n.onclick=fn;return n;}
function card(title,body,stamp){
  const item=el('article');item.append(el('strong',title),el('p',body),el('small',time(stamp)));return item;
}
function pages(parent,page,count,set){
  if(page)parent.append(button('Previous',()=>set(page-1)));
  if(count===size)parent.append(button('More',()=>set(page+1)));
}
function showThread(id){selected=id;threadPage=0;manualRequest=null;by('thread').replaceChildren();location.hash='inbox';if(view==='inbox')openHub('inbox');}
async function notifications(token){
  const rows=await rpc('creator_notifications',{page_offset:noticePage*size});
  if(token!==epoch)return;
  const root=by('updates');root.replaceChildren();
  for(const r of rows){
    const item=card((r.name||'Client')+' · '+r.kind.replaceAll('_',' '),r.body,r.at);
    item.append(button('View conversation',()=>showThread(r.client)));root.append(item);
  }
  if(!rows.length)root.append(el('p','No client updates yet.'));
  pages(root,noticePage,rows.length,n=>{noticePage=n;openHub(view);});
}
async function inbox(token){
  const [rows,detail]=await Promise.all([rpc('creator_inbox',{page_offset:inboxPage*size}),selected?rpc('creator_inbox',{client:selected,page_offset:threadPage*size}):null]);
  if(token!==epoch)return;
  const root=by('threads');root.replaceChildren();
  for(const r of rows){
    const b=button(r.name+' · '+r.digits+(r.manual?' · Taken over':''),()=>showThread(r.id));
    b.className='thread-button';b.setAttribute('aria-current',String(selected===r.id));root.append(b);
  }
  if(!rows.length)root.append(el('p','No client conversations yet.'));
  pages(root,inboxPage,rows.length,n=>{inboxPage=n;openHub(view);});
  if(!detail)return;
  const pane=by('thread'),id=selected;
  const saved=pane.querySelector('textarea')?.value||'';
  const focus=pane.querySelector('textarea')===document.activeElement;
  pane.replaceChildren(el('h2',detail.name),el('p',detail.manual?'You’re handling this conversation.':'AI replies are on.'));
  const status=el('p');status.setAttribute('role','status');
  pane.append(button(detail.manual?'Resume AI replies':'Take over',async e=>{
    e.currentTarget.disabled=true;
    try{await rpc('creator_set_takeover',{client:id,manual:!detail.manual});openHub(view);}catch(err){status.textContent=err.message;e.target.disabled=false;}
  }));
  for(const m of detail.messages)pane.append(card(({client:'Client',coach:'AI coach',creator:'You'})[m.role]||m.role,m.body,m.at));
  pages(pane,threadPage,detail.messages.length,n=>{threadPage=n;openHub(view);});
  if(detail.manual && detail.eligible){
    const form=el('form'),label=el('label','Your reply'),input=el('textarea'),send=el('button','Send reply');
    input.required=true;input.maxLength=1500;input.value=saved;label.append(input);form.append(label,send);pane.append(form);
    form.onsubmit=async event=>{
      event.preventDefault();const message=input.value.trim();if(!message)return;
      if(!manualRequest||manualRequest.message!==message)manualRequest={message,id:crypto.randomUUID()};
      send.disabled=true;
      try{await rpc('creator_queue_message',{client:id,message,request:manualRequest.id});manualRequest=null;input.value='';status.textContent='Reply queued.';}
      catch(err){status.textContent=err.message;}finally{send.disabled=false;}
    };
    if(focus)input.focus();
  }else if(detail.manual)pane.append(el('p','Sending is available for verified, opted-in paying clients.'));
  pane.append(status);
}
let useVoiceBroadcast=false, audience=0, busy=false, asset=null, fileUrl='',audioUrl='';
function clearAudio(){
  const audio=by('broadcast-audio');audio.pause();audio.removeAttribute('src');audio.hidden=true;
  if(audioUrl)URL.revokeObjectURL(audioUrl);audioUrl='';
}
function controls(){
  by('send-broadcast').disabled=busy || !audience || !draftId;
  by('listen-note').hidden=!useVoiceBroadcast;
  for(const id of ['listen-note','broadcast-file','instruction','draft','create-draft'])by(id).disabled=busy;
}
async function invoke(name,body){
  const {data,error}=await db.functions.invoke(name,{body});
  if(error){const detail=await error.context?.json?.().catch(()=>null);throw Error(detail?.error||error.message);}
  if(data?.error)throw Error(data.error);
  return data;
}
by('broadcast-file').onchange=()=>{
  const file=by('broadcast-file').files[0];
  asset=null;draftId='';draftLinks=[];clearAudio();by('broadcast-preview').hidden=true;
  const preview=by('file-preview');preview.replaceChildren();if(fileUrl)URL.revokeObjectURL(fileUrl);
  by('draft-status').textContent='';controls();
  if(!file)return;
  if(file.size>10*1024*1024){by('broadcast-file').value='';by('draft-status').textContent='Choose a file up to 10 MB.';return;}
  const video=file.type.startsWith('video/')||/\.(mov|mp4)$/i.test(file.name);
  const element=el(video?'video':'img');element.style.cssText='max-width:100%;max-height:220px';
  if(video)element.controls=true;else element.alt='Selected broadcast photo';
  fileUrl=URL.createObjectURL(file);element.src=fileUrl;preview.append(element);
};
by('draft').oninput=clearAudio;
async function chat(token){
  const [count,history,voice]=await Promise.all([rpc('creator_send_count'),rpc('creator_send_history'),rpc('creator_voice_audience')]);
  if(token!==epoch)return;
  useVoiceBroadcast=Boolean(asset || voice.voiceOnly);audience=useVoiceBroadcast?voice.count:count;
  by('audience').textContent=audience+(useVoiceBroadcast?' eligible iMessage clients will receive your voice note. Links follow as text.':' eligible paying clients.');controls();
  const list=by('sent-history');list.replaceChildren();
  for(const h of history)list.append(card(h.client?'Direct reply':'Broadcast',h.message+'\n'+h.sent+' sent · '+(h.total-h.sent-h.review-h.skipped)+' pending · '+h.review+' need review · '+h.skipped+' skipped',h.created_at));
  if(!history.length)list.append(el('p','No messages sent from this dashboard yet.'));
}
by('broadcast-form').onsubmit=async event=>{
  event.preventDefault();const instruction=by('instruction').value.trim();
  const file=by('broadcast-file').files[0];
  if(busy || (!instruction && !file))return;
  busy=true;controls();clearAudio();by('draft-status').textContent='Drafting…';
  try{
    const previous=by('broadcast-preview').hidden?'':by('draft').value;
    let data;
    if(file){
      const form=new FormData();
      const ext=file.name.split('.').pop().toLowerCase();
      const mime={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',mp4:'video/mp4',mov:'video/quicktime'}[ext];
      form.append('file',file.type?file:new Blob([file],{type:mime}),file.name);
      form.append('instruction',[instruction,previous && 'Previous draft: '+previous].filter(Boolean).join('\n'));
      data=await invoke('creator-media',form);
    }else data=await invoke('coach-preview',{action:'draft-broadcast',message:instruction,previous});
    if(!data?.draft)throw Error('Could not draft the announcement.');
    const urls=instruction.match(/(?:https?:\/\/|www\.)[^\s<>]+/gi)||[];
    if(urls.length)draftLinks=[...new Set(urls.map(x=>x.replace(/[.,!?]+$/,'')))];
    asset=data.asset||null;by('draft').value=[data.draft,...draftLinks].join('\n');draftId=crypto.randomUUID();draftValue=by('draft').value;
    by('broadcast-preview').hidden=false;by('draft-status').textContent='Review your announcement.';by('instruction').value='';await chat(epoch);
  }catch(err){by('draft-status').textContent=err.message;}finally{busy=false;controls();}
};
by('listen-note').onclick=async()=>{
  if(busy)return;busy=true;controls();clearAudio();
  try{
    const blob=await invoke('creator-media',{action:'listen',message:by('draft').value});
    audioUrl=URL.createObjectURL(new Blob([blob],{type:'audio/mpeg'}));
    const player=by('broadcast-audio');player.src=audioUrl;player.hidden=false;await player.play().catch(()=>{});
  }catch(err){by('draft-status').textContent=err.message;}finally{busy=false;controls();}
};
by('send-broadcast').onclick=async()=>{
  const message=by('draft').value.trim();if(busy||!draftId||!message)return;
  if(message!==draftValue){draftId=crypto.randomUUID();draftValue=message;}
  busy=true;controls();
  try{
    const count=useVoiceBroadcast?(await invoke('creator-media',{action:'send',request:draftId,asset,message})).count:await rpc('creator_queue_message',{request:draftId,message});
    by('broadcast-file').value='';by('broadcast-file').onchange();
    by('draft-status').textContent='Queued for '+count+' clients.';await chat(epoch);
  }catch(err){by('draft-status').textContent=err.message;}finally{busy=false;controls();}
};
export function openHub(next){
  view=next;const token=++epoch;
  const run={inbox,notifications,chat}[next];if(!run)return;
  run(token).catch(err=>{if(token===epoch)by(({inbox:'threads',notifications:'updates',chat:'draft-status'})[next]).textContent=err.message;});
}
setInterval(()=>{if(!document.hidden && !document.querySelector('.creator-hub textarea:focus,.creator-hub button:disabled:focus'))openHub(view);},30000);
