import assert from 'node:assert/strict';
import test from 'node:test';
import {prepareVoiceNote} from '../supabase/functions/coach-inbound/voice-note.ts';

// Four silent 20 ms frames encoded as Ogg Opus (plus encoder padding).
const silence=Buffer.from('T2dnUwACAAAAAAAAAACE2uKDAAAAAHbdcRgBE09wdXNIZWFkAQE4AYC7AAAAAABPZ2dTAAAAAAAAAAAAAITa4oMBAAAAZ4Gv4QE9T3B1c1RhZ3MMAAAATGF2ZjYxLjcuMTAzAQAAAB0AAABlbmNvZGVyPUxhdmM2MS4xOS4xMDEgbGlib3B1c09nZ1MABDgQAAAAAAAAhNrigwIAAACDwBBGBQMDAwMD+P/++P/++P/++P/++P/+','base64');
test('only eligible short replies use the opted-in voice and upload a CAF to Sendblue',async t=>{
  globalThis.Deno={env:{get:()=> 'fixture'}};
  t.after(()=>{delete globalThis.Deno;});
  let consent=true, cancelAfterSpeech=false, speech=0, uploads=0;
  const db={rpc:async(name,args)=>{
    assert.equal(name,'client_elevenlabs_voice');
    assert.deepEqual(args,{client:'client',owner_id:'trainer'});
    return {data:consent?'authors-voice':null};
  }};
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if(url.startsWith('https://api.elevenlabs.io/')){
      assert.match(url,/authors-voice.*opus_48000_32/);
      assert.equal(JSON.parse(opts.body).text,'Great work!');
      speech++;
      if(cancelAfterSpeech)consent=false;
      return new Response(silence);
    }
    assert.equal(url,'https://api.sendblue.com/api/upload-file');
    const audio=opts.body.get('file');
    assert.equal(await audio.slice(0,4).text(),'caff');
    uploads++;
    return Response.json({media_url:'https://cdn.example/AudioMessage.caf'});
  });
  const run=(text='Great work!',service='iMessage')=>prepareVoiceNote(db,'client','trainer',service,text);
  assert.equal(await run('Great work!','SMS'),null);
  assert.equal(await run('Your plan https://example.invalid'),null);
  consent=false;
  assert.equal(await run(),null);
  assert.equal(speech,0);
  consent=true;
  assert.equal(await run(),'https://cdn.example/AudioMessage.caf');
  cancelAfterSpeech=true;
  assert.equal(await run(),null);
  assert.equal(uploads,1);
});
