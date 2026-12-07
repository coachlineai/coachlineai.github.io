// Keep only the branch search and confirmed destination between turns.
// The client's starting point is used only to build the link they requested.
type Place={name:string,address:string,id?:string,mapsUrl?:string};
type Lookup={phase:'area'|'choose'|'origin',query:string,area?:string,venueKind?:'gym'|'other',options?:Place[],destination?:Place,revision?:string,language?:string};
type Result={preferences:Record<string,unknown>,message?:string,gymText?:string,gymLink?:string,replyLanguage?:string};
type Classify=(parts:any[],instruction:string,schema:any,timeout?:number)=>Promise<any>;

export function gymDirections(place:Place,origin=''){
  const url=new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api','1');
  url.searchParams.set('destination',place.name+', '+place.address);
  if(place.id)url.searchParams.set('destination_place_id',place.id);
  if(origin)url.searchParams.set('origin',origin);
  return url.href;
}

function mapsSource(value:unknown){
  try{
    const url=new URL(String(value));
    if(url.protocol==='https:' && (url.hostname==='maps.google.com' || url.hostname==='maps.app.goo.gl' || url.hostname==='www.google.com' && url.pathname.startsWith('/maps')))return url.href;
  }catch{/* Some responses include just a place ID. */}
  return '';
}
function placeListing(p:Place){
  if(!p.id)return '';
  const url=new URL('https://www.google.com/maps/search/');
  url.searchParams.set('api','1');url.searchParams.set('query',p.name);url.searchParams.set('query_place_id',p.id);
  return '\nGoogle Maps · '+(p.mapsUrl||url.href);
}

export function groundedPlaces(candidate:any):Place[]{
  const meta=candidate?.groundingMetadata, places:Place[]=[];
  for(const support of meta?.groundingSupports||[]){
    const indices=support.groundingChunkIndices||[];
    if(indices.length!==1)continue;
    const map=meta.groundingChunks?.[indices[0]]?.maps;
    if(!map?.title || !map.placeId)continue;
    const line=String(support.segment?.text||'').trim();
    // Only take an address explicitly tied to a single Maps result.
    if(line.includes('\n'))continue;
    const address=line.split('|').at(-1)!.replace(/\s*\[\d+\]/g,'').trim();
    if((!line.includes('|') && !/\d.*[,，]/.test(address)) || !address || address.length>230 || !/\d/.test(address) || places.some(p=>p.id===map.placeId))continue;
    const source=mapsSource(map.uri);
    places.push({name:String(map.title).slice(0,120),address,id:String(map.placeId).replace(/^places\//,''),...(source?{mapsUrl:source}:{})});
    if(places.length===5)break;
  }
  return places;
}
export async function findGymLocations(query:string):Promise<Place[]>{
  const headers={'Content-Type':'application/json'};
  const placesKey=Deno.env.get('GOOGLE_PLACES_API_KEY');
  if(placesKey){
    try{
      const response=await fetch('https://places.googleapis.com/v1/places:searchText',{method:'POST',signal:AbortSignal.timeout(6500),
        headers:{...headers,'X-Goog-Api-Key':placesKey,'X-Goog-FieldMask':'places.id,places.displayName,places.formattedAddress,places.googleMapsUri,places.businessStatus'},
        body:JSON.stringify({textQuery:query,pageSize:5})});
      if(response.ok){
        const rows=(await response.json()).places||[];
        const places=rows.filter((p:any)=>p.id && p.displayName?.text && p.formattedAddress && !String(p.businessStatus).startsWith('CLOSED'))
          .map((p:any)=>({name:p.displayName.text,address:p.formattedAddress,id:p.id,mapsUrl:mapsSource(p.googleMapsUri)}));
        if(places.length)return places;
      }
    }catch{/* The Maps-grounded Gemini request uses the existing project key. */}
  }
  try{
    const model=encodeURIComponent(Deno.env.get('GEMINI_MAPS_MODEL')||'gemini-3.1-flash-lite');
    const response=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+model+':generateContent',{method:'POST',
      headers:{...headers,'x-goog-api-key':Deno.env.get('GEMINI_API_KEY')!},signal:AbortSignal.timeout(12500),
      body:JSON.stringify({tools:[{googleMaps:{}}],contents:[{parts:[{text:'Use Google Maps to find up to five matching public places or business branches for this place search. Respect the requested city and branch. Each result must have its own Maps citation and one line formatted exactly as Name | Full street address, city. No other text. Search: '+JSON.stringify(query)}]}]})});
    if(response.ok){
      const matches=groundedPlaces((await response.json()).candidates?.[0]);
      if(matches.length)return matches;
    }
  }catch{/* A known business directory or a direct Maps search remains available. */}
  // From the operator's location directory, checked December 6, 2026.
  if(/\bfusion\s*gyms?\b/i.test(query) && /\b(philly|philadelphia)\b/i.test(query)){
    const places=[{name:'Fusion Gyms Grant Avenue',address:'2801 Grant Ave, Philadelphia, PA 19114'},
      {name:'Fusion Gyms South Philadelphia',address:'2425 S 24th St, Philadelphia, PA 19145'}];
    if(/grant/i.test(query))return [places[0]];
    if(/south phil/i.test(query))return [places[1]];
    return places;
  }
  return [];
}
export async function gymConversation(text:string,saved:any,step:string,classify:Classify,search=findGymLocations,recent:()=>Promise<unknown>=async()=>[]):Promise<Result|null>{
  const state:Lookup|undefined=saved?.gymLookup;
  // Routine workout logs ("at the gym", sets, etc.) should go straight to coaching.
  const locationCue=/\b(address|adresse|direcci[oó]n|directions?|maps?|location[s]?|where (?:is|are)|where.*gym|which (?:one|branch|gym)|find.*gym|list.*(?:gym|location|branch)|(?:gym|gyms).*?(?:near|in|where)|not sure (?:where|which)|(?:can.t|don.t) remember (?:which|the (?:address|location))|gimnasios? (?:en|cerca)|salles? (?:de sport )?[àa]|don.t (?:know|remember) where|can.t (?:find|remember) where)\b/i;
  const implicit=/\b(?:i (?:don.t know|can.t remember|have no idea)(?: where| which| the address)?|it.s (?:in|near)|no idea where|not sure where|je ne sais pas où|no sé dónde)\b/i.test(text);
  const nearby=/\b(?:near me|nearby|closest|nearest|which branch|can(?:not|.t) find (?:it|the place)|how (?:do i|can i|to) get (?:there|to))\b/i.test(text);
  if(!state && !implicit && !nearby && !locationCue.test(text) && !(step==='training_setup' && /gym|fitness|branch|philly|don.t (?:know|remember)|not sure/i.test(text)))return null;
  const context=!state && (implicit || /\b(?:it|there|that place|the address|that branch)\b/i.test(text))?await recent():[];
  const fields=['action','query','area','choice','origin','language','venueKind'];
  const number=state?.phase==='choose' && text.trim().match(/^(?:#|number |option )?([1-5])[.!]?$/i);
  const ordinal=state?.phase==='choose' && text.trim().match(/^(?:the )?(first|second|third|fourth|fifth)(?: one| location| branch)?[.!]?$/i);
  const choice=number?number[1]:ordinal?String(['first','second','third','fourth','fifth'].indexOf(ordinal[1].toLowerCase())+1):'';
  const device=state?.phase==='origin' && /^(?:my |use (?:my )?)?(?:current location|phone location|mi ubicación|ma position|gps)[.!]?$/i.test(text.trim());
  const decision=choice?{action:'pick',choice,language:state?.language}:device?{action:'device',language:state?.language}:await classify([{text:JSON.stringify({message:text.slice(0,900),context,phase:state?.phase,
    lastSearch:state?.query,area:state?.area,options:state?.options?.map((p,i)=>({number:i+1,...p})),destination:state?.destination,savedGym:saved?.gym})}],
    'Interpret a client’s request for a gym, public business or landmark. Set venueKind to gym for gyms or fitness studios and other for other venues. Use none for private residences or people, anatomical questions, device settings and other non-geographic meanings of where. Use data only. action search if they want a list, address, directions to a new destination or cannot remember which gym, including an implied need for help with a public destination. Use the conversation context to resolve references such as “it’s in Philly”. If their uncertainty concerns something other than a location choose none. Never include a client name, home address, goals or health data in the search query. Extract query (business or kind of venue) and area (city/neighborhood) from the client or lastSearch. Never guess an area or address or use phone GPS as search data. If they only give a city in response to an area question, reuse the previous business name. search also for a narrower or different search. During choose, action pick ONLY when they unambiguously select a numbered result by number, name, or distinguishing address; choice is its one-based number. If unsure use clarify. During origin, action device for current location, GPS or Google Maps locating them, landmark for an explicitly volunteered named starting point, cancel if they decline directions. Use none for unrelated coaching, training at home or merely reporting a workout. Keep distinct choosing a destination and providing a starting point. Return no invented business details. language is en, es or fr. All fields strings; unknown fields empty.',
    {type:'OBJECT',properties:Object.fromEntries(fields.map(k=>[k,{type:'STRING'}])),required:fields},6000);
  const action=decision.action;
  const lang=decision.language==='es'?'es':decision.language==='fr'?'fr':'en';
  const copy=(en:string,es:string,fr:string)=>({en,es,fr})[lang];
  const originQuestion=copy('Where are you starting from? Say “current location” to let Google Maps use your phone, or name a landmark.',
    '¿Desde dónde sales? Di «mi ubicación» para usar la de tu teléfono o dime un punto de referencia.',
    'D’où pars-tu ? Dis « ma position » pour utiliser celle de ton téléphone, ou donne-moi un point de repère.');
  const pickQuestion=copy('Which one looks familiar? Reply with the number or branch name.','¿Cuál reconoces? Responde con el número o el nombre.','Laquelle reconnais-tu ? Réponds avec le numéro ou le nom.');
  if(action==='none')return null;
  if(action==='cancel' && state)return {replyLanguage:lang,preferences:{gymLookup:null},message:copy('All good. We can come back to directions anytime.','Vale, podemos volver a la ruta después.','Ça marche, on pourra reprendre l’itinéraire plus tard.')};
  if(state?.phase==='choose' && action==='pick'){
    const destination=/^[1-5]$/.test(String(decision.choice))?state.options?.[Number(decision.choice)-1]:undefined;
    if(destination)return {replyLanguage:lang,preferences:{...(state.venueKind!=='other'?{place:'gym',gym:destination.name+', '+destination.address}:{}),gymLookup:{phase:'origin',language:lang,query:state.query,area:state.area,venueKind:state.venueKind,destination}},
      message:destination.name+'. '+originQuestion};
  }
  if(state?.phase==='origin' && state.destination && (action==='device'||action==='landmark')){
    const origin=action==='landmark'?String(decision.origin||'').trim().slice(0,180):'';
    if(action==='landmark' && !origin)return {replyLanguage:lang,preferences:{},message:originQuestion};
    return {replyLanguage:lang,preferences:{gymLookup:null},gymLink:gymDirections(state.destination,origin)};
  }
  if(action==='search'){
    const query=String(decision.query||state?.query||'').trim().slice(0,120);
    const area=String(decision.area||state?.area||'').trim().slice(0,120);
    const venueKind=decision.venueKind==='gym'?'gym':decision.venueKind==='other'?'other':state?.venueKind||'other';
    const details={query,area,venueKind,language:lang};
    if(!query || !area){
      const message=query?copy('What city or neighborhood should I search?','¿En qué ciudad o barrio busco?','Dans quelle ville ou quel quartier dois-je chercher ?'):
        area?copy('What place should I look for there?','¿Qué lugar busco allí?','Quel lieu dois-je chercher là-bas ?'):
        copy('Which place do you have in mind, and in what city or neighborhood?','¿Qué lugar buscas y en qué ciudad o barrio?','Quel lieu cherches-tu, et dans quelle ville ou quel quartier ?');
      return {replyLanguage:lang,preferences:{gymLookup:{phase:'area',...details}},message};
    }
    const terms=query+', '+area;
    const options=await search(terms);
    if(!options.length){
      const link=new URL('https://www.google.com/maps/search/');link.searchParams.set('api','1');link.searchParams.set('query',terms);
      return {replyLanguage:lang,preferences:{gymLookup:{phase:'area',...details}},message:copy('I couldn’t verify an address. Try this Maps search or give me a nearby neighborhood to narrow it down.','No pude verificar la dirección. Prueba esta búsqueda o dime un barrio cercano.','Je n’ai pas pu vérifier l’adresse. Essaie cette recherche ou donne-moi un quartier voisin.'),gymLink:link.href};
    }
    return {replyLanguage:lang,preferences:{gymLookup:{phase:'choose',...details,options}},gymText:options.map((p,i)=>(i+1)+'. '+p.name+'\n'+p.address+placeListing(p)).join('\n\n')+'\n\n'+pickQuestion};
  }
  return state?{replyLanguage:lang,preferences:{},message:state.phase==='origin'?originQuestion:state.phase==='choose'?pickQuestion:copy('Which area should I search?','¿En qué zona busco?','Dans quel quartier dois-je chercher ?')}:null;
}
