import assert from 'node:assert/strict';
import test from 'node:test';
import {findGymLocations,groundedPlaces,gymConversation} from '../supabase/functions/coach-inbound/gym-locations.ts';
import {startingPhotoClose} from '../supabase/functions/coach-inbound/voice-note.ts';

const branches=[{name:'Fusion Gyms Grant Avenue',address:'2801 Grant Ave, Philadelphia, PA',id:'grant'},
  {name:'Fusion Gyms South Philadelphia',address:'2425 S 24th St, Philadelphia, PA',id:'south'}];
const decide=result=>async()=>result;
const unused=()=>{throw Error('Unexpected provider request')};

test('gym search texts matching addresses and waits for a branch and a starting point',async()=>{
  const list=await gymConversation('Can you list Fusion gyms in Philly?',{},'active',decide({action:'search',query:'Fusion Gyms',area:'Philadelphia'}),async query=>{
    assert.equal(query,'Fusion Gyms, Philadelphia');return branches;
  });
  assert.match(list.gymText,/1\. Fusion Gyms Grant Avenue\n2801 Grant Ave/);
  assert.match(list.gymText,/2\. Fusion Gyms South Philadelphia\n2425/);
  assert.equal(list.gymLink,undefined);assert.equal(list.message,undefined);
  const unsure=await gymConversation('not sure',list.preferences,'active',decide({action:'clarify'}),unused);
  assert.equal(unsure.gymLink,undefined);
  const pick=await gymConversation('2',list.preferences,'active',unused,unused);
  assert.equal(pick.gymLink,undefined);assert.match(pick.message,/Where are you starting/);
  const current=await gymConversation('use my current location',pick.preferences,'active',unused,unused);
  const map=new URL(current.gymLink);assert.equal(map.origin,'https://www.google.com');
  assert.equal(map.searchParams.get('destination_place_id'),'south');assert.equal(map.searchParams.has('origin'),false);
  const landmark=await gymConversation('from City Hall',pick.preferences,'active',decide({action:'landmark',origin:'Philadelphia City Hall'}),unused);
  assert.equal(new URL(landmark.gymLink).searchParams.get('origin'),'Philadelphia City Hall');
  assert.deepEqual(landmark.preferences,{gymLookup:null});
});
test('missing areas and unmatched searches never produce a made-up route',async()=>{
  let seen=false;
  const area=await gymConversation('I don’t know which one',{},'photo',async parts=>{
    seen=JSON.parse(parts[0].text).context.length===1;return {action:'search',query:'Fusion Gyms'};
  },unused,async()=>[{answer:'Which Fusion gym?'}]);
  assert.ok(seen);assert.equal(area.preferences.gymLookup.phase,'area');
  const empty=await gymConversation('Philly',area.preferences,'photo',decide({action:'search',query:'Fusion Gyms',area:'Philly'}),async()=>[]);
  assert.match(empty.message,/couldn’t verify/);assert.match(empty.gymLink,/maps\/search/);
  assert.equal(await gymConversation('Can I stretch my quads?',{},'photo',unused,unused),null);
});
test('only Maps-supported addresses tied to one place can enter the list',()=>{
  const maps={title:'East Gym',placeId:'places/east'};
  const candidate={groundingMetadata:{groundingChunks:[{maps},{maps}],groundingSupports:[
    {segment:{text:'East Gym | 12 Fourth St, Baltimore, MD'},groundingChunkIndices:[0]},
    {segment:{text:'Unverified | 999 Unknown St, City'},groundingChunkIndices:[]},
    {segment:{text:'Ambiguous | 4 First St, City'},groundingChunkIndices:[0,1]}]}};
  assert.deepEqual(groundedPlaces(candidate),[{name:'East Gym',address:'12 Fourth St, Baltimore, MD',id:'east'}]);
});
test('location provider outages retain both verified Philadelphia branches',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response('{}',{status:503}));
  globalThis.Deno={env:{get:()=>undefined}};t.after(()=>{delete globalThis.Deno});
  const result=await findGymLocations('Fusion Gyms, Philly');
  assert.deepEqual(result.map(p=>p.name),branches.map(p=>p.name));
  assert.deepEqual(await findGymLocations('Unknown Gym, Philly'),[]);
});
test('voice closings use only missing views and stop when the set is complete',()=>{
  assert.ok(startingPhotoClose(['back','side']).endsWith('back and side photos.'));
  assert.doesNotMatch(startingPhotoClose(['back','side']),/front/);
  assert.match(startingPhotoClose(['side'],'es'),/la de perfil\.$/);assert.match(startingPhotoClose(['back'],'fr'),/de dos\.$/);
  assert.equal(startingPhotoClose([]),'');
});
