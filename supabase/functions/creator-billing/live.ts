import {createClient} from 'npm:@supabase/supabase-js@2.49.8';

const site = 'https://coachlineai.github.io';
const cors = {'Access-Control-Allow-Origin':site,'Access-Control-Allow-Headers':'authorization, apikey, x-client-info, content-type','Cache-Control':'no-store'};
const json = (body: unknown, status=200) => Response.json(body,{status,headers:cors});
const day = (seconds:number) => new Date(seconds*1000).toISOString().slice(0,10);

export async function liveBilling(req:Request,body:any,client?:{creator_id:string,phone:string,client_key:string}){
  try{
    const url = Deno.env.get('SUPABASE_URL')!;
    const caller = createClient(url,Deno.env.get('SUPABASE_ANON_KEY')!,{global:{headers:{Authorization:req.headers.get('Authorization') || ''}}});
    const {action}=body;
    const quote=action==='intake-prices', buying=action==='intake-checkout';
    const admin=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    if(buying && !['week','year','once'].includes(body.plan))return json({error:'Choose a coaching plan.'},400);
    let creatorId=client?.creator_id || '';
    const clientPhone=client?.phone || null;
    let demoEmail=false;
    if(client){
      const owner = await admin.auth.admin.getUserById(creatorId);
      if (owner.error) throw owner.error;
      demoEmail = owner.data.user.email?.toLowerCase() === 'meetaka813@gmail.com';
    } else {
      const {data:{user},error} = await caller.auth.getUser();
      if (error || !user) return json({error:'Sign in again.'},401);
      const profile = await caller.from('profiles').select('id').eq('id',user.id).maybeSingle();
      if (!profile.data || profile.error) return json({error:'An active creator session is required.'},403);
      if (!['status','connect','checkout'].includes(action)) return json({error:'Unknown action'},400);
      creatorId = user.id;
      demoEmail = user.email?.toLowerCase()==='meetaka813@gmail.com';
    }
    async function pricing(){
      const price=await admin.from('coach_pricing').select('weekly_cents,annual_cents').eq('creator_id',creatorId).maybeSingle();
      if (price.error) throw price.error;
      const reference=price.data?.annual_cents ?? 38388;
      return {week:price.data?.weekly_cents ?? 799,year:Math.round(reference/12),once:9999,reference};
    }
    const excluded = await admin.from('creator_payout_exclusions').select('creator_id').eq('creator_id',creatorId).maybeSingle();
    if (excluded.error) throw excluded.error;
    // This creator's coaching sales settle on Coachline's own Stripe account.
    const platformSales = creatorId === '2f6745cc-a8bc-4cfc-a309-6d0a76983574';
    const platformAccount = 'acct_1UepI00MLlbZWRqc';
    function unavailable(state:string, message:string) {
      return action==='status' ? json({state,platformSales,total:0,clients:0,payments:[],payouts:[]}) : json({error:message},409);
    }
    if (quote && (excluded.data || demoEmail))
      return json({live:true,prices:await pricing(),available:false});
    if (excluded.data || demoEmail)
      return unavailable('demo','Live payments are disabled for this demo account.');
    const key = Deno.env.get('STRIPE_SECRET_KEY');
    const live = key?.startsWith('sk_live_') || key?.startsWith('rk_live_');
    if (quote && !live) return json({live:true,prices:await pricing(),available:false});
    if (!live) return unavailable('setup','Coachline live payments setup is pending.');
    const lookup = () => admin.from('creator_stripe_accounts').select('account_id').eq('creator_id',creatorId).eq('live',true).maybeSingle();
    const mapping = await lookup();
    if (mapping.error) throw mapping.error;
    let account = mapping.data?.account_id;
    async function stripe(path:string, params?:Record<string,string>, extra:Record<string,string>={}) {
      const headers = {Authorization:'Bearer '+key,'Stripe-Version':'2024-06-20',...extra};
      const response=await fetch('https://api.stripe.com/v1/'+path,{method:params?'POST':'GET',headers,body:params?new URLSearchParams(params):undefined});
      const result=await response.json();
      if (!response.ok) throw new Error(result.error?.code || 'Stripe request failed');
      return result;
    }
    if (!platformSales && !account && action==='connect') {
      const created = await stripe('accounts',{
        type:'express',country:'US','metadata[creator_id]':creatorId,
        'capabilities[card_payments][requested]':'true','capabilities[transfers][requested]':'true',
        'settings[payouts][schedule][interval]':'monthly','settings[payouts][schedule][monthly_anchor]':'15'
      },{'Idempotency-Key':'coachline-us-express-'+creatorId});
      const saved = await admin.from('creator_stripe_accounts').upsert({creator_id:creatorId,live:true,account_id:created.id},{onConflict:'creator_id,live',ignoreDuplicates:true});
      if (saved.error) throw saved.error;
      const current = await lookup();
      if (!current.data) throw Error('Account mapping unavailable');
      account = current.data.account_id;
    }
    if (quote && !platformSales && !account) return json({live:true,prices:await pricing(),available:false});
    if (!platformSales && !account) return unavailable('unconnected','Set up Stripe payouts first.');
    const acct = await stripe(platformSales ? 'account' : 'accounts/'+account);
    if (platformSales && acct.id !== platformAccount) {
      if (quote) return json({live:true,prices:await pricing(),available:false});
      return unavailable('setup','Coachline’s Stripe account does not match its billing configuration.');
    }
    const schedule = acct.settings?.payouts?.schedule;
    const verified = acct.charges_enabled && acct.payouts_enabled && acct.capabilities?.transfers==='active';
    const monthly = schedule?.interval==='monthly' && schedule.monthly_anchor===15;
    const ready = platformSales ? Boolean(acct.charges_enabled && acct.payouts_enabled) : verified && monthly;
    if (quote) return json({live:true,prices:await pricing(),available:Boolean(ready)});
    if (action==='connect') {
      if (platformSales) return json({error:'Coachline manages Stripe for this creator.'},409);
      const back = site+'/dashboard.html#settings/payments';
      if (!monthly) await stripe('accounts/'+account,{'settings[payouts][schedule][interval]':'monthly','settings[payouts][schedule][monthly_anchor]':'15'});
      const link = verified ? await stripe('accounts/'+account+'/login_links',{}) :
        await stripe('account_links',{account,return_url:back,refresh_url:back,type:'account_onboarding'});
      return json({url:link.url});
    }
    if (!ready && (action==='checkout' || buying || !acct.details_submitted)) return unavailable('onboarding','Finish setting up Stripe payouts first.');
    if(action==='checkout'){
      const {data:slug,error}=await caller.rpc('creator_signup_slug');
      if(error)throw error;
      return slug?json({url:site+'/join.html?coach='+encodeURIComponent(slug)}):json({error:'Publish your creator page first.'},409);
    }
    if (buying) {
      const plan=body.plan as 'week'|'year'|'once';
      const prices=await pricing();
      const cents=prices[plan];
      const changed=()=>json({error:'The offer has changed. Review the current price before continuing.',changed:true},409);
      if(cents!==body.expectedCents)return changed();
      if (!Deno.env.get('STRIPE_WEBHOOK_SECRET')) {
        const configured=await admin.rpc('coachline_webhook_key');
        if (configured.error) throw configured.error;
        if (!configured.data) {
          const events=['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','checkout.session.expired','invoice.paid','invoice.payment_failed','customer.subscription.updated','customer.subscription.deleted','charge.refunded'];
          const fields:Record<string,string>={url:url+'/functions/v1/checkout-status',api_version:'2024-06-20',description:'Coachline coaching access'};
          events.forEach((event,index)=>fields['enabled_events['+index+']']=event);
          const endpoint=await stripe('webhook_endpoints',fields,{'Idempotency-Key':'coachline-checkout-webhook-v1'});
          const saved=await admin.rpc('save_coachline_webhook_key',{signing_key:endpoint.secret});
          if (saved.error) throw saved.error;
        }
      }
      async function checkout(interval: 'week' | 'year' | 'once', cents: number) {
        const session = await stripe('checkout/sessions', {
          mode: interval === 'once' ? 'payment' : 'subscription',
          ...(interval === 'once' ? {
            'invoice_creation[enabled]':'true',
            'invoice_creation[invoice_data][metadata][creator_id]':creatorId,
            'invoice_creation[invoice_data][metadata][coachline_plan]':'one_time',
            'customer_creation':'always',
            ...(platformSales ? {} : {'payment_intent_data[transfer_data][destination]':account,
            'payment_intent_data[transfer_data][amount]':String(Math.round(cents*0.8))})
          } : {
            'line_items[0][price_data][recurring][interval]':interval,
            'subscription_data[metadata][creator_id]':creatorId,
            ...(platformSales ? {} : {'subscription_data[transfer_data][destination]':account,
            'subscription_data[transfer_data][amount_percent]':'80'})
          }) as Record<string,string>,
          'line_items[0][quantity]': '1',
          'line_items[0][price_data][currency]': 'usd',
          'line_items[0][price_data][unit_amount]': String(cents),
          'line_items[0][price_data][product_data][name]':interval==='once'?'Coachline lifetime training':interval==='year'?'Coachline annual coaching':'Coachline weekly coaching',
          'line_items[0][price_data][product_data][description]':interval==='once'?'Lifetime access to meal scans, workout guidance, and coach messaging.':'Meal scans, workout guidance, and coach messaging.',
          'metadata[creator_id]': creatorId,
          'metadata[coachline_plan]': interval,
          client_reference_id:clientRef,
          success_url: site + '/payment.html#session={CHECKOUT_SESSION_ID}',
          cancel_url: site + '/plans.html'
        }, {'Idempotency-Key':'coachline-checkout-v2-'+(platformSales?'platform-':'')+clientRef+'-'+interval+'-'+cents+'-'+Math.floor(Date.now()/86400000)});
        if(session.livemode!==true || !session.id?.startsWith('cs_live_'))throw Error('Unexpected checkout mode');
        const saved = await admin.from('coaching_orders').upsert({
          session_id:session.id, creator_id:creatorId, plan:interval,
          client_phone:clientPhone, amount_cents:cents
        }, {onConflict:'session_id',ignoreDuplicates:true});
        if (saved.error) throw saved.error;
        return session.url as string;
      }
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('billing:'+client!.client_key));
      const clientRef=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
      return json({url:await checkout(plan,cents)});
    }
    async function list(path:string, scoped=false) {
      const rows=[];
      let cursor='';
      do {
        const page=await stripe(path+(path.includes('?')?'&':'?')+'limit=100'+(cursor?'&starting_after='+encodeURIComponent(cursor):''),undefined,scoped?{'Stripe-Account':account}:{});
        rows.push(...page.data);
        cursor=page.has_more ? page.data.at(-1).id : '';
      } while(cursor);
      return rows;
    }
    const [invoices, subscriptions, payouts] = await Promise.all([
      list('invoices?expand[]=data.charge.transfer'), list('subscriptions?status=active'), platformSales ? Promise.resolve([]) : list('payouts',true)
    ]);
    const payments = invoices.filter(i => i.currency === 'usd' &&
      (i.subscription_details?.metadata?.creator_id === creatorId || (i.metadata?.coachline_plan === 'one_time' && i.metadata.creator_id === creatorId)) && i.charge && typeof i.charge === 'object')
      .map(i => {
        const charge = i.charge;
        const paid = charge.amount_captured;
        const refunded = charge.amount_refunded;
        return {date:day(charge.created), type:i.metadata?.coachline_plan==='one_time'?'One-time payment':i.billing_reason==='subscription_create'?'First payment':'Subscription payment',
          client:{name:i.customer_name || 'Client', digits:(i.customer_phone || '').slice(-4)},
          status:refunded ? (refunded===paid?'Refunded':'Partially refunded') : charge.status==='succeeded'?'Paid':charge.status==='failed'?'Failed':'Pending',
          paid,refunded,earnings:platformSales ? 0 : charge.transfer?.destination===account ? charge.transfer.amount-charge.transfer.amount_reversed : 0};
      });
    return json({state:ready?'connected':'onboarding',live,platformSales,
      clients:new Set(subscriptions.filter(s=>s.metadata?.creator_id===creatorId).map(s=>s.customer)).size,
      total:payments.reduce((n,p)=>n+p.earnings,0),
      entries:payments.map(p=>({date:p.date,net:p.earnings})), payments,payouts:payouts.filter(p=>p.currency==='usd').map(p=>({id:p.id,date:day(p.arrival_date),amount:p.amount,status:({paid:'Deposited',in_transit:'On the way',pending:'Scheduled',failed:'Failed',canceled:'Canceled'} as Record<string,string>)[p.status] || p.status}))});
  } catch (err) {
    console.error('Billing request failed',err instanceof Error?err.message:'backend error');
    return json({error:'Stripe could not complete this request. Please try again.'},502);
  }
}
