// ICE Radar 0.9 — selection geometry, cab-inspired instruments and verified fleet identity.
import {motionAt,pointAt} from './ice-physics.mjs';
const EARTH=6371008.8, rad=Math.PI/180;
const distance=(a,b)=>EARTH*Math.hypot((b[0]-a[0])*rad*Math.cos((a[1]+b[1])*rad/2),(b[1]-a[1])*rad);
const valid=g=>Array.isArray(g)&&g.length>=2&&g.every(p=>Array.isArray(p)&&Number.isFinite(p[0])&&Number.isFinite(p[1]));
const cache=new WeakMap();
export function splitLeg(leg,metres){
 const g=leg.geometry;
 let c=cache.get(leg);if(!c){c=[0];for(let i=1;i<g.length;i++)c.push(c[i-1]+distance(g[i-1],g[i]));cache.set(leg,c);}
 if(metres<=0)return [[],g];
 if(metres>=c.at(-1))return [g,[]];
 let lo=0,hi=c.length-1;while(lo+1<hi){const mid=(lo+hi)>>1;if(c[mid]<=metres)lo=mid;else hi=mid;}
 const p=pointAt(leg,metres),cut=[p.lon,p.lat];
 return [[...g.slice(0,lo+1),cut],[cut,...g.slice(lo+1)]];
}
export const emptyRoute=()=>({type:'FeatureCollection',features:[]});
export function selectedRoute(entry,now,routes,motion){
 const data=emptyRoute();let missing=0; if(!entry)return {data,missing};
 const s=entry.trip.stops,t=(now-entry.origin)/1000;
 const add=(g,phase)=>{if(g.length>=2)data.features.push({type:'Feature',properties:{phase},geometry:{type:'LineString',coordinates:g}});};
 for(let i=0;i<s.length-1;i++){
  const a=s[i],b=s[i+1],id=routes.lookup[a[1]]?.[b[1]],leg=routes.legs[id];
  if(!leg||!valid(leg.geometry)){missing++;continue;}
  if(t>=b[2])add(leg.geometry,'passed');
  else if(t<=a[3])add(leg.geometry,'ahead');
  else {const p=motion.profiles[id]?.[String(b[2]-a[3])];if(!p){missing++;continue;}const [past,future]=splitLeg(leg,motionAt(p,t-a[3]).metres);add(past,'passed');add(future,'ahead');}
 }
 return {data,missing};
}
export function attachSelectedRoute(map){
 const id='ice-journey-route';map.addSource(id,{type:'geojson',data:emptyRoute(),tolerance:.45,maxzoom:14});
 for(const [suffix,paint] of [
  ['outline',{'line-color':'#091726','line-width':7,'line-opacity':.95}],
  ['passed',{'line-color':'#347bc1','line-width':4.5,'line-opacity':1}],
  ['ahead',{'line-color':'#72d5ff','line-width':4.5,'line-opacity':1}]
 ]){
  map.addLayer({id:id+'-'+suffix,type:'line',source:id,...(suffix==='outline'?{}:{filter:['==',['get','phase'],suffix]}),layout:{'line-cap':'round','line-join':'round'},paint},'ice-selection');
 }
 let previousId=null,last=0;
 function update(profile){
  const source=map.getSource(id);if(!source)return;
  if(!profile?.route){source.setData(emptyRoute());previousId=null;return;}
  const now=Date.now();if(previousId===profile.id&&now-last<750)return;
  source.setData(profile.route.data);previousId=profile.id;last=now;
 }
 return {update,clear(){update(null);},fit(profile){
  const coords=profile?.route?.data?.features.flatMap(f=>f.geometry.coordinates)||[];if(!coords.length)return;
  const b=coords.reduce((a,p)=>[Math.min(a[0],p[0]),Math.min(a[1],p[1]),Math.max(a[2],p[0]),Math.max(a[3],p[1])],[180,90,-180,-90]);
  const mobile=innerWidth<=600;
  map.fitBounds([[b[0],b[1]],[b[2],b[3]]],{padding:mobile?{top:155,bottom:Math.round(innerHeight*.48),left:22,right:65}:{top:105,bottom:65,left:Math.min(410,Math.round(innerWidth*.45)),right:75},maxZoom:12,duration:matchMedia('(prefers-reduced-motion: reduce)').matches?0:450});
 }};
}
const SVG='http://www.w3.org/2000/svg';
const point=(r,a)=>[100+r*Math.sin(a*Math.PI/180),100-r*Math.cos(a*Math.PI/180)];
const arc=(r,a,b)=>{const p=point(r,a),q=point(r,b);return 'M '+p.join(' ')+' A '+r+' '+r+' 0 '+(b-a>180?1:0)+' 1 '+q.join(' ');};
export function createCabGauge(){
 const svg=document.createElementNS(SVG,'svg');svg.setAttribute('viewBox','0 0 200 176');svg.setAttribute('role','img');svg.setAttribute('aria-label','Berechnete Geschwindigkeit');
 const el=(tag,attrs,parent=svg)=>{const e=document.createElementNS(SVG,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);parent.append(e);return e;};
 el('circle',{cx:100,cy:100,r:89,fill:'#07131d',stroke:'#273d50','stroke-width':1});
 el('path',{d:arc(79,-135,135),fill:'none',stroke:'#385266','stroke-width':3});
 for(let v=0;v<=350;v+=10){
  const a=-135+270*v/350,major=v%50===0,p=point(76,a),q=point(major?65:70,a);
  el('line',{x1:p[0],y1:p[1],x2:q[0],y2:q[1],stroke:major?'#d8e6ed':'#768c9b','stroke-width':major?1.6:.85});
  if(major){const n=point(54,a);const t=el('text',{x:n[0],y:n[1]+3,fill:'#c8dce8','font-size':10,'text-anchor':'middle','font-family':'inherit'});t.textContent=v;}
 }
 const needle=el('g',{transform:'rotate(-135 100 100)'});
 el('path',{d:'M 97 108 L 99 23 L 101 23 L 103 108 Z',fill:'#e5f4fc'},needle);
 el('circle',{cx:100,cy:100,r:5,fill:'#d7edf8'});
 const value=el('text',{x:100,y:145,fill:'#f1f8fe','font-size':28,'font-weight':650,'text-anchor':'middle','font-family':'inherit'});value.textContent='–';
 const unit=el('text',{x:100,y:159,fill:'#91adbf','font-size':10,'text-anchor':'middle'});unit.textContent='km/h';
 return {svg,set(speed){const valid=Number.isFinite(speed)&&speed>=0;needle.style.display=valid?'':'none';if(valid)needle.setAttribute('transform','rotate('+(-135+270*Math.min(speed,350)/350)+' 100 100)');value.textContent=valid?Math.round(speed):'–';svg.setAttribute('aria-label',valid?'Berechnete Geschwindigkeit '+Math.round(speed)+' Kilometer pro Stunde':'Geschwindigkeit nicht verfügbar');}};
}
export const fleet={
 '401':{name:'ICE 1',series:'401',file:'ICE 1.jpg'},
 '402':{name:'ICE 2',series:'402',file:'ICE 2 Wuppertal in Calberlah.jpg'},
 '403':{name:'ICE 3',series:'403',file:'L06 598 Bf Pratau, 403 xxx.jpg'},
 '406':{name:'ICE 3M',series:'406',file:'DBAG ICE 3M Tz 4606 Amsterdam Centraal.jpg'},
 '407':{name:'ICE 3 · Velaro D',series:'407',file:'ICE Velaro D Köln Hauptbahnhof 2015-12-17-03.JPG'},
 '408':{name:'ICE 3neo',series:'408',file:'ICE 3neo in Pasing 2.jpg'},
 '411':{name:'ICE T',series:'411',file:'ICE-T Neigung.jpg'},
 '415':{name:'ICE T',series:'415',file:'LR25 Vereinigung ICE T.jpg'},
 '412':{name:'ICE 4',series:'412',file:'ICE 4.jpg'},
 'L':{name:'ICE L',series:'Talgo 230',file:'ICE L in Westerland.jpg'}
};
export function formationSeries(data,number){
 const groups=Array.isArray(data?.groups)?data.groups:[];
 const found=new Set();
 const codes='401|402|403|406|407|408|411|415|412|812';
 const norm=s=>s==='812'?'412':s;
 for(const g of groups){
  if(g.transport?.category!=='ICE'||String(g.transport?.number)!==String(number))continue;
  for(const v of g.vehicles||[]){
   const ct=String(v.type?.constructionType||'').toUpperCase();
   const m=ct.match(new RegExp('^I('+codes+')\\d$'))||ct.match(new RegExp('^I\\d('+codes+')$'));
   if(m)found.add(norm(m[1]));
   const evn=String(v.vehicleID||'').replace(/[\s-]/g,'');
   if(/^9380\d{8}$/.test(evn)){const n=evn.slice(5,8);if(fleet[n]||n==='812')found.add(norm(n));}
   if(/^R89\d{2}$/.test(ct))found.add('L');
  }
 }
 return found.size===1?[...found][0]:null;
}
const localFmt=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const local=ms=>localFmt.format(new Date(ms)).replace(' ','T');
const norm=s=>String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]/g,'');
const hosts=['https://www.bahn.de/web/api/','https://int.bahn.de/web/api/'];
async function get(path,params){
 for(const host of hosts){try{const r=await fetch(host+path+'?'+new URLSearchParams(params),{signal:AbortSignal.timeout(6500),headers:{Accept:'application/json','Accept-Language':'de-DE,de;q=0.9'}});if(r.ok)return await r.json();if([401,403,429].includes(r.status))return null;}catch{}}
 return null;
}
const requests=new Map();
export async function lookupFleet(p,{now=Date.now(),fetchJson=get}={}){
 const candidates=p.stops.filter((s,i)=>!s.technical&&i<p.stops.length-1&&Math.abs(s.departure-now)<3*3600000).sort((a,b)=>Math.abs(a.departure-now)-Math.abs(b.departure-now)).slice(0,2);
 for(const stop of candidates){
  const raw=await fetchJson('reiseloesung/orte',{suchbegriff:stop.name,typ:'ALL',limit:'10'});
  const locations=Array.isArray(raw)?raw:raw?.locations||raw?.orte||[];
  const loc=locations.find(x=>norm(x.name)===norm(stop.name)&&x.id&&/^\d{7}$/.test(String(x.extId||x.evaNumber||'')));
  if(!loc)continue;
  const eva=String(loc.extId||loc.evaNumber),at=local(stop.departure-4*60000);
  const known=p.number?.match(/^ICE (\d{1,5})$/)?.[1];
  let number=known;
  if(!number){
   const b=await fetchJson('reiseloesung/abfahrten',{datum:at.slice(0,10),zeit:at.slice(11),ortExtId:eva,ortId:loc.id,mitVias:'true',maxVias:'8','verkehrsmittel[]':'ICE'});
   const last=norm(p.stops.at(-1).name),i=p.stops.indexOf(stop),later=new Set(p.stops.slice(i+1).filter(x=>!x.technical).map(x=>norm(x.name)));
   const exact=(b?.entries||[]).filter(x=>String(x.zeit||'').slice(0,16)===local(stop.departure).slice(0,16)&&norm(x.terminus)===last&&Array.isArray(x.ueber)&&x.ueber.some(v=>later.has(norm(v)))&&/^ICE \d{1,5}$/.test(x.verkehrmittel?.mittelText||''));
   const ns=[...new Set(exact.map(x=>x.verkehrmittel.mittelText.slice(4)))];if(ns.length!==1)continue;number=ns[0];
  }
  const f=await fetchJson('reisebegleitung/wagenreihung/vehicle-sequence',{administrationId:'80',category:'ICE',date:p.date,evaNumber:eva,number,time:new Date(stop.departure).toISOString()});
  const series=formationSeries(f,number);if(series)return {series,number:'ICE '+number,source:'DB-Wagenreihung',station:stop.name};
 }
 return null;
}
export function fleetFingerprint(p){return JSON.stringify(p.stops.map(s=>[s.id,s.name,s.departure,!!s.technical]));}
let snapshot;
async function cachedFleet(p){
 try{
  snapshot??=fetch(new URL('./ice-fleet.json',import.meta.url),{signal:AbortSignal.timeout(3000)}).then(r=>r.ok?r.json():null).catch(()=>null);
  const data=await snapshot,r=data?.assignments?.[p.id];
  if(data?.schema_version!==1||!r||r.fingerprint!==fleetFingerprint(p)||Date.now()-r.checkedAt>8*3600000||r.checkedAt>Date.now()+60000||!Object.hasOwn(fleet,r.series)||!/^ICE [0-9]{1,5}$/.test(r.number)||r.source!=='DB-Wagenreihung'||(p.number&&p.number!==r.number))return null;
  return r;
 }catch{return null;}
}
export function resolveFleet(p){
 const prev=requests.get(p.id);
 if(!prev||Date.now()-prev.at>300000){const task=(async()=>await cachedFleet(p)||await lookupFleet(p))().catch(()=>null);requests.set(p.id,{task,at:Date.now()});if(requests.size>40)requests.delete(requests.keys().next().value);}
 return requests.get(p.id).task;
}
const photos=new Map();
export async function fleetPhoto(series){
 const f=fleet[series];if(!f?.file)return null;
 if(!photos.has(series))photos.set(series,(async()=>{
  try{
   const url='https://commons.wikimedia.org/w/api.php?'+new URLSearchParams({action:'query',titles:'File:'+f.file,prop:'imageinfo',iiprop:'url|extmetadata',iiurlwidth:'640',format:'json',origin:'*'});
   const r=await fetch(url,{signal:AbortSignal.timeout(8000)});if(!r.ok)return null;
   const data=await r.json(),info=Object.values(data.query?.pages||{})[0]?.imageinfo?.[0];if(!info?.thumburl||!info.descriptionurl)return null;
   const plain=s=>new DOMParser().parseFromString(String(s||''),'text/html').body.textContent.trim();
   const artist=plain(info.extmetadata?.Artist?.value),license=plain(info.extmetadata?.LicenseShortName?.value);
   if(!artist||!license)return null;
   return {url:info.thumburl,source:info.descriptionurl,credit:artist+' · '+license};
  }catch{return null;}
 })());
 return photos.get(series);
}
