// ICE Radar 0.8 — selected journey details; no inferred train numbers.
import {positionAt,trainNumber} from './ice-physics.mjs';
import {selectedRoute,createCabGauge,resolveFleet,fleet,fleetPhoto} from './ice-selection.mjs';
const fmt=new Intl.DateTimeFormat('de-DE',{timeZone:'Europe/Berlin',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const dayFmt=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'});
export function clock(ms,date){
 const p=Object.fromEntries(dayFmt.formatToParts(ms).map(x=>[x.type,x.value]));
 const day=p.year+'-'+p.month+'-'+p.day;
 const offset=Math.round((Date.parse(day+'T00:00:00Z')-Date.parse(date+'T00:00:00Z'))/86400000);
 return fmt.format(ms)+(offset>0?' +'+offset+' T.':'');
}
export function journeyProfile(entry,now,timetable,routes,motion){
 if(!entry)return null;
 const {trip,date,origin,start,end}=entry,s=trip.stops,elapsed=(now-origin)/1000;
 let current=-1,next=-1,last=-1;
 for(let i=0;i<s.length;i++){
  const a=s[i];
  if(elapsed>=a[2]&&elapsed<=a[3]&&now>=start&&now<=end){current=i;break;}
  if(elapsed>a[3])last=i;
 }
 if(current>=0){last=current-1;next=current+1<s.length?current+1:-1;}
 else if(now<start){next=0;}
 else if(now<=end){next=last+1<s.length?last+1:-1;}
 const pos=positionAt(trip,date,now,timetable,routes,motion,origin);
 const state=now<start?'upcoming':now>end?'finished':pos?.state==='station'?'station':pos?'moving':'unavailable';
 const stops=s.map((a,i)=>{
  const stop=timetable.stops[a[1]],technical=String(a[4])==='1'&&String(a[5])==='1';
  return {id:a[1],name:stop?.name||'Unbekannter Fahrplanpunkt',arrival:origin+a[2]*1000,departure:origin+a[3]*1000,technical,state:i===current?'current':i<=last||state==='finished'?'passed':i===next?'next':'future'};
 });
 const nextPassenger=stops.findIndex((a,i)=>i>=next&&next>=0&&!a.technical);
 return {id:trip.id+'@'+date,number:trainNumber(trip,date).number,numberSource:trainNumber(trip,date).source,date,start,end,state,speedKmh:pos?Math.round(pos.speedKmh):null,quality:pos?.quality||null,coordinates:pos?[pos.lon,pos.lat]:null,stops,currentIndex:current,nextIndex:nextPassenger,progress:Math.max(0,Math.min(1,(now-start)/Math.max(1,end-start))),route:selectedRoute(entry,now,routes,motion)};
}
const css='.ice-profile{position:absolute;z-index:4;top:106px;left:28px;width:318px;max-height:calc(100dvh - 174px);display:flex;flex-direction:column;background:#0f1d2bf7;border:1px solid #799ab13d;border-radius:16px;box-shadow:0 12px 36px #0005;color:#edf5fc;overflow:hidden;font-size:13px}.ice-profile[hidden]{display:none}.ice-profile *{box-sizing:border-box}.ip-head{padding:15px 16px 12px;display:flex;align-items:flex-start;justify-content:space-between;gap:12px}.ip-kicker{font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:#9eb6c9}.ip-title{font-size:21px;font-weight:650;margin-top:3px;letter-spacing:-.4px}.ip-numbernote{font-size:11px;color:#91a7bc;margin-top:3px}.ip-close{font-size:23px;line-height:1;width:30px;height:30px;border-radius:8px;color:#b9cddd}.ip-close:hover{background:#ffffff12}.ip-route{padding:0 16px 13px}.ip-endpoint{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin:6px 0}.ip-endpoint span:first-child{font-size:13px;overflow-wrap:anywhere}.ip-time{font-variant-numeric:tabular-nums;color:#c3d6e5;white-space:nowrap;font-size:12px}.ip-metrics{display:grid;grid-template-columns:1fr 1.3fr;border-block:1px solid #799ab126}.ip-metric{padding:12px 16px;min-width:0}.ip-metric+.ip-metric{border-left:1px solid #799ab126}.ip-muted{color:#91a7bc;font-size:10px}.ip-speed{font-size:27px;font-weight:600;letter-spacing:-1px;margin-top:3px;white-space:nowrap;font-variant-numeric:tabular-nums}.ip-speed small{font-size:11px;letter-spacing:0;font-weight:400;color:#a8bed0}.ip-next{font-size:13px;font-weight:600;overflow-wrap:anywhere;margin-top:7px}.ip-next-time{font-size:11px;color:#a8bed0;margin-top:3px}.ip-progress{padding:12px 16px 8px}.ip-progress-row{display:flex;justify-content:space-between;gap:6px}.ip-track{height:3px;background:#304556;border-radius:3px;margin-top:7px;overflow:hidden}.ip-fill{height:100%;background:#89c9e8;width:0}.ip-list-heading{padding:10px 16px 7px;font-size:11px;color:#b6cadd;font-weight:600}.ip-list{overflow-y:auto;overscroll-behavior:contain;min-height:44px;padding:0 16px 9px;margin:0;list-style:none;scrollbar-width:thin}.ip-stop{display:grid;grid-template-columns:13px 1fr auto;align-items:start;gap:8px;min-height:35px;padding:5px 0;position:relative}.ip-stop:before{content:"";position:absolute;left:5px;top:14px;bottom:-12px;width:1px;background:#496276}.ip-stop:last-child:before{display:none}.ip-node{position:relative;margin:4px 0 0 2px;width:7px;height:7px;background:#314958;border:1px solid #7895ab;border-radius:50%;z-index:1}.ip-stop.passed{color:#8da5b7}.ip-stop.passed .ip-node{background:#83a8bd}.ip-stop.current .ip-node,.ip-stop.next .ip-node{background:#b4e6ff;border-color:#b4e6ff}.ip-stop.current,.ip-stop.next{color:#e1f4ff;font-weight:600}.ip-stopname{overflow-wrap:anywhere;font-size:12px}.ip-technical{display:block;color:#7e99ae;font-size:10px;font-weight:400}.ip-stop .ip-time{font-size:11px;display:flex;flex-direction:column;align-items:flex-end;gap:2px}.ip-foot{padding:10px 16px;border-top:1px solid #799ab126;color:#91a7bc;font-size:10px;line-height:1.45}.ip-state{color:#a7d6ea;font-size:11px;margin-top:3px}@media(max-width:600px){.ice-profile{top:auto;bottom:calc(42px + env(safe-area-inset-bottom));left:10px;width:calc(100% - 72px);max-width:350px;max-height:58dvh;border-radius:13px}.ip-head{padding:11px 12px 8px}.ip-route{padding:0 12px 8px}.ip-metric{padding:8px 12px}.ip-speed{font-size:23px}.ip-progress{padding:8px 12px 4px}.ip-list-heading{padding:7px 12px 4px}.ip-list{padding:0 12px 5px}.ip-foot{padding:7px 12px}.ip-title{font-size:18px}}';
export function createProfilePanel(onClose,onFit=()=>{}){
 const style=document.createElement('style');style.textContent=css+` .ice-profile{width:350px;overflow-y:auto;scrollbar-width:thin;max-height:calc(100dvh - 135px)}.ice-profile>*{flex-shrink:0}.ip-photo{position:relative;background:#142b3c;min-height:88px;margin:0 12px 10px;border-radius:10px;overflow:hidden}.ip-photo img{width:100%;height:145px;object-fit:cover;display:block}.ip-photo img[hidden],.ip-photo a[hidden]{display:none}.ip-photo-placeholder{padding:19px 14px;min-height:78px;display:grid;align-content:center;gap:4px;color:#a9c1d3;font-size:11px}.ip-photo-placeholder strong{font-size:14px;color:#e3f0fa}.ip-photo-placeholder[hidden]{display:none}.ip-photo a{display:block;font-size:9px;color:#bbd1e1;padding:5px 8px;overflow-wrap:anywhere;text-decoration:none}.ip-fleet{font-size:14px;color:#b9e5fc;font-weight:600;margin-top:5px}.ip-metrics{grid-template-columns:1.15fr 1fr;align-items:center}.ip-metric{padding:10px 12px}.ip-gauge svg{width:100%;max-height:145px;display:block}.ip-gauge{max-width:180px;margin:auto}.ip-speed{display:none}.ip-route-legend{display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding:8px 16px 3px;color:#bad0e0;font-size:10px}.ip-route-legend span:before{content:"";display:inline-block;width:17px;height:4px;border-radius:3px;margin-right:5px;vertical-align:middle;background:#347bc1}.ip-route-legend span+span:before{background:#72d5ff}.ip-fit{font-size:11px;font-weight:600;color:#8dd9ff;margin-left:auto;padding:5px 0}.ip-route-note{font-size:10px;color:#b7c9d7;padding:2px 16px 8px}.ip-list{overflow-y:visible;min-height:0}.ip-head{padding-bottom:10px}.ip-state{font-size:10px}.ip-progress{padding-top:8px}.ip-foot{padding-bottom:12px}@media(max-width:600px){.ice-profile{max-height:52dvh;width:calc(100% - 65px);max-width:350px}.ip-photo img{height:115px}.ip-gauge svg{max-height:120px}.ip-metrics{grid-template-columns:1fr 1fr}.ip-route-legend{padding-inline:12px;gap:8px}.ip-route-note{padding-inline:12px}.ip-fit{margin-left:0}.ip-photo{margin:0 10px 8px}}`;document.head.append(style);
 const root=document.createElement('aside');root.className='ice-profile';root.hidden=true;root.setAttribute('aria-label','ICE-Zugprofil');
 root.innerHTML='<div class="ip-head"><div><div class="ip-kicker">Fahrplansimulation</div><div class="ip-title"></div><div class="ip-numbernote"></div><div class="ip-state"></div><div class="ip-fleet"></div></div><button class="ip-close" type="button" aria-label="Zugprofil schließen">×</button></div><div class="ip-photo"><div class="ip-photo-placeholder"><strong>Fahrzeugdaten</strong><span>Baureihe wird geprüft …</span></div><img hidden alt="" referrerpolicy="no-referrer"><a hidden target="_blank" rel="noopener noreferrer"></a></div><div class="ip-route"><div class="ip-endpoint"><span data-from></span><span class="ip-time" data-depart></span></div><div class="ip-endpoint"><span data-to></span><span class="ip-time" data-arrive></span></div></div><div class="ip-metrics"><div class="ip-metric"><div class="ip-muted">Geschwindigkeit (berechnet)</div><div class="ip-gauge"></div><div class="ip-speed"><span data-speed>–</span> <small>km/h</small></div></div><div class="ip-metric"><div class="ip-muted" data-next-label>Nächster Halt</div><div class="ip-next"></div><div class="ip-next-time"></div></div></div><div class="ip-progress"><div class="ip-progress-row"><span class="ip-muted">Zeitlicher Fahrplanfortschritt</span><span class="ip-muted" data-percent></span></div><div class="ip-track"><div class="ip-fill"></div></div></div><div class="ip-route-legend"><span>Gefahren</span><span>Voraus</span><button type="button" class="ip-fit">Gesamte Strecke ↗</button></div><div class="ip-route-note"></div><div class="ip-list-heading">Zuglauf · Sollzeiten</div><ol class="ip-list"></ol><div class="ip-foot">Position, Strecke und Tempo sind fahrplanbasiert berechnet, nicht GPS-live. Fahrzeugfoto: Beispiel der gemeldeten Baureihe. Technische Halte sind gekennzeichnet. Fahrzeugdaten: <a href="https://bahnhoftafel.de/" target="_blank" rel="noopener noreferrer" style="color:#a7d6ea">bahnhoftafel.de</a> (DB-Wagenreihung).</div>';
 document.body.append(root);
 const $=s=>root.querySelector(s),text=(s,value)=>{$(s).textContent=value;};
 let lastId=null,lastStopsKey=null,photoToken=0,identity=null,latest=null,lastFleetCheck=0;
 const gauge=createCabGauge();$('.ip-gauge').append(gauge.svg);$('.ip-fit').onclick=()=>onFit(latest);
 function resetFleet(){photoToken++;identity=null;text('.ip-fleet','Baureihe wird geprüft …');const img=$('.ip-photo img'),a=$('.ip-photo a');img.hidden=true;img.removeAttribute('src');a.hidden=true;a.removeAttribute('href');$('.ip-photo-placeholder').hidden=false;text('.ip-photo-placeholder strong','Fahrzeugdaten');text('.ip-photo-placeholder span','Wagenreihung wird abgefragt …');}
 function loadFleet(p){lastFleetCheck=Date.now();const token=photoToken;resolveFleet(p).then(async v=>{if(token!==photoToken||root.hidden)return;if(v){identity=v;if(!p.number){text('.ip-title',v.number);text('.ip-numbernote','Zugnummer · bahnhoftafel.de');}}if(!v||!fleet[v.series]){text('.ip-fleet','Baureihe nicht bestätigt');text('.ip-photo-placeholder span','Für diese Fahrt liegt noch keine eindeutige Baureihe vor.');return;}identity=v;const type=fleet[v.series];text('.ip-fleet',type.name+' · '+type.series);if(!p.number){text('.ip-title',v.number);text('.ip-numbernote','Zugnummer · bahnhoftafel.de');}text('.ip-photo-placeholder strong',type.name);text('.ip-photo-placeholder span','bahnhoftafel.de · DB-Wagenreihung · '+v.station);const photo=await fleetPhoto(v.series);if(token!==photoToken||root.hidden||!photo)return;const img=$('.ip-photo img'),a=$('.ip-photo a');img.alt='Beispielfoto '+type.name;img.onload=()=>{if(token!==photoToken)return;img.hidden=false;$('.ip-photo-placeholder').hidden=true;a.hidden=false;};img.onerror=()=>{if(token!==photoToken)return;img.hidden=true;a.hidden=true;$('.ip-photo-placeholder').hidden=false;};a.href=photo.source;a.textContent='Beispielfoto · '+photo.credit;img.src=photo.url;});}
 $('.ip-close').onclick=onClose;
 function showLoading(){root.hidden=false;resetFleet();latest=null;gauge.set(null);text('.ip-route-note','');text('.ip-title','ICE');text('.ip-state','Zuglauf wird geladen …');text('.ip-numbernote','');for(const s of ['[data-from]','[data-to]','[data-depart]','[data-arrive]','.ip-next','.ip-next-time','[data-percent]'])text(s,'');text('[data-speed]','–');$('.ip-fill').style.width='0%';$('.ip-list').replaceChildren();lastId=null;lastStopsKey=null;}
 function render(p){
  if(!p){text('.ip-state','Zuglauf derzeit nicht verfügbar');return;}
  root.hidden=false;const changed=p.id!==lastId;latest=p;if(changed){resetFleet();loadFleet(p);}else if(Date.now()-lastFleetCheck>180000){resetFleet();loadFleet(p);}
  text('.ip-title',p.number||identity?.number||'ICE');text('.ip-numbernote',!p.number&&identity?'Zugnummer · bahnhoftafel.de':p.number?(p.numberSource==='swiss_gtfs'?'Zugnummer · Sollfahrplan Schweiz (SKI)':'Zugnummer · Sollfahrplan'):'Zugnummer nicht verfügbar');
  text('.ip-state',({moving:'Unterwegs · laut Fahrplan',station:'Am Fahrplanhalt',finished:'Fahrt beendet · laut Fahrplan',upcoming:'Noch nicht abgefahren',unavailable:'Position nicht berechenbar'})[p.state]||'');
  const first=p.stops[0],last=p.stops.at(-1),next=p.stops[p.nextIndex];
  text('[data-from]',first.name);text('[data-to]',last.name);text('[data-depart]',clock(p.start,p.date));text('[data-arrive]',clock(p.end,p.date));
  text('[data-speed]',p.speedKmh===null?'–':String(p.speedKmh));gauge.set(p.speedKmh);text('.ip-route-note',p.route?.missing?`${p.route.missing} Teilstrecke(n) ohne Geometrie · keine Luftlinien.`:'Schienenverlauf · fahrplanbasiert');$('.ip-fit').disabled=!p.route?.data?.features?.length;
  text('[data-next-label]',p.state==='station'?'Aktueller Halt':'Nächster Halt');
  const target=p.state==='station'?p.stops[p.currentIndex]:next;
  text('.ip-next',target?.name||(p.state==='finished'?'Ziel erreicht':'–'));
  text('.ip-next-time',target?clock(p.state==='station'?target.departure:target.arrival,p.date)+(p.state==='station'?' Abfahrt':' Ankunft'):'');
  const percent=Math.round(p.progress*100);text('[data-percent]',percent+' %');$('.ip-fill').style.width=percent+'%';
  const key=JSON.stringify(p.stops);
  if(changed||key!==lastStopsKey){
   const list=$('.ip-list'),scroll=list.scrollTop,frag=document.createDocumentFragment();
   for(const stop of p.stops){
    const li=document.createElement('li');li.className='ip-stop '+stop.state;
    const node=document.createElement('span');node.className='ip-node';node.setAttribute('aria-hidden','true');
    const name=document.createElement('span');name.className='ip-stopname';name.textContent=stop.name;
    if(stop.technical){const tag=document.createElement('small');tag.className='ip-technical';tag.textContent='Betriebspunkt · kein Fahrgastwechsel';name.append(tag);}
    const times=document.createElement('span');times.className='ip-time';
    const arr=document.createElement('span');arr.textContent=clock(stop.arrival,p.date);times.append(arr);
    if(stop.departure!==stop.arrival){const dep=document.createElement('span');dep.textContent=clock(stop.departure,p.date);dep.title='Abfahrt';times.append(dep);}
    li.append(node,name,times);frag.append(li);
   }
   list.replaceChildren(frag);
   if(changed){const active=list.querySelector('.current,.next');list.scrollTop=active?Math.max(0,active.offsetTop-list.offsetTop-30):0;}else list.scrollTop=scroll;
   lastStopsKey=key;
  }
  lastId=p.id;
 }
 return {showLoading,render,hide(){root.hidden=true;photoToken++;latest=null;lastId=null;lastStopsKey=null;},destroy(){photoToken++;root.remove();style.remove();}};
}
