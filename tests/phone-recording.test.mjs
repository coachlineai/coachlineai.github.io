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

test('Create enables after one authorization and submits the exact sample heard in playback',async()=>{
  const actions=['create','enable','preview','disable','remove'];
  const buttons=actions.map(action=>({dataset:{voiceAction:action}}));
  const consent={checked:false,parentElement:{}},status={},hint={};
  const box={querySelectorAll:()=>buttons,querySelector:selector=>({'#voice-create-hint':hint,'#ai-voice-status':status,input:consent,audio:{}})[selector]};
  let created=false, sample=null,sent=[];
  const context=vm.createContext({document:{querySelector:()=>box},db:{auth:{getSession:async()=>({data:{session:{access_token:'test'}}})}},SUPABASE_URL:'fixture',PUBLISHABLE_KEY:'fixture',FormData,
    fetch:async(url,opts)=>{
      if(opts.body instanceof FormData){sent.push(opts.body);created=true;return Response.json({ok:true});}
      return Response.json({configured:true,created,exists:created});
    }});
  vm.runInContext(read('creator-voice.js').replace(/^import .*;$/gm,'').replace('export function','function'),context);
  const draw=context.setupCreatorVoice(()=>sample);
  await new Promise(resolve=>setImmediate(resolve));
  draw();assert.equal(buttons[0].disabled,true);
  sample=coachingWav([new Float32Array(240000).fill(0.1)],24000);
  draw();assert.equal(buttons[0].disabled,true);assert.match(hint.textContent,/This is my voice/);
  consent.checked=true;consent.onchange();assert.equal(buttons[0].disabled,false);
  await box.onclick({target:{closest:()=>buttons[0]}});
  assert.equal(sent[0].get('consent'),'my-own-voice-elevenlabs-v1');
  assert.deepEqual(await sent[0].get('sample').arrayBuffer(),await sample.arrayBuffer());
  assert.equal(buttons[0].hidden,true);
});
