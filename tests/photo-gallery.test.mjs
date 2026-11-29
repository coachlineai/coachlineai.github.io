import test from 'node:test';
import assert from 'node:assert/strict';
import {fridayGroup,galleryItems} from '../progress/journey.js';
const day=e=>e.at.slice(0,10);
test('Friday starts a check-in week across years and leap days',()=>{
 for(const [date,friday] of [['2027-01-01','2027-01-01'],['2026-01-01','2025-12-26'],['2024-02-29','2024-02-23'],['2026-11-28','2026-11-27']])assert.equal(fridayGroup(date),friday);
});
test('latest twelve photos across all weeks, all earlier photos available in archive',()=>{
 const events=Array.from({length:13},(_,i)=>({id:i+1,kind:'progress',at:'2026-11-'+String(i+1).padStart(2,'0')+'T09:00:00Z'}));
 const data={events:[...events,{kind:'meal'}],baseline:true,baselineAt:'2026-10-05'};
 const result=galleryItems(data,day);
 assert.equal(result.total,14);assert.equal(result.items.length,12);assert.equal(result.items[0].id,13);
 assert.equal(galleryItems(data,day,true).items.at(-1).id,null);
 assert.equal(galleryItems({events:[],baseline:false},day).total,0);
 assert.equal(galleryItems({events:events.slice(0,12)},day).items.length,12);
});

test('starting and weekly views sort front, back, side, including sets submitted out of order',()=>{
 const events=['side','front','back'].flatMap((photoView,i)=>['starting','2026-11-27'].map((photoSet,j)=>({id:i*2+j+1,kind:'progress',photoView,photoSet,at:(j?'2026-11-28':'2026-11-22')+'T09:00:00Z'})));
 const gallery=galleryItems({events,baseline:true,baselineAt:'2026-11-22'},day);
 assert.equal(gallery.total,6);assert.deepEqual(gallery.items.map(x=>x.view),['front','back','side','front','back','side']);
});
