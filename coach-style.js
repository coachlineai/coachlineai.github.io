export const personalities = ['Motivating', 'Serious', 'Funny', 'Playful roast', 'Hip'];
const styleFields = ['tone','emoji','adjust','styleNotes','greetingExample','text'];
export const toneList = value => personalities.filter(t => (Array.isArray(value) ? value : [value]).includes(t));

// Keep local draft edits while picking up style changes published from another device.
export function restorePublishedStyle(data, live, draft, baseline) {
  if (!live) return;
  for (const key of styleFields) {
    if (key === 'tone' && live.tone != null) {
      const previous = toneList(baseline.tone), published = toneList(live.tone);
      const local = draft?.tone == null ? previous : toneList(draft.tone);
      data.tone = personalities.filter(t => previous.includes(t) === local.includes(t) ? published.includes(t) : local.includes(t));
    } else if (typeof live[key] === 'string' && (draft?.[key] == null || draft[key] === baseline[key])) {
      data[key] = live[key];
    }
  }
}
