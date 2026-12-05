const saladPhoto = 'https://coachlineai.github.io/assets/demo-salad.webp';
const mealOffers: Record<string,string> = {
  salad: 'Want to see what the grilled chicken salad can look like?',
  'cocoa overnight oats': 'Want to see the cocoa overnight oats in a quick video?',
  'hot honey chicken and rice': 'Want to see the hot honey chicken and rice in a quick video?'
};

export const exerciseDemos: Record<string,string> = {
  'barbell back squat': 'https://www.youtube.com/shorts/7eWS45uEx7Q',
  'hack squat': 'https://www.youtube.com/shorts/EwBUTjUECIc',
  'leg press': 'https://www.youtube.com/watch?v=p5dCqF7wWUw',
  'lat pulldown': 'https://www.youtube.com/shorts/AhehhJUX5ls',
  'machine chest press': 'https://www.youtube.com/watch?v=lRo9zZ7EwpM',
  'goblet squat': 'https://www.youtube.com/shorts/B2TnP8s5Dkc',
  'bodyweight squat': 'https://www.youtube.com/shorts/tIJu7sH6iIc'
};

// A caption can identify a requested tutorial even if neither model can inspect the photo.
export function offlinePhotoReply(caption:string){
  const normalized=caption.toLowerCase().replace(/\s+/g,' ').trim();
  const squat=/\bbarbell (?:back )?squats?\b/.test(normalized);
  const exercise=squat?'barbell back squat':Object.keys(exerciseDemos).find(name=>normalized.includes(name));
  if(exercise && !/\b(pain|hurt|injur\w*|safe|symptoms?)\b/.test(normalized))return {
    answer:'I couldn’t inspect this photo. Since you asked about '+exercise+', here’s the demo. If you’re unsure how this rack or machine is set up, ask gym staff to show you before loading it.',
    demo:exerciseDemos[exercise]
  };
  return {answer:'I couldn’t inspect the photo just now. For a calorie estimate, text the food or drink and serving size. For equipment help, text the machine label or exercise name.',demo:''};
}

const tutorials: Record<string,string> = {
  ...exerciseDemos,
  'cocoa overnight oats': 'https://www.youtube.com/shorts/dDqtAlywpKU',
  'hot honey chicken and rice': 'https://www.youtube.com/shorts/rRFNp8HKp80'
};

export function visualInstructions() {
  return [
    'After suggesting a single matching meal, finish with a separate control line VISUAL: offer followed by its catalog name: salad (grilled chicken on leafy greens), cocoa overnight oats, or hot honey chicken and rice. The app asks whether they want to see it. Do not add another question or send media in this turn. Do not repeat a declined offer or suggest a dish just because media exists.',
    'When the client requests that salad photo or accepts the last photo offer, write a brief caption identifying it as an example and end with VISUAL: show salad. The example shows lettuce, cucumber, tomatoes, avocado, chicken and dressing. Skip it if it conflicts with the client’s exclusions. For other dishes describe the plating honestly if no matching photo is available.',
    'For a request about how to make a dish or perform an exercise, resolve “it” from the last exchange. If several items are possible, ask which one. If an ingredient or equipment is missing, answer for the substitution. Give short steps and append a separate final line VISUAL: demo followed by the exact matching item from this list: '+Object.keys(tutorials).join(', ')+'.',
    'The cocoa oats clip uses Greek yogurt, chia, cacao and berries. Only use a food clip when its recipe fits the request and the client’s dietary restrictions. For a food clip where ingredients or exclusions are uncertain, use personalized written steps. Never write a media URL or promise a missing image or clip. Keep ordinary conversation free of control lines.'
  ].join(' ');
}

export function offeredMealVisual(answer?: string) {
  return Object.keys(mealOffers).find(key => answer?.split(/\n\n/).some(para=>para.trimEnd().endsWith(mealOffers[key])));
}

export function mealVisualReply(raw: string, question: string, previous?: string) {
  const lines = raw.trim().split(/\r?\n/);
  const marker = lines.at(-1)?.trim().match(/^VISUAL:\s*(.*)$/i);
  if (marker) lines.pop();
  // The app owns all shared visual URLs, including if the model invents one.
  let text = lines.filter(line=>!/^\s*VISUAL:/i.test(line)).join('\n')
    .replace(/\[([^\]]+)\]\(https?:\/\/[^\s)]+\)/gi,'$1')
    .replace(/https?:\/\/[^\s<>]+/gi,'').trim();
  const accepted = /^(yes|yep|yeah|sure|ok(?:ay)?|please|sounds good|looks good|let.s do it)(?:[, ]+please)?[.! ]*$/i.test(question.trim());
  const pending = accepted && offeredMealVisual(previous);
  let action = marker?.[1].trim().toLowerCase();
  if (pending) {
    action = pending === 'salad' ? 'show salad' : 'demo '+pending;
    text = pending === 'salad' ? 'Here’s an example of the grilled chicken salad.' : '';
  }
  const requested = Boolean(pending) || /\b(show|see|picture|pic|photo|visual|look like|example|video|clip|short|shorts|demo|demonstrate|how|steps|technique|form|tutorial|walk me through|teach me)\b/i.test(question);
  if (/^(no|nope|nah|no thanks)\b/i.test(question.trim()) && !/\bbut\b/i.test(question)) action = undefined;
  let photo = '';
  if (action?.startsWith('offer ')) {
    const meal = action.slice(6);
    if (Object.hasOwn(mealOffers,meal)) text = [text,mealOffers[meal]].filter(Boolean).join('\n\n');
  }
  if (requested && action === 'show salad') {
    photo = saladPhoto;
    text ||= 'Here’s one way to plate the grilled chicken salad.';
  }
  if (requested && action?.startsWith('demo ')) {
    const name = action.slice(5).trim();
    if (Object.hasOwn(tutorials,name)) {
      const url = tutorials[name];
      const label = url.includes('/shorts/') ? 'YouTube Short' : 'Video demo';
      text = [text,label+' · '+name+'\n'+url].filter(Boolean).join('\n\n');
    }
  }
  return {text,photo};
}
