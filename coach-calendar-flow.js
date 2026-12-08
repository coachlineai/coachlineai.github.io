const zoneAliases={ET:'America/New_York',EST:'America/New_York',EDT:'America/New_York',CT:'America/Chicago',CST:'America/Chicago',CDT:'America/Chicago',MT:'America/Denver',MST:'America/Denver',MDT:'America/Denver',PT:'America/Los_Angeles',PST:'America/Los_Angeles',PDT:'America/Los_Angeles',UTC:'UTC'};
const weekdays=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
const fmt=zone=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const fields=(when,zone)=>Object.fromEntries(fmt(zone).formatToParts(when).map(p=>[p.type,p.value]));
const numbers=p=>[p.year,p.month,p.day,p.hour,p.minute,p.second].map(Number);
function utcStamp([y,m,d,h=0,min=0,s=0]){return Date.UTC(y,m-1,d,h,min,s);}
export function localToUtc(day,clock,zone){
 const [y,m,d]=day.split('-').map(Number),[h,min]=clock.split(':').map(Number);
 const expected=[y,m,d,h,min,0];
 if(y<2020||m<1||m>12||d<1||d>31||h>23||h<0||min>59||min<0)return null;
 const wall=utcStamp(expected);
 if(new Date(wall).toISOString().slice(0,10)!==day)return null;
 const offsets=new Set([-36,-12,0,12,36].map(n=>{
   const t=wall+n*3600000;
   return utcStamp(numbers(fields(t,zone)))-t;
 }));
 const matching=[...offsets].map(x=>wall-x).filter(t=>numbers(fields(t,zone)).every((n,i)=>n===expected[i]));
 if(matching.length!==1)return null;
 return new Date(matching[0]).toISOString();
}
function dateFrom(text,zone,now){
 const exact=text.match(/\b(20\d\d-\d\d-\d\d)\b/)?.[1];
 if(exact)return exact;
 const today=fields(now,zone), base=utcStamp(numbers(today).slice(0,3));
 const day=text.toLowerCase().match(/\b(today|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/)?.[1];
 if(!day)return null;
 const offset=day==='today'?0:day==='tomorrow'?1:(weekdays.indexOf(day)-new Date(base).getUTCDay()+7)%7||7;
 return new Date(base+offset*86400000).toISOString().slice(0,10);
}
function timeFrom(text,standalone){
 const original=text.replace(/\b20\d\d-\d\d-\d\d\b/g,'');
 if(/\bnoon\b/i.test(original))return '12:00';
 if(/\bmidnight\b/i.test(original))return '00:00';
 const match=original.match(/\b(?:at\s+)?(\d{1,2})(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)(?!\p{L})/iu)
   || (standalone?original.trim().match(/^(\d{1,2}):([0-5]\d)$/):original.match(/\bat\s+(\d{1,2}):([0-5]\d)\b/i));
 if(!match)return null;
 let h=Number(match[1]),m=Number(match[2]||0);
 if(match[3]){
  if(h<1||h>12)return null;
  h=(h%12)+(match[3].toLowerCase()[0]==='p'?12:0);
 }else if(h<0||h>23||(!standalone&&h>=1&&h<=12))return null;
 return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0');
}
const isName=name=>typeof name==='string'&&/^[\p{L}\p{N}][\p{L}\p{N} .’'\-]{0,59}$/u.test(name)&&!/^(all|all clients|everyone|clients|group)$/i.test(name);
export function wantsCalendar(text){
 const command=text.trim().replace(/^(?:hey(?: coach)?|hi|hello|whassup)[,!]?\s+/i,'');
 if(/\b(?:don['’]?t|do not|without)\s+(?:actually\s+)?(?:book|schedule|create|set up|make)\b/i.test(command))return false;
 return /^(?:(?:please\s+)|(?:(?:can|could|would|will) you\s+(?:please\s+)?)|(?:i (?:want|need|would like) (?:you )?to\s+)|(?:let['’]s\s+))?(?:schedule|book|set up|create|make)\b[^.!?]{0,45}\b(?:call|meeting|appointment|google meet)\b/i.test(command);
}
export function calendarDraftFrom(text,prior={},now=Date.now(),fallbackZone='America/New_York'){
 const proposed={...prior};const region=text.match(/\b(Eastern|Central|Mountain|Pacific)(?: time)?\b/i)?.[1]?.toLowerCase();
 const zone=text.match(/\b[A-Za-z_]+\/[A-Za-z_]+(?:\/[A-Za-z_]+)?\b/)?.[0]||zoneAliases[text.match(/\b(ET|EST|EDT|CT|CST|CDT|MT|MST|MDT|PT|PST|PDT|UTC)\b/i)?.[0]?.toUpperCase()]||({eastern:zoneAliases.ET,central:zoneAliases.CT,mountain:zoneAliases.MT,pacific:zoneAliases.PT})[region];
 if(zone){try{fmt(zone);proposed.zone=zone;}catch{return {values:proposed,question:'What time zone? Try Eastern (ET), Pacific (PT), or a city time zone.'};}}
 proposed.zone||=fallbackZone;
 const guess=text.match(/\bwith\s+([\p{L}\p{N} .’'-]{1,60}?)(?=\s+(?:on|for|at|today|tomorrow|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|20\d\d-)|[?!,]|$)/iu)?.[1]?.trim();
 if(isName(guess))proposed.recipient=guess;
 if(!proposed.recipient && !wantsCalendar(text)){
   const leading=text.trim().match(/^([\p{L}][\p{L} .’'-]{0,59}?)(?=\s+(?:on|for|at|today|tomorrow|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|20\d\d-))/iu)?.[1]?.trim();
   if(isName(leading)&&! /^(?:today|tomorrow|noon|midnight|this)\b/i.test(leading)&&!weekdays.includes(leading.toLowerCase()))proposed.recipient=leading;
 }
 if(prior.expect==='recipient'&&!proposed.recipient&&isName(text.trim()))proposed.recipient=text.trim();
 if(/\b(?:with|for) (?:everyone|all|all clients)\b/i.test(text)||/^(everyone|all|all clients)$/i.test(text.trim())){
  delete proposed.recipient;return {values:{...proposed,expect:'recipient'},question:'The pilot is one-on-one. Who is the one test attendee?'};
 }
 const day=dateFrom(text,proposed.zone,now);
 if(day)proposed.day=day;
 const at=timeFrom(text,prior.expect==='time');
 if(at)proposed.time=at;
 const duration=text.match(/\b(\d{1,3})\s*(?:minutes|mins|min)\b/i)?.[1];
 if(duration)proposed.duration=Number(duration);
 proposed.duration??=30;
 const ask=(expect,question)=>({values:{...proposed,expect},question});
 if(!proposed.recipient)return ask('recipient','Who is the one test attendee? A first name is enough.');
 if(!proposed.day)return ask('date','What day? You can say Friday or enter a date like 2026-12-11.');
 if(!proposed.time)return ask('time','What time? Include a.m. or p.m., and a time zone if it differs from yours.');
 if(proposed.duration<10||proposed.duration>120)return ask('duration','How long? Pick 10 to 120 minutes.');
 const start=localToUtc(proposed.day,proposed.time,proposed.zone);
 if(!start){delete proposed.time;return ask('time','That local time is invalid or occurs twice. Pick a different time.');}
 if(Date.parse(start)<=now+60000){delete proposed.day;delete proposed.time;return ask('date','That time has already passed. What future date and time work?');}
 const end=new Date(Date.parse(start)+proposed.duration*60000).toISOString();
 return {values:proposed,draft:{start,end,zone:proposed.zone,recipient:proposed.recipient}};
}
export function summary(draft){
 const start=new Intl.DateTimeFormat('en-US',{timeZone:draft.zone,weekday:'long',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(new Date(draft.start));
 return draft.recipient+' · '+start+' · '+Math.round((Date.parse(draft.end)-Date.parse(draft.start))/60000)+' min · Google Meet';
}
