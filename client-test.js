import qrCode from './vendor/coach-qr.js';

import {clientJoinPath} from './page-message.js?v=clienttest1';

export function renderClientTest(card, publishedSlug, lookupFailed = false) {
  const link = document.createElement('a');
  link.className = 'primary';
  if (!publishedSlug) {
    link.href = lookupFailed ? 'dashboard.html' : 'page-editor.html';
    link.textContent = lookupFailed ? 'Retry page status' : 'Open My Page to publish';
    const detail = document.createElement('p');
    detail.textContent = lookupFailed ? 'Couldn’t check your published page.' : 'Publish your creator page to test client onboarding.';
    card.replaceChildren(detail, link);
    return;
  }
  link.href = new URL(clientJoinPath(publishedSlug), location.href).href;
  link.textContent = 'Test as a client';
  const code = qrCode(0, 'M');
  code.addData(link.href);
  code.make();
  const graphic = document.createElement('div');
  graphic.className = 'client-test-qr';
  graphic.setAttribute('role', 'img');
  graphic.setAttribute('aria-label', 'Scan to open client onboarding on your phone');
  graphic.innerHTML = code.createSvgTag({cellSize: 5, margin: 20, scalable: true});
  const detail = document.createElement('p');
  detail.textContent = 'Scan or tap to join with your signup mobile number and send your first coaching text.';
  card.replaceChildren(graphic, link, detail);
}
