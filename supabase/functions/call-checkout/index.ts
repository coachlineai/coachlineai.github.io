import {createClient} from 'npm:@supabase/supabase-js@2.49.8';
import Stripe from 'npm:stripe@16.12.0';
import {paidCallOffer} from '../_shared/call-payment.ts';
import {callTime} from '../_shared/call-script.ts';
const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const headers={'Access-Control-Allow-Origin':'https://coachlineai.github.io','Access-Control-Allow-Headers':'apikey,content-type','Cache-Control':'no-store'};
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers});
const page='https://coachlineai.github.io/call-time/';
Deno.serve(async req=>{
  if(req.method==='OPTIONS')return new Response(null,{headers});
  if(req.method!=='POST')return reply({},405);
  try{
    const {ticket,action}=await req.json();
    if(typeof ticket!=='string'||!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(ticket)||!['status','checkout'].includes(action))return reply({error:'Open your personal call link.'},400);
    const {data:o,error}=await db.from('member_call_orders').select('ticket,call_id,stripe_session,paid_at,applied_at,member_call_sessions!inner(creator_id,client_id,deadline,ended_at)').eq('ticket',ticket).maybeSingle();
    if(error)throw error;
    if(!o)return reply({error:'This call link is unavailable.'},404);
    if(o.paid_at)return reply({state:o.applied_at?'extended':'banked'});
    const key=Deno.env.get('STRIPE_SECRET_KEY')||'';
    if(!/^(sk|rk)_live_/.test(key))return reply({error:'Calling payments are unavailable.'},503);
    const stripe=new Stripe(key,{apiVersion:'2024-06-20',httpClient:Stripe.createFetchHttpClient()});
    const call=o.member_call_sessions as unknown as {creator_id:string;client_id:string;deadline:string;ended_at:string|null};
    const open=!call.ended_at && Date.parse(call.deadline)>Date.now();
    let session=o.stripe_session?await stripe.checkout.sessions.retrieve(o.stripe_session):null;
    if(session?.payment_status==='paid'){
      if(paidCallOffer(session)!==o.ticket)throw Error('Checkout mismatch');
      const result=await db.rpc('credit_member_call',{order_ticket:o.ticket,stripe_id:session.id});
      if(result.error)throw result.error;
      return reply({state:result.data});
    }
    if(action==='status')return reply({state:'pending',open});
    if(!open)return reply({error:'The call has ended.'},409);
    const {data:client}=await db.from('coach_client_intake').select('phone').eq('creator_id',call.creator_id).eq('client_key',call.client_id).not('completed_at','is',null).not('coaching_processing_consent_at','is',null).eq('coaching_paused',false).maybeSingle();
    const {data:paid}=client?await db.rpc('coach_has_paid_access',{owner_id:call.creator_id,sender:client.phone}):{data:false};
    const {data:creator}=await db.from('creator_live_calls').select('agent_id').eq('creator_id',call.creator_id).eq('enabled',true).maybeSingle();
    const {data:account}=await db.from('creator_stripe_accounts').select('account_id').eq('creator_id',call.creator_id).eq('live',true).maybeSingle();
    const {data:excluded,error:excludeError}=await db.from('creator_payout_exclusions').select('creator_id').eq('creator_id',call.creator_id).maybeSingle();
    if(!paid||!creator?.agent_id||!account?.account_id||excludeError||excluded)return reply({error:'Calling payments are unavailable for this account.'},409);
    if(!session){
      const back=page+'#offer='+o.ticket;
      session=await stripe.checkout.sessions.create({mode:'payment',payment_method_types:['card'],line_items:[{quantity:1,price_data:{currency:'usd',unit_amount:callTime.priceCents,product_data:{name:'Three extra AI coaching call minutes'}}}],metadata:{coachline_call_offer:o.ticket},client_reference_id:o.ticket,payment_intent_data:{transfer_data:{destination:account.account_id,amount:Math.round(callTime.priceCents*0.8)}},success_url:back,cancel_url:back},{idempotencyKey:'coachline-call-'+o.ticket});
      if(!session.livemode)throw Error('Unexpected mode');
      const saved=await db.from('member_call_orders').update({stripe_session:session.id}).eq('ticket',o.ticket).or('stripe_session.is.null,stripe_session.eq.'+session.id).select('ticket').single();
      if(saved.error)throw saved.error;
    }
    return session.status==='open' && session.url?reply({url:session.url}):reply({error:'This checkout is closed.'},409);
  }catch{return reply({error:'Unable to verify this payment. Try again.'},503);}
});
