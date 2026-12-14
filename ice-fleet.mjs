// ICE Radar fleet: shaded overhead sprites. A fallback is not a vehicle assignment.
export const TYPES=Object.freeze(['ice1','ice2','ice3','ice3-velaro','ice3neo','icet','ice4','icel']);
export const LABELS=Object.freeze({ice1:'ICE 1',ice2:'ICE 2',ice3:'ICE 3','ice3-velaro':'ICE 3 Velaro D',ice3neo:'ICE 3neo',icet:'ICE T',ice4:'ICE 4',icel:'ICE L'});
const source={
  benelux:'https://www.deutschebahn.com/de/presse/pressestart_zentrales_uebersicht/ICE-3neo-wird-fuer-weitere-europaeische-Einsaetze-fit-gemacht-13437392',
  berlin:'https://www.deutschebahn.com/de/presse/presse-regional/pr-hamburg-de/aktuell/presseinformationen-regional/Schneller-als-geplant-ICE-3neo-ab-sofort-zwischen-Berlin-und-Amsterdam-im-Einsatz-13562196',
  antwerp:'https://www1.deutschebahn.com/de/presse/pressestart_zentrales_uebersicht/Ab-sofort-und-ohne-Umstieg-ICE-verbindet-Koeln-mit-Bruesseler-Flughafen-und-Antwerpen-14029908',
  sylt:'https://sylt1.tv/fahrplanwechsel-13-dezember-2026-sylt-marschbahn-autozug/',
  tilt:'https://www.deutschebahn.com/de/ICE-T-7033054'
};
const fallback=()=>({type:null,iconType:'ice4',confidence:'fallback',source:null});
const norm=s=>(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/ß/g,'ss');
export function plannedType(trip,stops,date){
  // Trust only a future explicitly sourced, date-specific assignment or a
  // documented service corridor. Never interpret a line number as a train type.
  const assignment=trip.vehicle_assignment;
  if(assignment?.date===date&&TYPES.includes(assignment.type)&&typeof assignment.source==='string'&&assignment.source.startsWith('https://')){
    return {type:assignment.type,iconType:assignment.type,confidence:'planned_assignment',source:assignment.source};
  }
  if(date<'2026-12-13'||date>'2027-01-12')return fallback();
  const names=trip.stops.map(s=>norm(stops[s[1]]?.name));
  const has=re=>names.some(n=>re.test(n));
  const amsterdam=has(/^amsterdam centraal/),brussels=has(/^bruxelles midi|^brussel.zuid/);
  const frankfurt=has(/^frankfurt\(?main\)?hbf|^frankfurt.*flughafen fern/);
  const berlin=has(/^berlin hbf|^berlin sudkreuz|^berlin ostbahnhof/);
  const cologne=has(/^koln hbf|^koln messe/),aachen=has(/^aachen hbf/);
  const hamburg=has(/^hamburg hbf|^hamburg.altona/);
  const known=(type,url,confidence='planned_corridor')=>({type,iconType:type,confidence,source:url});
  if(amsterdam&&frankfurt&&has(/^arnhem/))return known('ice3neo',source.benelux);
  if(brussels&&frankfurt&&aachen)return known('ice3neo',source.benelux);
  if(amsterdam&&berlin)return known('ice3neo',source.berlin);
  if(has(/^antwerpen centraal/)&&cologne&&aachen)return known('ice3neo',source.antwerp);
  if(has(/^westerland/)&&hamburg&&(berlin||frankfurt||cologne))return known('icel',source.sylt);
  // DB documents main ICE T service corridors, but not individual formations.
  if((frankfurt&&has(/^erfurt hbf/)&&has(/^leipzig hbf/)&&has(/^dresden hbf/))||
     (frankfurt&&has(/^nurnberg hbf/)&&has(/^passau hbf/)&&has(/^wien hbf/)))return known('icet',source.tilt,'estimated_corridor');
  return fallback();
}
// Compact, deliberately exaggerated front/roof proportions for map readability.
// All sprites have the same canvas, nose pointing north, transparent background.
const designs={
  ice1:{nose:12,glass:'square',vents:3,body:68,coach:39,panto:true},
  ice2:{nose:16,glass:'square',vents:2,body:62,coach:45,panto:true},
  ice3:{nose:27,glass:'oval',vents:1,body:68,coach:39},
  'ice3-velaro':{nose:25,glass:'oval',vents:2,body:68,coach:39},
  ice3neo:{nose:31,glass:'long',vents:2,body:68,coach:39},
  icet:{nose:21,glass:'round',vents:1,body:63,coach:40,fans:true},
  ice4:{nose:14,glass:'wide',vents:2,body:69,coach:38,fans:true},
  icel:{nose:8,glass:'square',vents:3,body:47,coach:60,panto:true,locomotive:true}
};
export function sprite(type,station=false){
  const d=designs[type]||designs.ice4;
  const canvas=document.createElement('canvas');canvas.width=80;canvas.height=144;
  const c=canvas.getContext('2d',{willReadFrequently:true});
  const cx=40,left=23,right=57,top=10,end=top+d.body,back=end+5+d.coach;
  const bodyGradient=()=>{const g=c.createLinearGradient(left,0,right,0);for(const [p,col] of [[0,'#67798b'],[.11,'#d0dbe4'],[.30,'#f8fafc'],[.55,'#e3eaf0'],[.83,'#b3c1cd'],[1,'#667889']])g.addColorStop(p,col);return g;};
  function shell(y0,y1,nose,front){
    c.beginPath();
    if(front){c.moveTo(cx,y0);c.bezierCurveTo(cx+12,y0+1,right,y0+nose*.62,right,y0+nose);c.lineTo(right,y1-5);c.quadraticCurveTo(right,y1,cx+10,y1);c.lineTo(cx-10,y1);c.quadraticCurveTo(left,y1,left,y1-5);c.lineTo(left,y0+nose);c.bezierCurveTo(left,y0+nose*.62,cx-12,y0+1,cx,y0);}
    else{c.moveTo(left+4,y0);c.lineTo(right-4,y0);c.quadraticCurveTo(right,y0,right,y0+5);c.lineTo(right,y1-5);c.quadraticCurveTo(right,y1,right-4,y1);c.lineTo(left+4,y1);c.quadraticCurveTo(left,y1,left,y1-5);c.lineTo(left,y0+5);c.quadraticCurveTo(left,y0,left+4,y0);}
    c.closePath();
  }
  function paintShell(y0,y1,nose,front){
    c.save();shell(y0,y1,nose,front);c.shadowColor='#030a13';c.shadowBlur=5;c.shadowOffsetY=3;c.fillStyle=bodyGradient();c.fill();c.restore();
    shell(y0,y1,nose,front);c.strokeStyle='#13222f';c.lineWidth=2;c.stroke();
    c.save();c.clip();c.fillStyle='#db3045';c.fillRect(left+1,y0+4,2.4,y1-y0-7);c.fillRect(right-3.4,y0+4,2.4,y1-y0-7);
    c.fillStyle='#ffffff70';c.fillRect(left+5,y0+nose+1,1.3,Math.max(0,y1-y0-nose-4));c.restore();
  }
  paintShell(top,end,d.nose,true);
  c.fillStyle='#172633';c.fillRect(29,end-1,22,7);
  paintShell(end+5,back,0,false);
  const glassTop=top+Math.max(5,d.nose*.30),glassHeight=d.glass==='long'?24:d.glass==='oval'?20:d.glass==='round'?17:11;
  const gg=c.createLinearGradient(0,glassTop,0,glassTop+glassHeight);gg.addColorStop(0,'#587a94');gg.addColorStop(.36,'#1b3347');gg.addColorStop(1,'#0e202e');
  c.fillStyle=gg;c.beginPath();
  if(['oval','long','round'].includes(d.glass)){c.ellipse(cx,glassTop+glassHeight*.65,d.glass==='round'?11:10,glassHeight*.65,0,0,Math.PI*2);}
  else{const w=d.glass==='wide'?25:23;c.roundRect(cx-w/2,glassTop+3,w,glassHeight,3);}
  c.fill();
  c.strokeStyle='#9fb7c766';c.lineWidth=1;c.stroke();
  const y=top+d.nose+8;
  function vent(y,h){if(y+h>end-3)return;c.fillStyle='#82919e';c.fillRect(31,y,18,h);c.fillStyle='#c2ccd4';c.fillRect(32,y+1,16,h-2);c.strokeStyle='#657480';c.lineWidth=.85;for(let i=2;i<h;i+=2.5){c.beginPath();c.moveTo(32,y+i);c.lineTo(48,y+i);c.stroke();}}
  for(let i=0;i<d.vents;i++)vent(y+i*10,8);
  if(d.fans&&y+24<end-4){for(const x of [35,45]){c.beginPath();c.arc(x,y+21,4,0,Math.PI*2);c.fillStyle='#637786';c.fill();c.strokeStyle='#bcc8d0';c.stroke();}}
  if(d.panto){const py=end-17;c.strokeStyle='#3d4c59';c.lineWidth=2;c.strokeRect(32,py,16,12);c.beginPath();c.moveTo(33,py+11);c.lineTo(40,py+1);c.lineTo(47,py+11);c.stroke();}
  c.fillStyle='#b8c5ce';c.fillRect(32,end+12,16,Math.max(5,d.coach-17));
  c.strokeStyle='#748795';c.lineWidth=.9;c.strokeRect(32,end+12,16,Math.max(5,d.coach-17));
  // Front and rear lights are baked into the image; no per-frame glow.
  c.fillStyle=station?'#cfdae2':'#fff4d1';
  const ly=top+Math.max(5,d.nose*.45);c.fillRect(30,ly,3,4);c.fillRect(47,ly,3,4);
  c.fillStyle='#b52236';c.fillRect(29,back-4,4,2);c.fillRect(47,back-4,4,2);
  return c.getImageData(0,0,80,144);
}
