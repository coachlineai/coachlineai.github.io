import assert from 'node:assert/strict';
import test from 'node:test';
import {connectSendblueLine} from '../supabase/functions/_shared/connect-sendblue.ts';

test('dedicated connection verifies ownership and registers a signed callback only once',async t=>{
  t.after(()=>{delete globalThis.Deno;});
  globalThis.Deno={env:{get:()=> 'fixture'}};
  const line='+12025550123',secret='fixture-hook',project='https://example.invalid';
  const receive=[{url:project+'/functions/v1/coach-inbound',sendblue_numbers:['+12025550111']}];
  const requests=[];
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    if(url.endsWith('/lines'))return Response.json({lines:[{phone_number:line}]});
    if(opts.method==='POST'){
      const body=JSON.parse(opts.body);
      requests.push(body);
      receive.push(...body.webhooks);
    }
    return Response.json({webhooks:{receive}});
  });
  assert.equal(await connectSendblueLine(project,'+12025550199',secret),'sendblue_line_not_on_account');
  assert.equal(await connectSendblueLine(project,line,secret),null);
  assert.equal(await connectSendblueLine(project,line,secret),null);
  assert.equal(requests.length,1);
  assert.equal(requests[0].type,'receive');
  assert.deepEqual(requests[0].webhooks[0].sendblue_numbers,[line]);
  assert.equal(requests[0].webhooks[0].secret,secret);
  assert.equal(new URL(requests[0].webhooks[0].url).searchParams.get('line'),line);
});
