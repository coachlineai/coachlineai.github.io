// All samples sent for cloning are mono PCM WAV, small enough for a two-minute upload.
export const maxRecordingSeconds = 120;

export function isAudioFile(file) {
  return !!file && (/^audio\//i.test(file.type) || /\.(m4a|mp3|wav|aac|ogg|webm|caf|aiff?)$/i.test(file.name));
}

export function coachingWav(channels, sourceRate) {
  const length=channels[0]?.length || 0, duration=length/sourceRate;
  if (!length) throw Error('No microphone audio was captured. Record again or upload a Voice Memos recording.');
  if (!Number.isFinite(duration) || duration < 10 || duration > 125)
    throw Error('Record at least 10 seconds and up to 2 minutes. Aim for a minute of natural coaching.');
  const rate=Math.min(sourceRate,24000), frames=Math.floor(duration*rate);
  const bytes=new ArrayBuffer(44+frames*2), view=new DataView(bytes);
  const tag=(offset,value)=>new Uint8Array(bytes,offset,4).set(new TextEncoder().encode(value));
  tag(0,'RIFF');view.setUint32(4,bytes.byteLength-8,true);tag(8,'WAVE');tag(12,'fmt ');
  view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);
  view.setUint32(24,rate,true);view.setUint32(28,rate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);
  tag(36,'data');view.setUint32(40,frames*2,true);
  let peak=0, start=0;
  for(let i=0;i<frames;i++){
    const end=Math.floor((i+1)*sourceRate/rate);
    let sum=0;
    for(const channel of channels) for(let j=start;j<end;j++) sum+=channel[j];
    const sample=Math.max(-1,Math.min(1,sum/(channels.length*(end-start))));
    peak=Math.max(peak,Math.abs(sample));
    view.setInt16(44+i*2,Math.round(sample*(sample<0?32768:32767)),true);
    start=end;
  }
  if(peak<0.0001) throw Error('No sound was picked up. Check your microphone or upload a Voice Memos recording.');
  return new Blob([bytes],{type:'audio/wav'});
}

export async function prepareVoiceFile(file) {
  if(!file?.size || file.size>10*1024*1024) throw Error('Choose a nonempty audio file under 10 MB.');
  const Offline=window.OfflineAudioContext || window.webkitOfflineAudioContext;
  let audio;
  try {
    const decoder=new Offline(1,1,24000);
    audio=await decoder.decodeAudioData(await file.arrayBuffer());
  } catch { throw Error('Couldn’t read this recording. Try an M4A from Voice Memos, an MP3, or a WAV file.'); }
  return coachingWav(Array.from({length:audio.numberOfChannels},(_,i)=>audio.getChannelData(i)),audio.sampleRate);
}

export async function captureVoice(stream,engine) {
  // Read microphone samples directly when possible. This avoids depending on a phone's recording container or decoder.
  if(engine?.audioWorklet && engine.state==='running'){
    let input, processor;
    try {
      await engine.audioWorklet.addModule(new URL('./voice-input.js',import.meta.url));
      input=engine.createMediaStreamSource(stream);
      processor=new AudioWorkletNode(engine,'coachline-voice-input',{numberOfOutputs:1,outputChannelCount:[1],channelCount:1,channelCountMode:'explicit'});
      const chunks=[];
      let total=0, stopped=false, flushTimer, resolve, reject;
      const result=new Promise((yes,no)=>{resolve=yes;reject=no;});
      function finish(error){
        if(stopped)return;
        stopped=true;clearTimeout(flushTimer);input.disconnect();processor.disconnect();processor.port.close();
        if(error){reject(error);return;}
        try{
          const samples=new Float32Array(total);
          let offset=0;
          for(const chunk of chunks){samples.set(chunk,offset);offset+=chunk.length;}
          resolve(coachingWav([samples],engine.sampleRate));
        }catch(e){reject(e);}
      }
      processor.port.onmessage=({data})=>{
        if(data==='done'){finish();return;}
        if(total+data.length<=engine.sampleRate*(maxRecordingSeconds+1)){chunks.push(data);total+=data.length;}
      };
      processor.onprocessorerror=()=>finish(Error('The microphone was interrupted. Record again or upload a voice memo.'));
      input.connect(processor);processor.connect(engine.destination); // The processor outputs silence.
      return {result,stop(){
        if(stopped || flushTimer)return;
        processor.port.postMessage('stop');
        flushTimer=setTimeout(()=>finish(),400);
      }};
    } catch {input?.disconnect();processor?.disconnect();processor?.port.close();}
  }
  const Recorder=window.MediaRecorder;
  if(!Recorder) throw Error('In-browser recording is unavailable. Use Upload audio to choose a voice memo.');
  const type=['audio/mp4','audio/webm;codecs=opus'].find(t=>Recorder.isTypeSupported?.(t));
  const recorder=type?new Recorder(stream,{mimeType:type}):new Recorder(stream);
  const chunks=[];
  let flushTimer,finish,settled=false;
  const result=new Promise((resolve,reject)=>{
    finish=error=>{
      if(settled)return;
      settled=true;clearTimeout(flushTimer);
      if(error)reject(error);
      else resolve(prepareVoiceFile(new Blob(chunks,{type:chunks[0]?.type || recorder.mimeType})));
    };
    recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
    recorder.onerror=()=>finish(Error('Recording was interrupted. Record again or upload a voice memo.'));
    recorder.onstop=()=>finish();
  });
  recorder.start();
  return {result,stop(){
    if(settled || flushTimer)return;
    flushTimer=setTimeout(()=>finish(Error('The phone didn’t finish saving this recording. Try Upload audio with a voice memo.')),5000);
    if(recorder.state!=='inactive')recorder.stop();
  }};
}
