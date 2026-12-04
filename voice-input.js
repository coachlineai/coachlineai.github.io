class CoachlineVoiceInput extends AudioWorkletProcessor {
  constructor(){
    super();
    this.chunk=new Float32Array(4096);
    this.used=0;
    this.ended=false;
    this.port.onmessage=({data})=>{
      if(data!=='stop' || this.ended)return;
      this.ended=true;
      if(this.used)this.port.postMessage(this.chunk.slice(0,this.used));
      this.port.postMessage('done');
    };
  }
  process(inputs){
    if(this.ended)return false;
    const mono=inputs[0]?.[0];
    if(mono)for(const sample of mono){
      this.chunk[this.used++]=sample;
      if(this.used===this.chunk.length){
        this.port.postMessage(this.chunk,[this.chunk.buffer]);
        this.chunk=new Float32Array(4096);this.used=0;
      }
    }
    return true;
  }
}
registerProcessor('coachline-voice-input',CoachlineVoiceInput);
