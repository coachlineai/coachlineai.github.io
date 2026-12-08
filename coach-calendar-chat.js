import {calendarDraftFrom,summary,wantsCalendar} from './coach-calendar-flow.js?v=2';
export function mountCalendarChat({host,trigger,invoke,navigate,show,scroll,connectedReturn=false,focusInput=()=>{},tz=()=>Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'}){
 let active=false,busy=false,eligible=false,rehearsal=false,values={},pending=null;
 const el=(tag,text)=>Object.assign(document.createElement(tag),{textContent:text});
 const button=(label,onClick)=>Object.assign(el('button',label),{type:'button',onclick:onClick});
 const exitCommand=/^\s*(?:cancel(?: booking)?|stop|exit|back to chat)\s*[.!]?\s*$/i;
 const chatQuestion=text=>/^\s*(?:how (?:do|can|should)|what (?:should|is|are|do|can)|why|who (?:is|are)|can i ask|tell me|explain|help me|write|draft)\b/i.test(text);
 function add(role,text){
  const row=el('div','');row.className='coach-chat-row coach-chat-row--calendar coach-chat-row--'+role;
  const who=el('span',role==='you'?'You':'Coachline AI');who.className='coach-chat-speaker';
  const bubble=el('div',text);bubble.className='coach-chat-bubble';
  row.append(who,bubble);host.append(row);show();scroll();return bubble;
 }
 function connect(){
  active=false;
  const row=add('coach','Connect your Google Calendar once to schedule here. This doesn’t book anything.');
  const control=button('Connect Google Calendar',async()=>{
   control.disabled=true;
   try{
    const data=await invoke({action:'start'});
    const url=new URL(data.url);
    if(url.origin!=='https://accounts.google.com'||url.pathname!=='/o/oauth2/v2/auth')throw Error('Unexpected sign-in page.');
    navigate(url.href);
   }catch(e){control.disabled=false;add('coach',e.message);}
  });
  row.append(control);
 }
 async function ready(){
   const status=await invoke({action:'status'});
   eligible=true;rehearsal=status.rehearsal===true;trigger.hidden=false;
   return status.connected===true||rehearsal;
 }
 async function begin(text=''){
  if(busy)return;
  busy=true;
  try{
   if(!await ready()){connect();return;}
   active=true;values={expect:'recipient'};pending=null;
   if(rehearsal)add('coach','Rehearsal only. Google isn’t connected, so there’s no real booking or Meet link.');
   if(text)await advance(text);
   else add('coach','One client or everyone eligible? This pilot only supports one client. Say “Kenny Friday at 6 p.m. Eastern” to try it, or “back to chat” to leave scheduling.');
  }catch(e){add('coach',e.message);}
  finally{busy=false;}
 }
 async function advance(text){
  if(exitCommand.test(text)){
   active=false;values={};if(pending){pending.remove();pending=null;}
   add('coach','Okay, I won’t book anything.');return;
  }
  add('you',text);
  if(pending){pending.remove();pending=null;}
  if(/^\s*(?:one client|specific (?:client|person)|just one)\s*[.!]?\s*$/i.test(text)){
   values={...values,expect:'recipient'};
   add('coach','Which client? For this test, say Kenny.');
   return;
  }
  const parsed=calendarDraftFrom(text,values,Date.now(),tz());
  values=parsed.values;
  if(parsed.question){add('coach',parsed.question);return;}
  if(rehearsal){
   const wanted=parsed.draft.recipient.trim().toLowerCase();
   if(!['kenny','kenneth','kenneth okereke'].includes(wanted)){
    values={...values,recipient:null,expect:'recipient'};
    add('coach','The rehearsal is limited to Kenny. Say Kenny to continue.');
    return;
   }
   const row=add('coach','Review your rehearsal');
   pending=row;
   row.append(el('p','Test audience: Kenny only'),el('p',summary({...parsed.draft,recipient:'Kenny'})),el('p','Google isn’t connected. Nothing will be booked or sent.'));
   const simulate=button('Simulate booking',()=>{
    simulate.disabled=true;simulate.textContent='Booking simulated';
    add('coach','Rehearsal complete. No Calendar event, Meet link, or text was created.');
    focusInput();
   });
   simulate.className='calendar-chat-simulate';
   row.append(simulate);active=false;scroll();return;
  }
  const preview=await invoke({action:'draft',...parsed.draft});
  if(!preview.privateTest||!preview.id)throw Error('Couldn’t verify a private test draft.');
  const row=add('coach','Review your private test');
  pending=row;
  row.append(el('p','Test audience: '+preview.draft.recipient+' only'),el('p',summary(preview.draft)),el('p','Only your calendar. No invite or text will go out.'));
  const feedback=el('p','');feedback.setAttribute('role','status');
  const actions=el('div','');actions.className='calendar-chat-actions';
  const setState=data=>{
   feedback.replaceChildren();
   if(data.status==='booked'&&data.meetUrl&&/^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(data.meetUrl)){
    const link=el('a','Open Google Meet');link.href=data.meetUrl;link.rel='noopener noreferrer';link.target='_blank';
    feedback.append(document.createTextNode('Booked on your calendar. Nobody was notified. '),link);
   }else feedback.textContent={
     booked:'Booked, but the Meet link wasn’t verified. Check again.',
     link_pending:'Booked. Google is still making the Meet link.',
     not_booked:'No booking found. Try the same draft again rather than creating another.',
     calendar_event_missing:'Google no longer shows the original event. Nothing was rebooked.',
     cancelled:'Test cancelled. No messages were sent.'
   }[data.status]||'Check the calendar for the latest status.';
   book.hidden=!['not_booked'].includes(data.status);
   check.hidden=data.status==='cancelled';
   cancel.hidden=!['booked','link_pending'].includes(data.status);
  };
  const perform=async (action,control)=>{
   if(control.disabled)return;
   const controls=[book,check,cancel];controls.forEach(b=>b.disabled=true);
   try{setState(await invoke({action,id:preview.id,...(action==='check'?{}:{confirm:true})}));}
   catch(e){feedback.textContent=e.message;check.hidden=false;}
   finally{controls.forEach(b=>b.disabled=false);}
  };
  const book=button('Book private test',()=>perform('book',book));
  const check=button('Check booking',()=>perform('check',check));check.hidden=true;
  let confirmingCancel=false;
  const cancel=button('Cancel test',()=>{if(!confirmingCancel){confirmingCancel=true;cancel.textContent='Confirm cancellation';return;}return perform('cancel',cancel);});cancel.hidden=true;
  actions.append(book,check,cancel);row.append(actions,feedback);active=false;scroll();
 }
 trigger.onclick=()=>begin();
 void ready().then(connected=>{if(connectedReturn&&connected)void begin();}).catch(()=>{
   if(connectedReturn)add('coach','Couldn’t verify the Google connection. Open the + menu and try again.');
 });
 return {
  busy:()=>busy,
  accepts:text=>(eligible&&wantsCalendar(text))||(active&&(exitCommand.test(text)||!chatQuestion(text))),
  async submit(text){
   if(busy||!text.trim())return;
   if(!active)return await begin(text);
   busy=true;
   try{await advance(text);}catch(e){add('coach',e.message);}finally{busy=false;}
  }
 };
}
export function configureCalendarSettings(entry,invoke){
 if(!entry)return;
 const status=entry.querySelector('[role=status]'),disconnect=entry.querySelector('button');
 void invoke({action:'status'}).then(data=>{entry.hidden=false;disconnect.hidden=!data.connected;status.textContent=data.connected?'Connected':data.rehearsal?'Rehearsal only · Google not configured':'Not connected';}).catch(()=>{});
 disconnect.onclick=async()=>{
  if(disconnect.dataset.confirm!=='yes'){disconnect.dataset.confirm='yes';disconnect.textContent='Confirm disconnect';return;}
  disconnect.disabled=true;
  try{
   const result=await invoke({action:'disconnect'});disconnect.hidden=true;
   status.textContent=result.revokePending?'Disconnected in Coachline. Remove Coachline from Google’s connected apps to revoke access there too.':'Disconnected.';
  }catch(e){status.textContent=e.message;disconnect.disabled=false;}
 };
}
