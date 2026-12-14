// ICE Radar 0.7 — one WebGL symbol layer, background position calculations.
import {createDayIndex} from './ice-physics.mjs';
import {TYPES,LABELS,plannedType,sprite} from './ice-fleet.mjs';
const fleetCache=new WeakMap();
const dateFormat=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'});
const hourFormat=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Berlin',hour:'2-digit',hourCycle:'h23'});
const dayAt=ms=>{const p=Object.fromEntries(dateFormat.formatToParts(ms).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day;};
export function serviceDates(ms){
  const [y,m,d]=dayAt(ms).split('-').map(Number);
  return [-2,-1,0].map(offset=>new Date(Date.UTC(y,m-1,d+offset)).toISOString().slice(0,10));
}
export function attachFleet(index,timetable){
  const types=new Map(index.entries.map(e=>[e.trip.id+'@'+e.date,plannedType(e.trip,timetable.stops,e.date)]));
  fleetCache.set(index,types);return index;
}
export function frame(index,now){
  const active=index.entries.filter(e=>now>=e.start&&now<=e.end).length;
  const seen=new Set(),positions=[];
  for(const p of index.at(now)){
    if(seen.has(p.id)||!Number.isFinite(p.lon)||!Number.isFinite(p.lat)||Math.abs(p.lon)>180||Math.abs(p.lat)>90||!Number.isFinite(p.speedKmh))continue;
    seen.add(p.id);const fleet=fleetCache.get(index)?.get(p.id)||{type:null,iconType:'ice4',confidence:'fallback',source:null};positions.push({...p,vehicleType:fleet.type,iconType:fleet.iconType,typeConfidence:fleet.confidence,typeSource:fleet.source});
  }
  return {active,positions};
}
export function featureCollection(positions){
  return {type:'FeatureCollection',features:positions.map(p=>({type:'Feature',id:p.id,geometry:{type:'Point',coordinates:[p.lon,p.lat]},properties:{id:p.id,number:p.number||'ICE',bearing:p.bearing??0,state:p.state,quality:p.quality,speed:Math.round(p.speedKmh),vehicleType:p.vehicleType||'',iconType:TYPES.includes(p.iconType)?p.iconType:'ice4',typeConfidence:p.typeConfidence||'fallback',typeSource:p.typeSource||'',sprite:'fleet-'+(TYPES.includes(p.iconType)?p.iconType:'ice4')+(p.state==='station'?'-stop':'')}}))};
}
const empty=()=>featureCollection([]);
const workerContext=typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope;
if(workerContext){
  let timetable,routes,motion,index,indexDay,status,validDay=false,loading=null;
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
      timetable=t;routes=r;motion=m;status=s;index=null;indexDay=null;
    })();
    try{await loading;}finally{loading=null;}
  }
  self.onmessage=async e=>{
    const {type,now,request}=e.data;
    try{
      if(type==='init'||type==='refresh'){await load();self.postMessage({type:'ready',status});return;}
      if(type!=='tick'||!timetable)return;
      const day=dayAt(now);
      if(day!==indexDay){index=attachFleet(createDayIndex(timetable,routes,motion,serviceDates(now)),timetable);indexDay=day;validDay=timetable.trips.some(t=>t.days.includes(day));}
      const result=frame(index,now);
      self.postMessage({type:'frame',request,validDay,active:result.active,positions:result.positions,day});
    }catch(error){self.postMessage({type:'error',request,message:String(error?.message||error),retained:!!timetable});}
  };
}

export function startTrainLayer(map,statusElement,{reduced=false}={}){
  const statusText=statusElement.querySelector('[data-train-status]');
  const dot=statusElement.querySelector('[data-train-dot]');
  const setStatus=(label,state,title)=>{statusText.textContent=label;dot.dataset.state=state;statusElement.title=title||label;};
  for(const type of TYPES){for(const stopped of [false,true])map.addImage('fleet-'+type+(stopped?'-stop':''),sprite(type,stopped),{pixelRatio:4});}
  map.addSource('ice-trains',{type:'geojson',data:empty(),maxzoom:14,buffer:32,promoteId:'id'});
  map.addLayer({id:'ice-trains',type:'symbol',source:'ice-trains',layout:{
    'icon-image':['get','sprite'],
    'icon-size':['interpolate',['linear'],['zoom'],3,.60,6,.82,9,1,13,1.25,17,1.55],
    'icon-rotate':['get','bearing'],'icon-rotation-alignment':'map','icon-pitch-alignment':'map',
    'icon-allow-overlap':true,'icon-ignore-placement':true,'icon-padding':0
  },paint:{'icon-opacity':.98}});
  let trainPopup=null;
  map.on('mouseenter','ice-trains',()=>{map.getCanvas().style.cursor='pointer';});
  map.on('mouseleave','ice-trains',()=>{map.getCanvas().style.cursor='';});
  map.on('click','ice-trains',e=>{
    const feature=e.features?.[0];if(!feature)return;
    const p=feature.properties;const content=document.createElement('div');
    const heading=document.createElement('strong');heading.textContent=p.number||'ICE';content.append(heading);
    const sub=document.createElement('div');sub.style.cssText='font-size:12px;color:#c5d8e6;margin-top:5px';
    sub.textContent=p.typeConfidence==='fallback'?'ICE 4 · Standardmodell (Baureihe unbekannt)':(LABELS[p.vehicleType]||'ICE')+(p.typeConfidence==='estimated_corridor'?' · geschätzter Einsatz':' · planmäßiger Einsatz');content.append(sub);
    trainPopup?.remove();trainPopup=new window.maplibregl.Popup({offset:12,maxWidth:'260px'}).setLngLat(feature.geometry.coordinates).setDOMContent(content).addTo(map);
  });
  let worker,available=false,pending=false,refreshing=false,timer=null,seq=0,lastDay=null,refreshDay=null,lastFrame=null,closed=false;
  const details=()=> 'Berechnete Positionen nach Sollfahrplan. Keine GPS-Daten. Fehlende oder unplausible Teilstrecken werden ausgeblendet. Unbekannte Baureihen werden als ICE 4 dargestellt.';
  function schedule(delay){clearTimeout(timer);if(!closed&&!document.hidden)timer=setTimeout(tick,delay);}
  function tick(){
    if(closed||document.hidden||!available||pending||refreshing)return;
    const now=Date.now(),day=dayAt(now);
    // Refresh a long-running tab once per new Berlin calendar day after 05:00.
    const hour=Number(hourFormat.format(now));
    if(day!==refreshDay&&hour>=5){refreshDay=day;refreshing=true;worker.postMessage({type:'refresh'});return;}
    pending=true;worker.postMessage({type:'tick',now,request:++seq});
  }
  function failed(msg,retained){
    pending=false;refreshing=false;
    if(retained&&available){setStatus('Datencheck fehlgeschlagen','warning',details()+' '+msg);schedule(1000);return;}
    available=false;map.getSource('ice-trains')?.setData(empty());
    setStatus('Simulation nicht verfügbar','error',msg+' · Seite neu laden.');
  }
  setStatus('Simulation lädt …','loading');
  try{worker=new Worker(new URL(import.meta.url),{type:'module',name:'ice-position-worker'});}
  catch(e){failed(String(e),false);return ()=>{};}
  worker.onmessage=e=>{
    const m=e.data;if(closed)return;
    if(m.type==='ready'){available=true;refreshing=false;pending=false;refreshDay=Number(hourFormat.format(Date.now()))>=5?dayAt(Date.now()):null;setStatus('Fahrplansimulation','ready',details());schedule(0);return;}
    if(m.type==='error'){failed(m.message,m.retained);return;}
    if(m.type!=='frame'||m.request!==seq)return;
    pending=false;lastDay=m.day;lastFrame=m;
    if(document.hidden)return;
    map.getSource('ice-trains')?.setData(featureCollection(m.positions));
    const label=m.validDay?m.positions.length+' ICE · Simulation':'Fahrplan nicht aktuell';
    setStatus(label,m.validDay?'ready':'warning',details()+' '+m.positions.length+' von '+m.active+' gerade planmäßig aktiven Fahrten darstellbar.');
    // One update in flight; no animation loop, no work in background tabs.
    const delay=reduced?1500:map.isMoving()?1000:map.getZoom()>=11?250:1000;
    schedule(delay);
  };
  worker.onerror=e=>failed(e.message||'Positionsberechnung fehlgeschlagen',false);
  function visibility(){clearTimeout(timer);if(!document.hidden){if(lastFrame&&available)setStatus('Simulation aktualisiert …','loading');schedule(0);}}
  document.addEventListener('visibilitychange',visibility);
  worker.postMessage({type:'init'});
  const destroy=()=>{closed=true;clearTimeout(timer);document.removeEventListener('visibilitychange',visibility);worker.terminate();trainPopup?.remove();};
  map.once('remove',destroy);
  return destroy;
}
