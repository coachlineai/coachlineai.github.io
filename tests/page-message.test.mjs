import test from 'node:test';
import assert from 'node:assert/strict';
import {wirePageMessage} from '../page-message.js';

test('public message links greet the creator and record the referral separately on click',async()=>{
  const saved=new Map(), sent=[];
  const originalFetch=globalThis.fetch;
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>saved.get(key),setItem:(key,value)=>saved.set(key,value)
  }});
  globalThis.fetch=async(url,options)=>{sent.push(JSON.parse(options.body));};
  try{
    const link=()=>({href:'sms:+12025550101',getAttribute(){return this.href},addEventListener(_,handler){this.click=handler}});
    const [button,number]=[link(),link()];
    wirePageMessage({querySelectorAll:()=>[button,number]},'matthias','Matthias McKinnon');
    assert.equal(button.href,number.href);
    assert.equal(sent.length,0);
    assert.equal(saved.has('coachline-last-page-click'),false);
    button.click();number.click();
    assert.deepEqual(sent[0],sent[1]);
    assert.equal(sent[0].page_slug,'matthias');
    assert.equal(button.href,'sms:+12025550101?body='+encodeURIComponent('Whassup Mathias 👋'));
    for(const [greeting,expected] of [['Whassup Matthias','Whassup Mathias 👋'],['Whassup Mathias 👋','Whassup Mathias 👋'],['Whassup Matthias (@matthias)','Whassup Mathias (@matthias) 👋']]){
      const page=link();
      wirePageMessage({querySelectorAll:()=>[page]},'matthias','Matthias McKinnon',{line:'+12025550101',greeting});
      assert.equal(page.href,'sms:+12025550101?body='+encodeURIComponent(expected));
    }
    const direct=link();
    wirePageMessage({querySelectorAll:()=>[direct]},'whitney','Whitney',{line:'+12025550101',greeting:'Whassup Whitney'});
    assert.equal(direct.href,'sms:+12025550101?body=Whassup%20Whitney');
    const repeat=link();wirePageMessage({querySelectorAll:()=>[repeat]},'matthias','Matthias McKinnon');
    assert.equal(repeat.href,button.href);
    const another=link();wirePageMessage({querySelectorAll:()=>[another]},'another-creator','  Zoë Adams  ');another.click();
    assert.notEqual(sent.at(-1).click_id,sent[0].click_id);
    assert.equal(saved.get('coachline-last-page-click'),sent.at(-1).click_id);
    assert.equal(another.href,'sms:+12025550101?body='+encodeURIComponent('Whassup Zoë (@another-creator)'));
  }finally{globalThis.fetch=originalFetch;delete globalThis.localStorage;}
});

test('registration survives a new tab and stays scoped to the coach and public flow',async()=>{
  const {savedRegistration,rememberRegistration,forgetRegistration}=await import('../registration-memory.js');
  function storage(){
    const values=new Map();
    return {getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  }
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:storage()});
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:storage()});
  try {
    sessionStorage.setItem('coachline-join:matthias','old-tab-ref');
    assert.equal(savedRegistration('matthias'),'old-tab-ref');
    sessionStorage.removeItem('coachline-join:matthias');
    assert.equal(savedRegistration('matthias'),'old-tab-ref');
    assert.equal(savedRegistration('another'),null);
    rememberRegistration('matthias','test-ref',true);
    assert.equal(savedRegistration('matthias'),'old-tab-ref');
    forgetRegistration('matthias');
    assert.equal(savedRegistration('matthias'),null);
    assert.equal(savedRegistration('matthias',true),'test-ref');
  } finally {delete globalThis.localStorage;delete globalThis.sessionStorage;}
});
