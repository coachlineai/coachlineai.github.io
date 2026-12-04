import assert from 'node:assert/strict';
import test from 'node:test';
import {spokenReply} from '../supabase/functions/_shared/reply-speech.ts';
import {prepareVoiceNote,selectReplyVoice} from '../supabase/functions/coach-inbound/voice-note.ts';

// Four silent 20 ms frames encoded as Ogg Opus (plus encoder padding).
const silence=Buffer.from('T2dnUwACAAAAAAAAAACE2uKDAAAAAHbdcRgBE09wdXNIZWFkAQE4AYC7AAAAAABPZ2dTAAAAAAAAAAAAAITa4oMBAAAAZ4Gv4QE9T3B1c1RhZ3MMAAAATGF2ZjYxLjcuMTAzAQAAAB0AAABlbmNvZGVyPUxhdmM2MS4xOS4xMDEgbGlib3B1c09nZ1MABDgQAAAAAAAAhNrigwIAAACDwBBGBQMDAwMD+P/++P/++P/++P/++P/+','base64');
test('only eligible short replies use the opted-in voice and upload a CAF to Sendblue',async t=>{
  globalThis.Deno={env:{get:()=> 'fixture'}};
  t.after(()=>{delete globalThis.Deno;});
  let consent=true, cancelAfterSpeech=false, speech=0, uploads=0;
  const db={rpc:async(name,args)=>{
    if(name==='reserve_client_reply_voice'){
      assert.equal(args.event_key,'chat:inbound-id');return {data:consent?'authors-voice':null};
    }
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
  const run=async(text='Great work!',service='iMessage')=>{
    const voice=await selectReplyVoice(db,'client','trainer',service,'chat:inbound-id');
    return voice?prepareVoiceNote(db,'client','trainer',voice,spokenReply(text).script):null;
  };
  assert.equal(await run('Great work!','SMS'),null);
  assert.equal(await run('https://example.invalid'),null);
  consent=false;
  assert.equal(await run(),null);
  assert.equal(speech,0);
  consent=true;
  assert.equal(await run(),'https://cdn.example/AudioMessage.caf');
  cancelAfterSpeech=true;
  assert.equal(await run(),null);
  assert.equal(uploads,1);
});

test('spoken plans keep every exercise and keep private link destinations out of synthesis',()=>{
  const result=spokenReply('Your workout\n• 3 sets of squats\n• 2 sets of rows. See https://example.invalid/#token=private');
  assert.equal(result.script,'Your workout 3 sets of squats 2 sets of rows. See');
  assert.equal(result.links,'https://example.invalid/#token=private');
});
