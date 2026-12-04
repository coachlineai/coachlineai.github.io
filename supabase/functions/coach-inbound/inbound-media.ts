export function sendblueMediaUrl(raw:string){
  const url=new URL(raw);
  if(url.username || url.password || url.protocol!=='https:' ||
    !(url.origin==='https://storage.googleapis.com' && url.pathname.startsWith('/inbound-file-store/') ||
      url.origin==='https://inbound-file-store.storage.googleapis.com'))throw Error('media source');
  return url;
}

export async function mediaBytes(res:Response){
  const limit = 8 * 1024 * 1024;
  if (!res.ok || !res.body || Number(res.headers.get('content-length')) > limit) {
    await res.body?.cancel();
    throw Error('media unavailable');
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    length += value.length;
    if (length > limit) { await reader.cancel(); throw Error('photo too large'); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}
