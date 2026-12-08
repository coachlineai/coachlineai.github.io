import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {parseHTML} from '../../coachline-dashboard-fixtures/node_modules/linkedom/esm/index.js';

test('the + picker keeps each photo with its caption and confirms it inline, including after a retry',async()=>{
 const html=await fs.readFile(new URL('../dashboard.html',import.meta.url),'utf8');
 const css=await fs.readFile(new URL('../creator-ai-chat.css',import.meta.url),'utf8');
 const {document}=parseHTML(html);
 const saved=globalThis.document, savedLocation=globalThis.location;
 globalThis.location=new URL('https://pilot.example.test/dashboard.html#coach-chat');
 const attempts=[];
 let finish;
 globalThis.document=document;
 globalThis.inlineCoachFixture={functions:{invoke:async(name,{body})=>{
  assert.equal(name,'creator-ai-chat');
  if(!(body instanceof FormData)){assert.equal(body.action,'history');return {data:{history:[]}};}
  const req=JSON.parse(body.get('payload'));assert.equal(req.action,'chat');assert.equal(body.get('file').name,'camera.png');
  attempts.push(req);
  return await new Promise(resolve=>{finish=success=>resolve(success?{data:{history:[{id:req.requestId,question:req.message,answer:'Try framing it a little tighter.'}]}}:{data:{error:'Try again.'}});});
 }}};
 try{
  const raw=await fs.readFile(new URL('../creator-ai-chat.js',import.meta.url),'utf8');
  const {openCreatorAiChat}=await import('data:text/javascript;base64,'+Buffer.from(raw.replace(/^import .*coach-calendar.*;\n/gm, '').replace(/^import .*?;\n/,'const db=globalThis.inlineCoachFixture; const mountCalendarChat=()=>null; const calendarRequest=()=>{};\n')).toString('base64'));
  const el=id=>document.querySelector('#creator-chat-'+id);
  let picker=0;el('file').click=()=>picker++;
  openCreatorAiChat();await new Promise(setImmediate);
  assert.equal(el('attachment').closest('form'),el('form'));
  el('plus').onclick();assert.equal(el('menu').hidden,false);
  el('pick').onclick();assert.equal(picker,1);assert.equal(el('menu').hidden,true);
  const png=new File([Uint8Array.from([137,80,78,71])],'camera.png',{type:'image/png'});
  Object.defineProperty(el('file'),'files',{value:[png]});
  el('file').onchange();
  assert.equal(el('attachment').hidden,false);
  assert.equal(el('attachment').querySelector('img').alt,'Selected photo');
  el('input').value='What do you think of the framing?';el('input').oninput();
  const submit=()=>el('form').onsubmit({preventDefault(){}});
  let pending=submit();
  let bubble=()=>el('messages').querySelector('.coach-chat-row--you .coach-chat-bubble--media');
  assert.equal(el('attachment').hidden,true);
  assert.equal(bubble().querySelector('img').alt,'camera.png');
  assert.match(bubble().textContent,/framing/);
  finish(false);await pending;
  assert.equal(el('attachment').hidden,false);
  assert.match(el('status').textContent,/Try again/);
  pending=submit();finish(true);await pending;
  assert.deepEqual(attempts[0],attempts[1]);
  assert.equal(el('attachment').hidden,true);
  assert.equal(bubble().querySelector('img').alt,'camera.png');
  assert.equal(bubble().querySelector('p').textContent,'What do you think of the framing?');
  assert.match(el('messages').textContent,/frame|framing/);
  assert.match(el('messages').textContent,/Try framing it/);
  assert.match(css,/@media\(max-width:540px\)[\s\S]+max-height:30dvh/);
 }finally{globalThis.document=saved;globalThis.location=savedLocation;delete globalThis.inlineCoachFixture;}
});
