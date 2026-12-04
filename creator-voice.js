import {db,SUPABASE_URL,PUBLISHABLE_KEY} from './supabase-client.js';

export function setupCreatorVoice(getSample){
  const box=document.querySelector('#ai-voice-settings');
  const status=box.querySelector('#ai-voice-status'), hint=box.querySelector('#voice-create-hint');
  const audio=box.querySelector('audio'), consent=box.querySelector('input');
  const buttons=Object.fromEntries([...box.querySelectorAll('[data-voice-action]')].map(b=>[b.dataset.voiceAction,b]));
  const replyBox=document.querySelector('#coach-reply-note'), replyButton=replyBox.querySelector('button');
  const replyPlayer=replyBox.querySelector('audio'), replyStatus=replyBox.querySelector('p');
  const modeSelect=box.querySelector('#coach-reply-mode'),modeHelp=box.querySelector('#coach-reply-mode-help');
  const modeStatus=box.querySelector('#coach-reply-mode-status');
  let savingMode=false;
  let state={},busy=false,reply='',revision=0,replyBusy=false;

  async function call(action,form=null,fields={}){
    const {data:{session}}=await db.auth.getSession();
    if(!session)throw Error('Sign in again to manage your voice.');
    const headers={apikey:PUBLISHABLE_KEY,Authorization:'Bearer '+session.access_token};
    if(!form)headers['Content-Type']='application/json';
    const res=await fetch(SUPABASE_URL+'/functions/v1/creator-voice',{
      method:'POST',headers,body:form || JSON.stringify({action,...fields})
    });
    if(!res.ok)throw Error((await res.json().catch(()=>({}))).error || 'Couldn’t reach your voice settings. Try again.');
    return res.headers.get('Content-Type')?.startsWith('audio/') ? res.blob() : res.json();
  }
  function clearAudio(player){
    const url=player.getAttribute('src');
    if(url){player.pause();player.removeAttribute('src');player.load();URL.revokeObjectURL(url);}
    player.hidden=true;
  }
  function showAudio(player,blob,play=false){
    clearAudio(player);player.src=URL.createObjectURL(blob);player.hidden=false;player.load();
    if(play)player.play().catch(()=>{});
  }
  function resetReply(){
    revision++;replyBusy=false;clearAudio(replyPlayer);replyStatus.textContent='';
  }
  function drawReply(){
    replyBox.hidden=!state.enabled || !reply;
    replyButton.hidden=!replyPlayer.hidden;
    replyButton.disabled=replyBusy;
    replyButton.textContent=replyBusy?'Preparing voice note…':'Play voice note';
  }
  async function generateReply(play){
    if(!state.enabled || !reply || replyBusy || !replyPlayer.hidden)return;
    const version=revision;
    replyBusy=true;replyStatus.textContent='';drawReply();
    try{
      const result=await call('replyNote',null,{reply});
      if(version===revision)showAudio(replyPlayer,result,play);
    }catch(e){
      if(version===revision)replyStatus.textContent=e.message;
    }finally{
      if(version===revision){replyBusy=false;drawReply();}
    }
  }
  function setReply(text,fresh=false,format){
    resetReply();
    reply=format!=='text' && typeof text==='string' ? text : '';
    drawReply();
    if(fresh)void generateReply(false);
  }
  replyButton.onclick=()=>generateReply(true);

  function draw(){
    modeSelect.disabled=savingMode || busy || !state.replyMode;
    if(!savingMode && state.replyMode)modeSelect.value=state.replyMode;
    if(state.replyMode){
      const pattern=state.replyMode==='voice_only'?'Every eligible coaching reply is a voice note.':'Each client gets a voice note first, then a text, alternating on eligible coaching replies.';
      modeHelp.textContent=pattern+(state.enabled?' Clients opt in on iMessage with VOICE ON, then VOICE YES. Other clients get text.':' Coaching replies use text until you save and enable a voice.');
    }
    consent.parentElement.hidden=!!state.exists;
    hint.hidden=!!state.exists || busy;
    hint.textContent=state.configured===undefined?'Checking voice setup…':!state.configured?'ElevenLabs setup is pending.':
      !getSample()?'Record and stop a sample, or upload an audio file.':
      !consent.checked?'Check “This is my voice” to authorize saving your voice.':'Your recording is ready to save.';
    buttons.create.textContent=busy && !state.exists?'Saving voice…':'Save voice';
    for(const [action,b] of Object.entries(buttons)){
      b.hidden=action==='create'?!!state.exists:action==='remove'?!state.exists:action==='disable'?!state.enabled:
        action==='enable'?(!state.previewed||state.enabled):!state.created;
      b.disabled=busy || savingMode || (action!=='disable' && !state.configured) || (action==='create' && !getSample());
    }
    for(const el of document.querySelectorAll('[data-voice-enrollment]'))el.hidden=!!state.exists;
    drawReply();
  }
  function summary(){
    if(state.enabled)return 'Voice saved to your account. Voice notes are on.';
    if(state.created)return 'Voice saved to your account. Voice notes are off.';
    if(state.exists)return 'Your voice is being created. Reopen this page in a moment.';
    return state.configured?'':'ElevenLabs setup is pending. You can record a sample here.';
  }
  async function load(){
    const next=await call('status');
    if(state.enabled && !next.enabled)resetReply();
    state=next;draw();status.textContent=summary();
  }
  modeSelect.onchange=async()=>{
    if(savingMode || busy)return;
    savingMode=true;const mode=modeSelect.value;modeStatus.textContent='Saving preference…';draw();
    try{
      const saved=await call('setReplyMode',null,{mode});
      state.replyMode=saved.replyMode;modeStatus.textContent='Reply preference saved.';
    }catch(e){
      try{await load();}catch{/* Retain the last confirmed selection. */}
      modeStatus.textContent=e.message;
    }finally{savingMode=false;draw();}
  };
  consent.onchange=()=>{if(!state.exists)status.textContent='';draw();};
  box.onclick=async e=>{
    const action=e.target.closest('button')?.dataset.voiceAction;
    if(!action || busy || savingMode)return;
    if(action==='create' && !consent.checked){
      consent.focus();status.textContent='Check “This is my voice,” then tap Save voice.';return;
    }
    if(action==='remove' && !window.confirm('Remove your private ElevenLabs voice and turn off voice notes?'))return;
    busy=true;draw();
    let message='';
    try{
      if(action==='create'){
        const sample=getSample();
        if(!sample)throw Error('Record or upload your voice first.');
        status.textContent='Saving your voice and preparing a preview…';
        const form=new FormData();
        form.append('sample',sample,'CoachSample.wav');form.append('consent','my-own-voice-elevenlabs-notes-v1');
        const result=await call(action,form);
        if(result instanceof Blob)showAudio(audio,result);
        else if(result.requiresVerification)message='Voice saved. Complete voice verification in ElevenLabs, then tap Preview AI voice.';
        else message=result.message || '';
      }else{
        const result=await call(action);
        if(action==='preview')showAudio(audio,result,true);
        if(action==='remove'){clearAudio(audio);resetReply();consent.checked=false;message='Private AI voice removed.';}
      }
      await load();
      if(action==='preview' && !state.enabled)message='Voice saved. Tap Enable voice notes when you’re ready.';
      if(message)status.textContent=message;
    }catch(err){
      // If a save response is lost, recover the account state before offering another upload.
      if(action==='create'){
        try{await load();}catch{/* Keep the recording available to retry. */}
      }
      if(action!=='create'||!state.created)status.textContent=err.message;
    }finally{busy=false;draw();}
  };
  load().catch(e=>{status.textContent=e.message;});
  return {draw,setReply};
}
