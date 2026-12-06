import {dailyTargets,formatTarget} from './supabase/functions/_shared/nutrition.js?v=targets2';

const unknown='Not provided';
const decimal=new Intl.NumberFormat('en-US',{maximumFractionDigits:1});
function date(value){
  if(!value)return unknown;
  const dt=new Date(value);
  return Number.isNaN(dt.getTime())?unknown:dt.toLocaleDateString('en-US',{dateStyle:'long',timeZone:'UTC'});
}
function answer(v){
  if(Array.isArray(v))return v.filter(Boolean).join(', ')||unknown;
  if(typeof v==='boolean')return v?'Yes':'No';
  return String(v??'').trim()||unknown;
}
function measurement(value,type){
  const n=Number(value);
  if(!(n>0&&Number.isFinite(n)))return [unknown,''];
  if(type==='height'){
    const inches=Math.round(n/2.54);
    return [Math.floor(inches/12)+' ft '+inches%12+' in',decimal.format(n)+' cm'];
  }
  return [decimal.format(n/0.45359237)+' lb',decimal.format(n)+' kg'];
}
function model(p){
  const metrics=[['Height',...measurement(p.height,'height')],['Starting weight',...measurement(p.weight)]];
  if(p.target||['Gain weight','Lose weight'].includes(p.goal))metrics.push(['Goal weight',...measurement(p.target)]);
  const sections=[
    ['Profile and goals',[['Birth date',date(p.birthDate)],['Age at onboarding',p.ageAtIntake],['Sex',p.sex],['Coaching goal',p.goal],['Motivation',p.mission],['Biggest obstacle',p.barrier]]],
    ['Training',[['Workouts per week',p.workouts],['Preferred workouts',p.styles],['Session length',p.length],['Works with a trainer or dietitian',p.trainer]]],
    ['Nutrition',[['Food allergies',p.allergies],...(p.otherAllergy?[['Other food allergy',p.otherAllergy]]:[])]],
    ['Background',[['Previously used calorie apps',p.calorieApps],['Previously used fitness apps',p.fitnessApps],['Heard about Coachline through',p.referral]]],
    ['Consent and reminder settings',[['Progress photo consent recorded',date(p.photoConsent)],['Daily reminders currently enabled',p.reminders],['Reminder time zone',p.zone]]]
  ];
  if(p.pace!=null)sections[0][1].push(['Preferred weekly pace',decimal.format(p.pace)+' lb/week']);
  if(Number(p.pace)>0 && Number(p.target)>0 && Number(p.weight)>0 && ['Gain weight','Lose weight'].includes(p.goal)){
    const goalDate=new Date(p.joined);
    goalDate.setUTCDate(goalDate.getUTCDate()+Math.ceil(Math.abs(p.target-p.weight)/(0.45359237*p.pace)*7));
    sections[0][1].push(['Estimated goal date at onboarding',date(goalDate)]);
  }
  const targets=dailyTargets({age:p.ageAtIntake,weightKg:p.weight,heightCm:p.height,sex:p.sex,workouts:p.workouts,goal:p.goal,losing:p.goal==='Lose weight',pace:p.pace});
  if(targets){
    sections[2][1].push(['Estimated daily calories',formatTarget(targets.dailyKcal)+' kcal']);
    for(const [key,title] of [['protein','Protein'],['carbs','Carbohydrates'],['fat','Fat']]){
      if(targets.macroGrams.length)sections[2][1].push([title+' per day',formatTarget(targets.macroGrams.map(m=>m[key]))+' g']);
    }
  }
  return {name:answer(p.name),completed:date(p.joined),metrics,sections:sections.map(([title,rows])=>[title,rows.map(([k,v])=>[k,answer(v)])])};
}
const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;};
function reportPage(m){
  const body=el('article',null,'intake-sheet');
  const header=el('div',null,'intake-heading');
  header.append(el('span','Coachline'),el('strong',m.name),el('small','Onboarding completed '+m.completed));body.append(header);
  const cards=el('div',null,'intake-metrics');
  for(const [label,value,unit] of m.metrics){const card=el('div');card.append(el('small',label),el('b',value),el('span',unit));cards.append(card);}
  body.append(cards);
  for(const [title,rows] of m.sections){
    const section=el('section'),dl=el('dl');section.append(el('h3',title),dl);
    for(const [label,value] of rows){const row=el('div');row.append(el('dt',label),el('dd',value));dl.append(row);}
    body.append(section);
  }
  return body;
}
const purple='#5640ab',muted='#625f70';
function doc(m){
  const sections=m.sections.map(([title,rows])=>({
    margin:[0,13,0,0],table:{headerRows:1,keepWithHeaderRows:1,widths:[176,'*'],body:[
      [{text:title,colSpan:2,bold:true,fontSize:12,color:purple,fillColor:'#f1eef9'},{}],
      ...rows.map(([k,v])=>[{text:k,color:muted},{text:v}])
    ]},layout:{hLineWidth:i=>i>1 ? 0.4 : 0,hLineColor:()=>'#e3e0eb',vLineWidth:()=>0,paddingTop:()=>4,paddingBottom:()=>4,paddingLeft:()=>8,paddingRight:()=>8}
  }));
  return {info:{title:m.name+' · Onboarding report',author:'Coachline'},pageSize:'LETTER',pageMargins:[40,40,40,42],defaultStyle:{font:'DM',fontSize:10,color:'#252231'},
    header:page=>page>1?{margin:[40,18,40,0],columns:[{text:m.name,bold:true},{text:'Onboarding report',alignment:'right'}],fontSize:9,color:muted}:null,
    footer:(p,n)=>({margin:[40,12,40,0],columns:[{text:'Coachline  /  Client onboarding'},{text:p+' / '+n,alignment:'right'}],fontSize:8,color:muted}),
    content:[{columns:[{text:'Coachline',color:purple,bold:true,fontSize:16},{text:'Onboarding report',alignment:'right',color:muted}]},
      {text:m.name,bold:true,fontSize:30,margin:[0,18,0,2]},{text:'Completed '+m.completed,color:muted,margin:[0,0,0,14]},
      {table:{widths:m.metrics.map(()=>'*'),body:[m.metrics.map(([label,value,unit])=>({fillColor:'#f4f1fb',margin:[8,8,8,8],stack:[{text:label,color:purple,bold:true,fontSize:9},{text:value,bold:true,fontSize:18,margin:[0,4,0,1]},{text:unit,color:muted,fontSize:10}]}))]},layout:'noBorders'},
      ...sections]};
}
let resources;
async function loadFonts(){
  const fonts={};
  await Promise.all(['body.ttf','body-bold.ttf'].map(async name=>{
    const res=await fetch(new URL('./assets/'+name,import.meta.url));if(!res.ok)throw Error('Font unavailable');
    const bytes=new Uint8Array(await res.arrayBuffer());
    let encoded='';for(let start=0;start<bytes.length;start+=8192)encoded+=String.fromCharCode(...bytes.subarray(start,start+8192));
    fonts[name]=btoa(encoded);
  }));
  return fonts;
}
async function createFile(m){
  resources??=Promise.all([import('./vendor/pdfmake-0.2.20.min.js'),loadFonts()]).catch(err=>{resources=null;throw err;});
  const [,vfs]=await resources;
  const pdf=window.pdfMake.createPdf(doc(m),null,{DM:{normal:'body.ttf',bold:'body-bold.ttf',italics:'body.ttf',bolditalics:'body-bold.ttf'}},vfs);
  return new Promise((resolve,reject)=>{
    const stream=pdf.getStream(),chunks=[];
    stream.on('error',reject);stream.on('data',part=>chunks.push(part));stream.on('end',()=>resolve(new Blob(chunks,{type:'application/pdf'})));stream.end();
  });
}
export async function showReport(panel,dialog,data){
  const m=model(data),toolbar=el('div',null,'report-actions'),status=el('span','Preparing download…');
  status.setAttribute('role','status');toolbar.append(status);panel.replaceChildren(toolbar,reportPage(m));
  async function prepare(){
    toolbar.replaceChildren(status);
    try{
      const blob=await createFile(m);if(!toolbar.isConnected||!dialog.open)return;
      const url=URL.createObjectURL(blob),link=el('a','Download PDF');link.href=url;
      link.download=(m.name.replace(/[^\p{L}\p{N} ._-]/gu,'').trim()||'Client')+' - onboarding.pdf';
      const open=el('a','View PDF in a new tab');open.href=url;open.target='_blank';open.rel='noopener';
      toolbar.replaceChildren(link,open);
      dialog.addEventListener('close',()=>URL.revokeObjectURL(url),{once:true});
    }catch{
      if(!toolbar.isConnected||!dialog.open)return;
      const retry=el('button','Retry PDF download');retry.type='button';retry.onclick=prepare;
      toolbar.replaceChildren(retry);
    }
  }
  await prepare();
}
