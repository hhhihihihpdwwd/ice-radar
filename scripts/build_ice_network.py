#!/usr/bin/env python3
"""Build a lightweight ICE-only map from OSM train route relations."""
import collections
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
rel["route"="train"]["ref"~"(^|[^[:alnum:]])ICE([[:space:][:digit:];/]|$)",i](43,-1,58,25)->.ice;
way(r.ice)["railway"="rail"];
out geom;
'''
ENDPOINTS = ("https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter")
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

if __name__=="__main__":
    data=build(download())
    payload=json.dumps(data,separators=(",",":"),ensure_ascii=False)
    if len(payload)>12_000_000: raise ValueError("Network exceeds map size budget")
    OUTPUT.write_text(payload+"\n",encoding="utf-8")
    print(f"ICE-only map: {len(data['features'])} lines, {len(payload):,} bytes",flush=True)
