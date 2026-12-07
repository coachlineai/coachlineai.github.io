export const voiceKey = () => Deno.env.get('ELEVENLABS_API_KEY');

export async function elevenLabs(path: string, options: RequestInit = {}) {
  const key = voiceKey();
  if (!key) throw Error('Coachline needs an ElevenLabs API key in its server settings.');
  const headers = new Headers(options.headers);
  headers.set('xi-api-key', key);
  return fetch('https://api.elevenlabs.io/v1/' + path, {
    ...options, headers, redirect: 'error', signal: AbortSignal.timeout(25000)
  });
}

export async function voiceError(response: Response) {
  const body = await response.json().catch(() => ({}));
  const reason = String(body.detail?.status || body.detail?.code || body.error?.code || '');
  if (/verif/.test(reason)) return Error('ElevenLabs requires voice verification. Complete it in ElevenLabs and preview again.');
  if (/quota|credit|subscription/.test(reason) || response.status === 402) return Error('Check the ElevenLabs subscription, available voice slots, and credits.');
  if (response.status === 401 || response.status === 403) return Error('Check the ElevenLabs API key, voice permissions, and cloning access.');
  if (response.status === 429) return Error('ElevenLabs is busy. Try again shortly.');
  return Error('ElevenLabs could not complete the request. Check the recording and try again.');
}

export async function speak(voice: string, text: string, format: 'mp3_44100_128' | 'opus_48000_32' | 'opus_48000_64', language?:string, coachingNote=false) {
  // Give the existing creator voice room for inflection on coaching notes.
  const settings = coachingNote ? {voice_settings:{stability:0.42,similarity_boost:0.75}} : {};
  const response = await elevenLabs('text-to-speech/' + encodeURIComponent(voice) + '?output_format=' + format, {
    method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify({text, ...settings, ...(language==='es'||language==='fr'?{model_id:'eleven_flash_v2_5',language_code:language}:{model_id:'eleven_multilingual_v2'})})
  });
  if (!response.ok) throw await voiceError(response);
  const audio = new Uint8Array(await response.arrayBuffer());
  if (!audio.length || audio.length > 4 * 1024 * 1024) throw Error('ElevenLabs returned invalid audio.');
  return audio;
}
