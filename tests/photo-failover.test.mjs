import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {modelRequest} from '../supabase/functions/coach-inbound/cycle.ts';
import {offlinePhotoReply} from '../supabase/functions/coach-inbound/visuals.ts';

test('an unavailable vision model forwards the same rack image to a different model',async t=>{
  const data=readFileSync(new URL('../assets/demo-squat-rack.webp',import.meta.url)).toString('base64');
  const body=JSON.stringify({contents:[{parts:[{inlineData:{mimeType:'image/webp',data}}]}]});
  const urls=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    urls.push(url);
    assert.equal(options.body,body);
    return new Response('',{status:urls.length===1?503:200});
  });
  const url='https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent';
  assert.equal((await modelRequest(url,{method:'POST',body},1000)).status,200);
  assert.deepEqual(urls,[url,url.replace('3.1','3.5')]);
});

test('when vision stays offline the caption can supply a demo without claiming image recognition',()=>{
  const result=offlinePhotoReply('How to use this for barbell squats');
  assert.match(result.answer,/couldn’t inspect/);
  assert.match(result.demo,/youtube/);
  assert.equal(offlinePhotoReply('how many calories?').demo,'');
});
