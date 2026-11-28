const pound = 0.45359237;
const stamp = day => Date.parse(day + 'T12:00:00Z');
const dayLabel = (day, full = false) => new Date(stamp(day)).toLocaleDateString(undefined,
  {month:'short', day:'numeric', ...(full ? {year:'numeric'} : {}), timeZone:'UTC'});
const weightLabel = (kg, unit) => Number((unit === 'lb' ? kg / pound : kg).toFixed(1)).toLocaleString() + ' ' + unit;

export function trend(data) {
  const start = Number(data.profile?.weightKg);
  const history = (data.weights || []).filter(row => row.kg > 0 && Number.isFinite(stamp(row.day)));
  const startPoint = start > 0 && Number.isFinite(stamp(data.startDay)) ? {day:data.startDay, kg:start} : null;
  const points = new Map();
  if (startPoint) points.set(startPoint.day, startPoint);
  for (const row of history) points.set(row.day, row);
  const recorded = [...points.values()].sort((a,b) => a.day.localeCompare(b.day));
  const last = recorded.at(-1);
  const target = Number(data.profile?.targetKg) || null;
  const pace = Number(data.profile?.pace) * pound;
  const direction = data.goal === 'Lose weight' ? -1 : data.goal === 'Gain weight' ? 1 : 0;
  let projection = null;
  if (last && target && pace > 0 && (target-last.kg)*direction > 0) {
    const days = Math.ceil(Math.abs(target-last.kg) / pace * 7);
    projection = {kg:target, day:new Date(stamp(last.day) + days*86400000).toISOString().slice(0,10)};
  }
  return {recorded, last, startPoint, target, projection};
}

function graph(parent, values, unit, el) {
  const {recorded, last, projection, target} = values;
  if (!last) { el(parent,'p','Your first weigh-in starts your chart.','muted'); return; }
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 400 154'); svg.setAttribute('role','img');
  svg.setAttribute('aria-label','Weight over time. Latest '+weightLabel(last.kg,unit)+(projection?', goal estimate '+dayLabel(projection.day,true):''));
  parent.append(svg);
  function draw(tag,attrs,text) {
    const node=document.createElementNS(ns,tag);
    for(const [key,value] of Object.entries(attrs))node.setAttribute(key,String(value));
    if(text)node.textContent=text;
    svg.append(node); return node;
  }
  const all=projection?[...recorded,projection]:recorded;
  const kg=all.map(p=>Number(p.kg));
  if(target)kg.push(target);
  const high=Math.max(...kg), low=Math.min(...kg);
  const t0=stamp(recorded[0].day), t1=stamp(all.at(-1).day);
  const x=p=>12+326*(stamp(p.day)-t0)/Math.max(1,t1-t0);
  const y=v=>high===low?67:18+92*(high-v)/(high-low);
  for(const value of new Set([high,low])){
    draw('line',{x1:12,x2:340,y1:y(value),y2:y(value),class:'gridline'});
    draw('text',{x:394,y:y(value)+4,'text-anchor':'end',class:'axis'},weightLabel(value,unit));
  }
  if(projection)draw('path',{d:'M'+x(last)+' '+y(last.kg)+' L'+x(projection)+' '+y(projection.kg),class:'forecast-line'});
  draw('polyline',{points:recorded.map(p=>x(p)+','+y(p.kg)).join(' '),class:'actual-line'});
  for(const p of recorded){const dot=draw('circle',{cx:x(p),cy:y(p.kg),r:p===last?5:3.5,class:'actual-dot'});
    const title=document.createElementNS(ns,'title');title.textContent=dayLabel(p.day,true)+' · '+weightLabel(p.kg,unit);dot.append(title);}
  if(projection)draw('circle',{cx:x(projection),cy:y(projection.kg),r:5,class:'goal-dot'});
  draw('text',{x:12,y:147,class:'axis'},dayLabel(recorded[0].day));
  if(t1>t0)draw('text',{x:338,y:147,'text-anchor':'end',class:'axis'},dayLabel(all.at(-1).day,true));
}

export function renderJourney(view, data, ui) {
  const {el,btn,card,unit,setUnit,openWeight,loadPhoto,eventDay} = ui;
  const chart=card(view); chart.classList.add('weight-card');
  const bar=el(chart,'div',null,'journey-heading');el(bar,'h2','Weight journey');
  const toggle=el(bar,'div',null,'unit-switch');toggle.setAttribute('aria-label','Weight units');
  for(const u of ['lb','kg']){const b=btn(toggle,u,()=>setUnit(u),'unit');b.setAttribute('aria-pressed',String(unit===u));}
  const values=trend(data);
  const summary=el(chart,'div',null,'weight-summary');
  for(const [label,value] of [['Latest weight',values.last?.kg],['Starting weight',values.startPoint?.kg],['Goal weight',values.target]]){
    const stat=el(summary,'div');el(stat,'small',label);el(stat,'strong',value?weightLabel(value,unit):'—');
  }
  const figure=el(chart,'figure',null,'weight-figure');graph(figure,values,unit,el);
  if(values.last){
    const key=el(figure,'figcaption',null,'chart-key');el(key,'span','Reported','reported-key');
    if(values.projection)el(key,'span','Estimated goal · '+dayLabel(values.projection.day,true),'forecast-key');
  }
  btn(chart,'Log a weigh-in',openWeight,'primary');
  if(data.weights?.length){
    const history=el(chart,'details');el(history,'summary','Weigh-in history');
    for(const row of [...data.weights].reverse())el(history,'p',dayLabel(row.day,true)+' · '+weightLabel(row.kg,unit),'history-entry');
  }
  const gallery=card(view);gallery.classList.add('gallery-card');
  const head=el(gallery,'div',null,'journey-heading');el(head,'h2','Progress photos');
  const items=data.events.filter(e=>e.kind==='progress').map(e=>({id:e.id,day:eventDay(e),label:'Check-in'}));
  if(data.baseline)items.unshift({id:null,day:data.baselineAt,label:'Starting photo'});
  el(head,'small',items.length+' '+(items.length===1?'photo':'photos'));
  if(!items.length)el(gallery,'p','Your starting photo and weekly check-ins will appear here.','muted');
  if(items.length){
    const grid=el(gallery,'div',null,'photo-grid');
    const weights=new Map((data.weights||[]).map(w=>[w.day,w.kg]));
    for(const item of items){
      const tile=el(grid,'figure',null,'photo-tile');
      const surface=el(tile,'button','Load photo','photo-surface');
      const label=item.label+(item.day?' · '+dayLabel(item.day,true):'');
      surface.setAttribute('aria-label','Open '+label);
      const cap=el(tile,'figcaption');el(cap,'strong',item.label);if(item.day)el(cap,'small',dayLabel(item.day,true));
      if(weights.has(item.day))el(cap,'small',weightLabel(weights.get(item.day),unit));
      loadPhoto(surface,item.id,label);
    }
  }
  if(/^\+[1-9]\d{7,14}$/.test(data.phone||'')){
    const link=el(gallery,'a','Add a photo in Messages','soft');
    link.href='sms:'+data.phone+'?&body='+encodeURIComponent(data.baseline||items.length?'PROGRESS':'BEFORE');
    el(gallery,'p','Attach a fully clothed photo. You and your trainer can view it.','muted');
  }
}
