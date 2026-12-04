import {SUPABASE_URL,PUBLISHABLE_KEY} from '../supabase-client.js';
const ticket=new URLSearchParams(location.hash.slice(1)).get('offer');
const buy=document.querySelector('#buy'),status=document.querySelector('#status');
async function check(action) {
  const r=await fetch(SUPABASE_URL+'/functions/v1/call-checkout',{method:'POST',headers:{'Content-Type':'application/json',apikey:PUBLISHABLE_KEY},body:JSON.stringify({ticket,action})});
  const data=await r.json();
  if (!r.ok) throw Error(data.error || 'Could not verify your call.');
  return data;
}
async function refresh(){
  buy.disabled=true;
  if(!ticket){status.textContent='Open the personal payment link your coach texts you during your call.';return;}
  try{
    const data=await check('status');
    if(data.state==='extended'){status.textContent='Payment confirmed. Three minutes were added.';return;}
    if(data.state==='banked'){status.textContent='Payment confirmed after the call ended. Your three minutes are saved.';return;}
    buy.disabled=!data.open;
    status.textContent=data.open?'Checkout opens securely in Stripe.':'This call has ended.';
  }catch(e){status.textContent=e.message;}
}
buy.onclick=async()=>{
  buy.disabled=true;
  try{
    const {url}=await check('checkout');
    if(new URL(url).origin!=='https://checkout.stripe.com')throw Error('Checkout unavailable.');
    location.assign(url);
  }catch(e){status.textContent=e.message;buy.disabled=false;}
};
window.addEventListener('pageshow',()=>void refresh());
