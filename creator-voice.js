import {db,SUPABASE_URL,PUBLISHABLE_KEY} from './supabase-client.js';

export function setupCreatorVoice(getSample){
  const box=document.querySelector('#ai-voice-settings'),status=box.querySelector('#ai-voice-status'),audio=box.querySelector('audio');
  const consent=box.querySelector('input'),buttons=Object.fromEntries([...box.querySelectorAll('[data-voice-action]')].map(b=>[b.dataset.voiceAction,b]));
  const hint=box.querySelector('#voice-create-hint');
  let state={},busy=false,url=null;
  async function call(action,form){
    const {data:{session}}=await db.auth.getSession();
    if(!session)throw Error('Sign in again to manage your voice.');
    const headers={apikey:PUBLISHABLE_KEY,Authorization:'Bearer '+session.access_token};
    if(!form)headers['Content-Type']='application/json';
    const res=await fetch(SUPABASE_URL+'/functions/v1/creator-voice',{method:'POST',headers,body:form||JSON.stringify({action})});
    if(!res.ok)throw Error((await res.json().catch(()=>({}))).error||'Couldn’t reach your voice settings. Try again.');
    return action==='preview'?await res.blob():await res.json();
  }
  function draw(){
    consent.parentElement.hidden=!!state.exists;
    hint.hidden=!!state.exists || busy;
    hint.textContent=state.configured===undefined?'Checking voice setup…':!state.configured?'ElevenLabs setup is pending.':
      !getSample()?'Record and stop a sample, or upload an audio file.':
      !consent.checked?'Sample ready. Check “This is my voice” to enable Create private voice.':'Sample ready. Tap Create private voice.';
    for(const [action,b] of Object.entries(buttons)){
      b.hidden=action==='create'?!!state.exists:action==='remove'? !state.exists:action==='disable'?!state.enabled:action==='enable'?(!state.previewed||state.enabled):!state.created;
      b.disabled=busy||(action!=='disable'&&!state.configured)||(action==='create'&&(!getSample()||!consent.checked));
    }
  }
  async function load(){state=await call('status');draw();}
  consent.onchange=draw;
  box.onclick=async e=>{
    const action=e.target.closest('button')?.dataset.voiceAction;
    if(!action||busy)return;
    busy=true;draw();
    try{
      let needsVerification=false;
      if(action==='create'){
        const sample=getSample();if(!sample||!consent.checked)throw Error('Record a sample and confirm permission.');
        status.textContent='Creating your private voice…';
        const form=new FormData();form.append('sample',sample,'CoachSample.wav');form.append('consent','my-own-voice-elevenlabs-v1');
        needsVerification=(await call(action,form)).requiresVerification;
      }else{
        if(action==='remove'&&!window.confirm('Remove your private ElevenLabs voice and turn off voice notes?'))return;
        const result=await call(action);
        if(action==='preview'){
          if(url)URL.revokeObjectURL(url);
          url=URL.createObjectURL(result);audio.src=url;audio.hidden=false;audio.load();
          await audio.play().catch(()=>{});
        }
        if(action==='remove'){if(url)URL.revokeObjectURL(url);url=null;audio.pause();audio.removeAttribute('src');audio.hidden=true;consent.checked=false;}
      }
      await load();
      status.textContent=({create:needsVerification?'ElevenLabs requires voice verification. Complete it in ElevenLabs, then preview here.':'Voice created. Preview your AI voice to hear a new coaching reply.',preview:'Listen to the preview, then enable voice notes when you’re ready.',enable:'Voice notes are on. Clients can text VOICE ON in iMessage.',disable:'Voice notes are paused.',remove:'Private AI voice removed.'})[action];
    }catch(err){status.textContent=err.message;}
    finally{busy=false;draw();}
  };
  load().then(()=>{status.textContent=!state.configured?'ElevenLabs setup is pending. You can record a sample here.':state.enabled?'Voice notes are on. Clients can text VOICE ON in iMessage.':state.created?'Your private voice is ready to preview.':'';}).catch(e=>{hint.hidden=true;status.textContent=e.message;});
  return draw;
}
