import assert from 'node:assert/strict';
import fs from 'node:fs';
import {serviceOrigin,createDayIndex} from '../ice-physics.mjs';
import {serviceDates,frame,featureCollection,minimalSprite} from '../ice-trains.mjs';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const t=read('ice-timetable.json'),r=read('ice-route-legs.json'),m=read('ice-motion.json'),s=read('ice-motion-status.json');
const day=s.today,origin=serviceOrigin(day);
const date=origin+12*3600000;
assert.equal(serviceDates(date).at(-1),day);
const index=createDayIndex(t,r,m,serviceDates(date));
for(const trip of t.trips){if(trip.number)assert.equal(trip.number_source,'trip_short_name');}
const testPositions=[{id:'a',lon:10,lat:50,state:'moving',number:'ICE 50',speedKmh:120},{id:'b',lon:10,lat:50,state:'station',number:'ICE 1652',numberSource:'trip_short_name',speedKmh:0}];
const fixture=featureCollection(testPositions).features;
assert.equal(fixture[0].properties.number,'');
assert.equal(fixture[1].properties.number,'ICE 1652');
assert.equal(fixture[0].properties.sprite,'minimal-moving');
assert.equal(fixture[1].properties.sprite,'minimal-stop');
const ctx=new Proxy({getImageData:(x,y,w,h)=>({width:w,height:h,data:new Uint8ClampedArray(w*h*4)})},{get:(obj,key)=>key in obj?obj[key]:()=>{}});
globalThis.document={createElement:()=>({getContext:()=>ctx})};
for(const stop of [false,true]){const image=minimalSprite(stop);assert.equal(image.width,48);assert.equal(image.height,48);}
delete globalThis.document;
console.log('Minimal marker variants and train number provenance tests passed.');
let peak=0,frames=0,positions=0,station=0,moving=0;
for(let hour=0;hour<24;hour++){
  for(const minute of [0,20,40]){
    const f=frame(index,origin+(hour*60+minute)*60000),g=featureCollection(f.positions);
    assert.equal(g.features.length,f.positions.length);
    assert(f.positions.length<=f.active);
    assert.equal(new Set(g.features.map(x=>x.id)).size,g.features.length);
    for(const x of g.features){assert.equal(x.properties.sprite,x.properties.state==='station'?'minimal-stop':'minimal-moving');assert(!('vehicleType' in x.properties));}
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
