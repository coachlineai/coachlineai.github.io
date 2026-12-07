// Starter enrollment stays disabled until billing verification.
const endpoint='https://kvpngwwaemdjwchslcov.supabase.co/functions/v1/starter-checkout';
const headers={'Content-Type':'application/json',apikey:'sb_publishable_Ls2Da1rHiPIT8VR-9RbSGw_FkS_ofgL'};
const prefix='coachline-starter-receipt:';
const maxAge=30*86400000;
export const validStarterTicket=ticket=>typeof ticket==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(ticket);
export const validStarterSession=id=>typeof id==='string'&&/^cs_live_[0-9A-Za-z_]{8,230}$/.test(id);
export const validStarterOffer=offer=>offer?.trialDays===3&&offer.firstCents===199&&offer.renewalCents===799;
export async function starterRequest(action,payload,fetcher=fetch){
  const controller=typeof AbortController==='function'?new AbortController():null;
  const timer=controller?setTimeout(()=>controller.abort(),action==='quote'?2500:12000):null;
  try{
    const response=await fetcher(endpoint,{method:'POST',headers,cache:'no-store',body:JSON.stringify({action,...payload}),signal:controller?.signal});
    const result=await response.json();
    if(!response.ok){
      const message=typeof result?.error==='string'?result.error:'Starter checkout is unavailable right now.';
      throw Object.assign(new Error(message),{changed:result?.changed===true});
    }
    return result;
  }finally{if(timer!==null)clearTimeout(timer);}
}
export function supportsStarterReceipts(storage){
  try{
    const key=prefix+'probe', old=storage.getItem(key);
    storage.setItem(key,'1');
    const ok=storage.getItem(key)==='1';
    if(old===null)storage.removeItem(key);else storage.setItem(key,old);
    return ok;
  }catch{return false;}
}
export function starterReceiptProof(storage,id){
  if(!validStarterSession(id))return null;
  try{
    const record=JSON.parse(storage.getItem(prefix+id)||'null');
    const now=Date.now();
    if(validStarterTicket(record?.ticket)&&record.savedAt<=now&&record.savedAt>now-maxAge)return record.ticket;
    if(record)storage.removeItem(prefix+id);
  }catch{/* No verified receipt context in this browser tab. */}
  return null;
}
export function rememberStarterReceipt(storage,id,ticket){
  if(!validStarterSession(id)||!validStarterTicket(ticket))return false;
  try{
    storage.setItem(prefix+id,JSON.stringify({ticket,savedAt:Date.now()}));
    return starterReceiptProof(storage,id)===ticket;
  }catch{return false;}
}
