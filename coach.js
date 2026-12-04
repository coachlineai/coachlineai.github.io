import {personalities,toneList,restorePublishedStyle} from './coach-style.js';
import {setupCreatorVoice} from './creator-voice.js?v=creator-format-default';
import {db} from './supabase-client.js';
import {captureVoice,prepareVoiceFile,isAudioFile,maxRecordingSeconds} from './voice-sample.js';
import {voiceWave,startAudioEngine} from './voice-wave.js?v=phone-recording';
const choices = {
  tone: ['Personalities · Select any combination', ...personalities],
  emoji: ['Emoji use', 'None', 'Light', 'Expressive'],
  adjust: ['When a client misses a workout', 'Ask what happened', 'Offer a shorter session', 'Reschedule']
};
const greetings = {
  text: ['What goal are we working toward?', 'How is training going this week?'],
  call: ['What would you like to work on today?', 'How did your last session feel?']
};
function openStorage() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('coachline-coach-preview', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('settings');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function initCoach(owner) {
  const root = document.querySelector('#coach-view');
  const $ = selector => root.querySelector(selector);
  const status = $('#coach-status');
  const data = {styleNotes:'', greetingExample:'', tone:['Motivating'], emoji:'Light', adjust:choices.adjust[1], text:greetings.text[0], call:greetings.call[0], consent:false, audio:null};
  let objectUrl, database, saving = false;
  const save = $('#save-coach'), publish = $('#publish-coach');
  let pilot=false;
  let draft, publishedStyle, baseline={...data};
  root.inert = true;
  try {
    database = await openStorage();
    const storage=database.transaction('settings').objectStore('settings');
    const localRecord = key => new Promise((resolve,reject) => {
      const req = storage.get(owner + '/' + key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const [saved, lastPublished] = await Promise.all([localRecord('draft'),localRecord('published')]);
    draft=saved;
    baseline={...baseline,...(saved?.publishedStyleAtSave ?? lastPublished)};
    if (draft) {
      Object.assign(data,draft);
      data.tone = toneList(data.tone);
      status.textContent = 'Saved preview on this device';
    }
  } catch {
    status.textContent = 'Device storage unavailable. You can still test settings.';
    save.disabled = publish.disabled = true;
  }
  async function invokePreview(body) {
    const {data,error}=await db.functions.invoke('coach-preview',{body});
    if(error || data?.error) throw Error(data?.error || 'The private preview is unavailable.');
    return data;
  }
  let voice, latestReply, latestFormat;
  function displayHistory(turns,format,fresh=false) {
    const rows=turns.map((turn,index)=>{
      const p=document.createElement('p');
      p.textContent=(turn.role==='model'?'Coach: ':'You: ')+turn.parts[0].text;
      if(turn.role==='model' && index===turns.length-1 && format==='voice'){
        const transcript=document.createElement('details'), label=document.createElement('summary');
        label.textContent='Voice note transcript';transcript.append(label,p);return transcript;
      }
      return p;
    });
    $('#coach-test-history').replaceChildren(...rows);
    const last=turns.at(-1);
    latestReply=last?.role==='model'?last.parts[0].text:'';
    latestFormat=format;
    voice?.setReply(latestReply,fresh,format);
  }
  async function initPreview() {
    const result=await invokePreview({action:'status'});
    publishedStyle=result.publishedStyle;
    restorePublishedStyle(data,publishedStyle,draft,baseline);
    if (result.publishedStyle && !draft) status.textContent='Published coaching style';
    $('#coach-api-test').hidden=false;
    pilot=true;
    publish.textContent='Publish coaching style';
    displayHistory(result.history,result.replyFormat);
    if(!result.geminiConfigured) $('#coach-test-status').textContent='Gemini setup is pending.';
  }
  await initPreview().catch(()=>{});
  $('#coach-test-form').onsubmit=async event=>{
    event.preventDefault();
    const button=event.currentTarget.querySelector('button'), input=$('#coach-test-message');
    button.disabled=true;
    $('#coach-test-status').textContent='Waiting for Gemini…';
    try {
      const settings=database ? await new Promise((resolve,reject)=>{
        const read=database.transaction('settings').objectStore('settings').get(owner+'/published');
        read.onsuccess=()=>resolve(read.result); read.onerror=()=>reject(read.error);
      }) : {};
      const {tone,emoji,styleNotes,greetingExample,text}=settings||{};
      const reply=await invokePreview({action:'chat',message:input.value,style:{tone,emoji,styleNotes,greetingExample,text}});
      displayHistory(reply.history,reply.replyFormat,true); input.value=''; $('#coach-test-status').textContent='';
    } catch(e){$('#coach-test-status').textContent=e.message;}
    finally{button.disabled=false;}
  };
  function changed() {
    status.textContent = 'Unsaved changes · Device preview';
    $('#coach-next').hidden = true;
    render();
  }
  function render() {
    $('#hip-examples').hidden=!data.tone.includes('Hip');
    for (const button of root.querySelectorAll('[data-option]')) {
      const key = button.closest('[data-choice]').dataset.choice;
      const selected = key === 'tone' ? data.tone.includes(button.dataset.option) : button.dataset.option === data[key];
      button.setAttribute('aria-pressed', selected);
    }
  }
  for (const [key,[title,...options]] of Object.entries(choices)) {
    const group = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = title;
    group.append(legend);
    for (const value of options) {
      const b = document.createElement('button');
      b.textContent = b.dataset.option = value;
      b.onclick = () => {
        if (key === 'tone') {
          data.tone = data.tone.includes(value) ? data.tone.filter(tone => tone !== value) : [...data.tone, value];
          changed();
        } else { data[key] = value; changed(); }
      };
      group.append(b);
    }
    $('[data-choice="'+key+'"]').append(group);
  }
  for (const key of ['styleNotes', 'greetingExample']) {
    const field = $('#' + key);
    field.value = data[key];
    field.oninput = () => {
      data[key] = field.value;
      changed();
    };
  }
  for (const key of ['text','call']) {
    const select = $('#'+key+'-intro');
    greetings[key].forEach(v => select.add(new Option(v,v)));
    select.value = data[key];
    select.onchange = () => { data[key] = select.value; changed(); };
  }
  const upload = $('#voice-file'), record = $('#record-coach');
  const player = $('#voice-audio'), voiceStatus = $('#voice-state');
  const wave=voiceWave(root,player);
  let phase='idle', stopCapture, preparedSample=null;
  voice=setupCreatorVoice(()=>phase==='idle'?preparedSample:null);
  voice.setReply(latestReply,false,latestFormat);
  const micAvailable=!!navigator.mediaDevices?.getUserMedia && !!(window.MediaRecorder || window.AudioWorkletNode);
  function controls(){
    voice.draw();
    record.disabled=phase==='recording'?false:phase!=='idle' || !micAvailable;
    record.textContent=phase==='recording'?'Stop recording':'Record sample';
    upload.disabled=phase!=='idle';
    $('#remove-voice').disabled=phase!=='idle';
  }
  function showSample(){
    player.pause();
    if(objectUrl)URL.revokeObjectURL(objectUrl);
    objectUrl=data.audio?URL.createObjectURL(data.audio):null;
    if(objectUrl)player.src=objectUrl;
    else player.removeAttribute('src');
    player.load();
    wave.sample(data.audio);
    $('#remove-voice').hidden=!objectUrl;
    controls();
  }
  async function acceptSample(sample,edited=true){
    const rate=new DataView(await sample.slice(24,28).arrayBuffer()).getUint32(0,true);
    data.audio=preparedSample=sample;
    data.consent=true; // This local sample may be saved in a draft. Cloning has a separate, explicit authorization.
    const seconds=Math.round((sample.size-44)/(2*rate));
    voiceStatus.textContent='Sample ready'+(seconds?' · about '+seconds+' seconds':'')+'. Tap play to listen.';
    if(edited)changed();
  }
  function clearSample(){
    data.audio=preparedSample=null;data.consent=false;showSample();
  }
  async function loadFile(file,edited=true){
    phase='preparing';clearSample();
    voiceStatus.textContent='Checking your recording…';
    try{await acceptSample(await prepareVoiceFile(file),edited);}
    catch(e){voiceStatus.textContent=e.message;}
    finally{phase='idle';showSample();}
  }
  upload.onchange=()=>{
    const file=upload.files[0];upload.value='';
    if(!file || phase!=='idle')return;
    if(isAudioFile(file))void loadFile(file);
    else voiceStatus.textContent='Choose an audio recording, such as an M4A from Voice Memos.';
  };
  $('#remove-voice').onclick=()=>{clearSample();voiceStatus.textContent='';changed();};
  record.onclick=async()=>{
    if(phase==='recording'){stopCapture();return;}
    if(phase!=='idle')return;
    phase='requesting';clearSample();
    voiceStatus.textContent='Allow microphone access to start recording.';
    let stream,engine,stopMeter,timer,capture;
    try{
      const request=navigator.mediaDevices.getUserMedia({audio:true});
      engine=startAudioEngine();
      stream=await request;
      capture=await captureVoice(stream,engine);
      phase='recording';
      stopCapture=()=>{
        if(phase!=='recording')return;
        phase='preparing';controls();voiceStatus.textContent='Checking your recording…';capture.stop();
      };
      for(const track of stream.getAudioTracks())track.addEventListener('ended',stopCapture,{once:true});
      timer=setTimeout(stopCapture,maxRecordingSeconds*1000);
      controls();voiceStatus.textContent='Recording. Speak now, then tap Stop recording.';
      if(engine)try{stopMeter=wave.monitor(stream,engine);}catch{/* Audio capture can run without the level meter. */}
      await acceptSample(await capture.result);
    }catch(e){
      voiceStatus.textContent=e.name==='NotAllowedError'?'Microphone access is off. Allow the microphone in your browser settings, or upload a voice memo.':
        e.name==='NotReadableError'?'The microphone is busy. Close the other recording or upload a voice memo.':
        e.name==='NotFoundError'?'No microphone found. Use Upload audio to choose a recording.':e.message || 'Couldn’t capture audio. Try uploading a voice memo.';
    }finally{
      clearTimeout(timer);stopMeter?.();
      stream?.getTracks().forEach(track=>track.stop());engine?.close().catch(()=>{});
      stopCapture=null;phase='idle';showSample();
    }
  };
  async function persist(publishing) {
    if (!database || saving) return;
    if (phase!=='idle') {status.textContent = 'Finish recording before saving.'; return;}
    saving = true; root.inert = true;
    if(publishing && pilot){
      const {tone,emoji,styleNotes,greetingExample,text,adjust}=data;
      const style={tone,emoji,styleNotes,greetingExample,text,adjust};
      try {await invokePreview({action:'publishStyle',style}); publishedStyle=style;}
      catch(e){status.textContent=e.message; saving=false; root.inert=false;return;}
    }
    if (publishedStyle) data.publishedStyleAtSave=publishedStyle;
    const tx = database.transaction('settings','readwrite');
    tx.objectStore('settings').put(data,owner+'/draft');
    if (publishing) tx.objectStore('settings').put(data,owner+'/published');
    tx.oncomplete = () => {
      saving = false; root.inert = false;
      status.textContent = publishing && pilot ? 'Coaching style published' : (publishing ? 'Preview published' : 'Draft saved') + ' on this device';
      $('#coach-next').hidden = !publishing;
    };
    tx.onabort = () => {saving = false; root.inert = false; status.textContent = 'Could not save to this device. Try again.';};
  }
  save.onclick = () => persist(false);
  publish.onclick = () => persist(true);
  $('#keep-testing').onclick = () => {$('#coach-next').hidden = true; $('#coach-contact a').focus();};
  const savedSample=data.consent && data.audio;
  showSample();render();root.inert=false;
  if(savedSample)void loadFile(savedSample,false);
  else if(!micAvailable)voiceStatus.textContent='Use Upload audio to choose a voice memo from your phone.';
}
