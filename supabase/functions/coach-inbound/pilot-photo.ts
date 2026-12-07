import {explicitSeparateWorkout} from './workout-burn-history.ts';
export function mayPairPhotoCaption(caption:string){
  const s=caption.trim();
  if(explicitSeparateWorkout(s))return true;
  // Deliberately exclude short answers, greetings, plan commands and unrelated text.
  if(!s || s.length>300 || /^(?:stop|help|coach\s+(?:on|off)|voice\s+(?:on|yes|off)|photos\s+off|ready|progress|check[ -]?in|front|back|side|workout done|my plan|dashboard|calendar|good\s+(?:morning|afternoon|night)|new workout|swap|change my)\b/i.test(s))return false;
  if(/\b(?:that (?:photo|pic|picture)|(?:photo|pic|picture) (?:above|i sent)|pictured|(?:my|for) (?:breakfast|lunch|dinner|snack)|(?:half(?: an?)?|one|two|three|\d+) (?:servings?|scoops?|cups?|ounces?|oz|grams?|g|pieces?|slices?)|what (?:machine|exercise) is this|(?:log|add) (?:this|it|meal|drink)|how many calories (?:is|in) (?:this|that))\b/i.test(s))return true;
  if(/^(?:this (?:was|is)|that was|it was)\s+(?:my\s+)?(?:breakfast|lunch|dinner|snack)[.! ]*$/i.test(s))return true;
  if(/^(?:(?:i )?(?:only )?(?:ate|had|drank|finished)|just)\s+(?:about\s+)?(?:half|a quarter|one third|most|all)\b/i.test(s))return true;
  if(/^(?:(?:i )?(?:also )?(?:added|used|included|had|ate)|no|without|extra|only|just)\s+(?:(?:\d+|a|an|some|more|less)\s+)?(?:eggs?|dressing|sauce|oil|butter|cheese|chicken|rice|milk|veggies|sugar|syrup|cream|bread|toppings?|protein|fries)\b/i.test(s))return true;
  // A short first-person equipment caption can arrive as a second bubble.
  // Only the open photo-caption window can consume it; questions and active-session updates stay separate.
  if(/^(?:btw[, ]+)?i was on (?:the |a )?(?:stair[ -]?master|stair climber|stepmill|treadmill|elliptical|stationary bike|rowing machine)(?:[,]? (?:btw|by the way))?[.! ]*$/i.test(s))return true;
  // Plain dish labels such as "chicken and rice", not unrelated open-ended questions.
  return s.length<=80 && /^(?:my\s+)?(?:grilled |baked |fried |roasted )?(?:chicken|salmon|tuna|steak|eggs?|rice|oats|pasta|salad|sandwich|burger|pizza|yogurt|fruit|veggies|vegetables|bread|oatmeal|coffee|shake|smoothie|protein shake|treadmill|stair(?:s| climber)|elliptical|leg press|lat pulldown)(?:$|[.! ]+$|\s+(?:and|with|over|on)\b[^?]{1,55}$)/i.test(s);
}
export function validMealEstimate(v:any){
  return v?.identified===true && typeof v.name==='string' && !!v.name.trim() && v.name.length<=120 &&
    ['kcal','protein','carbs','fat'].every(k=>Number.isInteger(v[k])&&v[k]>=0&&v[k]<=(k==='kcal'?20000:2000));
}
function foodWords(value:string){
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').match(/[a-z]{3,}/g) || [];
}
export function mealPlanOffer({caption,requestedSlot,estimate,savedPlan}:any){
  if(caption.trim() || requestedSlot || !validMealEstimate(estimate) || estimate.category!=='meal' || typeof savedPlan!=='string' || !savedPlan.trim())return '';
  if(/\b(?:alcohol\w*|beer|wine|whisk[e]?y|vodka|tequila|rum|bourbon|gin|cocktail|liquor|liqueur|hard cider|hard seltzer|chips|candy|donuts?|doughnuts?|fries|milkshakes?|cheeseburgers?|soda|pizza|cookies?|ice cream)\b/i.test(estimate.name))return '';
  // Err against proposing an addition when common words suggest it is already listed.
  const dish=foodWords(estimate.name).filter(word=>!['with','the','from','and','side'].includes(word));
  const matches=dish.filter(word=>foodWords(savedPlan).includes(word));
  return dish.length && matches.length<Math.ceil(dish.length/2) ? 'Would you like to add this to your meal plan?' : '';
}
export function machineBurnKey(session:unknown,hash:string,kind:unknown){
  const equipment=['treadmill','stairs','bike','elliptical','rower','ski','other'].includes(String(kind)) ? String(kind) : 'unknown';
  return 'machine-burn:'+String(session||hash)+':'+equipment;
}

export async function mealLogKey(photo:{inlineData:{data:string}},clientDay:string){
  const bin=Uint8Array.from(atob(photo.inlineData.data),letter=>letter.charCodeAt(0));
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bin)),b=>b.toString(16).padStart(2,'0')).join('');
  return 'meal-photo:'+clientDay+':'+hash;
}

const pilotEquipmentShorts:Record<string,string>={
  treadmill:'https://www.youtube.com/shorts/nhJDOxKLjHM',
  stairs:'https://www.youtube.com/shorts/kE0B1cYVBgw',
  seatedRow:'https://www.youtube.com/shorts/8QuMq1GMMng',
  pecDeck:'https://www.youtube.com/shorts/jS-G2u2w0RU'
};
export function pilotExerciseShort(exercise:string){
  const name=exercise.trim().toLowerCase().replace(/\s+/g,' ');
  if(/^(?:stairs|stair ?climber|stair ?master|step ?mill|stair ?stepper)$/.test(name))return pilotEquipmentShorts.stairs;
  if(/^(?:treadmill|running treadmill|treadmill running|treadmill walking)$/.test(name))return pilotEquipmentShorts.treadmill;
  if(/^(?:(?:seated )?cable row|seated row|low cable row)$/.test(name))return pilotEquipmentShorts.seatedRow;
  if(/^(?:(?:machine )?chest fl(?:y|ye)|pec deck(?: fly)?|butterfly machine)$/.test(name))return pilotEquipmentShorts.pecDeck;
  return '';
}

export function eligibleMathiasPhoto(profile:any,mathiasPilot:boolean,adult:boolean,chatOnly:boolean){
  return mathiasPilot && adult && !chatOnly && !!profile.coaching_processing_consent_at &&
    profile.photo_consent_version==='progress-photos-v2' && !!profile.photo_consent_at;
}
