import assert from 'node:assert/strict';
import test from 'node:test';
import {conciseSpeech,spokenReply,voiceLinks} from '../supabase/functions/_shared/reply-speech.ts';
import {prepareVoiceNote,selectReplyVoice} from '../supabase/functions/coach-inbound/voice-note.ts';

// Four silent 20 ms frames encoded as Ogg Opus (plus encoder padding).
const clip=Buffer.from('T2dnUwACAAAAAAAAAACE2uKDAAAAAHbdcRgBE09wdXNIZWFkAQE4AYC7AAAAAABPZ2dTAAAAAAAAAAAAAITa4oMBAAAAZ4Gv4QE9T3B1c1RhZ3MMAAAATGF2ZjYxLjcuMTAzAQAAAB0AAABlbmNvZGVyPUxhdmM2MS4xOS4xMDEgbGlib3B1c09nZ1MABDgQAAAAAAAAhNrigwIAAACDwBBGBQMDAwMD+P/++P/++P/++P/++P/+','base64');
test('voice replies upload a native CAF and verify the served bytes before delivery',async t=>{
  globalThis.Deno={env:{get:()=> 'fixture'}};
  t.after(()=>{delete globalThis.Deno;});
  let hosted, invalidNext=false, badDuration=false, expectedFormat='opus_48000_32';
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
      assert.ok(String(url).endsWith('authors-voice?output_format='+expectedFormat));
      expectedFormat='opus_48000_32';
      assert.equal(JSON.parse(opts.body).text,'Great work!');
      assert.equal(JSON.parse(opts.body).voice_settings.stability,0.42);
      speech++;
      if(cancelAfterSpeech)consent=false;
      if(invalidNext){invalidNext=false;return new Response(new Uint8Array(8));}
      if(badDuration){
        badDuration=false;
        expectedFormat='opus_48000_64';
        const invalid=Buffer.from(clip);
        invalid.writeBigUInt64LE(0n,invalid.lastIndexOf('OggS')+6);
        return new Response(invalid);
      }
      return new Response(clip);
    }
    if(String(url)==='https://storage.googleapis.com/upload-fixture/AudioMessage.caf')return new Response(corrupt?hosted.subarray(1):hosted);
    assert.equal(url,'https://api.sendblue.com/api/upload-file');
    const audio=opts.body.get('file');
    assert.equal(audio.type,'audio/x-caf');
    assert.equal(audio.name,'AudioMessage.caf');
    hosted=Buffer.from(await audio.arrayBuffer());
    assert.equal(hosted.toString('ascii',0,4),'caff');
    const chunks=new Map();
    for(let at=8;at<hosted.length;){
      const size=Number(hosted.readBigUInt64BE(at+4));
      chunks.set(hosted.toString('ascii',at,at+4),hosted.subarray(at+12,at+12+size));
      at+=12+size;
    }
    // Sendblue's documented AudioMessage.caf descriptor.
    assert.equal(chunks.get('desc').toString('hex'),'40d77000000000006f7075730000000000000000000001e00000000100000000');
    assert.equal(chunks.get('kuki').length,28);
    assert.deepEqual([0,4,8,12,16,20,24].map(i=>chunks.get('kuki').readInt32BE(i)),[2048,24000,480,-1000,1,0,0]);
    assert.equal(chunks.get('pakt').readBigUInt64BE(0),5n);
    assert.equal(chunks.get('pakt').readBigUInt64BE(8),2400n);
    uploads++;
    return Response.json({media_url:'https://storage.googleapis.com/upload-fixture/AudioMessage.caf'});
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
  assert.equal(await run(),'https://storage.googleapis.com/upload-fixture/AudioMessage.caf');
  invalidNext=true;
  const before=speech;
  assert.equal(await run(),'https://storage.googleapis.com/upload-fixture/AudioMessage.caf');
  assert.equal(speech,before+2);
  badDuration=true;
  assert.equal(await run(),'https://storage.googleapis.com/upload-fixture/AudioMessage.caf');
  corrupt=true;assert.equal(await run(),null);
  corrupt=false;cancelAfterSpeech=true;
  assert.equal(await run(),null);
  assert.equal(uploads,4);
});

test('spoken plans keep every exercise and keep private link destinations out of synthesis',()=>{
  const result=spokenReply('Your workout\n• 3 sets of squats\n• 2 sets of rows. See https://example.invalid/#token=private');
  assert.equal(result.script,'Your workout 3 sets of squats 2 sets of rows. See');
  assert.equal(result.links,'https://example.invalid/#token=private');
});

test('only long spoken replies use Gemini, and a bad summary stays out of synthesis',async()=>{
  const url='https://example.org/plan#private';
  const answer=Array(80).fill('Walk').join(' ')+' [Plan]('+url+').';
  const speech=spokenReply(answer,Infinity);
  const generate=async parts=>{
    assert.doesNotMatch(parts[0].text,/private|https/);
    return {script:'Start with a walk today.'};
  };
  assert.equal(await conciseSpeech(speech.script,generate),'Start with a walk today.');
  assert.equal(await conciseSpeech('Take a walk.',()=>assert.fail()),'Take a walk.');
  assert.equal(voiceLinks(speech.links,url),url);
  await assert.rejects(conciseSpeech(speech.script,async()=>({script:'Listen here '+url})));
  await assert.rejects(conciseSpeech(speech.script,async()=>({script:speech.script})));
});

test('Spanish and French request explicit pronunciation while English keeps the saved voice model',async t=>{
  const {speak}=await import('../supabase/functions/_shared/elevenlabs.ts');
  globalThis.Deno={env:{get:()=> 'fixture'}};
  t.after(()=>{delete globalThis.Deno;});
  const requests=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.ok(url.includes('/authors-voice?'));
    requests.push(JSON.parse(options.body));return new Response(new Uint8Array([1]));
  });
  for(const [code,text] of [['es','Respira hondo.'],['fr','Respire doucement.'],['en','Take a deep breath.']]){
    await speak('authors-voice',text,'opus_48000_32',code,true);
  }
  for(const request of requests)assert.deepEqual(request.voice_settings,{stability:0.42,similarity_boost:0.75});
  assert.deepEqual(requests.map(r=>[r.model_id,r.language_code]),[
    ['eleven_flash_v2_5','es'],['eleven_flash_v2_5','fr'],['eleven_multilingual_v2',undefined]]);
});

test('a nonzero Ogg stream origin produces the same CAF packets as a zero-based stream',async()=>{
  const {opusCaf}=await import('../supabase/functions/_shared/opus-caf.ts');
  const at=clip.lastIndexOf('OggS');
  const page=clip.subarray(at);
  function audioPage(seq,end,granule){
    const copy=Buffer.from(page);
    copy[5]=end?4:0;
    copy.writeBigInt64LE(BigInt(granule),6);
    copy.writeUInt32LE(seq,18);
    copy.writeUInt32LE(0,22);
    let crc=0;
    for(const byte of copy){
      crc^=byte<<24;
      for(let bit=0;bit<8;bit++)crc=(crc<<1)^((crc>>>31)*0x04c11db7);
    }
    copy.writeUInt32LE(crc>>>0,22);
    return copy;
  }
  const stream=(origin,last)=>Buffer.concat([clip.subarray(0,at),audioPage(2,false,4800+origin),audioPage(3,true,last+origin)]);
  assert.deepEqual(opusCaf(stream(48000,9100)),opusCaf(stream(0,9100)));
  assert.throws(()=>opusCaf(stream(48000,12000)),/Invalid duration/);
});
