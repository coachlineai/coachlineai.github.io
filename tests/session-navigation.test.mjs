import test from 'node:test';
import assert from 'node:assert/strict';
import {db,protectRestoredPage} from '../supabase-client.js';

test('a restored trainer tab shows a public recovery screen and reloads the active account', t => {
  const events = {};
  let reloads = 0, destination, panel, authHandler;
  const globals = ['window','document','location'];
  const before = globals.map(key => Object.getOwnPropertyDescriptor(globalThis,key));
  t.after(() => globals.forEach((key,i) => {
    if (before[i]) Object.defineProperty(globalThis,key,before[i]);
    else delete globalThis[key];
  }));
  const node = () => ({append(...children) { this.children=children; },setAttribute() {}});
  globalThis.document = {body:{replaceChildren(child) { panel=child; }},createElement:node,createTextNode:text=>text};
  globalThis.window = {addEventListener:(name,handler)=>{events[name]=handler;}};
  globalThis.location = {reload:()=>{reloads++;},replace:url=>{destination=url;}};
  t.mock.method(db.auth,'onAuthStateChange',handler=>{authHandler=handler;});
  protectRestoredPage();
  events.pagehide({persisted:false});
  assert.equal(panel,undefined);
  events.pagehide({persisted:true});
  assert.equal(panel.children[1].href,'signin.html');
  assert.equal(panel.children[3].href,'signup.html');
  events.pageshow({persisted:true});
  assert.equal(reloads,1);
  authHandler('SIGNED_OUT');
  assert.equal(destination,'signin.html');
  assert.equal(panel.children[1].href,'signin.html');
});
