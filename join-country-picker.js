export function setupCountryPicker(countries){
  const trigger=document.getElementById('country');
  const list=document.getElementById('country-list');
  const mobile=document.getElementById('mobile');
  const flag=code=>String.fromCodePoint(...Array.from(code,c=>127397+c.charCodeAt(0)));
  const rows=countries.map(({country,name,dial})=>{
    const row=document.createElement('div');
    row.setAttribute('role','option');row.tabIndex=-1;
    row.setAttribute('aria-selected',String(country===trigger.value));
    const icon=document.createElement('span');icon.textContent=flag(country);icon.setAttribute('aria-hidden','true');
    const label=document.createElement('span');label.textContent=name;
    const code=document.createElement('small');code.textContent='+'+dial;
    row.append(icon,label,code);
    row.onclick=()=>{
      list.querySelector('[aria-selected=true]').setAttribute('aria-selected','false');
      row.setAttribute('aria-selected','true');trigger.value=country;
      document.getElementById('dial').textContent=flag(country)+' +'+dial;
      trigger.setAttribute('aria-label','Country or region: '+name+' (+'+dial+')');
      close();mobile.focus();
    };
    return row;
  });
  list.replaceChildren(...rows);
  function close(){list.hidden=true;trigger.setAttribute('aria-expanded','false');}
  function show(){
    const box=trigger.getBoundingClientRect();
    list.classList.toggle('above',innerHeight-box.bottom<200 && box.top>innerHeight-box.bottom);
    list.hidden=false;trigger.setAttribute('aria-expanded','true');
    const current=list.querySelector('[aria-selected=true]');
    current.focus({preventScroll:true});list.scrollTop=current.offsetTop-list.clientHeight/2+current.offsetHeight/2;
  }
  trigger.onclick=()=>list.hidden?show():close();
  trigger.onkeydown=e=>{if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();show();}};
  let prefix='',lastTyped=0;
  list.onkeydown=e=>{
    const i=rows.indexOf(document.activeElement);
    if(e.key==='Escape'){e.preventDefault();close();trigger.focus();return;}
    if(e.key==='Enter'||e.key===' '){e.preventDefault();rows[i]?.click();return;}
    if(e.key==='Tab'){close();trigger.focus();return;}
    let next;
    if(e.key==='ArrowDown')next=Math.min(i+1,rows.length-1);
    else if(e.key==='ArrowUp')next=Math.max(i-1,0);
    else if(e.key==='Home')next=0;
    else if(e.key==='End')next=rows.length-1;
    else if(e.key.length===1 && !e.ctrlKey && !e.metaKey){
      prefix=(Date.now()-lastTyped<700?prefix:'')+e.key.toLowerCase();lastTyped=Date.now();
      next=countries.findIndex(c=>c.name.toLowerCase().startsWith(prefix));
    }else return;
    e.preventDefault();rows[next]?.focus();
  };
  for(const event of ['pointerdown','focusin'])document.addEventListener(event,e=>{
    if(!list.hidden && !list.contains(e.target) && !trigger.contains(e.target))close();
  });
}
