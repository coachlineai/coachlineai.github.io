import type Stripe from 'npm:stripe@16.12.0';
import {callTime} from './call-script.ts';

export function paidCallOffer(s:Stripe.Checkout.Session):string|null{
  const ticket=s.metadata?.coachline_call_offer;
  if(!ticket || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(ticket))return null;
  if(s.client_reference_id!==ticket || !s.livemode || s.mode!=='payment' || s.payment_status!=='paid' || s.currency!=='usd' || s.amount_total!==callTime.priceCents)return null;
  return ticket;
}
