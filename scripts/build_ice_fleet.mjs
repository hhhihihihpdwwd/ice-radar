// Documented bahnhoftafel.de API only. No credentials in published files.
import fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {attachNumbers,createDayIndex,trainNumber} from '../ice-physics.mjs';
import {fleetFingerprint,fleet} from '../ice-selection.mjs';
const minute=60000, ttl=4*3600000, source='bahnhoftafel.de · DB-Wagenreihung';
const norm=x=>String(x?.name??x??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const name=x=>norm(x).replace(/^berlinhbf(tief|oben)$/,'berlinhbf').replace(/^hamburgaltonas$/,'hamburgaltona');
const time=x=>typeof x==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(x)?Date.parse(x):NaN;
const trainNo=x=>/^\d{1,5}$/.test(String(x??''))?String(x):null;
export function matchDeparture(p,i,departures){
 const s=p.stops[i],end=name(p.stops.at(-1).name),later=new Set(p.stops.slice(i+1).filter(x=>!x.technical).map(x=>name(x.name)));
 const known=p.number?.match(/^ICE (\d{1,5})$/)?.[1];
 const candidates=departures.filter(d=>{
  const n=trainNo(d.train?.number);
  return d.train?.category==='ICE'&&n&&(!known||n===known)&&!d.cancelled&&!d.departure?.cancelled&&name(d.station)===name(s.name)&&Math.abs(time(d.departure?.scheduled)-s.departure)<minute&&name(d.destination_scheduled||d.destination)===end&&(known||[...(d.via?.next||[]),...(d.via?.important||[])].some(x=>later.has(name(x))));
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
  const series=String(g.series??'').trim().toUpperCase().replace(/^BR\s*/,'');
  const model=String(g.model??'').trim().toUpperCase();
  if(series==='ICE-L'||series==='ICE L'||model==='ICE L'){set.add('L');continue;}
  if(Object.hasOwn(fleet,series))set.add(series);
  else if(series==='812')set.add('412');
  else if(!['193','101','102','147',''].includes(series))return null;
 }
 return set.size===1?[...set][0]:null;
}
async function main(){
 const now=Date.now(),key=process.env.BAHNHOFTAFEL_API_KEY?.trim();
 const read=async(p,fallback)=>{try{return JSON.parse(await fs.readFile(p,'utf8'));}catch{return fallback;}};
 const old=await read('ice-fleet.json',{assignments:{}}),t=await read('ice-timetable.json',null);
 if(!t)throw Error('Missing timetable');
 attachNumbers(t,await read('ice-numbers.json',{}));
 const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'});
 const dates=[...new Set([day.format(now),day.format(now-86400000)])];
 const profiles=createDayIndex(t,{}, {},dates).entries.filter(e=>e.end>=now-30*minute&&e.start<=now+120*minute).map(e=>({id:e.trip.id+'@'+e.date,number:trainNumber(e.trip,e.date).number,stops:e.trip.stops.map(s=>({id:s[1],name:t.stops[s[1]]?.name||'',departure:e.origin+s[3]*1000,technical:String(s[4])==='1'&&String(s[5])==='1'}))}));
 const out={schema_version:1,source,status:key?'checking':'key_missing',checkedAt:now,assignments:{}};
 for(const p of profiles){const a=old.assignments?.[p.id];if(a?.source===source&&now-a.checkedAt<ttl&&a.fingerprint===fleetFingerprint(p)&&(!p.number||p.number===a.number))out.assignments[p.id]=a;}
 if(!key){console.log('BAHNHOFTAFEL_API_KEY not configured; no external calls.');await fs.writeFile('ice-fleet.json',JSON.stringify(out));return;}
 let blocked=false,calls=0,last=0;
 const memo=new Map();
 async function api(path,params={}){
  const url='https://developer.bahnhoftafel.de/v1/'+path+'?'+new URLSearchParams(params);
  if(memo.has(url))return memo.get(url);
  if(blocked||calls>=100)return null;
  await new Promise(r=>setTimeout(r,Math.max(0,1250-(Date.now()-last))));last=Date.now();calls++;
  try{
   const r=await fetch(url,{headers:{Authorization:'Bearer '+key,Accept:'application/json'},signal:AbortSignal.timeout(10000),redirect:'error'});
   if([401,403,429].includes(r.status)){blocked=true;out.status='http_'+r.status;console.log('API stopped: HTTP '+r.status);return null;}
   if(!r.ok){memo.set(url,null);return null;}
   const data=await r.json();memo.set(url,data);return data;
  }catch{memo.set(url,null);return null;}
 }
 // Select hubs with the greatest number of uncovered journeys. Cache each board once.
 const stations=new Map();
 for(const p of profiles){
  if(out.assignments[p.id]&&now-out.assignments[p.id].checkedAt<90*minute)continue;
  p.stops.forEach((s,i)=>{if(s.technical||i===p.stops.length-1||s.departure<now-60*minute||s.departure>now+115*minute||!s.name)return;const k=name(s.name);if(!stations.has(k))stations.set(k,{name:s.name,items:[]});stations.get(k).items.push({p,i});});
 }
 const done=new Set(), attempted=new Set();
 while(!blocked&&calls<98){
  const choices=[...stations.entries()].filter(([k])=>!done.has(k)).sort((a,b)=>b[1].items.filter(x=>!attempted.has(x.p.id)).length-a[1].items.filter(x=>!attempted.has(x.p.id)).length);
  if(!choices.length)break;
  const [k,hub]=choices[0];done.add(k);
  if(!hub.items.some(x=>!attempted.has(x.p.id)))break;
  const loc=await api('stations',{query:hub.name});if(!Array.isArray(loc))continue;
  const exact=loc.filter(x=>name(x)===k&&/^\d{7}$/.test(String(x.id)));
  if(exact.length!==1)continue;
  const board=await api('stations/'+exact[0].id+'/departures',{products:'long_distance',from:'-60',duration:'180',related:'true'});
  if(!Array.isArray(board?.departures)||board.source?.stale===true)continue;
  for(const {p,i} of hub.items){
   if(blocked||calls>=100)break;
   if(attempted.has(p.id))continue;
   const d=matchDeparture(p,i,board.departures),f=d?.formation,n=trainNo(d?.train?.number);
   if(!f||!n||f.category!=='ICE'||String(f.number)!==n||! /^\d{7}$/.test(String(f.station))||Math.abs(time(f.departure)-p.stops[i].departure)>=minute||!Number.isFinite(time(f.departure)))continue;
   const data=await api('formation',{station:f.station,category:'ICE',number:n,departure:f.departure});
   const series=seriesFromFormation(data,n);if(!series)continue;
   attempted.add(p.id);
   out.assignments[p.id]={series,number:'ICE '+n,source,station:p.stops[i].name,fingerprint:fleetFingerprint(p),checkedAt:Date.now()};
  }
 }
 if(!blocked)out.status='checked';
 console.log('API requests:',calls,'matched journeys:',Object.keys(out.assignments).length,'new:',attempted.size);
 await fs.writeFile('ice-fleet.json',JSON.stringify(out));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
