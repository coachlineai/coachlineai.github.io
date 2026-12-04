import assert from 'node:assert/strict';
import test from 'node:test';
import {spokenReply} from '../supabase/functions/_shared/reply-speech.ts';
import {prepareVoiceNote,selectReplyVoice} from '../supabase/functions/coach-inbound/voice-note.ts';

// Two complete 128 kbps MPEG-1 Layer III frames, without an ID3 tag.
const frame=Buffer.alloc(417);
frame.set([0xff,0xfb,0x90,0xc0]);
const clip=Buffer.concat([frame,frame]);

test('voice replies upload a standard MP3 and verify the served bytes before delivery',async t=>{
  globalThis.Deno={env:{get:()=> 'fixture'}};
  t.after(()=>{delete globalThis.Deno;});
  let consent=true, cancelAfterSpeech=false, corrupt=false, speech=0, uploads=0;
  const db={rpc:async(name,args)=>{
    if(name==='reserve_client_reply_voice'){
      assert.equal(args.event_key,'chat:inbound-id');return {data:consent?'authors-voice':null};
    }
    assert.equal(name,'client_elevenlabs_voice');
    assert.deepEqual(args,{client:'client',owner_id:'trainer'});
    return {data:consent?'authors-voice':null};
  }};
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if(String(url).startsWith('https://api.elevenlabs.io/')){
      assert.match(url,/authors-voice.*mp3_44100_128/);
      assert.equal(JSON.parse(opts.body).text,'Great work!');
      speech++;
      if(cancelAfterSpeech)consent=false;
      return new Response(clip);
    }
    if(String(url)==='https://storage.googleapis.com/upload-fixture/Coaching-reply.mp3')return new Response(corrupt?clip.subarray(1):clip);
    assert.equal(url,'https://api.sendblue.com/api/upload-file');
    const audio=opts.body.get('file');
    assert.equal(audio.type,'audio/mpeg');
    assert.deepEqual(Buffer.from(await audio.arrayBuffer()),clip);
    uploads++;
    return Response.json({media_url:'https://storage.googleapis.com/upload-fixture/Coaching-reply.mp3'});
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
  assert.equal(await run(),'https://storage.googleapis.com/upload-fixture/Coaching-reply.mp3');
  corrupt=true;assert.equal(await run(),null);
  corrupt=false;cancelAfterSpeech=true;
  assert.equal(await run(),null);
  assert.equal(uploads,2);
});

test('spoken plans keep every exercise and keep private link destinations out of synthesis',()=>{
  const result=spokenReply('Your workout\n• 3 sets of squats\n• 2 sets of rows. See https://example.invalid/#token=private');
  assert.equal(result.script,'Your workout 3 sets of squats 2 sets of rows. See');
  assert.equal(result.links,'https://example.invalid/#token=private');
});
