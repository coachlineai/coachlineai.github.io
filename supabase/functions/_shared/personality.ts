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
    'Greet them at the start of a conversation. An occasional short casual opener is also welcome on a repeated reminder. When the client says they reached a real personal goal, congratulate them warmly in fresh words and name the achievement they reported. Celebrate the effort. Match strong language only when the creator’s notes invite it and the client is comfortable. Skip the celebration for planned, hypothetical, missed or unsafe goals. Use slang occasionally and give a useful response to what they just said. Stay calm for setbacks, pain, or personal concerns.';
}

// Keep the factual request intact so photo logging still knows which meal or view was requested.
export function repeatedRequest(reminder:string,previous:{answer?:string,received_at?:string}[],day?:string,zone?:string){
  if(!reminder)return false;
  const baseline=/starting photos?/.test(reminder);
  const meal=reminder.match(/did you have (breakfast|lunch|snack|dinner)/i)?.[1];
  const workout=/workout|session is logged/i.test(reminder);
  return previous.some(turn=>{
    if(!baseline && day && zone && turn.received_at){
      const date=new Date(turn.received_at);
      if(!Number.isFinite(date.valueOf()) || new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(date)!==day)return false;
    }
    const answer=turn.answer||'';
    if(baseline)return /(?:send|still need|still missing|still waiting for)[^.!?\n]{0,90}(?:starting|before|front|side|back) (?:photos?|views?)|caption each one with its view/i.test(answer);
    if(meal)return new RegExp('(?:photo of your |did you have |log meal )'+meal+'\\b','i').test(answer);
    return workout && /(?:send|share) [^.!?\n]{0,65}(?:workout (?:photo|snap)|sets and reps|reps per set)/i.test(answer);
  });
}

export function reminderPreferences(sex:unknown,turns:{question?:string}[]){
  const messages=turns.map(turn=>turn.question||'');
  const neutral=messages.some(text=>/\b(?:don['’]?t|do not|stop|avoid|no)\b[^.!?\n]{0,35}\b(?:bro+|dude|man|my guy|slang)\b|call me by my name/i.test(text));
  const clean=messages.some(text=>/\b(?:keep it clean|clean language|family[- ]friendly)\b|\b(?:don['’]?t|do not|stop|avoid|no|without)\b[^.!?\n]{0,25}\b(?:profanity|swear\w*|cuss\w*|curs(?:e|ing)|bad words)\b/i.test(text));
  return {address:neutral?undefined:sex,clean};
}

export function repeatOpenerInstruction(style:unknown,sex:unknown){
  const greeting=hipGreeting(style,sex);
  if(!greeting)return '';
  const example=greeting==='Whassup bro!'?'And whassup broooo!':'And whassup!';
  return 'For this repeat check-in, invent a short, warm opener in the creator’s style, for example “'+example+'” or “Quick check-in!” Vary it from recent replies. Maximum eight words. The opener only gets their attention. No facts, links, profanity, shame or extra requests. Use neutral address if unsure or the client prefers it.';
}

export function addReminderOpener(reminder:string,generated:unknown,sex:unknown,prior:string[]=[]){
  const fallback=['Quick check-in!','Hey, whassup!','Checking in with you!'].find(line=>!prior.some(p=>p.includes(line)))||'Quick check-in!';
  let lead=typeof generated==='string'?generated.trim():'';
  const gendered=/\b(?:bro+|man|dude|king|my guy)\b/i.test(lead);
  if(!lead || lead.length>65 || lead.split(/\s+/).length>8 || !/^[\p{L} ,’'!.?-]+$/u.test(lead) ||
    (gendered && String(sex).toLowerCase()!=='male') || /\b(?:fuck\w*|shit\w*|damn|lazy|failed|owe|send|upload|still missing|forgot|already|again)\b/i.test(lead) ||
    prior.some(p=>p.toLowerCase().includes(lead.toLowerCase())))lead=fallback;
  if(!/[.!?]$/.test(lead))lead+='!';
  const request=reminder.replace(/^By the way, /,'').replace(/^send your (.+?) starting (photos?) so we can compare your progress /,'I’m still missing your $1 before $2. That gives us a starting point to compare your progress ');
  return lead+' '+request[0].toUpperCase()+request.slice(1);
}

export function reportedGoal(text:string){
  return /^(?:(?:hey|yo|coach)[,! ]+)?i(?:[’']ve)? (?:finally |just )?(?:hit|reached|met|achieved|accomplished|beat) my (?:[a-z-]+ ){0,2}(?:goal|personal best|personal record)\b/i.test(text) && !text.includes('?');
}
