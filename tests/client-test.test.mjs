import test from 'node:test';
import assert from 'node:assert/strict';
import qrCode from '../vendor/coach-qr.js';
import {renderClientTest} from '../client-test.js';
import {clientJoinPath} from '../page-message.js';

test('published dashboard QR and tap both open the public client signup for this trainer', t => {
  t.mock.method(globalThis, 'fetch', () => { throw new Error('No network needed'); });
  const doc = globalThis.document, previous = globalThis.location;
  globalThis.document = {createElement: () => ({setAttribute() {}})};
  globalThis.location = new URL('https://example.invalid/dashboard.html');
  try {
    const card = {replaceChildren(...children) { this.children = children; }};
    renderClientTest(card, null);
    assert.equal(card.children[1].href, 'page-editor.html');
    renderClientTest(card, null, true);
    assert.equal(card.children[1].href, 'dashboard.html');
    for (const failedLookup of [false,true]) {
      renderClientTest(card, null, failedLookup, 'matthias');
      const [graphic,link]=card.children;
      assert.equal(link.href,'https://example.invalid/join.html?test=matthias');
      const expected=qrCode(0,'M');
      expected.addData(link.href);expected.make();
      assert.equal(graphic.innerHTML,expected.createSvgTag({cellSize:5,margin:20,scalable:true}));
    }
    for (const slug of ['matthias', 'coach-second']) {
      renderClientTest(card, slug);
      const [graphic, link] = card.children;
      const destination = new URL(clientJoinPath(slug), globalThis.location).href;
      assert.equal(link.href, destination);
      const expected = qrCode(0, 'M');
      expected.addData(destination);
      expected.make();
      assert.equal(graphic.innerHTML, expected.createSvgTag({cellSize:5, margin:20, scalable:true}));
    }
  } finally {
    if (doc === undefined) delete globalThis.document; else globalThis.document = doc;
    if (previous === undefined) delete globalThis.location; else globalThis.location = previous;
  }
});
