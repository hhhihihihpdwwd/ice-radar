import fs from 'node:fs/promises';
import {attachNumbers,createDayIndex,trainNumber} from '../ice-physics.mjs';
import {lookupFleet,fleetFingerprint} from '../ice-selection.mjs';
const now=Date.now(),out={schema_version:1,assignments:{}};
let budget=24,blocked=false;
const deadline=now+65000;
async function fetchJson(path,params){
 if(blocked||budget<=0||Date.now()>deadline)return null;
 budget--;
 try{
  const r=await fetch('https://www.bahn.de/web/api/'+path+'?'+new URLSearchParams(params),{signal:AbortSignal.timeout(4000),headers:{Accept:'application/json','Accept-Language':'de-DE,de;q=0.9'}});
  if([401,403,429].includes(r.status)){blocked=true;console.log('Vehicle source unavailable:',r.status);return null;}
  return r.ok?await r.json():null;
 }catch{return null;}
}
try{
 const t=JSON.parse(await fs.readFile('ice-timetable.json','utf8'));
 attachNumbers(t,JSON.parse(await fs.readFile('ice-numbers.json','utf8')));
 const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'});
 const dates=[...new Set([day.format(now),day.format(now-86400000)])];
 const entries=createDayIndex(t,{}, {},dates).entries.filter(e=>e.end>=now&&e.start<=now+3*3600000);
 const profiles=entries.map(e=>({id:e.trip.id+'@'+e.date,date:e.date,number:trainNumber(e.trip,e.date).number,stops:e.trip.stops.map(s=>({id:s[1],name:t.stops[s[1]]?.name||'',departure:e.origin+s[3]*1000,technical:String(s[4])==='1'&&String(s[5])==='1'}))})).sort((a,b)=>Number(!!b.number)-Number(!!a.number));
 for(const p of profiles.slice(0,12)){
  if(blocked||budget<=0||Date.now()>deadline)break;
  const r=await lookupFleet(p,{now,fetchJson});
  if(r)out.assignments[p.id]={...r,fingerprint:fleetFingerprint(p),checkedAt:Date.now()};
 }
}catch(e){console.warn('Optional fleet snapshot:',e.message);}
await fs.writeFile('ice-fleet.json',JSON.stringify(out));
console.log('Verified vehicle records:',Object.keys(out.assignments).length);
