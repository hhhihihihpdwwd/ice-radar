// Documented bahnhoftafel.de API only. No credentials in published files.
import fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {attachNumbers,createDayIndex,trainNumber} from '../ice-physics.mjs';
import {fleetFingerprint,fleet} from '../ice-selection.mjs';
const minute=60000, ttl=4*3600000, source='bahnhoftafel.de · DB-Wagenreihung';
const norm=x=>String(x?.name??x??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const name=x=>norm(x).replace(/^berlinhbf(tief|oben|gl\d+\d*)$/,'berlinhbf').replace(/^hamburgaltonas$/,'hamburgaltona').replace(/^frankfurt(main|m)hbf$/,'frankfurthbf').replace(/^frankfurt(main|m)?flughafenfernb(ahnhof|f)$/,'frankfurtflughafenfern').replace(/^munchenhbfgl\d+$/,'munchenhbf').replace(/^bruxellesmidi$/,'brusselsmidi');
const time=x=>typeof x==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(x)?Date.parse(x):NaN;
const trainNo=x=>/^\d{1,5}$/.test(String(x??''))?String(x):null;
export function matchDeparture(p,i,departures){
 const s=p.stops[i],end=name(p.stops.at(-1).name),origin=name(p.stops[0].name),later=new Set(p.stops.slice(i+1).filter(x=>!x.technical).map(x=>name(x.name))),earlier=new Set(p.stops.slice(0,i).filter(x=>!x.technical).map(x=>name(x.name)));
 const known=p.number?.match(/^ICE (\d{1,5})$/)?.[1];
 const candidates=departures.filter(d=>{
  const n=trainNo(d.train?.number);
  return d.train?.category==='ICE'&&n&&(!known||n===known)&&!d.cancelled&&!d.departure?.cancelled&&name(d.station)===name(s.name)&&Math.abs(time(d.departure?.scheduled)-s.departure)<minute&&name(d.destination_scheduled||d.destination)===end&&(known||[...(d.via?.next||[]),...(d.via?.important||[])].some(x=>later.has(name(x)))||[...(d.via?.previous||[])].some(x=>earlier.has(name(x)))||!!d.origin&&name(d.origin)===origin);
 });
 const numbers=new Set(candidates.map(d=>String(d.train.number)));
 return numbers.size===1?candidates.find(d=>d.formation)||candidates[0]:null;
}
export function seriesFromFormation(f,number){
 if(String(f?.train)!=='ICE '+number||!Array.isArray(f.groups))return null;
 const matches=f.groups.filter(g=>String(g.number??'')===number||String(g.number??'')==='ICE '+number);
 const groups=matches.length?matches:f.groups;
 const set=new Set();
 for(const g of groups){
  const series=String(g.series??'').trim().toUpperCase().replace(/^BR\s*/,'').replace(/^(401|402|403|406|407|408|411|415|412|812)\.\d+$/,'$1');
  const model=String(g.model??'').trim().toUpperCase();
  if(series==='ICE-L'||series==='ICE L'||model==='ICE L'){set.add('L');continue;}
  if(Object.hasOwn(fleet,series))set.add(series);
  else if(series==='812')set.add('412');
  else if(!['193','101','102','147',''].includes(series))return null;
 }
 return set.size===1?[...set][0]:null;
}
export function matchArchive(p,runs){
 const stops=p.stops.filter(s=>!s.technical),first=stops[0],last=stops.at(-1),known=p.number?.match(/^ICE (\d{1,5})$/)?.[1];
 if(!first||!last||!Number.isFinite(last.arrival))return null;
 const matches=runs.filter(r=>r.train?.category==='ICE'&&trainNo(r.train.number)&&(!known||String(r.train.number)===known)&&r.date===p.date&&r.cancelled!=='full'&&name(r.origin)===name(first.name)&&name(r.destination)===name(last.name)&&Math.abs(time(r.departure)-first.departure)<minute&&Math.abs(time(r.arrival)-last.arrival)<minute);
 const ids=new Set(matches.map(r=>String(r.train.number)));if(ids.size!==1)return null;
 const r=matches.find(r=>Array.isArray(r.formation)&&r.formation.length)||matches[0],number=String(r.train.number);
 const series=seriesFromFormation({train:'ICE '+number,groups:r.formation},number);
 return {number:'ICE '+number,series,station:first.name};
}
async function main(){
 const now=Date.now(),key=process.env.BAHNHOFTAFEL_API_KEY?.trim();
 const read=async(p,fallback)=>{try{return JSON.parse(await fs.readFile(p,'utf8'));}catch{return fallback;}};
 const old=await read('ice-fleet.json',{assignments:{}}),t=await read('ice-timetable.json',null);
 if(!t)throw Error('Missing timetable');
 attachNumbers(t,await read('ice-numbers.json',{}));
 const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'});
 const dates=[...new Set([day.format(now),day.format(now-86400000)])];
 const profiles=createDayIndex(t,{}, {},dates).entries.filter(e=>e.end>=now-30*minute&&e.start<=now+120*minute).map(e=>({id:e.trip.id+'@'+e.date,number:trainNumber(e.trip,e.date).number,date:e.date,stops:e.trip.stops.map(s=>({id:s[1],name:t.stops[s[1]]?.name||'',arrival:e.origin+s[2]*1000,departure:e.origin+s[3]*1000,technical:String(s[4])==='1'&&String(s[5])==='1'}))}));
 const out={schema_version:1,source,status:key?'checking':'key_missing',checkedAt:now,assignments:{}};
 for(const p of profiles){const a=old.assignments?.[p.id];if(a?.source===source&&now-a.checkedAt<ttl&&a.fingerprint===fleetFingerprint(p)&&(!p.number||p.number===a.number))out.assignments[p.id]=a;}
 if(!key){console.log('BAHNHOFTAFEL_API_KEY not configured; no external calls.');await fs.writeFile('ice-fleet.json',JSON.stringify(out));return;}
 let blocked=false,calls=0,last=0;
 const memo=new Map();
 async function api(path,params={}){
  const url='https://developer.bahnhoftafel.de/v1/'+path+'?'+new URLSearchParams(params);
  if(memo.has(url))return memo.get(url);
  if(blocked||calls>=180||Date.now()-now>330000)return null;
  await new Promise(r=>setTimeout(r,Math.max(0,1250-(Date.now()-last))));last=Date.now();calls++;
  try{
   const r=await fetch(url,{headers:{Authorization:'Bearer '+key,Accept:'application/json'},signal:AbortSignal.timeout(10000),redirect:'error'});
   if([401,403,429].includes(r.status)){blocked=true;out.status='http_'+r.status;console.log('API stopped: HTTP '+r.status);return null;}
   if(!r.ok){memo.set(url,null);return null;}
   const data=await r.json();memo.set(url,data);return data;
  }catch{memo.set(url,null);return null;}
 }
 // Bulk archive matching first: exact service date, endpoints, departure and arrival.
 for(const date of dates){
  const runs=await api('archive/search',{date,category:'ICE',limit:'500'});
  if(!Array.isArray(runs))continue;
  for(const p of profiles.filter(p=>p.date===date)){
   const r=matchArchive(p,runs);if(!r)continue;
   const prior=out.assignments[p.id];if(prior?.number&&prior.number!==r.number)continue;
   if(prior?.series&&!r.series)continue;
   out.assignments[p.id]={...r,source,fingerprint:fleetFingerprint(p),checkedAt:Date.now()};
  }
 }
 console.log('After archive matching:',Object.keys(out.assignments).length);
 // Select hubs with the greatest number of uncovered journeys. Cache each board once.
 const stations=new Map();
 for(const p of profiles){
  if(out.assignments[p.id]?.series&&now-out.assignments[p.id].checkedAt<3*3600000)continue;
  p.stops.forEach((s,i)=>{if(s.technical||i===p.stops.length-1||s.departure<now-60*minute||s.departure>now+115*minute||!s.name)return;const k=name(s.name);if(!stations.has(k))stations.set(k,{name:s.name,items:[]});stations.get(k).items.push({p,i});});
 }
 // Separate number discovery from formation calls, otherwise big hubs consume the whole budget.
 const done=new Set(), discovered=new Map(), attempted=new Set();
 const save=(p,number,series,station)=>{
  const prior=out.assignments[p.id];
  if(prior?.number&&prior.number!==number)return false;
  if(prior?.series&&!series)return true;
  out.assignments[p.id]={series,number,source,station,fingerprint:fleetFingerprint(p),checkedAt:Date.now()};
  return true;
 };
 for(const p of profiles){
  if(out.assignments[p.id]?.number)discovered.set(p.id,{p,number:out.assignments[p.id].number,station:out.assignments[p.id].station});
  else if(p.number&&/^ICE \d{1,5}$/.test(p.number)){save(p,p.number,null,p.stops[0].name);discovered.set(p.id,{p,number:p.number,station:p.stops[0].name});}
 }
 const score=hub=>hub.items.filter(x=>!discovered.has(x.p.id)).length;
 while(!blocked&&calls<76&&Date.now()-now<150000){
  const choices=[...stations.entries()].filter(([k])=>!done.has(k)).sort((a,b)=>score(b[1])-score(a[1]));
  if(!choices.length||score(choices[0][1])===0)break;
  const [k,hub]=choices[0];done.add(k);
  const loc=await api('stations',{query:hub.name});if(!Array.isArray(loc))continue;
  const exact=loc.filter(x=>name(x)===k&&/^\d{7}$/.test(String(x.id)));
  if(exact.length!==1)continue;
  const board=await api('stations/'+exact[0].id+'/departures',{products:'long_distance',from:'-60',duration:'180',related:'true'});
  if(!Array.isArray(board?.departures)||board.source?.stale===true)continue;
  for(const {p,i} of hub.items){
   const d=matchDeparture(p,i,board.departures),f=d?.formation,n=trainNo(d?.train?.number);
   if(!n||!save(p,'ICE '+n,null,p.stops[i].name))continue;
   const safe=f&&f.category==='ICE'&&String(f.number)===n&&/^\d{7}$/.test(String(f.station))&&Math.abs(time(f.departure)-p.stops[i].departure)<minute;
   discovered.set(p.id,{p,number:'ICE '+n,station:p.stops[i].name,...(safe?{f}: {})});
  }
 }
 console.log('After train-number discovery:',Object.keys(out.assignments).length,'stations checked:',done.size);
 // Prioritize trains already moving, then upcoming ones. Reuse valid formations.
 const order=[...discovered.values()].filter(x=>!out.assignments[x.p.id]?.series||now-out.assignments[x.p.id].checkedAt>3*3600000).sort((a,b)=>Math.max(0,a.p.stops[0].departure-now)-Math.max(0,b.p.stops[0].departure-now));
 for(const {p,number,station,f} of order){
  if(blocked||calls>=180||Date.now()-now>330000)break;
  const n=number.slice(4);
  let result=null;
  if(f)result=await api('formation',{station:f.station,category:'ICE',number:n,departure:f.departure});
  let series=seriesFromFormation(result,n);
  if(!series&&!blocked){
   result=await api('trains/'+encodeURIComponent('ICE_'+n)+'/formation',{date:p.date});
   if(result?.date===p.date)series=seriesFromFormation(result,n);
  }
  if(series&&save(p,number,series,station))attempted.add(p.id);
 }
 if(!blocked)out.status='checked';
 console.log('API requests:',calls,'matched journeys:',Object.keys(out.assignments).length,'with series:',Object.values(out.assignments).filter(a=>a.series).length,'new formations:',attempted.size);
 await fs.writeFile('ice-fleet.json',JSON.stringify(out));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
