export type GreetingPeriod = 'morning' | 'afternoon' | 'evening' | 'night';

const greetings: [GreetingPeriod, RegExp][] = [
  ['morning', /^(?:good\s+morning\b(?!\s+exercises?\b)|morning(?=$|[!.,?]|\s+(?:coach|bro|man|champ)\b)|buenos d[ií]as\b|bonjour\b)/i],
  ['afternoon', /^(?:good\s+afternoon\b|afternoon(?=$|[!.,?]|\s+coach\b)|buenas tardes\b)/i],
  ['evening', /^(?:good\s+evening\b|bonsoir\b)/i],
  ['night', /^(?:good\s*night\b|nighty[ -]night\b|night(?=$|[!.,?]|\s+coach\b)|bonne nuit\b|buenas noches\b)/i],
];

export function clientGreeting(text: string): GreetingPeriod | null {
  const opening = text.trim().replace(/^(?:(?:hey|hi|hello|yo|whassup|thanks|thank you)\b[\s,!.-]*(?:(?:coach|bro|man)\b[\s,!.-]*)?|coach\b[\s,!.-]+|[¡¿])/i, '');
  return greetings.find(([, pattern]) => pattern.test(opening))?.[0] ?? null;
}

export function restSession(session: string | undefined) {
  return /^(?:rest\b|recovery(?: day)?\b|active recovery\b|day off\b|off day\b|no workout\b)/i.test(session?.trim() || '');
}

export function greetingCoaching(period: GreetingPeriod | null, scheduled?: string, logged?: boolean, goal?: string) {
  if (!period) return '';
  const intro = ' The client opened with a greeting. Skip the greeting in your reply and answer any question first.';
  if (period === 'night') return intro + ' They are signing off. Close warmly in their language. Leave off all reminders and questions unless you need to clarify something they just asked.';
  const day = logged ? 'They have already logged their workout. Acknowledge the work or ask about recovery if useful.'
    : restSession(scheduled) ? 'Their saved schedule says rest or recovery. Ask about energy or recovery if useful. Do not assign a workout, ask for exercise proof or suggest making up calories.'
    : scheduled ? 'Use today’s saved training session. Ask about readiness or how the session went, without assuming it was missed.'
    : 'There is no confirmed session for today. If relevant, ask how they feel or what they have planned.';
  const focus = goal === 'Gain weight' ? 'Use their saved meals and strength progression when relevant.'
    : goal === 'Lose weight' ? 'Use their saved meals, sustainable activity and hunger or energy when relevant.'
    : 'Use their stated goal when relevant.';
  return intro + ' ' + day + ' ' + focus + ' If the client just greeted you, offer at most one relevant check-in. If everything due is complete, a brief acknowledgment is enough.';
}

export function withoutRepeatedGreeting(answer: string, period: GreetingPeriod | null, language: string) {
  if (!period || clientGreeting(answer) !== period) return answer;
  const match = /^(?:(?:good\s*)?(?:morning|afternoon|evening|night)|bonjour|bonsoir|bonne nuit|buenos d[ií]as|buenas tardes|buenas noches)(?:,?\s+(?:coach|champ|bro|amigo))?\s*(?:[!.,:—–-]+\s*|$)/i.exec(answer.trim());
  if (!match) return answer;
  const rest = answer.trim().slice(match[0].length).trim();
  if (rest && !rest.startsWith('[[')) return rest;
  const phrases:Record<string,string> = period === 'night'
    ? {es:'Que descanses.',fr:'Repose-toi bien.',en:'Sleep well.'}
    : {es:'Me alegra saber de ti.',fr:'Ça fait plaisir de te lire.',en:'Glad to hear from you.'};
  const fallback=phrases[language] || phrases.en;
  return [fallback,rest].filter(Boolean).join(' ');
}

export const morningPlanQuestion='Do today’s workout and meal plan work for you? What would you like to change?';
