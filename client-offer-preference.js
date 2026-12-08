export const offerCopy=creator=>'Text me occasional offers from '+creator+' through Coachline. Optional. Message and data rates may apply. Reply STOP to opt out.';

function element(tag,value,attrs={}){
 const node=document.createElement(tag);if(value!==null)node.textContent=value;
 for(const [key,val] of Object.entries(attrs))node.setAttribute(key,val);
 return node;
}
export function offerCheckbox(creator,checked,onChange){
 const label=element('label',null,{class:'text-option'});
 const input=element('input',null,{type:'checkbox'});
 input.checked=checked===true;
 input.onchange=()=>onChange(input.checked);
 const copy=element('span',null);
 copy.append(element('strong','Text me creator offers'),element('small',offerCopy(creator)));
 label.append(input,copy);
 return {label,input};
}
export function dashboardOfferPreferences(state,save){
 const panel=state.dismissed?element('details',null,{class:'offer-card'}):element('section',null,{class:'offer-card','aria-label':'Creator offers'});
 const title=state.dismissed?element('summary','Creator offers'):element('h2','Want occasional offers from '+state.creator+'?');
 const status=element('p','',{role:'status'});
 const detail=element('p','Your coaching stays the same either way. Offer texts aren’t turned on yet.');
 const check=offerCheckbox(state.creator,state.enabled,()=>{});
 const actions=element('div',null,{class:'offer-actions'});
 const submit=element('button','Save preference',{type:'button',class:'soft'});
 const dismiss=element('button','Not now',{type:'button',class:'soft'});
 const transition=async action=>{
  check.input.disabled=submit.disabled=dismiss.disabled=true;
  status.textContent='Saving…';
  try{
   const next=await save(action,action==='enable'?state.disclosure:null);
   if(!next)throw Error();
   const replacement=dashboardOfferPreferences(next,save);
   panel.replaceWith(replacement);
   if(action!=='dismiss'){replacement.open=true;replacement.querySelector('[role=status]').textContent='Preference saved.';}
  }catch{status.textContent='Couldn’t save. Try again.';check.input.disabled=submit.disabled=dismiss.disabled=false;}
 };
 submit.onclick=()=>transition(check.input.checked?'enable':'disable');
 dismiss.onclick=()=>transition('dismiss');
 actions.append(submit);if(!state.dismissed)actions.append(dismiss);
 panel.append(title,detail,check.label,actions,status);
 return panel;
}
