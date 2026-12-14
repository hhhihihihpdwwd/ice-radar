// ICE Radar 0.6: pure, map-independent scheduled-position engine.
const EARTH=6371008.8;
const rad=Math.PI/180;
const distance=(a,b)=>EARTH*Math.hypot((b[0]-a[0])*rad*Math.cos((a[1]+b[1])*rad/2),(b[1]-a[1])*rad);
const geometryCache=new WeakMap();
const berlinParts=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
function parts(ms){return Object.fromEntries(berlinParts.formatToParts(ms).filter(x=>x.type!=='literal').map(x=>[x.type,Number(x.value)]));}
export function serviceOrigin(date){
  const [y,m,d]=date.split('-').map(Number);
  const target=Date.UTC(y,m-1,d,12);
  let noon=target;
  for(let i=0;i<3;i++){const p=parts(noon);const local=Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second);noon+=target-local;}
  return noon-12*3600000;
}
function upper(array,value,key=x=>x){
  let lo=0,hi=array.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(key(array[mid])<=value)lo=mid+1;else hi=mid;}
  return lo;
}
export function motionAt(profile,elapsed){
  const k=profile.knots;
  if(elapsed<=0)return {metres:0,speedKmh:0};
  if(elapsed>=profile.duration_s)return {metres:profile.length_m,speedKmh:0};
  const i=upper(k,elapsed,x=>x[0])-1,a=k[i],b=k[i+1];
  const dt=elapsed-a[0],span=b[0]-a[0],accel=(b[2]-a[2])/span;
  return {metres:Math.min(b[1],Math.max(a[1],a[1]+a[2]*dt+accel*dt*dt/2)),speedKmh:Math.max(0,(a[2]+accel*dt)*3.6)};
}
export function pointAt(leg,metres){
  const g=leg.geometry;
  let c=geometryCache.get(leg);
  if(!c){c=[0];for(let i=1;i<g.length;i++)c.push(c[i-1]+distance(g[i-1],g[i]));geometryCache.set(leg,c);}
  const s=Math.max(0,Math.min(c[c.length-1],metres));
  let i=Math.min(g.length-2,Math.max(0,upper(c,s)-1));
  while(i<g.length-2&&c[i+1]===c[i])i++;
  const a=g[i],b=g[i+1],f=c[i+1]>c[i]?(s-c[i])/(c[i+1]-c[i]):0;
  const y=Math.sin((b[0]-a[0])*rad)*Math.cos(b[1]*rad),x=Math.cos(a[1]*rad)*Math.sin(b[1]*rad)-Math.sin(a[1]*rad)*Math.cos(b[1]*rad)*Math.cos((b[0]-a[0])*rad);
  return {lon:a[0]+(b[0]-a[0])*f,lat:a[1]+(b[1]-a[1])*f,bearing:(Math.atan2(y,x)/rad+360)%360};
}
export function positionAt(trip,serviceDate,nowMs,timetable,routes,motion,originMs=serviceOrigin(serviceDate)){
  if(!trip.days.includes(serviceDate))return null;
  const t=(nowMs-originMs)/1000,stops=trip.stops;
  if(t<stops[0][3]||t>stops[stops.length-1][2])return null;
  const i=Math.max(0,upper(stops,t,x=>x[2])-1),a=stops[i],b=stops[i+1];
  if(t<=a[3]||!b){const stop=timetable.stops[a[1]];const next=b?routes.legs[routes.lookup[a[1]]?.[b[1]]]:null;const prev=i>0?routes.legs[routes.lookup[stops[i-1][1]]?.[a[1]]]:null;const bearing=next?pointAt(next,0).bearing:prev?pointAt(prev,prev.length_m??Number.MAX_SAFE_INTEGER).bearing:null;return {lon:stop.lon,lat:stop.lat,bearing,speedKmh:0,state:'station',stopId:a[1],quality:'scheduled_stop'};}
  const id=routes.lookup[a[1]]?.[b[1]],p=motion.profiles[id]?.[String(b[2]-a[3])],leg=routes.legs[id];
  if(!p||!leg)return null;
  const value=motionAt(p,t-a[3]);
  return {...pointAt(leg,value.metres),speedKmh:value.speedKmh,state:'moving',quality:p.quality,legId:id};
}
export function trainNumber(trip,date){
  if(trip.number_source==='trip_short_name'&&/^ICE [0-9]{1,5}$/.test(trip.number||''))return {number:trip.number,source:'trip_short_name'};
  const a=trip.numberAssignments?.[date];
  if(a?.source==='swiss_gtfs'&&a.matched_stations>=2&&/^ICE [0-9]{1,5}$/.test(a.number))return {number:a.number,source:a.source};
  return {number:null,source:null};
}
export function attachNumbers(timetable,data){
  if(!data||data.schema_version!==1)return;
  for(const trip of timetable.trips){
    trip.numberAssignments=Object.create(null);
    for(const date of trip.days){const a=data.assignments?.[trip.id+'@'+date];if(a)trip.numberAssignments[date]=a;}
  }
}
export function createDayIndex(timetable,routes,motion,dates){
  // Build once per service-day change. No polling, routing or physics in a frame.
  const entries=[];
  for(const date of dates){const origin=serviceOrigin(date);for(const trip of timetable.trips){
    if(!trip.days.includes(date))continue;
    const s=trip.stops;entries.push({trip,date,origin,start:origin+s[0][3]*1000,end:origin+s[s.length-1][2]*1000});
  }}
  return {entries,at(nowMs){
    const positions=[];
    for(const e of entries){if(nowMs<e.start||nowMs>e.end)continue;
      const p=positionAt(e.trip,e.date,nowMs,timetable,routes,motion,e.origin);
      if(p){const n=trainNumber(e.trip,e.date);positions.push({id:e.trip.id+'@'+e.date,number:n.number,numberSource:n.source,...p});}
    }
    return positions;
  }};
}
