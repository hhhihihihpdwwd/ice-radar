#!/usr/bin/env python3
"""Build a lightweight ICE-only map from OSM train route relations."""
import collections
import csv
import io
import re
import tempfile
import zipfile
import shutil
import json
import math
import pathlib
import sys
import urllib.parse
import urllib.request
import time

# Only relations explicitly tagged with the ICE product in their reference.
QUERY = r'''
[out:json][timeout:90];
rel["route"="train"]["ref"~"(^|[^[:alnum:]])ICE([[:space:][:digit:];/]|$)",i](47,5,55.2,15.5)->.ice;
way(r.ice)["railway"="rail"];
out geom;
'''
ENDPOINTS = ("https://overpass.private.coffee/api/interpreter", "https://ovp.dresel.systems/api/interpreter", "https://overpass-api.de/api/interpreter")
OUTPUT = pathlib.Path("ice-network.geojson")

def download():
    payload = urllib.parse.urlencode({"data": QUERY}).encode()
    for endpoint in ENDPOINTS:
        try:
            request = urllib.request.Request(endpoint, data=payload, headers={"User-Agent":"ICE-Radar/0.3 (https://github.com/hhhihihihpdwwd/ice-radar)", "Accept":"application/json"})
            with urllib.request.urlopen(request, timeout=110) as response:
                data = json.load(response)
            if data.get("remark") or len(data.get("elements", [])) < 100:
                raise ValueError("Incomplete ICE route query")
            return data["elements"]
        except Exception as exc:
            print(f"{endpoint}: {exc}", file=sys.stderr, flush=True)
    raise RuntimeError("ICE route data not available from Overpass")

def distance_sq(p, a, b):
    # Approximate local metric: longitude degrees are shorter than latitude degrees.
    x, y = (p[0]-a[0])*0.65, p[1]-a[1]
    dx, dy = (b[0]-a[0])*0.65, b[1]-a[1]
    d = dx*dx+dy*dy
    t = min(1,max(0,(x*dx+y*dy)/d)) if d else 0
    return (x-t*dx)**2+(y-t*dy)**2

def simplify(points, tolerance=0.00012):
    if len(points)<3:
        return points
    keep={0,len(points)-1}
    stack=[(0,len(points)-1)]
    while stack:
        a,b=stack.pop()
        if b<=a+1: continue
        idx=max(range(a+1,b),key=lambda i:distance_sq(points[i],points[a],points[b]))
        if distance_sq(points[idx],points[a],points[b])>tolerance*tolerance:
            keep.add(idx)
            stack.extend(((a,idx),(idx,b)))
    return [points[i] for i in sorted(keep)]

def build(elements):
    # Deduplicate shared OSM ways, then merge degree-two junctions into long lines.
    ways={}
    seen=set()
    for item in elements:
        if item.get("type")!="way": continue
        pts=tuple((round(p["lon"],5),round(p["lat"],5)) for p in item.get("geometry",[]) if p)
        pts=tuple(p for i,p in enumerate(pts) if i==0 or p!=pts[i-1])
        if len(pts)<2: continue
        key=min(pts,pts[::-1])
        if key in seen: continue
        seen.add(key)
        ways[item["id"]]=pts
    if len(ways)<100:
        raise ValueError("Too few ICE railway ways")
    adj=collections.defaultdict(list)
    for i,pts in ways.items():
        adj[pts[0]].append(i)
        adj[pts[-1]].append(i)
    used=set()
    lines=[]
    def walk(i,start):
        result=[start]
        while i not in used:
            used.add(i)
            pts=ways[i]
            if pts[0]!=result[-1]: pts=pts[::-1]
            result.extend(pts[1:])
            end=result[-1]
            if len(adj[end])!=2: break
            choices=[j for j in adj[end] if j not in used]
            if len(choices)!=1: break
            i=choices[0]
        if len(result)>1: lines.append(simplify(result))
    for point,ids in adj.items():
        if len(ids)!=2:
            for i in ids:
                if i not in used: walk(i,point)
    for i,pts in ways.items():
        if i not in used: walk(i,pts[0])
    # Split very long merged paths so the renderer can spatially index them cheaply.
    features=[]
    for line in lines:
        for i in range(0,len(line)-1,399):
            segment=line[i:i+400]
            if len(segment)>1:
                features.append({"type":"Feature","properties":{},"geometry":{"type":"LineString","coordinates":segment}})
    if len(features)<20:
        raise ValueError("Too few merged ICE corridors")
    return {"type":"FeatureCollection","features":features}


ICE_PATTERN = re.compile(r"(?<![A-Z0-9])ICE(?=\s|\d|[-;/]|$)", re.I)
def is_ice(value):
    return bool(ICE_PATTERN.search(value or ""))

def gtfs_rows(archive, name):
    path=next((x for x in archive.namelist() if x.rsplit("/",1)[-1]==name),None)
    if path is None:
        raise ValueError(f"Missing {name}")
    with archive.open(path) as file:
        yield from csv.DictReader(io.TextIOWrapper(file,encoding="utf-8-sig",newline=""))

def build_gtfs():
    url="https://proxy.busone.app/deutschebahn/gtfs.zip"
    req=urllib.request.Request(url,headers={
        "User-Agent":"ICE-Radar/0.3 (https://github.com/hhhihihihpdwwd/ice-radar)",
        "X-BusOne-Client":"ICE Radar; https://github.com/hhhihihihpdwwd/ice-radar/issues",
        "X-BusOne-Use":"personal"
    })
    with tempfile.TemporaryFile() as temp:
        with urllib.request.urlopen(req,timeout=100) as response:
            shutil.copyfileobj(response,temp)
        temp.seek(0)
        with zipfile.ZipFile(temp) as archive:
            route_ids={r["route_id"] for r in gtfs_rows(archive,"routes.txt")
                       if is_ice(r.get("route_short_name")) or re.match(r"^ICE(?:\s|\d|$)",r.get("route_long_name",""),re.I)}
            shape_ids={t["shape_id"] for t in gtfs_rows(archive,"trips.txt")
                       if t.get("shape_id") and (t.get("route_id") in route_ids or is_ice(t.get("trip_short_name")))}
            if len(shape_ids)<10:
                raise ValueError(f"Only {len(shape_ids)} explicitly ICE-tagged shapes")
            print(f"GTFS: {len(route_ids)} ICE routes, {len(shape_ids)} ICE shapes",flush=True)
            points=collections.defaultdict(list)
            for row in gtfs_rows(archive,"shapes.txt"):
                key=row.get("shape_id")
                if key not in shape_ids: continue
                x,y=round(float(row["shape_pt_lon"]),5),round(float(row["shape_pt_lat"]),5)
                points[key].append((int(row["shape_pt_sequence"]),x,y))
    # Deduplicate all shared segments, then join them into lightweight lines.
    edges=set()
    for rows in points.values():
        coords=[(x,y) for _,x,y in sorted(rows)]
        for a,b in zip(coords,coords[1:]):
            if a!=b: edges.add((min(a,b),max(a,b)))
    if len(edges)<1000: raise ValueError("Incomplete GTFS ICE geometry")
    print(f"GTFS: {len(edges):,} unique ICE segments",flush=True)
    adj=collections.defaultdict(set)
    for a,b in edges:
        adj[a].add(b)
        adj[b].add(a)
    used=set()
    features=[]
    def walk(a,b):
        path=[a,b]
        used.add((min(a,b),max(a,b)))
        while len(adj[b])==2:
            c=next((p for p in adj[b] if p!=a),None)
            if c is None or (min(b,c),max(b,c)) in used: break
            used.add((min(b,c),max(b,c)))
            path.append(c)
            a,b=b,c
        path=simplify(path,0.00015)
        for i in range(0,len(path)-1,399):
            segment=path[i:i+400]
            if len(segment)>1:
                features.append({"type":"Feature","properties":{},"geometry":{"type":"LineString","coordinates":segment}})
    for a,neighbors in adj.items():
        if len(neighbors)!=2:
            for b in neighbors:
                if (min(a,b),max(a,b)) not in used: walk(a,b)
    for a,b in edges:
        if (a,b) not in used: walk(a,b)
    return {"type":"FeatureCollection","source":"BusOne / DELFI / OpenStreetMap","features":features}


def report_coverage(data):
    pts=[p for f in data["features"] for p in f["geometry"]["coordinates"]]
    if not pts: return []
    hubs={"Hamburg":(10.0067,53.5527),"Berlin":(13.3694,52.5251),"Hannover":(9.741,52.377),
          "Köln":(6.958,50.943),"Frankfurt":(8.6638,50.1072),"München":(11.5583,48.1402),
          "Stuttgart":(9.182,48.784),"Leipzig":(12.382,51.345)}
    missing=[name for name,(x,y) in hubs.items() if not any((p[0]-x)**2+(p[1]-y)**2<0.09**2 for p in pts)]
    print("Network coverage: "+(", ".join(missing)+" missing" if missing else "all eight major German hubs represented"),flush=True)
    return missing

if __name__=="__main__":
    datasets=[]
    if OUTPUT.exists():
        try: datasets.append(json.loads(OUTPUT.read_text(encoding="utf-8")))
        except Exception: pass
    if not datasets:
        try: datasets.append(build_gtfs())
        except Exception as exc: print(f"GTFS unavailable: {exc}",file=sys.stderr,flush=True)
    try:
        osm=build(download())
        osm["source"]="OpenStreetMap ICE route relations"
        datasets.append(osm)
    except Exception as exc:
        print(f"OSM route supplement unavailable: {exc}",file=sys.stderr,flush=True)
    if not datasets: raise RuntimeError("No verified ICE data available")
    seen=set()
    features=[]
    for dataset in datasets:
        for f in dataset.get("features",[]):
            pts=tuple(tuple(p) for p in f["geometry"]["coordinates"])
            key=min(pts,pts[::-1])
            if key not in seen:
                seen.add(key)
                features.append(f)
    data={"type":"FeatureCollection","source":"BusOne / DELFI / OpenStreetMap" if any("BusOne" in d.get("source","") for d in datasets) else "OpenStreetMap ICE route relations","features":features,"schema_version":2}
    missing=report_coverage(data)
    data["missing_major_hubs"]=missing
    payload=json.dumps(data,separators=(",",":"),ensure_ascii=False)
    if len(payload)>12_000_000: raise ValueError("Network exceeds map size budget")
    OUTPUT.write_text(payload+"\n",encoding="utf-8")
    print(f"ICE-only map: {len(features)} lines, {len(payload):,} bytes",flush=True)
