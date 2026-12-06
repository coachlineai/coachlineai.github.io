import Stripe from 'npm:stripe@16.12.0';
import {createClient} from 'npm:@supabase/supabase-js@2.49.8';

const headers = {
  'Access-Control-Allow-Origin': 'https://coachlineai.github.io',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Cache-Control': 'no-store',
};
const json = (body: unknown, status = 200) => Response.json(body, {headers, status});

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, {headers});
  if (req.method !== 'POST') return json({error:'POST required'}, 405);
  const token = req.headers.get('Authorization')?.replace(/^Bearer /i, '') || '';
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!);
  const {data, error} = await db.auth.getUser(token);
  if (error || !data.user) return json({error:'Sign in required'}, 401);
  if (data.user.app_metadata.coachline_role !== 'admin') return json({error:'Admin access required'}, 403);
  const key = Deno.env.get('STRIPE_SECRET_KEY') || '';
  if (!/^(sk|rk)_live_/.test(key)) return json({error:'Live Stripe billing unavailable'}, 503);
  const stripe = new Stripe(key, {apiVersion:'2024-06-20', httpClient:Stripe.createFetchHttpClient()});
  const charges = new Map<string, Stripe.Charge>();
  function collect(charge: Stripe.Charge | string | null | undefined) {
    if (charge && typeof charge !== 'string' && charge.livemode && charge.currency === 'usd' && charge.paid)
      charges.set(charge.id, charge);
  }
  try {
    const subscriptions = new Set<string>();
    for await (const s of stripe.checkout.sessions.list({limit:100, expand:['data.payment_intent.latest_charge']})) {
      if (!s.livemode || !s.metadata?.creator_id || !['week','year','once','one_time'].includes(s.metadata.coachline_plan)) continue;
      if (typeof s.subscription === 'string') subscriptions.add(s.subscription);
      if (s.mode === 'payment' && typeof s.payment_intent === 'object') collect(s.payment_intent?.latest_charge);
    }
    for await (const invoice of stripe.invoices.list({limit:100, expand:['data.charge']})) {
      if ((typeof invoice.subscription === 'string' && subscriptions.has(invoice.subscription)) ||
          (invoice.metadata?.coachline_plan === 'one_time' && invoice.metadata.creator_id)) collect(invoice.charge);
    }
    let captured = 0, refunded = 0;
    for (const charge of charges.values()) {
      captured += charge.amount_captured;
      refunded += charge.amount_refunded;
    }
    return json({captured, refunded, net:captured-refunded, payments:charges.size});
  } catch {
    return json({error:'Unable to read live Stripe payments'}, 502);
  }
});
