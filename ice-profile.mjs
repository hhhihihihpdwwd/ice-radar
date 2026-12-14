// ICE Radar 0.8 — selected journey details; no inferred train numbers.
import {positionAt,trainNumber} from './ice-physics.mjs';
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
 return {id:trip.id+'@'+date,number:trainNumber(trip,date).number,numberSource:trainNumber(trip,date).source,date,start,end,state,speedKmh:pos?Math.round(pos.speedKmh):null,quality:pos?.quality||null,coordinates:pos?[pos.lon,pos.lat]:null,stops,currentIndex:current,nextIndex:nextPassenger,progress:Math.max(0,Math.min(1,(now-start)/Math.max(1,end-start)))};
}
const css='.ice-profile{position:absolute;z-index:4;top:106px;left:28px;width:318px;max-height:calc(100dvh - 174px);display:flex;flex-direction:column;background:#0f1d2bf7;border:1px solid #799ab13d;border-radius:16px;box-shadow:0 12px 36px #0005;color:#edf5fc;overflow:hidden;font-size:13px}.ice-profile[hidden]{display:none}.ice-profile *{box-sizing:border-box}.ip-head{padding:15px 16px 12px;display:flex;align-items:flex-start;justify-content:space-between;gap:12px}.ip-kicker{font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:#9eb6c9}.ip-title{font-size:21px;font-weight:650;margin-top:3px;letter-spacing:-.4px}.ip-numbernote{font-size:11px;color:#91a7bc;margin-top:3px}.ip-close{font-size:23px;line-height:1;width:30px;height:30px;border-radius:8px;color:#b9cddd}.ip-close:hover{background:#ffffff12}.ip-route{padding:0 16px 13px}.ip-endpoint{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin:6px 0}.ip-endpoint span:first-child{font-size:13px;overflow-wrap:anywhere}.ip-time{font-variant-numeric:tabular-nums;color:#c3d6e5;white-space:nowrap;font-size:12px}.ip-metrics{display:grid;grid-template-columns:1fr 1.3fr;border-block:1px solid #799ab126}.ip-metric{padding:12px 16px;min-width:0}.ip-metric+.ip-metric{border-left:1px solid #799ab126}.ip-muted{color:#91a7bc;font-size:10px}.ip-speed{font-size:27px;font-weight:600;letter-spacing:-1px;margin-top:3px;white-space:nowrap;font-variant-numeric:tabular-nums}.ip-speed small{font-size:11px;letter-spacing:0;font-weight:400;color:#a8bed0}.ip-next{font-size:13px;font-weight:600;overflow-wrap:anywhere;margin-top:7px}.ip-next-time{font-size:11px;color:#a8bed0;margin-top:3px}.ip-progress{padding:12px 16px 8px}.ip-progress-row{display:flex;justify-content:space-between;gap:6px}.ip-track{height:3px;background:#304556;border-radius:3px;margin-top:7px;overflow:hidden}.ip-fill{height:100%;background:#89c9e8;width:0}.ip-list-heading{padding:10px 16px 7px;font-size:11px;color:#b6cadd;font-weight:600}.ip-list{overflow-y:auto;overscroll-behavior:contain;min-height:44px;padding:0 16px 9px;margin:0;list-style:none;scrollbar-width:thin}.ip-stop{display:grid;grid-template-columns:13px 1fr auto;align-items:start;gap:8px;min-height:35px;padding:5px 0;position:relative}.ip-stop:before{content:"";position:absolute;left:5px;top:14px;bottom:-12px;width:1px;background:#496276}.ip-stop:last-child:before{display:none}.ip-node{position:relative;margin:4px 0 0 2px;width:7px;height:7px;background:#314958;border:1px solid #7895ab;border-radius:50%;z-index:1}.ip-stop.passed{color:#8da5b7}.ip-stop.passed .ip-node{background:#83a8bd}.ip-stop.current .ip-node,.ip-stop.next .ip-node{background:#b4e6ff;border-color:#b4e6ff}.ip-stop.current,.ip-stop.next{color:#e1f4ff;font-weight:600}.ip-stopname{overflow-wrap:anywhere;font-size:12px}.ip-technical{display:block;color:#7e99ae;font-size:10px;font-weight:400}.ip-stop .ip-time{font-size:11px;display:flex;flex-direction:column;align-items:flex-end;gap:2px}.ip-foot{padding:10px 16px;border-top:1px solid #799ab126;color:#91a7bc;font-size:10px;line-height:1.45}.ip-state{color:#a7d6ea;font-size:11px;margin-top:3px}@media(max-width:600px){.ice-profile{top:auto;bottom:calc(42px + env(safe-area-inset-bottom));left:10px;width:calc(100% - 72px);max-width:350px;max-height:58dvh;border-radius:13px}.ip-head{padding:11px 12px 8px}.ip-route{padding:0 12px 8px}.ip-metric{padding:8px 12px}.ip-speed{font-size:23px}.ip-progress{padding:8px 12px 4px}.ip-list-heading{padding:7px 12px 4px}.ip-list{padding:0 12px 5px}.ip-foot{padding:7px 12px}.ip-title{font-size:18px}}';
export function createProfilePanel(onClose){
 const style=document.createElement('style');style.textContent=css;document.head.append(style);
 const root=document.createElement('aside');root.className='ice-profile';root.hidden=true;root.setAttribute('aria-label','ICE-Zugprofil');
 root.innerHTML='<div class="ip-head"><div><div class="ip-kicker">Fahrplansimulation</div><div class="ip-title"></div><div class="ip-numbernote"></div><div class="ip-state"></div></div><button class="ip-close" type="button" aria-label="Zugprofil schließen">×</button></div><div class="ip-route"><div class="ip-endpoint"><span data-from></span><span class="ip-time" data-depart></span></div><div class="ip-endpoint"><span data-to></span><span class="ip-time" data-arrive></span></div></div><div class="ip-metrics"><div class="ip-metric"><div class="ip-muted">Geschwindigkeit (berechnet)</div><div class="ip-speed"><span data-speed>–</span> <small>km/h</small></div></div><div class="ip-metric"><div class="ip-muted" data-next-label>Nächster Halt</div><div class="ip-next"></div><div class="ip-next-time"></div></div></div><div class="ip-progress"><div class="ip-progress-row"><span class="ip-muted">Zeitlicher Fahrplanfortschritt</span><span class="ip-muted" data-percent></span></div><div class="ip-track"><div class="ip-fill"></div></div></div><div class="ip-list-heading">Zuglauf · Sollzeiten</div><ol class="ip-list"></ol><div class="ip-foot">Berechnete Positionen, keine GPS- oder Verspätungsdaten. Zugtyp nicht abgeleitet. Technische Fahrplanpunkte sind gesondert markiert.</div>';
 document.body.append(root);
 const $=s=>root.querySelector(s),text=(s,value)=>{$(s).textContent=value;};
 let lastId=null,lastStopsKey=null;
 $('.ip-close').onclick=onClose;
 function showLoading(){root.hidden=false;text('.ip-title','ICE');text('.ip-state','Zuglauf wird geladen …');text('.ip-numbernote','');for(const s of ['[data-from]','[data-to]','[data-depart]','[data-arrive]','.ip-next','.ip-next-time','[data-percent]'])text(s,'');text('[data-speed]','–');$('.ip-fill').style.width='0%';$('.ip-list').replaceChildren();lastId=null;lastStopsKey=null;}
 function render(p){
  if(!p){text('.ip-state','Zuglauf derzeit nicht verfügbar');return;}
  root.hidden=false;const changed=p.id!==lastId;
  text('.ip-title',p.number||'ICE');text('.ip-numbernote',p.number?(p.numberSource==='swiss_gtfs'?'Zugnummer · Sollfahrplan Schweiz (SKI)':'Zugnummer · Sollfahrplan'):'Zugnummer nicht verfügbar');
  text('.ip-state',({moving:'Unterwegs · laut Fahrplan',station:'Am Fahrplanhalt',finished:'Fahrt beendet · laut Fahrplan',upcoming:'Noch nicht abgefahren',unavailable:'Position nicht berechenbar'})[p.state]||'');
  const first=p.stops[0],last=p.stops.at(-1),next=p.stops[p.nextIndex];
  text('[data-from]',first.name);text('[data-to]',last.name);text('[data-depart]',clock(p.start,p.date));text('[data-arrive]',clock(p.end,p.date));
  text('[data-speed]',p.speedKmh===null?'–':String(p.speedKmh));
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
 return {showLoading,render,hide(){root.hidden=true;lastId=null;lastStopsKey=null;},destroy(){root.remove();style.remove();}};
}
