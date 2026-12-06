// Stripe hosts the payment form. Explain the timing without applying a coupon.
export function annualTrialSummary(cents:number){
  const price=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
  return [
    'Annual coaching: '+price,
    'Deferred during your 3-day trial: −'+price,
    'Due today: $0.00',
    'After 3 days: '+price+' per year unless you cancel.'
  ].join('\n');
}
