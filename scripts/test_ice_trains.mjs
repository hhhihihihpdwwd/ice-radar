import assert from 'node:assert/strict';
import fs from 'node:fs';
import {serviceOrigin,createDayIndex} from '../ice-physics.mjs';
import {serviceDates,frame,featureCollection,attachFleet} from '../ice-trains.mjs';
import {TYPES,plannedType,sprite} from '../ice-fleet.mjs';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const t=read('ice-timetable.json'),r=read('ice-route-legs.json'),m=read('ice-motion.json'),s=read('ice-motion-status.json');
const day=s.today,origin=serviceOrigin(day);
const date=origin+12*3600000;
assert.equal(serviceDates(date).at(-1),day);
const index=attachFleet(createDayIndex(t,r,m,serviceDates(date)),t);
const fleetCounts={};for(const trip of t.trips){if(!trip.days.includes(day))continue;const x=plannedType(trip,t.stops,day);fleetCounts[x.confidence+':'+x.iconType]=(fleetCounts[x.confidence+':'+x.iconType]||0)+1;}
console.log('Fleet assignment today:',JSON.stringify(fleetCounts));
const unknown=plannedType({number:'ICE 401',stops:[[1,'a'],[2,'b']]},{a:{name:'A'},b:{name:'B'}},day);assert.equal(unknown.type,null);assert.equal(unknown.iconType,'ice4');assert.equal(unknown.confidence,'fallback');
for(const type of TYPES){const x=plannedType({stops:[],vehicle_assignment:{type,date:day,source:'https://example.test/fixture'}},{},day);assert.equal(x.iconType,type);assert.equal(x.confidence,'planned_assignment');}
const gradient={addColorStop(){}};
const ctx=new Proxy({createLinearGradient:()=>gradient,getImageData:(x,y,w,h)=>({width:w,height:h,data:new Uint8ClampedArray(w*h*4)})},{get:(obj,key)=>key in obj?obj[key]:()=>{}});
globalThis.document={createElement:()=>({getContext:()=>ctx})};for(const type of TYPES){for(const stop of [false,true]){const image=sprite(type,stop);assert.equal(image.width,80);assert.equal(image.height,144);}}delete globalThis.document;
console.log('All 16 sprite variants and fallback rules passed execution tests.');
let peak=0,frames=0,positions=0,station=0,moving=0;
for(let hour=0;hour<24;hour++){
  for(const minute of [0,20,40]){
    const f=frame(index,origin+(hour*60+minute)*60000),g=featureCollection(f.positions);
    assert.equal(g.features.length,f.positions.length);
    assert(f.positions.length<=f.active);
    assert.equal(new Set(g.features.map(x=>x.id)).size,g.features.length);
    for(const x of g.features){assert(TYPES.includes(x.properties.iconType));assert.equal(x.properties.sprite,'fleet-'+x.properties.iconType+(x.properties.state==='station'?'-stop':''));if(x.properties.typeConfidence==='fallback'){assert.equal(x.properties.iconType,'ice4');assert.equal(x.properties.vehicleType,'');}}
    for(const p of f.positions){
      assert(Number.isFinite(p.lon)&&Number.isFinite(p.lat)&&p.lon>=-5&&p.lon<=30&&p.lat>=40&&p.lat<=60);
      assert(p.speedKmh>=0&&p.speedKmh<=300.01);
      if(p.state==='moving'){assert(Number.isFinite(p.bearing)&&p.bearing>=0&&p.bearing<360);moving++;}
      else {assert.equal(p.speedKmh,0);station++;}
    }
    peak=Math.max(peak,f.positions.length);positions+=f.positions.length;frames++;
  }
}
assert(peak>20&&moving>0&&station>0);
console.log(JSON.stringify({frames,peak_visible:peak,total_position_samples:positions,moving_samples:moving,station_samples:station}));
console.log('Full-day train rendering data tests passed.');
const html=fs.readFileSync('index.html','utf8');
assert(html.includes("import('./ice-trains.mjs')")&&html.includes('id="train-status"'));
for(const match of html.matchAll(/<script>([\s\S]*?)<\/script>/g))new Function(match[1]);
console.log('Map initialization syntax and train-layer wiring verified.');
