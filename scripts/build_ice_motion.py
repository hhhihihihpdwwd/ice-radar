#!/usr/bin/env python3
"""ICE Radar 0.6: reproducible, schedule-constrained kinematic motion profiles."""
import argparse
import collections
import datetime as dt
import hashlib
import json
import math
import os
import pathlib
from zoneinfo import ZoneInfo
from build_ice_routes import distance

ROOT=pathlib.Path(".")
OUT=ROOT/"ice-motion.json"
STATUS=ROOT/"ice-motion-status.json"
TIMETABLE=ROOT/"ice-timetable.json"
ROUTES=ROOT/"ice-route-legs.json"
# Model assumptions, not specifications for a particular ICE class.
ACCEL=.35  # m/s²
BRAKE=.55  # m/s²
TRAIN_CAP=300  # km/h; type unknown, model ceiling only
ESTIMATED_CAPS=(160,200,230,250,280,300)
STATION_CAP=60
STATION_ZONE=700 # metres, approximate
STEP=500 # metres, spatial resolution
MODEL_VERSION=1

def sha(b):return hashlib.sha256(b).hexdigest()
def dump(value):return (json.dumps(value,separators=(",",":"),sort_keys=True,ensure_ascii=False,allow_nan=False)+"\n").encode()
def atomic(path,b):
    p=path.with_suffix(path.suffix+".tmp");p.write_bytes(b);os.replace(p,path)

def make_mesh(leg):
    points=leg["geometry"]
    if len(points)<2:raise ValueError("Missing geometry")
    cumulative=[0.]
    for p,q in zip(points,points[1:]):cumulative.append(cumulative[-1]+distance(p,q))
    length=cumulative[-1]
    if length<1 or abs(length-leg["length_m"])>max(3,length*.002):raise ValueError("Invalid route distance")
    spans=[];start=0
    for end,limit,kind in leg["speed_spans"]:
        if not isinstance(end,int) or end<=start or end>=len(points):raise ValueError("Invalid speed span")
        if limit is not None and (not math.isfinite(limit) or not 5<=limit<=400):raise ValueError("Invalid speed limit")
        spans.append((cumulative[start],cumulative[end],limit,kind));start=end
    if start!=len(points)-1:raise ValueError("Incomplete speed spans")
    cuts={0.,length}
    for lo,hi,_,_ in spans:cuts.update((lo,hi))
    cuts.update((min(STATION_ZONE,length/2),max(length-STATION_ZONE,length/2)))
    cuts=sorted(cuts)
    s=[0.];limits=[];estimated=0.
    k=0
    for lo,hi in zip(cuts,cuts[1:]):
        if hi-lo<1e-6:continue
        while k+1<len(spans) and lo>=spans[k][1]-1e-6:k+=1
        _,_,limit,kind=spans[k]
        station=lo<STATION_ZONE or hi>length-STATION_ZONE
        n=max(2,math.ceil((hi-lo)/STEP)) # at least one internal node, even on a short leg
        for i in range(1,n+1):
            s.append(lo+(hi-lo)*i/n)
            limits.append((limit,kind,station))
        if limit is None:estimated+=hi-lo
    return s,limits,estimated

def fastest(mesh,unknown_cap):
    s,limits,estimated=mesh
    caps=[]
    for limit,kind,station in limits:
        cap=min(TRAIN_CAP,limit if limit is not None else unknown_cap)
        if station:cap=min(cap,STATION_CAP)
        if kind=="gap":cap=min(cap,40) # synthetic short gap, extra caution in model
        caps.append(cap/3.6)
    v=[0.]+[min(a,b) for a,b in zip(caps,caps[1:])]+[0.]
    for i,ds in enumerate(b-a for a,b in zip(s,s[1:])):
        v[i+1]=min(v[i+1],math.sqrt(v[i]**2+2*ACCEL*ds))
    for i in range(len(s)-2,-1,-1):
        ds=s[i+1]-s[i]
        v[i]=min(v[i],math.sqrt(v[i+1]**2+2*BRAKE*ds))
    t=[0.]
    for i,ds in enumerate(b-a for a,b in zip(s,s[1:])):
        if v[i]+v[i+1]<=0:return None
        t.append(t[-1]+2*ds/(v[i]+v[i+1]))
    return t,v,caps

def profile(mesh,duration):
    if duration<=0:return None,"nonpositive_duration"
    s,limits,estimated=mesh
    # Prefer the lowest estimated ceiling compatible with the timetable. Never
    # raise a sourced limit. Unknown limits remain explicitly estimated.
    for cap in (ESTIMATED_CAPS if estimated else (ESTIMATED_CAPS[0],)):
        result=fastest(mesh,cap)
        if result is None:continue
        t,v,edge_caps=result
        if t[-1]>duration+1e-7:continue
        scale=duration/t[-1]
        times=[x*scale for x in t];times[-1]=float(duration)
        speeds=[x/scale for x in v]
        # Uniform time scaling preserves distance, continuity, acceleration
        # and all model speed ceilings, without inventing time at stations.
        for i,ds in enumerate(b-a for a,b in zip(s,s[1:])):
            assert max(speeds[i],speeds[i+1])<=edge_caps[i]+1e-7
            a=(speeds[i+1]**2-speeds[i]**2)/(2*ds)
            assert -BRAKE-1e-7<=a<=ACCEL+1e-7
            assert abs((speeds[i]+speeds[i+1])*.5*(times[i+1]-times[i])-ds)<1e-5*max(1,ds)
        knots=[[round(t0,4),round(s0,3),round(v0,5)] for t0,s0,v0 in zip(times,s,speeds)]
        # Keep every change of acceleration; merge constant-speed or constant-
        # acceleration intervals only when the exact trajectory is preserved.
        compact=[knots[0]]
        for i in range(1,len(knots)-1):
            a0=(speeds[i]-speeds[i-1])/(times[i]-times[i-1])
            a1=(speeds[i+1]-speeds[i])/(times[i+1]-times[i])
            if abs(a0-a1)>1e-8:compact.append(knots[i])
        compact.append(knots[-1])
        if any(b[0]<=a[0] or b[1]<=a[1] for a,b in zip(compact,compact[1:])):
            # extremely tiny geometry segments cannot be represented safely at this precision
            return None,"unrepresentable_precision"
        return {"knots":compact,"duration_s":duration,"length_m":round(s[-1],3),
                "estimated_limit_m":round(estimated),"estimated_cap_kmh":cap if estimated else None,
                "peak_kmh":round(max(speeds)*3.6,1),"minimum_travel_time_s":round(t[-1],2),
                "quality":"estimated_limits" if estimated else "osm_limits_modelled"},None
    return None,"infeasible_under_model"

def verify(p):
    k=p["knots"]
    assert k[0]==[0,0,0] and k[-1][0]==p["duration_s"] and k[-1][2]==0
    assert abs(k[-1][1]-p["length_m"])<.002
    for a,b in zip(k,k[1:]):
        dt0=b[0]-a[0];ds=b[1]-a[1]
        assert dt0>0 and ds>0
        assert min(a[2],b[2])>=0
        assert max(a[2],b[2])*3.6<=TRAIN_CAP+.01
        assert abs(ds-(a[2]+b[2])*dt0/2)<max(.02,ds*1e-5)
        accel=(b[2]-a[2])/dt0
        assert -BRAKE-.001<=accel<=ACCEL+.001

def self_test():
    geom=[[10,50],[10.05,50],[10.1,50]]
    n=sum(distance(a,b) for a,b in zip(geom,geom[1:]))
    leg={"geometry":geom,"length_m":round(n),"speed_spans":[[1,120,"osm"],[2,200,"osm"]]}
    mesh=make_mesh(leg)
    p,e=profile(mesh,600);assert p and not e and p["quality"]=="osm_limits_modelled";verify(p)
    p,e=profile(mesh,10);assert not p and e=="infeasible_under_model"
    leg["speed_spans"]=[[2,None,"network"]]
    p,e=profile(make_mesh(leg),600);assert p and p["estimated_cap_kmh"]==160;verify(p)
    short={"geometry":[[10,50],[10.0001,50]],"length_m":round(distance([10,50],[10.0001,50])),"speed_spans":[[1,60,"osm"]]}
    p,e=profile(make_mesh(short),20);assert p;verify(p)
    print("Physics self-tests passed: exact duration, start/end rest, speed ceilings, acceleration, impossible journey rejection",flush=True)

def main():
    parser=argparse.ArgumentParser();parser.add_argument("--self-test",action="store_true");args=parser.parse_args()
    self_test()
    if args.self_test:return
    tb=TIMETABLE.read_bytes();rb=ROUTES.read_bytes();timetable=json.loads(tb);routes=json.loads(rb)
    if routes["timetable_sha256"]!=sha(tb):raise ValueError("Mismatched route and timetable snapshots")
    meshes={};profiles={};errors=collections.Counter();quality=collections.Counter();today_errors=collections.Counter()
    today=dt.datetime.now(ZoneInfo("Europe/Berlin")).date().isoformat()
    today_total=today_ok=complete=0;today_legs=today_legs_ok=legs_total=legs_ok=0
    # Cache only unique route-duration pairs, not every scheduled service day.
    failed={}
    for trip in timetable["trips"]:
        current=today in trip["days"];ok=True
        if current:today_total+=1
        for a,b in zip(trip["stops"],trip["stops"][1:]):
            legs_total+=1
            if current:today_legs+=1
            legid=routes["lookup"].get(a[1],{}).get(b[1]);duration=b[2]-a[3]
            key=(legid,duration);reason=None
            if not legid:reason="unresolved_rail_path"
            elif key in failed:reason=failed[key]
            else:
                per_leg=profiles.setdefault(legid,{})
                if str(duration) not in per_leg:
                    if legid not in meshes:meshes[legid]=make_mesh(routes["legs"][legid])
                    p,reason=profile(meshes[legid],duration)
                    if p:
                        verify(p);per_leg[str(duration)]=p;quality[p["quality"]]+=1
                    else:failed[key]=reason
            if reason:
                ok=False;errors[reason]+=1
                if current:today_errors[reason]+=1
            else:
                legs_ok+=1
                if current:today_legs_ok+=1
        complete+=ok
        today_ok+=bool(current and ok)
    profiles={k:v for k,v in profiles.items() if v}
    count=sum(map(len,profiles.values()))
    if not count or today_total==0 or today_ok==0:raise ValueError("No complete daily simulation")
    data={"schema_version":MODEL_VERSION,"mode":"scheduled simulation; never measured positions",
          "timetable_sha256":sha(tb),"routes_sha256":sha(rb),
          "model":{"acceleration_m_s2":ACCEL,"braking_m_s2":BRAKE,"assumed_train_ceiling_kmh":TRAIN_CAP,
                   "unknown_limit_candidates_kmh":list(ESTIMATED_CAPS),"station_zone_m":STATION_ZONE,"station_ceiling_kmh":STATION_CAP,
                   "vehicle_type":"unknown; generic ICE model, not class-specific"},
          "knot_columns":["elapsed_seconds","distance_metres","speed_metres_per_second"],
          "profiles":profiles}
    payload=dump(data)
    if len(payload)>30_000_000:raise ValueError("Motion snapshot exceeds size budget")
    status={"schema_version":MODEL_VERSION,"checked_at":dt.datetime.now(dt.timezone.utc).isoformat(),
            "today":today,"today_scheduled_journeys":today_total,"today_complete_simulations":today_ok,
            "today_leg_instances":today_legs,"today_simulatable_leg_instances":today_legs_ok,
            "complete_trip_patterns":complete,"total_trip_patterns":len(timetable["trips"]),
            "simulatable_leg_instances":legs_ok,"total_leg_instances":legs_total,
            "unique_motion_profiles":count,"profile_quality":dict(quality),"excluded_leg_reasons":dict(errors),
            "today_excluded_leg_reasons":dict(today_errors),"bytes":len(payload),"sha256":sha(payload),
            "timetable_sha256":data["timetable_sha256"],"routes_sha256":data["routes_sha256"],
            "limitations":["Generic assumed acceleration and braking, no rolling-stock assignment.",
                           "Unknown speed limits use explicitly estimated ceilings, not verified legal limits.",
                           "Inferred rail paths may differ from actual train routes. No actual delays or dispatch data.",
                           "Unresolved or physically infeasible legs receive no motion profile."]}
    atomic(OUT,payload);atomic(STATUS,dump(status))
    print(json.dumps(status,ensure_ascii=False,indent=2),flush=True)

if __name__=="__main__":main()
