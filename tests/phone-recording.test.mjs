import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';
import {captureVoice,coachingWav,isAudioFile} from '../voice-sample.js';

const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
test('direct microphone recording flushes its last packet and produces a playable mono WAV without MediaRecorder',async t=>{
  let worklet,processor;
  const rate=44100;
  class AudioWorkletProcessor {
    constructor(){this.port={postMessage:data=>queueMicrotask(()=>processor.port.onmessage({data}))};}
  }
  vm.runInNewContext(read('voice-input.js'),{AudioWorkletProcessor,Float32Array,registerProcessor(_,implementation){worklet=implementation;}});
  class Node {
    constructor(){processor=this;this.capture=new worklet();}
    port={postMessage:data=>this.capture.port.onmessage({data}),close(){}};
    connect(){} disconnect(){}
  }
  t.after(()=>{delete globalThis.AudioWorkletNode;});
  globalThis.AudioWorkletNode=Node;
  const engine={audioWorklet:{async addModule(){}},sampleRate:rate,state:'running',createMediaStreamSource:()=>({connect(){},disconnect(){}})};
  const recording=await captureVoice({},engine);
  const frames=10*rate+128;
  for(let j=0;j<frames;j+=128){
    processor.capture.process([[Float32Array.from({length:Math.min(128,frames-j)},(_,i)=>0.2*Math.sin((i+j)*0.086))]]);
  }
  recording.stop();
  const wav=await recording.result;
  const bytes=await wav.arrayBuffer(),header=new DataView(bytes);
  assert.equal(wav.type,'audio/wav');
  assert.equal(header.getUint32(24,true),24000);
  assert.equal(header.getUint16(22,true),1);
  assert.equal(header.getUint32(40,true),2*Math.floor(frames*24000/rate));
  assert.notEqual(header.getInt16(62,true),0);
});

test('empty, short and silent takes explain why cloning is unavailable; Voice Memos without a MIME label is accepted',()=>{
  assert.throws(()=>coachingWav([],48000),/No microphone audio/);
  assert.throws(()=>coachingWav([new Float32Array(16000)],16000),/at least 10 seconds/);
  assert.throws(()=>coachingWav([new Float32Array(160000)],16000),/No sound was picked up/);
  assert.ok(isAudioFile({name:'My coaching sample.M4A',type:''}));
  assert.equal(isAudioFile({name:'photo.jpg',type:'image/jpeg'}),false);
});

test('fallback recorder decodes a phone MP4 clip when Web Audio capture is unavailable',async t=>{
  class Recorder {
    static isTypeSupported=mime=>mime==='audio/mp4';
    constructor(stream,options){assert.equal(options.mimeType,'audio/mp4');}
    start(){this.state='recording';}
    stop(){this.state='inactive';this.ondataavailable({data:new Blob(['test MP4'])});this.onstop();}
  }
  class Decoder {
    async decodeAudioData(bytes){
      assert.equal(new TextDecoder().decode(bytes),'test MP4');
      return {sampleRate:24000,numberOfChannels:1,getChannelData:()=>new Float32Array(240000).fill(0.2)};
    }
  }
  globalThis.window={MediaRecorder:Recorder,OfflineAudioContext:Decoder};
  t.after(()=>{delete globalThis.window;});
  const recording=await captureVoice({},null);recording.stop();
  assert.equal((await recording.result).size,480044);
});

test('Save voice uses the authorized sample once, restores account status, and plays Gemini’s saved reply',async()=>{
  const actions=['create','enable','preview','disable','remove'];
  const buttons=actions.map(action=>({dataset:{voiceAction:action}}));
  const consent={checked:false,parentElement:{},focus(){this.focused=true;}},status={},hint={},select={},help={},modeStatus={};
  const player=()=>({hidden:true,getAttribute(){return this.src;},removeAttribute(){delete this.src;},load(){},pause(){}});
  const preview=player(),spoken=player(),hear={},feedback={};
  const box={querySelectorAll:()=>buttons,querySelector:selector=>({'#coach-reply-mode':select,'#coach-reply-mode-help':help,'#coach-reply-mode-status':modeStatus,'#voice-create-hint':hint,'#ai-voice-status':status,input:consent,audio:preview})[selector]};
  const replyBox={querySelector:selector=>({button:hear,audio:spoken,p:feedback})[selector]};
  let created=false,sample=null,mode='mixed';
  const uploads=[], scripts=[];
  const mp3=()=>new Response(new Uint8Array([1,2,3]),{headers:{'Content-Type':'audio/mpeg'}});
  const context=vm.createContext({document:{
    querySelector:selector=>selector==='#coach-reply-note'?replyBox:box,querySelectorAll:()=>[]
  },db:{auth:{getSession:async()=>({data:{session:{access_token:'test'}}})}},SUPABASE_URL:'fixture',PUBLISHABLE_KEY:'fixture',FormData,Blob,URL,
    fetch:async(url,opts)=>{
      if(opts.body instanceof FormData){uploads.push(opts.body);created=true;return mp3();}
      const body=JSON.parse(opts.body);
      if(body.action==='replyNote'){scripts.push(body.reply);return mp3();}
      if(body.action==='setReplyMode'){mode=body.mode;return Response.json({replyMode:mode});}
      return Response.json({replyMode:mode,configured:true,created,exists:created,enabled:created,previewed:created});
    }});
  vm.runInContext(read('creator-voice.js').replace(/^import .*;$/gm,'').replace('export function','function'),context);
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  const voice=context.setupCreatorVoice(()=>sample);
  await tick();
  voice.draw();assert.equal(buttons[0].disabled,true);
  assert.equal(select.value,'mixed');select.value='voice_only';await select.onchange();
  assert.equal(mode,'voice_only');assert.match(help.textContent,/until you save/);
  sample=coachingWav([new Float32Array(240000).fill(0.1)],24000);
  voice.draw();assert.equal(buttons[0].disabled,false);assert.match(hint.textContent,/This is my voice/);
  const click=()=>box.onclick({target:{closest:()=>buttons[0]}});
  await click();assert.equal(uploads.length,0);assert.equal(consent.focused,true);
  consent.checked=true;consent.onchange();await click();
  assert.equal(uploads[0].get('consent'),'my-own-voice-elevenlabs-notes-v1');
  assert.deepEqual(await uploads[0].get('sample').arrayBuffer(),await sample.arrayBuffer());
  assert.equal(buttons[0].hidden,true);assert.equal(preview.hidden,false);
  assert.match(status.textContent,/Voice saved.*on/);
  const reopened=context.setupCreatorVoice(()=>null);
  reopened.setReply('Earlier reply');await tick();assert.match(status.textContent,/Voice saved.*on/);
  assert.equal(scripts.length,0);
  reopened.setReply('Nice work today!',true);await tick();
  assert.deepEqual(scripts,['Nice work today!']);assert.equal(spoken.hidden,false);
  reopened.setReply('Your plan https://example.test',true,'text');await tick();
  assert.equal(replyBox.hidden,true);assert.equal(spoken.hidden,true);assert.equal(scripts.length,1);
  URL.revokeObjectURL(preview.src);
});
