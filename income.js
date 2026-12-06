import { escapeHtml as esc } from './profile-render.js';

const currency = new Intl.NumberFormat('en-US', {style:'currency', currency:'USD'});
const money = cents => currency.format(cents / 100);
const dateLabel = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', {
  month:'short', day:'numeric', timeZone:'UTC'
});

// Fictional activity for the explicitly selected preview. Amounts are integer cents.
const clients = [
  {name:'Jordan M.', digits:'4821'}, {name:'Taylor R.', digits:'7306'},
  {name:'Alex D.', digits:'2140'}, {name:'', digits:'0198'}
];
const weeklyPriceCents = 399;
const coachlinePercent = 20;
const samplePayments = [
  ['2026-11-22',0,'Weekly renewal','Paid','next'],
  ['2026-11-22',1,'First week','Pending',null],
  ['2026-11-21',2,'Weekly renewal','Failed',null],
  ['2026-11-20',3,'First week','Refunded',null],
  ['2026-11-15',0,'Weekly renewal','Paid','current'],
  ['2026-11-14',2,'First week','Paid','current'],
  ['2026-11-08',0,'First week','Paid','previous']
].map(([date, client, type, status, payout]) => {
  const paid = ['Paid','Refunded'].includes(status) ? weeklyPriceCents : 0;
  const refunded = status === 'Refunded' ? paid : 0;
  const retained = paid - refunded;
  const fee = Math.round(retained * coachlinePercent / 100);
  return {date, client:clients[client], type, status, payout, paid, refunded, fee, earnings:retained - fee};
});
const payouts = [
  {id:'next', date:'2026-11-30', status:'Scheduled'},
  {id:'current', date:'2026-11-23', status:'On the way'},
  {id:'previous', date:'2026-11-12', status:'Deposited'}
];
const paymentStates = ['Free trial','Trial ended','Paid','Pending','Failed','Refunded','Partially refunded'];
const payoutStates = ['Scheduled','On the way','Deposited','Failed','Canceled'];
const badge = state => '<span class="badge badge-' +
  (state === 'On the way' ? 'transit' : state.toLowerCase()) + '">' + esc(state) + '</span>';
const clientName = client => client.name || 'Client ending in ' + client.digits;
const sum = (rows, field = 'earnings') => rows.reduce((total, item) => total + item[field], 0);

export function initIncome() {
  const $ = id => document.getElementById(id);
  let live = {};
  let connection = 'Checking Stripe connection…';
  let sample = false;
  let tab = 'payments';
  const trials=()=>sample?[]:(live.trials||[]).map(t=>({...t,trial:true,date:t.start.slice(0,10),type:t.plan==='year'?'Annual trial':'Free trial',status:t.active?'Free trial':'Trial ended',paid:0,refunded:0,earnings:0}));
  const payments = () => sample ? samplePayments : [...(live.payments||[]),...trials()].sort((a,b)=>b.date.localeCompare(a.date));
  const transfers = () => sample ? payouts : live.payouts || [];
  const included = id => payments().filter(row => row.payout === id);

  function openDetail(title, entries) {
    $('panelTitle').textContent = title;
    const list = document.createElement('dl');
    for (const [label, value] of entries) {
      const line = document.createElement('div');
      const term = document.createElement('dt');
      const description = document.createElement('dd');
      term.textContent = label;
      description.textContent = value;
      line.append(term, description);
      list.append(line);
    }
    $('panel').replaceChildren(list);
    $('panel').closest('dialog').showModal();
  }

  function payoutDetail(payout) {
    if (!sample) return openDetail('Stripe payout', [['Amount',money(payout.amount)],['Status',payout.status],['Arrival',dateLabel(payout.date)]]);
    const items = included(payout.id);
    openDetail('Sample payout details', [
      ['Status',payout.status], ['Arrival' + (payout.status === 'Deposited' ? '' : ' estimate'),dateLabel(payout.date)],
      ...items.map(row => [clientName(row.client) + ' · ' + dateLabel(row.date),money(row.paid)]),
      ['Clients paid',money(sum(items, 'paid'))],
      ['Coachline fee (20%)',money(sum(items, 'fee'))],
      ['Your payout (80%)',money(sum(items))]
    ]);
  }

  function paymentDetail(row) {
    if(row.trial)return openDetail('Free trial · '+clientName(row.client),[['Plan',row.type],['Trial started',dateLabel(row.date)],['Trial ends',new Date(row.end).toLocaleString()],['Collected at signup',money(0)],['Plan price',money(row.price)],['Status',row.status]]);
    if (!sample) return openDetail('Stripe payment', [['Client',clientName(row.client)],['Date',dateLabel(row.date)],['Captured',money(row.paid)],['Refunded',money(row.refunded)],['Creator earnings',money(row.earnings)]]);
    const payout = transfers().find(item => item.id === row.payout);
    const entries = [
      ['Client',clientName(row.client)], ['Phone ending',row.client.digits],
      ['Date',dateLabel(row.date)], ['Plan',row.type + ' · $3.99/week'], ['Status',row.status],
      ['Amount paid',money(row.paid)]
    ];
    if (row.status === 'Refunded') entries.push(['Refund',money(row.refunded)]);
    entries.push(['Coachline fee (20%)',money(row.fee)]);
    entries.push(['Your earnings (80%)',money(row.earnings)], ['Payout',payout ? payout.status + ' · ' + dateLabel(payout.date) : 'No payout assigned']);
    openDetail('Sample payment details', entries);
  }

  function overview() {
    const activeTrials=trials().filter(t=>t.active).length;
    $('trial-summary').hidden=sample||!activeTrials;
    $('trial-summary').textContent=activeTrials+' active free '+(activeTrials===1?'trial':'trials')+' · $0.00 collected at trial signup';
    $('income-total').textContent = sample ? money(sum(payments())) : live.state === 'error' ? '—' : money(live.total || 0);
    const cards = [
      ['Current payout','current','No payout on the way'],
      ['Next payout','next','No payout scheduled'],
      ['Paid this month','previous','0 deposits']
    ];
    $('payout-cards').innerHTML = cards.map(([label,id,empty]) => {
      const state = {current:'On the way',next:'Scheduled',previous:'Deposited'}[id];
      const selected = transfers().filter(p=>p.status===state && (id!=='previous' || p.date.startsWith(new Date().toISOString().slice(0,7))));
      const payout = sample ? transfers().find(item => item.id === id) : selected[0];
      const value = sample ? sum(included(id)) : id==='previous' ? selected.reduce((n,p)=>n+p.amount,0) : payout?.amount || 0;
      const caption = !sample && id==='previous' ? selected.length+' deposits' : payout ? payout.status + ' · ' + dateLabel(payout.date) : empty;
      const info = id === 'next' && (sample || !live.platformSales) ? `
        <details class="payout-info">
          <summary aria-label="How your next payout is calculated"><span aria-hidden="true">i</span></summary>
          <p class="payout-note">Creator payouts include the 80% share available for the monthly payout on the 15th.</p>
        </details>` : '';
      return '<section class="payout-card"><div class="payout-heading"><h2>' + label + '</h2>' + info + '</div><strong>' + (live.state==='error' && !sample ? '—' : money(value)) +
        '</strong><p>' + caption + '</p>' + (payout && (sample || id!=='previous') ? '<button class="income-detail-link" data-payout="' + payout.id +
        '">View breakdown</button>' : '') + '</section>';
    }).join('');
    const weeks = [['2026-11-02','Nov 2 to 8'],['2026-11-09','Nov 9 to 15'],['2026-11-16','Nov 16 to 22']];
    const amounts = weeks.map(([start], i) => sum(payments().filter(row =>
      row.date >= start && (!weeks[i+1] || row.date < weeks[i+1][0]))));
    $('income-trend').innerHTML = sample ? weeks.map(([,label], i) =>
      '<div class="week-line"><span>' + label + '</span><div><i style="width:' + (100 * amounts[i] / Math.max(...amounts,1)) +
      '%"></i></div><strong>' + money(amounts[i]) + '</strong></div>').join('') :
      '<p>Your weekly earnings will appear after your first client payment.</p>';
    if (!sample && live.entries?.length) {
      const weeks = new Map();
      for (const entry of live.entries) {
        const monday = new Date(entry.date + 'T00:00:00Z');
        monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay()+6)%7);
        const key=monday.toISOString().slice(0,10);
        weeks.set(key,(weeks.get(key)||0)+entry.net);
      }
      $('income-trend').replaceChildren(...Array.from(weeks,([week,total])=>{
        const line=document.createElement('p');
        line.textContent='Week of '+dateLabel(week)+' · '+money(total);
        return line;
      }).slice(0,12));
    }
  }

  function activity() {
    const isPayments = tab === 'payments';
    const status = $('activity-filter').value;
    const query = isPayments ? $('client-search').value.trim().toLowerCase() : '';
    const results = (isPayments ? payments() : transfers()).filter(row =>
      (!status || row.status === status) &&
      (!query || (clientName(row.client) + ' ' + row.client.digits).toLowerCase().includes(query)));
    const host = $('activity-list');
    if (!results.length) {
      const heading = status || query ? 'No matching results' : isPayments ? 'No client billing activity yet' : 'No payouts yet';
      host.innerHTML = '<div class="income-empty"><strong>' + heading + '</strong><p>' +
        (status || query ? 'Try another search or status.' : isPayments ? 'Free trials, payments and renewals will appear here.' :
          'Transfers to your bank will appear here.') + '</p></div>';
      return;
    }
    const columns = isPayments ? ['Client','Date','Payment type','Client paid',sample ? 'Sample fee (20%)' : 'Refunded',sample ? 'Sample share (80%)' : 'Creator earnings','Status'] :
      ['Payout','Amount','Status'];
    const wide = i => isPayments && i >= 1 && i <= 4 ? 'wide-only' : '';
    const rows = results.map((row,index) => {
      const cells = isPayments ? [
        '<button data-entry="' + index + '">' + esc(clientName(row.client)) + '</button><small>' +
        (row.client.name ? '•• ' + esc(row.client.digits) : '') + '<span class="compact-date">' +
        (row.client.name ? ' · ' : '') + dateLabel(row.date) + '</span></small>',
        dateLabel(row.date), esc(row.type), money(row.paid), money(sample ? row.fee : row.refunded), money(row.earnings), badge(row.status)
      ] : ['<button data-entry="' + index + '">' + dateLabel(row.date) + '</button>',money(sample ? sum(included(row.id)) : row.amount),badge(row.status)];
      return '<tr>' + cells.map((cell,i) => '<td class="' + wide(i) + '">' + cell + '</td>').join('') + '</tr>';
    });
    host.innerHTML = '<table class="income-table"><thead><tr>' + columns.map((name,i) =>
      '<th scope="col" class="' + wide(i) + '">' + name + '</th>').join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table>';
    host.querySelectorAll('[data-entry]').forEach(button => button.onclick = () => {
      const entry = results[Number(button.dataset.entry)];
      if (isPayments) paymentDetail(entry); else payoutDetail(entry);
    });
  }

  function selectTab(next) {
    tab = next;
    document.querySelectorAll('[data-activity]').forEach(button =>
      button.setAttribute('aria-pressed', String(tab === button.dataset.activity)));
    $('client-search-label').hidden = tab !== 'payments';
    $('client-search').value = '';
    const options = tab === 'payments' ? paymentStates : payoutStates;
    $('activity-filter').replaceChildren(new Option('All statuses',''), ...options.map(name => new Option(name,name)));
    activity();
  }

  document.addEventListener('click', event => {
    const info = document.querySelector('.payout-info[open]');
    if (info && !info.contains(event.target)) info.open = false;
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const info = document.querySelector('.payout-info[open]');
    if (info) {
      info.open = false;
      info.querySelector('summary').focus();
    }
  });

  $('income-sample').onclick = () => {
    sample = !sample;
    $('income-status').textContent = sample ? 'Sample data · November 2026' : connection;
    $('income-sample').textContent = sample ? 'Exit sample view' : 'Preview sample data';
    $('income-sample').setAttribute('aria-pressed',String(sample));
    overview();
    selectTab(sample ? tab : 'payments');
  };
  $('payout-cards').onclick = event => {
    const button = event.target.closest('[data-payout]');
    if (button) payoutDetail(transfers().find(item => item.id === button.dataset.payout));
  };
  document.querySelectorAll('[data-activity]').forEach(button => button.onclick = () => selectTab(button.dataset.activity));
  function applyRoute(){
    const [route,client,digits,kind,when]=location.hash.split('/');
    if(route!=='#income'||(!client&&!digits))return;
    if(sample){sample=false;$('income-sample').textContent='Preview sample data';$('income-sample').setAttribute('aria-pressed','false');$('income-status').textContent=connection;overview();}
    selectTab('payments');
    const stamp=when?Date.parse(when.replace(/%3a/gi,':')):null;
    const match=payments().find(r=>r.client_id===client && (kind==='trial'?r.trial:!r.trial) && (stamp===null||Date.parse(r.at||r.start)===stamp));
    $('client-search').value=match?.client?.digits||digits||'';
    activity();
    if(match&&!document.querySelector('dialog[open]'))paymentDetail(match);
  }
  window.addEventListener('income-route',applyRoute);
  $('client-search').oninput = activity;
  $('activity-filter').onchange = activity;
  overview();
  selectTab(tab);
  return (data,status) => {
    live=data;connection=status;window.dispatchEvent(new CustomEvent('creator-billing-updated',{detail:data}));
    const home=document.querySelector('.metrics [data-open="Income"]');
    const platform=data.platformSales===true;
    $('income-metric-label').textContent=platform?'Client payments':'Earnings';
    const receipts=(data.payments||[]).reduce((sum,row)=>sum+row.paid-row.refunded,0);
    home.querySelector('strong').textContent=data.state==='error' ? '—' : money(platform?receipts:data.total || 0);
    home.querySelector('small').textContent=status;

    if (!sample) { $('income-status').textContent=status;overview();activity();if(location.hash.startsWith('#income/'))applyRoute(); }
  };
}
