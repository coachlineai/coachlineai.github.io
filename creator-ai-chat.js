import {db} from './supabase-client.js';
import {mountCalendarChat} from './coach-calendar-chat.js?v=rehearsal-3';
import {calendarRequest} from './coach-calendar-api.js?v=1';

export function createCreatorChat({request, paint, uuid=()=>crypto.randomUUID()}) {
  const state={history:[],pending:null,busy:false,ready:false,error:''};
  let generation=0,lastAttempt=null;
  function render(){paint({...state});}
  async function load(){
    if(state.busy||state.ready)return;
    const version=++generation;
    state.busy=true;state.error='';render();
    try{
      const result=await request({action:'history'});
      if(version===generation){state.history=Array.isArray(result.history)?result.history:[];state.ready=true;}
    }catch{if(version===generation)state.error='Couldn’t load your private chat. Try again.';}
    finally{if(version===generation){state.busy=false;render();}}
  }
  async function submit(value,file){
    const message=value.trim()||(file?'What do you think of this attachment?':'');
    if(!state.ready||state.busy||!message||message.length>1000)return false;
    const version=++generation;
    if(lastAttempt?.message!==message||lastAttempt?.file!==file)lastAttempt={message,requestId:uuid(),...(file?{file}:{})};
    const req=lastAttempt;
    state.pending=message;state.busy=true;state.error='';render();
    try{
      const result=await request({action:'chat',...req});
      if(!Array.isArray(result.history))throw Error('No chat history returned');
      if(version===generation){state.history=result.history;lastAttempt=null;}
      return true;
    }catch(err){
      if(version===generation)state.error=err instanceof Error?err.message:'Couldn’t send. Try again.';
      return false;
    }finally{if(version===generation){state.pending=null;state.busy=false;render();}}
  }
  return {load,submit};
}

let controller;
export function openCreatorAiChat(){
  const section=document.querySelector('#coach-chat-view');
  if(!section)return;
  if(controller)return void controller.load();
  const feed=section.querySelector('#creator-chat-messages');
  const scroll=section.querySelector('#creator-chat-messages-region');
  const form=section.querySelector('#creator-chat-form');
  const input=section.querySelector('#creator-chat-input');
  const status=section.querySelector('#creator-chat-status');
  const send=section.querySelector('#creator-chat-send');
  const retry=section.querySelector('#creator-chat-retry');
  const starter=section.querySelector('#creator-chat-empty');
  const add=(role,text,media=null)=>{
    const wrapper=document.createElement('div');
    wrapper.className='coach-chat-row coach-chat-row--'+role;
    const label=document.createElement('span');label.className='coach-chat-speaker';
    label.textContent=role==='you'?'You':'Coachline AI';
    const bubble=document.createElement(media?'div':'p');
    bubble.className='coach-chat-bubble'+(media?' coach-chat-bubble--media':'');
    if(media){
      bubble.append(preview(media.file,media.url,false));
      if(media.hasCaption && text)bubble.append(el('p',text));
    }else bubble.textContent=text;
    wrapper.append(label,bubble);feed.append(wrapper);return wrapper;
  };
  const get=id=>section.querySelector('#creator-chat-'+id);
  const plus=get('plus'), menu=get('menu'), files=get('file'), attachment=get('attachment');
  let selected=null, previewUrl='', latest={}, calendar=null;
  const recentAttachments=new Map(), renderedTurns=new Map();
  let transientRows=[];
  const el=(tag,copy)=>Object.assign(document.createElement(tag),{textContent:copy});
  const button=(copy,fn)=>Object.assign(el('button',copy),{type:'button',onclick:fn});
  function menuOpen(visible){menu.hidden=!visible;plus.setAttribute('aria-expanded',String(visible));}
  function sync(){
    const unavailable=!latest.ready||latest.busy;
    input.disabled=!latest.ready;
    plus.disabled=unavailable;
    files.disabled=unavailable;
    attachment.hidden=!selected||Boolean(latest.pending);
    send.disabled=unavailable||!(input.value.trim()||selected);
  }
  function preview(file,url,compact){
    const video=file.type.startsWith('video/')||/\.(mp4|mov)$/i.test(file.name);
    const media=el(video?'video':'img','');
    media.className='coach-chat-media-content';
    if(video){media.controls=!compact;media.playsInline=true;media.preload='metadata';}
    else {media.alt=compact?'Selected photo':file.name;media.decoding='async';}
    media.onerror=()=>{if(media.isConnected)media.replaceWith(el('span',file.name));};
    media.src=url;
    return media;
  }
  function rememberAttachment(id,file,hasCaption){
    if(recentAttachments.has(id))return;
    recentAttachments.set(id,{file,hasCaption,url:URL.createObjectURL(file)});
    // Local previews are temporary and bounded; chat does not archive the original file.
    while(recentAttachments.size>4){
      const [old,last]=recentAttachments.entries().next().value;
      URL.revokeObjectURL(last.url);recentAttachments.delete(old);
    }
  }
  function select(file){
    if(previewUrl)URL.revokeObjectURL(previewUrl);
    selected=file;previewUrl=file?URL.createObjectURL(file):'';files.value='';
    attachment.replaceChildren();attachment.hidden=!file;
    if(file){
      const remove=button('×',()=>{if(!latest.busy){select(null);input.focus();}});
      remove.setAttribute('aria-label','Remove attachment');
      attachment.append(preview(file,previewUrl,true),el('span',file.name),remove);
    }
    sync();
  }
  async function request(body){
    const {file,...payload}=body;
    const hasCaption=Boolean(input.value.trim());
    let requestBody=payload;
    if(file){requestBody=new FormData();requestBody.set('payload',JSON.stringify(payload));requestBody.set('file',file);}
    const {data,error}=await db.functions.invoke('creator-ai-chat',{body:requestBody});
    if(error){
      let detail=null;try{detail=await error.context?.json();}catch{}
      throw Error(detail?.error||'Couldn’t reach your private chat. Try again.');
    }
    if(data?.error)throw Error(data.error);
    if(file&&data?.history?.some(turn=>turn.id===payload.requestId))rememberAttachment(payload.requestId,file,hasCaption);
    return data;
  }
  plus.onclick=()=>menuOpen(menu.hidden);
  const calendarOption=get('calendar');
  if(calendarOption){
    calendar=mountCalendarChat({host:feed,trigger:calendarOption,invoke:calendarRequest,navigate:url=>location.assign(url),focusInput:()=>input.focus(),
      show:()=>{starter.hidden=true;},scroll:()=>{menuOpen(false);scroll.scrollTop=scroll.scrollHeight;},connectedReturn:new URLSearchParams(location.search).get('calendar')==='connected'});
  }
  get('pick').onclick=()=>{menuOpen(false);files.click();};
  menu.onkeydown=e=>{if(e.key==='Escape'){menuOpen(false);plus.focus();}};
  document.addEventListener('click',e=>{if(!menu.hidden&&!menu.parentElement.contains(e.target))menuOpen(false);});
  files.onchange=()=>{
    const file=files.files[0];if(!file)return;
    if(!file.size||file.size>8*1024*1024||!/\.(jpe?g|png|webp|heic|heif|mp4|mov)$/i.test(file.name)){
      files.value='';status.textContent='Choose a JPG, PNG, WebP, HEIC, MP4 or MOV up to 8 MB.';return;
    }
    select(file);status.textContent='';input.focus();
  };
  controller=createCreatorChat({
    request,
    paint(state){
      for(const row of transientRows)row.remove();
      transientRows=[];
      // Append only unseen turns. Repainting the whole feed would move Gemini replies
      // above the appointment and destroy the calendar's in-chat controls.
      const current=new Set();
      state.history.forEach((turn,index)=>{
        const key=turn.id??'legacy:'+index;
        current.add(key);
        if(renderedTurns.has(key))return;
        const rows=[];
        if(typeof turn.question==='string')rows.push(add('you',turn.question,recentAttachments.get(turn.id)));
        if(typeof turn.answer==='string')rows.push(add('coach',turn.answer));
        renderedTurns.set(key,rows);
      });
      for(const [key,rows] of renderedTurns){
        if(current.has(key))continue;
        for(const row of rows)row.remove();
        renderedTurns.delete(key);
      }
      if(state.pending){
        transientRows=[
          add('you',state.pending,selected?{file:selected,url:previewUrl,hasCaption:Boolean(input.value.trim())}:null),
          add('coach','Thinking…')
        ];
      }
      starter.hidden=feed.childElementCount>0;
      status.textContent=state.error||(!state.ready&&state.busy?'Loading your private chat…':'');
      retry.hidden=state.ready||!state.error;
      latest=state;sync();
      scroll.scrollTop=scroll.scrollHeight;
    }
  });
  input.oninput=input.onchange=input.onfocus=sync;
  input.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();if(!send.disabled)form.requestSubmit();}};
  retry.onclick=()=>controller.load();
  starter.querySelectorAll('[data-chat-example]').forEach(button=>button.onclick=()=>{
    if(input.disabled)return;
    input.value=button.dataset.chatExample;
    input.oninput();input.focus();
  });
  form.onsubmit=async e=>{
    e.preventDefault();
    sync();
    if(send.disabled)return;
    const value=input.value, file=selected??undefined;
    if(!file&&calendar?.accepts(value)){
      if(calendar.busy()){
        status.textContent='One sec, I’m still preparing the booking.';
        return;
      }
      status.textContent='';input.value='';sync();
      await calendar.submit(value);input.focus();return;
    }
    if(await controller.submit(value,file)){
      if(input.value===value)input.value='';
      select(null);
    }
    if(!input.disabled)input.focus();
  };
  void controller.load();
}
