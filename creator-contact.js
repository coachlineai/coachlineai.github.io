export function normalizeCreatorPhone(input) {
  const compact = input.trim().replace(/[\s().-]/g, '');
  if (/^\d{10}$/.test(compact)) return '+1' + compact;
  if (/^1\d{10}$/.test(compact)) return '+' + compact;
  return /^\+[1-9]\d{7,14}$/.test(compact) ? compact : null;
}

export async function showCreatorContact(db, panel, publishedSlug) {
  let timer;
  async function refresh() {
    clearTimeout(timer);
    const {data, error} = await db.rpc('my_creator_contact_status');
    if (error) { timer = setTimeout(refresh, 60000); return; }
    const request = data?.[0];
    if (!request) return;
    const message = panel.querySelector('span');
    panel.hidden = false;
    if (request.status === 'verified') {
      message.textContent = /^\+[1-9]\d{7,14}$/.test(request.assigned_line)
        ? 'Your signup mobile number is verified. Your Sendblue messaging line is ' + request.assigned_line + '.'
        : 'Your signup mobile number is verified for messaging.';
      return;
    }
    if (request.status === 'pending' && /^\+[1-9]\d{7,14}$/.test(request.assigned_line)) {
      message.textContent = 'Your verification line is ' + request.assigned_line + '. ' +
        (publishedSlug ? 'Choose “Test as a client” and send the suggested greeting from your signup phone.' :
          'Once you publish your page, you can verify by sending your first client test text.');
    } else {
      message.textContent = 'We’re setting up creator messaging. Your verification number will appear here.';
    }
    timer = setTimeout(refresh, 30000);
  }
  await refresh();
}
