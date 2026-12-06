import assert from 'node:assert/strict';
import test from 'node:test';
import {countryOptions,registrationNumber} from '../vendor/join-phone.js';

test('registration submits a single international number for local and pasted input',()=>{
  for(const [country,input,expected] of [
    ['US','(202) 555-0123','+12025550123'],['CA','416 555 0123','+14165550123'],
    ['GB','07700 900123','+447700900123'],['FR','06 12 34 56 78','+33612345678'],
    ['IT','02 36618 300','+390236618300'],['US','+1 202-555-0123','+12025550123'],
    ['US','',''],['US','123',''],['US','+44 7700 900123',''],['US','2025550123 ext 7','']
  ])assert.equal(registrationNumber(country,input),expected||null);
  assert.ok(countryOptions().some(({country,dial})=>country==='NG' && dial==='234'));
});
