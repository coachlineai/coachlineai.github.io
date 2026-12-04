type ReceiveHook = string | {url?: string, secret?: string, sendblue_numbers?: string[]};

// Use a distinct callback URL so a sandbox webhook can remain registered alongside it.
export async function connectSendblueLine(projectUrl: string, line: string, signature: string) {
  const id = Deno.env.get('SENDBLUE_API_KEY_ID');
  const key = Deno.env.get('SENDBLUE_API_SECRET_KEY');
  if (!id || !key) return 'sendblue_credentials_missing';
  const headers = {'sb-api-key-id':id, 'sb-api-secret-key':key, 'Content-Type':'application/json'};
  const get = (path: string) => fetch('https://api.sendblue.com/api/'+path,{headers,signal:AbortSignal.timeout(7000)});
  const callback = new URL('/functions/v1/coach-inbound',projectUrl);
  callback.searchParams.set('line',line);
  const url = callback.href;
  const hookPath = 'account/webhooks';
  const matches = (payload: {webhooks?: {receive?: ReceiveHook[]},receive?: ReceiveHook[]}) =>
    (payload.webhooks?.receive ?? payload.receive ?? []).some(h => typeof h === 'object' &&
      h.url === url && h.sendblue_numbers?.includes(line) && (!h.secret || h.secret === signature || /^[*]+$/.test(h.secret)));
  try {
    const assigned = await get('lines');
    if (!assigned.ok) return 'sendblue_lines_'+assigned.status;
    const lines = await assigned.json();
    // Some account versions return an array of numbers, others an array of line objects.
    const containsLine = (v: unknown): boolean => v === line || (typeof v === 'object' && v !== null && Object.values(v).some(containsLine));
    if (!containsLine(lines)) return 'sendblue_line_not_on_account';
    const before = await get(hookPath);
    if (!before.ok) return 'sendblue_webhooks_'+before.status;
    if (matches(await before.json())) return null;
    const added = await fetch('https://api.sendblue.com/api/'+hookPath,{method:'POST',headers,
      body:JSON.stringify({type:'receive',webhooks:[{url,secret:signature,sendblue_numbers:[line]}]}),signal:AbortSignal.timeout(7000)});
    if (!added.ok) return 'sendblue_register_'+added.status;
    const after = await get(hookPath);
    if (!after.ok || !matches(await after.json())) return 'sendblue_webhook_unconfirmed';
    return null;
  } catch { return 'sendblue_connection_unavailable'; }
}
