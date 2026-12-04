import {db,SUPABASE_URL,PUBLISHABLE_KEY} from './supabase-client.js';

export async function setupPrivateCall() {
  const section=document.querySelector('#private-coach-call');
  const toggle=section.querySelector('input');
  const button=section.querySelector('button');
  const status=section.querySelector('[role=status]');
  async function request(action, fields={}) {
    const {data:{session}}=await db.auth.getSession();
    if (!session) throw Error('Sign in to Coachline to test your call.');
    const res=await fetch(SUPABASE_URL+'/functions/v1/creator-call',{
      method:'POST',headers:{Authorization:'Bearer '+session.access_token,apikey:PUBLISHABLE_KEY,'Content-Type':'application/json'},
      body:JSON.stringify({action,...fields})
    });
    const result=await res.json();
    if (!res.ok) throw Error(result.error || 'Could not connect to your private call.');
    return result;
  }

  const current=await request('status');
  if (!current.available) {status.textContent='Save your coaching voice under AI Coach to enable calls.';return;}
  section.hidden=false;
  toggle.checked=current.enabled;
  let call=null;
  let connecting=false;
  let saving=false;
  let generation=0;
  let sdk=null;
  function draw() {
    toggle.disabled=saving || connecting || !!call;
    button.disabled=saving || !toggle.checked || !sdk;
    button.textContent=call?'End call':connecting?'Cancel call':'Test private call';
  }
  async function stop() {
    ++generation;
    const active=call;
    call=null;
    connecting=false;
    draw();
    status.textContent='Call ended.';
    if (active) await active.endSession().catch(()=>{});
  }
  toggle.onchange=async () => {
    const enabled=toggle.checked;
    saving=true;draw();
    try {
      await request('setEnabled',{enabled});
      status.textContent=enabled?'Live voice enabled for private testing.':'Live voice paused.';
    } catch(e) {
      toggle.checked=!enabled;
      status.textContent=e.message;
    } finally { saving=false;draw(); }
  };
  button.onclick=async () => {
    if (call || connecting) { await stop(); return; }
    const version=++generation;
    connecting=true;
    draw();
    status.textContent='Connecting your private call…';
    try {
      const {signedUrl}=await request('test');
      if (generation!==version) return;
      const conversation=await sdk.Conversation.startSession({
        signedUrl,connectionType:'websocket',
        onConnect:()=>{if (generation===version) status.textContent='Connected. Speak normally.';},
        onModeChange:({mode})=>{if (generation===version) status.textContent=mode==='speaking'?'Coach speaking…':'Listening…';},
        onDisconnect:details=>{
          if (generation!==version) return;
          ++generation;call=null;connecting=false;draw();
          status.textContent=details?.reason==='error'?'Connection lost. You can try again.':'Call ended.';
        }
      });
      if (generation!==version) { await conversation.endSession().catch(()=>{}); return; }
      call=conversation;
    } catch(e) {
      if (generation===version) status.textContent=e.name==='NotAllowedError'?'Allow microphone access to start the call.':e.message || 'Could not start your call.';
    } finally {
      if (generation===version) {connecting=false;draw();}
    }
  };
  window.addEventListener('hashchange',()=>{if (location.hash!=='#settings/calling' && (call || connecting)) void stop();});
  window.addEventListener('pagehide',()=>{if(call || connecting) void stop();});
  // Load before the first tap so the SDK can unlock audio on iOS.
  draw();
  try { sdk=await import('./vendor/elevenlabs-call.js');draw(); }
  catch { status.textContent='Could not load call audio. Refresh and try again.'; }
}
