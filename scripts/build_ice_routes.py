#!/usr/bin/env python3
"""ICE Radar 0.5: inferred rail paths and sourced directional speed limits.
No straight-line substitute for unresolved rail routes; unknown speeds stay null.
"""
import argparse
import collections
import datetime as dt
import gzip
import hashlib
import heapq
import json
import math
import os
import pathlib
import re
import urllib.parse
import urllib.request

ROOT=pathlib.Path(".")
CACHE=ROOT/"ice-infrastructure.json.gz"
OUT=ROOT/"ice-route-legs.json"
STATUS=ROOT/"ice-route-status.json"
TIMETABLE=ROOT/"ice-timetable.json"
NETWORK=ROOT/"ice-network.geojson"
QUERY='''[out:json][timeout:90];
rel["route"="train"]["ref"~"(^|[^[:alnum:]])ICE([[:space:][:digit:];/]|$)",i](43,-1,56,20)->.ice;
way(r.ice)["railway"="rail"];
out geom;'''
ENDPOINTS=("https://ovp.dresel.systems/api/interpreter","https://overpass-api.de/api/interpreter")
# Coordinates quantized at about one metre, graph edges measured in metres.
R=6371008.8
def distance(a,b):
    x=math.radians(b[0]-a[0])*math.cos(math.radians((a[1]+b[1])/2))
    y=math.radians(b[1]-a[1])
    return R*math.hypot(x,y)
def point(x,y):
    return (round(float(x),5),round(float(y),5))
def speed(value):
    m=re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*(km/h|kph|mph)?\s*",str(value or ""),re.I)
    if not m: return None
    v=float(m.group(1))*(1.609344 if (m.group(2) or "").lower()=="mph" else 1)
    return round(v,1) if 5<=v<=400 else None
def limits(tags):
    general=speed(tags.get("maxspeed"))
    return tuple(speed(tags[k]) if k in tags else general for k in ("maxspeed:forward","maxspeed:backward"))
def atomic(path,payload):
    tmp=path.with_suffix(path.suffix+".tmp")
    tmp.write_bytes(payload)
    os.replace(tmp,path)
def dump(data):
    return (json.dumps(data,ensure_ascii=False,separators=(",",":"),sort_keys=True)+"\n").encode()
def infrastructure(refresh=False):
    old=None
    if CACHE.exists():
        try:
            old=json.loads(gzip.decompress(CACHE.read_bytes()))
            age=dt.datetime.now(dt.timezone.utc)-dt.datetime.fromisoformat(old["fetched_at"])
            if not refresh and age.days<30: return old
        except Exception as e: print("Infrastructure cache unreadable:",e,flush=True)
    for endpoint in ENDPOINTS:
        try:
            req=urllib.request.Request(endpoint,data=urllib.parse.urlencode({"data":QUERY}).encode(),headers={"User-Agent":"ICE-Radar/0.5 (https://github.com/hhhihihihpdwwd/ice-radar)","Accept":"application/json"})
            with urllib.request.urlopen(req,timeout=110) as resp:
                data=json.load(resp)
            if data.get("remark"): raise ValueError(data["remark"])
            ways=[]
            for w in data.get("elements",[]):
                if w.get("type")!="way": continue
                pts=[point(p["lon"],p["lat"]) for p in w.get("geometry",[]) if p]
                if len(pts)<2: continue
                tags=w.get("tags",{})
                if tags.get("service") in ("yard","siding","spur"): continue
                f,b=limits(tags)
                ways.append([w["id"],f,b,pts])
            if len(ways)<100 or not any(w[1] or w[2] for w in ways): raise ValueError("Insufficient tagged OSM ways")
            result={"fetched_at":dt.datetime.now(dt.timezone.utc).isoformat(),"source":"OpenStreetMap ICE route relations / maxspeed","ways":ways}
            atomic(CACHE,gzip.compress(dump(result),compresslevel=6,mtime=0))
            print("Infrastructure ways:",len(ways),flush=True)
            return result
        except Exception as e: print("Infrastructure endpoint failed:",endpoint,e,flush=True)
    if old:
        print("Using last verified infrastructure cache",flush=True)
        return old
    print("No speed-tag cache available; routing against existing network only",flush=True)
    return {"fetched_at":None,"source":None,"ways":[]}

class Graph:
    def __init__(self):
        self.points=[]
        self.ids={}
        self.adj=[]
        self.ends=set()
        self.grid=collections.defaultdict(list)
        self.edge_count=0
    def node(self,p):
        p=point(*p)
        i=self.ids.get(p)
        if i is not None:return i
        i=len(self.points);self.ids[p]=i;self.points.append(p);self.adj.append({})
        return i
    def edge(self,a,b,length,limit,kind):
        if a==b or length<0.1:return
        # Prefer an actual OSM-tagged rail edge to duplicates from the overview.
        existing=self.adj[a].get(b)
        rank={"osm":0,"network":1,"gap":2}
        if existing and rank[existing[2]]<=rank[kind]:
            if existing[2]==kind=="osm" and limit is not None and (existing[1] is None or limit<existing[1]):
                self.adj[a][b]=(length,limit,kind)
            return
        if existing is None:self.edge_count+=1
        self.adj[a][b]=(length,limit,kind)
    def line(self,pts,f=None,b=None,kind="network"):
        if len(pts)<2:return
        self.ends.update((self.node(pts[0]),self.node(pts[-1])))
        for p,q in zip(pts,pts[1:]):
            length=distance(p,q)
            if length<0.1:continue
            # Densify long rail segments for station snapping, not straight-line fallbacks.
            n=max(1,math.ceil(length/300))
            a=self.node(p)
            for k in range(1,n+1):
                t=k/n;c=self.node((p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1])))
                d=distance(self.points[a],self.points[c])
                self.edge(a,c,d,f,kind);self.edge(c,a,d,b,kind);a=c
    def cell(self,p):
        return (math.floor(p[0]/.01),math.floor(p[1]/.01))
    def nearby(self,p,r):
        x,y=self.cell(p)
        dx=math.ceil(r/500)+1;dy=math.ceil(r/1000)+1
        out=[]
        for i in range(x-dx,x+dx+1):
            for j in range(y-dy,y+dy+1):
                for v in self.grid.get((i,j),[]):
                    d=distance(p,self.points[v])
                    if d<=r:out.append((d,v))
        return sorted(out)
    def finish(self):
        for i,p in enumerate(self.points):self.grid[self.cell(p)].append(i)
        # Bridge only tiny endpoint discontinuities, explicitly labelled as inferred gaps.
        # Avoid connecting already adjacent vertices; preserve uncertainty in output.
        for a in sorted(self.ends):
            for d,b in self.nearby(self.points[a],55)[:8]:
                if a==b or b in self.adj[a] or b not in self.ends or d<1:continue
                self.edge(a,b,d,None,"gap");self.edge(b,a,d,None,"gap")
    def candidates(self,p):
        near=self.nearby(p,900)
        if not near:return []
        best=near[0][0]
        return [(d,v) for d,v in near if d<=min(900,best+250)][:10]
    def route(self,a,b):
        starts=self.candidates(a);ends=self.candidates(b)
        if not starts or not ends:return None,"station_not_snapped"
        target={v:d for d,v in ends}
        costs={};parent={};heap=[]
        def heuristic(v):return max(0,distance(self.points[v],b)-900)
        for d,v in starts:
            costs[v]=d*3;parent[v]=None
            heapq.heappush(heap,(costs[v]+heuristic(v),costs[v],v))
        best=None;bestcost=math.inf
        direct=distance(a,b)
        # Permit a modest detour; reject impossible leaps or gratuitous long loops.
        cap=max(15000,direct*3+10000)
        while heap:
            f,c,u=heapq.heappop(heap)
            if c!=costs.get(u):continue
            if f>=bestcost or c>cap*1.5:break
            if u in target:
                v=c+target[u]*3
                if v<bestcost:bestcost=v;best=u
            for v,(d,limit,kind) in self.adj[u].items():
                w=d*(1 if kind=="osm" else 1.12 if kind=="network" else 3)+ (180 if kind=="gap" else 0)
                nc=c+w
                if nc<costs.get(v,math.inf):
                    costs[v]=nc;parent[v]=u
                    heapq.heappush(heap,(nc+heuristic(v),nc,v))
        if best is None:return None,"disconnected"
        nodes=[best]
        while parent[nodes[-1]] is not None:nodes.append(parent[nodes[-1]])
        nodes.reverse()
        if len(nodes)<2:return None,"coincident_stops"
        points=[self.points[i] for i in nodes]
        segments=[];total=known=gaps=0
        # Each span starts at the preceding end vertex and ends at end_index.
        for i,(u,v) in enumerate(zip(nodes,nodes[1:]),1):
            d,lim,kind=self.adj[u][v];total+=d
            if lim is not None:known+=d
            if kind=="gap":gaps+=d
            if segments and segments[-1][1:]==[lim,kind]:segments[-1][0]=i
            else:segments.append([i,lim,kind])
        if total>cap:return None,"excessive_detour"
        if gaps>max(150,total*.015):return None,"too_many_inferred_gaps"
        return {"geometry":[list(p) for p in points],"length_m":round(total),
                "speed_spans":segments,"known_limit_m":round(known),"inferred_gap_m":round(gaps),
                "snap_m":[round(distance(a,points[0])),round(distance(b,points[-1]))],
                "quality":"inferred_rail_route"},None

def self_test():
    assert speed("250")==250 and speed("100 mph")==160.9 and speed("signals") is None
    assert limits({"maxspeed":"160","maxspeed:forward":"250","maxspeed:backward":"signals"})==(250,None)
    g=Graph();g.line([(10,50),(10.01,50),(10.02,50)],200,160,"osm");g.finish()
    r,e=g.route((10,50),(10.02,50));assert not e and r["known_limit_m"]>0
    assert r["speed_spans"][0][1]==200
    r,e=g.route((10.02,50),(10,50));assert not e and r["speed_spans"][0][1]==160
    r,e=g.route((10,50),(11,50));assert e and r is None
    print("Self-tests passed: directional limits, geometry, disconnected route rejection",flush=True)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--self-test",action="store_true");parser.add_argument("--refresh-infrastructure",action="store_true")
    args=parser.parse_args();self_test()
    if args.self_test:return
    timetable_bytes=TIMETABLE.read_bytes()
    network_bytes=NETWORK.read_bytes()
    timetable=json.loads(timetable_bytes);network=json.loads(network_bytes)
    infra=infrastructure(args.refresh_infrastructure)
    g=Graph()
    for _,f,b,pts in infra["ways"]:g.line(pts,f,b,"osm")
    for feature in network["features"]:
        if feature["geometry"]["type"]=="LineString":g.line(feature["geometry"]["coordinates"])
    g.finish()
    print("Graph:",len(g.points),"nodes,",g.edge_count,"directed edges",flush=True)
    stops=timetable["stops"];pairs=collections.defaultdict(list)
    for trip in timetable["trips"]:
        for a,b in zip(trip["stops"],trip["stops"][1:]):
            pairs[(a[1],b[1])].append(b[2]-a[3])
    legs={};lookup={};unresolved=collections.Counter();quality=collections.Counter()
    known=total=0;bad=0;instances=covered=0;cache={}
    for i,((a,b),durations) in enumerate(sorted(pairs.items())):
        sa,sb=stops[a],stops[b];p=point(sa["lon"],sa["lat"]);q=point(sb["lon"],sb["lat"])
        key=(p,q);instances+=len(durations)
        if key not in cache:cache[key]=g.route(p,q)
        route,reason=cache[key]
        if reason:
            unresolved[reason]+=1;lookup.setdefault(a,{})[b]=None
            continue
        leg_id=hashlib.sha256(repr(key).encode()).hexdigest()[:20]
        legs[leg_id]=route
        lookup.setdefault(a,{})[b]=leg_id
        covered+=len(durations)
        known+=route["known_limit_m"];total+=route["length_m"]
        if any(t<=0 or route["length_m"]/(t or 1)*3.6>330 for t in durations):bad+=1
        if i%100==0:print(f"Routed {i}/{len(pairs)} ordered station pairs",flush=True)
    complete=0;today_complete=0;today=dt.datetime.now(dt.timezone.utc).astimezone(__import__("zoneinfo").ZoneInfo("Europe/Berlin")).date().isoformat()
    for trip in timetable["trips"]:
        ok=all(lookup.get(a[1],{}).get(b[1]) for a,b in zip(trip["stops"],trip["stops"][1:]))
        complete+=ok
        today_complete+=bool(ok and today in trip["days"])
    data={"schema_version":1,"mode":"inferred routing; not authoritative train path",
          "speed_source":"OpenStreetMap maxspeed / directional tags; null means unavailable",
          "speed_span_columns":["end_vertex_index","limit_kmh","geometry_source"],
          "timetable_sha256":hashlib.sha256(timetable_bytes).hexdigest(),
          "network_sha256":hashlib.sha256(network_bytes).hexdigest(),
          "infrastructure_fetched_at":infra["fetched_at"],"lookup":lookup,"legs":legs}
    payload=dump(data)
    if not legs or covered/instances<.10:raise ValueError("Routing coverage below minimum; retaining previous deployment")
    if len(payload)>65_000_000:raise ValueError("Route file exceeds size budget")
    status={"checked_at":dt.datetime.now(dt.timezone.utc).isoformat(),"schema_version":1,
            "station_pairs":len(pairs),"resolved_pairs":sum(v is not None for x in lookup.values() for v in x.values()),
            "unique_geometries":len(legs),"unresolved_reasons":dict(unresolved),
            "trip_leg_instances":instances,"resolved_trip_leg_instances":covered,
            "complete_trip_patterns":complete,"total_trip_patterns":len(timetable["trips"]),
            "today_complete_journeys":today_complete,"today":today,
            "speed_limit_distance_coverage":round(known/total,4) if total else 0,
            "tagged_infrastructure_ways":sum(w[1] is not None or w[2] is not None for w in infra["ways"]),
            "infrastructure_fetched_at":infra["fetched_at"],
            "pairs_with_impossible_average_speed":bad,"bytes":len(payload),
            "sha256":hashlib.sha256(payload).hexdigest(),"timetable_sha256":data["timetable_sha256"],
            "limitations":["Shortest plausible rail route inferred from ordered stops; actual train path not verified.",
                           "Unknown speed limits are null. No temporary restrictions or train-specific authorization.",
                           "Station snapping and very short gaps are approximations. Unresolved pairs have no geometry."]}
    atomic(OUT,payload);atomic(STATUS,dump(status))
    print(json.dumps(status,ensure_ascii=False,indent=2),flush=True)

if __name__=="__main__":main()
