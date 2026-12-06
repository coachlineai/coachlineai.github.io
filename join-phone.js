import {getCountries,getCountryCallingCode,parsePhoneNumberFromString} from 'libphonenumber-js/min';

export function countryOptions(){
  const names=new Intl.DisplayNames(['en'],{type:'region'});
  return getCountries().map(country=>({
    country,name:names.of(country),dial:getCountryCallingCode(country)
  })).sort((a,b)=>a.name.localeCompare(b.name,'en'));
}

export function registrationNumber(country,value){
  const text=value.trim();
  if(!text || !/^[+\d\s().-]+$/.test(text))return null;
  const phone=parsePhoneNumberFromString(text,{defaultCountry:country,extract:false});
  if(!phone || phone.countryCallingCode!==getCountryCallingCode(country) || !phone.isPossible())return null;
  return /^\+[1-9]\d{7,14}$/.test(phone.number)?phone.number:null;
}
