// ICE Radar 0.7 — one WebGL symbol layer, background position calculations.
import {createDayIndex,attachNumbers} from './ice-physics.mjs';
import {journeyProfile,createProfilePanel} from './ice-profile.mjs';
import {attachSelectedRoute,getFleetSnapshot,verifiedFleet,fleetFingerprint} from './ice-selection.mjs';
const dateFormat=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'});
const hourFormat=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Berlin',hour:'2-digit',hourCycle:'h23'});
const dayAt=ms=>{const p=Object.fromEntries(dateFormat.formatToParts(ms).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day;};
export function serviceDates(ms){
  const [y,m,d]=dayAt(ms).split('-').map(Number);
  return [-2,-1,0].map(offset=>new Date(Date.UTC(y,m-1,d+offset)).toISOString().slice(0,10));
}
export function frame(index,now){
  const active=index.entries.filter(e=>now>=e.start&&now<=e.end).length;
  const seen=new Set(),positions=[];
  for(const p of index.at(now)){
    if(seen.has(p.id)||!Number.isFinite(p.lon)||!Number.isFinite(p.lat)||Math.abs(p.lon)>180||Math.abs(p.lat)>90||!Number.isFinite(p.speedKmh))continue;
    seen.add(p.id);positions.push(p);
  }
  return {active,positions};
}
export function featureCollection(positions,identified=new Map()){
  return {type:'FeatureCollection',features:positions.map(p=>({type:'Feature',id:p.id,geometry:{type:'Point',coordinates:[p.lon,p.lat]},properties:{id:p.id,identified:identified.get(p.id)?.series?1:0,number:identified.get(p.id)?.number||(['trip_short_name','swiss_gtfs'].includes(p.numberSource)&&p.number?p.number:''),bearing:p.bearing??0,state:p.state,quality:p.quality,speed:Math.round(p.speedKmh),sprite:p.state==='station'?'minimal-stop':'minimal-moving'}}))};
}
// Crisp 2D radar symbol: circle with a small north-facing directional tip.
export function minimalSprite(stopped=false){
  const canvas=document.createElement('canvas');canvas.width=48;canvas.height=48;
  const c=canvas.getContext('2d');
  c.clearRect(0,0,48,48);
  c.fillStyle='#f1f6fc';c.strokeStyle='#101e2a';c.lineWidth=3.5;
  c.lineJoin='round';
  c.beginPath();c.arc(24,25,11,0,Math.PI*2);c.fill();c.stroke();
  if(!stopped){c.beginPath();c.moveTo(24,3);c.lineTo(31,13);c.lineTo(17,13);c.closePath();c.stroke();c.fill();}
  return c.getImageData(0,0,48,48);
}
const empty=()=>featureCollection([]);
const workerContext=typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope;
if(workerContext){
  let timetable,routes,motion,index,indexDay,status,validDay=false,entryById=new Map(),loading=null;
  async function get(name){
    const r=await fetch(new URL(name,import.meta.url),{cache:'no-cache',signal:AbortSignal.timeout(45000)});
    if(!r.ok)throw Error(name+' HTTP '+r.status);
    return r.arrayBuffer();
  }
  const parse=b=>JSON.parse(new TextDecoder().decode(b));
  async function hash(b){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');}
  async function load(){
    if(loading)return loading;
    loading=(async()=>{
      const [tb,rb,mb,sb]=await Promise.all(['ice-timetable.json','ice-route-legs.json','ice-motion.json','ice-motion-status.json'].map(get));
      const [th,rh,mh]=await Promise.all([tb,rb,mb].map(hash));
      const t=parse(tb),r=parse(rb),m=parse(mb),s=parse(sb);
      if(t.schema_version!==1||r.schema_version!==1||m.schema_version!==1||s.sha256!==mh||s.timetable_sha256!==th||s.routes_sha256!==rh||r.timetable_sha256!==th||m.timetable_sha256!==th||m.routes_sha256!==rh)throw Error('Inkonsistenter Fahrplan-Datenstand');
      if(!t.trips.length||!Object.keys(m.profiles).length)throw Error('Leere Simulation');
      try{const [nb,ns]=await Promise.all([get('ice-numbers.json'),get('ice-number-status.json')]);const n=parse(nb),v=parse(ns);if(n.timetable_sha256===th&&v.timetable_sha256===th&&v.sha256===await hash(nb))attachNumbers(t,n);else console.warn('Number snapshot does not match timetable');}catch(e){console.warn('Number enrichment unavailable:',e);}
      timetable=t;routes=r;motion=m;status=s;index=null;indexDay=null;
    })();
    try{await loading;}finally{loading=null;}
  }
  self.onmessage=async e=>{
    const {type,now,request,selected}=e.data;
    try{
      if(type==='init'||type==='refresh'){await load();self.postMessage({type:'ready',status});return;}
      if(!['tick','profile'].includes(type)||!timetable)return;
      const day=dayAt(now);
      if(day!==indexDay){index=createDayIndex(timetable,routes,motion,serviceDates(now));indexDay=day;validDay=timetable.trips.some(t=>t.days.includes(day));entryById=new Map(index.entries.map(e=>[e.trip.id+'@'+e.date,e]));self.postMessage({type:'fingerprints',entries:index.entries.map(e=>[e.trip.id+'@'+e.date,fleetFingerprint({stops:e.trip.stops.map(s=>({id:s[1],name:timetable.stops[s[1]]?.name||'Unbekannter Fahrplanpunkt',departure:e.origin+s[3]*1000,technical:String(s[4])==='1'&&String(s[5])==='1'}))})])});}
      const profile=selected?journeyProfile(entryById.get(selected),now,timetable,routes,motion):null;
      if(type==='profile'){self.postMessage({type:'profile',selected,profile});return;}
      const result=frame(index,now);
      self.postMessage({type:'frame',request,validDay,active:result.active,positions:result.positions,day,selected,profile});
    }catch(error){self.postMessage({type:'error',request,message:String(error?.message||error),retained:!!timetable});}
  };
}

export function startTrainLayer(map,statusElement,{reduced=false}={}){
  const statusText=statusElement.querySelector('[data-train-status]');
  const dot=statusElement.querySelector('[data-train-dot]');
  const setStatus=(label,state,title)=>{statusText.textContent=label;dot.dataset.state=state;statusElement.title=title||label;};
  map.addImage('minimal-moving',minimalSprite(false),{pixelRatio:3});
  map.addImage('minimal-stop',minimalSprite(true),{pixelRatio:3});
  map.addSource('ice-trains',{type:'geojson',data:empty(),maxzoom:14,buffer:32,promoteId:'id'});
  map.addLayer({id:'ice-selection',type:'circle',source:'ice-trains',filter:['==',['get','id'],''],paint:{'circle-radius':10,'circle-color':'#143a51','circle-opacity':.7,'circle-stroke-color':'#98ddff','circle-stroke-width':1.4}});
  map.addLayer({id:'ice-trains',type:'symbol',source:'ice-trains',layout:{
    'icon-image':['get','sprite'],
    'icon-size':['interpolate',['linear'],['zoom'],3,.70,6,.90,9,1.10,13,1.35,17,1.55],
    'icon-rotate':['get','bearing'],'icon-rotation-alignment':'map','icon-pitch-alignment':'map',
    'icon-allow-overlap':true,'icon-ignore-placement':true,'icon-padding':0
  },paint:{'icon-opacity':.98}});
  map.addLayer({id:'ice-identified',type:'circle',source:'ice-trains',filter:['==',['get','identified'],1],paint:{'circle-radius':8,'circle-color':'#75d9ff','circle-opacity':.14,'circle-stroke-color':'#75d9ff','circle-stroke-width':1.2}},'ice-trains');
  let selected=null, fingerprints=new Map(),fleetData=null,lastFleetFetch=0;
  const journey=attachSelectedRoute(map);
  function closeProfile(){selected=null;panel.hide();journey.clear();map.setFilter('ice-selection',['==',['get','id'],'']);}
  const panel=createProfilePanel(closeProfile,p=>journey.fit(p));
  function showProfile(p){panel.render(p);journey.update(p);}
  const escape=e=>{if(e.key==='Escape'&&selected)closeProfile();};
  document.addEventListener('keydown',escape);
  map.on('mouseenter','ice-trains',()=>{map.getCanvas().style.cursor='pointer';});
  map.on('mouseleave','ice-trains',()=>{map.getCanvas().style.cursor='';});
  map.on('click','ice-trains',e=>{
    const feature=e.features?.[0];if(!feature||!available)return;
    const id=feature.properties.id;
    if(id===selected){closeProfile();return;}
    selected=id;journey.clear();panel.showLoading();map.setFilter('ice-selection',['==',['get','id'],id]);
    worker.postMessage({type:'profile',selected,now:Date.now()});
  });
  let worker,available=false,pending=false,refreshing=false,timer=null,seq=0,lastDay=null,refreshDay=null,lastFrame=null,closed=false;
  const details=()=> 'Berechnete Positionen nach Sollfahrplan. Keine GPS-Daten. Fehlende oder unplausible Teilstrecken werden ausgeblendet.';
  function schedule(delay){clearTimeout(timer);if(!closed&&!document.hidden)timer=setTimeout(tick,delay);}
  function tick(){
    if(closed||document.hidden||!available||pending||refreshing)return;
    const now=Date.now(),day=dayAt(now);
    // Refresh a long-running tab once per new Berlin calendar day after 05:00.
    const hour=Number(hourFormat.format(now));
    if(day!==refreshDay&&hour>=5){refreshDay=day;refreshing=true;worker.postMessage({type:'refresh'});return;}
    pending=true;worker.postMessage({type:'tick',now,request:++seq,selected});
  }
  function failed(msg,retained){
    pending=false;refreshing=false;
    if(retained&&available){setStatus('Datencheck fehlgeschlagen','warning',details()+' '+msg);schedule(1000);return;}
    available=false;map.getSource('ice-trains')?.setData(empty());
    setStatus('Simulation nicht verfügbar','error',msg+' · Seite neu laden.');
  }
  setStatus('Simulation lädt …','loading');
  try{worker=new Worker(new URL(import.meta.url),{type:'module',name:'ice-position-worker'});}
  catch(e){failed(String(e),false);document.removeEventListener('keydown',escape);panel.destroy();return ()=>{};}
  worker.onmessage=e=>{
    const m=e.data;if(closed)return;
    if(m.type==='ready'){available=true;refreshing=false;pending=false;refreshDay=Number(hourFormat.format(Date.now()))>=5?dayAt(Date.now()):null;setStatus('Fahrplansimulation','ready',details());schedule(0);return;}
    if(m.type==='fingerprints'){fingerprints=new Map(m.entries);return;}
    if(m.type==='error'){failed(m.message,m.retained);return;}
    if(m.type==='profile'){if(selected&&m.selected===selected)showProfile(m.profile);return;}
    if(m.type!=='frame'||m.request!==seq)return;
    pending=false;lastDay=m.day;lastFrame=m;
    if(document.hidden)return;
    if(Date.now()-lastFleetFetch>60000){lastFleetFetch=Date.now();getFleetSnapshot().then(d=>{fleetData=d;});}
    const identified=new Map();for(const p of m.positions){const r=verifiedFleet(fleetData,p.id,fingerprints.get(p.id),p.number);if(r)identified.set(p.id,r);}
    map.getSource('ice-trains')?.setData(featureCollection(m.positions,identified));
    if(selected&&m.selected===selected)showProfile(m.profile);
    const label=m.validDay?m.positions.length+' ICE · '+[...identified.values()].filter(r=>r.series).length+' mit Baureihe':'Fahrplan nicht aktuell';
    setStatus(label,m.validDay?'ready':'warning',details()+' '+m.positions.length+' von '+m.active+' gerade planmäßig aktiven Fahrten darstellbar. Blau umrandete Züge haben eine bestätigte Baureihe.');
    // One update in flight; no animation loop, no work in background tabs.
    const delay=reduced?1500:map.isMoving()?1000:map.getZoom()>=11?250:1000;
    schedule(delay);
  };
  worker.onerror=e=>failed(e.message||'Positionsberechnung fehlgeschlagen',false);
  function visibility(){clearTimeout(timer);if(!document.hidden){if(lastFrame&&available)setStatus('Simulation aktualisiert …','loading');schedule(0);}}
  document.addEventListener('visibilitychange',visibility);
  worker.postMessage({type:'init'});
  const destroy=()=>{closed=true;clearTimeout(timer);document.removeEventListener('visibilitychange',visibility);worker.terminate();document.removeEventListener('keydown',escape);panel.destroy();};
  map.once('remove',destroy);
  return destroy;
}
