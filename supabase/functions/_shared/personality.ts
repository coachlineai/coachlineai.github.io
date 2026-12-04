function usesHipTone(style: unknown) {
  const tone = (style as {tone?: unknown} | null)?.tone;
  return Array.isArray(tone) ? tone.includes('Hip') : tone === 'Hip';
}

export function hipGreeting(style: unknown, clientSex?: unknown) {
  if (!usesHipTone(style)) return '';
  return String(clientSex).trim().toLowerCase() === 'male' ? 'Whassup bro!' : 'Hey, whassup!';
}

export function hipInstructions(style: unknown, clientSex?: unknown) {
  const greeting = hipGreeting(style, clientSex);
  if (!greeting) return '';
  const address = greeting === 'Whassup bro!'
    ? 'When it fits, you can say “Whassup bro!” or acknowledge a win with “That’s cool, man!”'
    : 'Use a neutral greeting such as “Hey, whassup!” and neutral encouragement such as “That’s cool!”';
  return 'Hip tone: talk like a relaxed, upbeat gym partner. ' + address +
    ' Respect how the client asks to be addressed. Never guess from their name, voice, or photo. ' +
    'Greet them at the start of a conversation. Use slang occasionally and give a useful response to what they just said. Stay calm for setbacks, pain, or personal concerns.';
}
