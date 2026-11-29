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
  const {el,btn,card,unit,setUnit,openWeight} = ui;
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
  renderPhotoGallery(view,data,ui,false);
}

export function fridayGroup(day) {
  if (!day) return '';
  const date = new Date(stamp(day));
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay()+2)%7);
  return date.toISOString().slice(0,10);
}

export function galleryItems(data,eventDay,all=false) {
  const items=data.events.filter(e=>e.kind==='progress')
    .map(e=>({id:e.id,day:eventDay(e),at:e.at,set:e.photoSet,view:e.photoView,label:e.photoView?e.photoView[0].toUpperCase()+e.photoView.slice(1):'Check-in'}));
  if(data.baseline && !items.some(i=>i.set==='starting'))items.push({id:null,day:data.baselineAt,at:data.baselineAt||'',label:'Starting photo'});
  const week=item=>item.set==='starting'?fridayGroup(data.baselineAt||item.day):item.set||fridayGroup(item.day);
  const order=['front','back','side'];
  items.sort((a,b)=>week(b).localeCompare(week(a)) || Number(a.set==='starting')-Number(b.set==='starting') ||
    (a.set && a.set===b.set ? order.indexOf(a.view)-order.indexOf(b.view):0) || (b.day||'').localeCompare(a.day||'') || b.at.localeCompare(a.at) || (b.id||0)-(a.id||0));
  return {total:items.length,items:all?items:items.slice(0,12)};
}

export function renderPhotoGallery(view,data,ui,all) {
  const {card,el,btn,unit,eventDay,loadPhoto,openGallery}=ui;
  const gallery=card(view);gallery.classList.add('gallery-card');
  const head=el(gallery,'div',null,'journey-heading');el(head,all?'h1':'h2',all?'All progress photos':'Progress photos');
  const {total,items}=galleryItems(data,eventDay,all);
  el(head,'small',total+' '+(total===1?'photo':'photos'));
  if(!total)el(gallery,'p','Your starting photo and Friday check-ins will appear here.','muted');
  const weights=new Map((data.weights||[]).map(w=>[w.day,w.kg]));
  let previous,grid;
  for(const item of items){
    const friday=item.set==='starting'?'starting':item.set||fridayGroup(item.day);
    if(friday!==previous){
      const group=el(gallery,'section',null,'photo-week');
      el(group,'h3',friday==='starting'?'Starting set':friday?'Week of Fri, '+dayLabel(friday,true):'Undated');
      grid=el(group,'div',null,'photo-grid');previous=friday;
    }
    const tile=el(grid,'figure',null,'photo-tile');
    const surface=el(tile,'button','Load photo','photo-surface');
    const label=[item.label,item.day&&dayLabel(item.day,true),weights.has(item.day)&&weightLabel(weights.get(item.day),unit)].filter(Boolean).join(' · ');
    surface.setAttribute('aria-label','Open '+label);
    el(tile,'figcaption',item.view?item.label:item.id===null?'Starting photo':dayLabel(item.day),'photo-caption');
    loadPhoto(surface,item.id,label);
  }
  if(!all && total>12)btn(gallery,'See all '+total+' photos',openGallery,'soft');
  if(/^\+[1-9]\d{7,14}$/.test(data.phone||'') && total>0){
    const link=el(gallery,'a','Add a photo in Messages','soft');
    link.href='sms:'+data.phone+'?&body=PHOTO%20GUIDE';
  }
}
