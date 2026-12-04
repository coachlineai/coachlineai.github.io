import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import {spokenReply} from '../supabase/functions/_shared/reply-speech.ts';

const source=readFileSync(new URL('../supabase/functions/creator-voice/index.ts',import.meta.url),'utf8').replace(/^import .*;$/gm,'');
const script=new vm.Script(stripTypeScriptTypes(source));
function harness({verification=false,synthesisError=false}={}){
  let handler,row=null,clones=0,preference=null;
  const calls=[], owner='fixture-trainer', line='Strong finish!';
  const db={auth:{getUser:async()=>({data:{user:{id:owner}}})},rpc:async()=>({data:'fitness'}),
    from(table){
      if(table==='creator_reply_preferences')return {
        select:()=>({eq:(k,v)=>{assert.equal(k,'creator_id');assert.equal(v,owner);return {maybeSingle:async()=>({data:preference})};}}),
        upsert:async values=>{assert.equal(values.creator_id,owner);preference=values;return {data:null};}
      };
      if(table==='coach_preview_sessions')return {select:()=>({eq:(k,v)=>{
        assert.equal(k,'creator_id');assert.equal(v,owner);
        return {single:async()=>({data:{history:[{role:'model',parts:[{text:line}]}]}})};
      }})};
      assert.equal(table,'creator_elevenlabs_voices');
      let predicate=[],op='select',values={};
      const run=()=>{
        if(op==='insert'){
          assert.equal(values.creator_id,owner);assert.equal(row,null);
          row={...values,enrollment:'enrollment-1',previewed_at:null,enabled:false};
        }else{
          assert.ok(predicate.some(([k,v])=>k==='creator_id' && v===owner));
          if(!row || !predicate.every(([k,v])=>row[k]===v))return {data:null};
          if(op==='update')Object.assign(row,values);
          if(op==='delete')row=null;
        }
        return {data:row && {...row}};
      };
      return {
        select(){return this;},eq(k,v){predicate.push([k,v]);return this;},is(k,v){return this.eq(k,v);},
        insert(v){op='insert';values=v;return this;},update(v){op='update';values=v;return this;},delete(){op='delete';return this;},
        maybeSingle:async()=>run(),single:async()=>run(),then(ok){return Promise.resolve(run()).then(ok);}
      };
    }};
  script.runInNewContext({Deno:{env:{get:()=> 'fixture'},serve:fn=>{handler=fn;}},createClient:()=>db,
    voiceKey:()=>true,spokenReply,File,FormData,TextDecoder,Response,Error,
    elevenLabs:async(path,req)=>{assert.equal(path,'voices/add');assert.equal(req.body.get('files').type,'audio/wav');clones++;
      return Response.json({voice_id:'private-voice',requires_verification:verification});},
    speak:async(voice,text,format)=>{calls.push({voice,text,format});if(synthesisError)throw Error('Try preview again.');return new Uint8Array([1,2,3]);}
  });
  const send=(body,headers={})=>handler(new Request('https://example.invalid',{method:'POST',headers:{Authorization:'Bearer fixture',...headers},body}));
  return {calls,line,clones:()=>clones,settings:()=>row,
    action:(action,extra={})=>send(JSON.stringify({action,...extra}),{'Content-Type':'application/json'}),
    save:(consent='my-own-voice-elevenlabs-notes-v1')=>{
      const form=new FormData();form.set('consent',consent);
      form.set('sample',new Blob(['RIFF0000WAVE',new Uint8Array(1200)],{type:'audio/wav'}),'sample.wav');return send(form);
    }};
}

test('saving links one clone to the creator, confirms synthesis and uses it for the actual latest Gemini reply',async()=>{
  const app=harness();
  const saved=await app.save();assert.equal(saved.status,200);assert.equal(saved.headers.get('content-type'),'audio/mpeg');
  assert.equal((await app.action('status').then(r=>r.json())).enabled,true);
  assert.equal((await app.save()).status,409);assert.equal(app.clones(),1);
  assert.equal((await app.action('replyNote',{reply:'different text'})).status,409);
  const note=await app.action('replyNote',{reply:app.line});assert.equal(note.status,200);
  assert.deepEqual(app.calls.at(-1),{voice:'private-voice',text:app.line,format:'mp3_44100_128'});
  await app.action('disable');assert.equal((await app.action('replyNote',{reply:app.line})).status,409);
});

test('a verification request or unavailable preview keeps the private ID for retry without enabling delivery',async()=>{
  for(const options of [{verification:true},{synthesisError:true}]){
    const app=harness(options);const res=await app.save();assert.equal(res.status,200);
    const result=await res.json();assert.equal(result.saved,true);
    if(options.verification)assert.equal(result.requiresVerification,true);else assert.match(result.message,/preview/);
    assert.equal(app.settings().voice_id,'private-voice');assert.equal(app.settings().enabled,false);
    assert.equal((await app.save()).status,409);assert.equal(app.clones(),1);
  }
});

test('legacy consent still creates a preview-only voice and an unrecognized consent cannot enroll',async()=>{
  const app=harness();
  assert.equal((await app.save('')).status,400);assert.equal(app.clones(),0);
  const legacy=await app.save('my-own-voice-elevenlabs-v1');assert.equal((await legacy.json()).ok,true);
  assert.equal(app.calls.length,0);assert.equal(app.settings().enabled,false);
});

test('a creator can save voice-only before recording and see it after enrollment',async()=>{
  const app=harness();
  const status=()=>app.action('status').then(r=>r.json());
  assert.equal((await status()).replyMode,'mixed');
  assert.equal((await app.action('setReplyMode',{mode:'bad'})).status,400);
  assert.equal((await app.action('setReplyMode',{mode:'voice_only'})).status,200);
  assert.equal((await status()).created,false);
  assert.equal((await status()).replyMode,'voice_only');
  await app.save();assert.equal((await status()).replyMode,'voice_only');
});
