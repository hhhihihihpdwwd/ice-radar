#!/usr/bin/env python3
"""ICE Radar v0.4: deterministic, validated static GTFS timetable snapshots."""
import argparse
import collections
import csv
import datetime as dt
import hashlib
import io
import json
import math
import os
import pathlib
import re
import tempfile
import urllib.request
import zipfile
from zoneinfo import ZoneInfo

URL = "https://download.gtfs.de/germany/fv_free/latest.zip"
TZ = ZoneInfo("Europe/Berlin")
OUT = pathlib.Path("ice-timetable.json")
STATUS = pathlib.Path("ice-timetable-status.json")
ICE = re.compile(r"(?<![A-Z0-9])ICE(?=\s|\d|[-;/]|$)", re.I)
NUMBER = re.compile(r"(?<![A-Z0-9])ICE[\s-]*(\d{1,5})(?!\d)", re.I)
HUBS = ("Hamburg", "Berlin", "Hannover", "Köln", "Frankfurt", "München", "Stuttgart", "Leipzig")

def rows(z, filename, optional=False):
    paths = [p for p in z.namelist() if p.rsplit("/", 1)[-1] == filename]
    if not paths and optional:
        return
    if len(paths) != 1:
        raise ValueError(f"Missing or ambiguous {filename}")
    with z.open(paths[0]) as stream:
        yield from csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8-sig", newline=""))

def date(value):
    return dt.datetime.strptime(value, "%Y%m%d").date()

def seconds(value):
    if not value:
        raise ValueError("Missing scheduled time")
    h,m,s = map(int,value.split(":"))
    if not (0 <= h < 72 and 0 <= m < 60 and 0 <= s < 60):
        raise ValueError(f"Invalid GTFS time: {value}")
    return h*3600+m*60+s

def days_for(z, window):
    active=collections.defaultdict(set)
    weekday=("monday","tuesday","wednesday","thursday","friday","saturday","sunday")
    for r in rows(z,"calendar.txt",True):
        start,end=date(r["start_date"]),date(r["end_date"])
        for d in window:
            if start<=d<=end and r[weekday[d.weekday()]]=="1":
                active[r["service_id"]].add(d.isoformat())
    allowed=set(window)
    for r in rows(z,"calendar_dates.txt",True):
        d=date(r["date"])
        if d not in allowed: continue
        service=active[r["service_id"]]
        if r["exception_type"]=="1": service.add(d.isoformat())
        elif r["exception_type"]=="2": service.discard(d.isoformat())
        else: raise ValueError("Unknown GTFS calendar exception")
    if not active: raise ValueError("No operating calendars")
    return active

def product(r,t):
    # GTFS route names identify a route/line, not a particular train.
    fields=[r.get("route_short_name",""),r.get("route_long_name",""),t.get("trip_short_name","")]
    if not any(ICE.search(v or "") for v in fields): return None
    short=(t.get("trip_short_name") or "").strip()
    match=re.fullmatch(r"(?:ICE[\s-]*)?(\d{1,5})",short,re.I)
    if not match: return "ICE"
    number=match.group(1)
    # A repeated route label is ambiguous even if copied into trip_short_name.
    for field in fields[:2]:
        route_match=re.fullmatch(r"(?:ICE[\s-]*)?(\d{1,5})",(field or "").strip(),re.I)
        if route_match and int(route_match.group(1))==int(number): return "ICE"
    return "ICE "+number

def make_snapshot(z, today):
    window=[today+dt.timedelta(days=i) for i in range(-2,30)]
    calendars=days_for(z,window)
    routes={r["route_id"]:r for r in rows(z,"routes.txt")}
    agencies={r["agency_id"]:r for r in rows(z,"agency.txt") if r.get("agency_id")}
    trips={}
    for t in rows(z,"trips.txt"):
        r=routes.get(t["route_id"])
        if not r: raise ValueError("Unknown route reference")
        label=product(r,t)
        dates=calendars.get(t["service_id"])
        if not label or not dates: continue
        if t["trip_id"] in trips: raise ValueError("Duplicate GTFS trip_id")
        agency=agencies.get(r.get("agency_id"),{})
        if agency.get("agency_timezone","Europe/Berlin")!="Europe/Berlin":
            raise ValueError("Unexpected ICE agency timezone")
        trips[t["trip_id"]]={"id":t["trip_id"],"number":label if label!="ICE" else None,
            "number_source":"trip_short_name" if label!="ICE" else None,
            "route_label":r.get("route_short_name") or None,
            "route_id":t["route_id"],"service_id":t["service_id"],"shape_id":t.get("shape_id") or None,
            "headsign":t.get("trip_headsign") or None,"days":sorted(dates)}
    if not trips: raise ValueError("No ICE trips identified")
    times=collections.defaultdict(list)
    needed=set()
    for r in rows(z,"stop_times.txt"):
        if r["trip_id"] not in trips: continue
        stop=r["stop_id"]
        needed.add(stop)
        times[r["trip_id"]].append((int(r["stop_sequence"]),stop,seconds(r["arrival_time"]),seconds(r["departure_time"]),
            r.get("pickup_type") or "0",r.get("drop_off_type") or "0"))
    stops={}
    for r in rows(z,"stops.txt"):
        if r["stop_id"] not in needed: continue
        x,y=float(r["stop_lon"]),float(r["stop_lat"])
        if not (-180<=x<=180 and -90<=y<=90 and math.isfinite(x) and math.isfinite(y)):
            raise ValueError("Invalid stop coordinates")
        stops[r["stop_id"]]={"name":r["stop_name"],"lon":round(x,6),"lat":round(y,6),
                            "parent":r.get("parent_station") or None,"platform":r.get("platform_code") or None}
    if set(stops)!=needed: raise ValueError("Unresolved stop reference")
    unique=set()
    result=[]
    duplicates=0
    for tid,t in sorted(trips.items()):
        entries=sorted(times[tid])
        if len(entries)<2: raise ValueError(f"ICE trip has fewer than two stops: {tid}")
        prev=-1
        seq=-1
        for n,stop,arr,dep,pick,drop in entries:
            if n<=seq or arr<prev or dep<arr:
                raise ValueError(f"Non-monotonic stop sequence/time: {tid}")
            prev,seq=dep,n
        if entries[-1][2]<=entries[0][3]:
            raise ValueError(f"Zero-duration trip: {tid}")
        t["stops"]=[list(x) for x in entries]
        # Only deduplicate known identical numbered journeys on the same service day.
        signature=(t["number"],tuple((x[1],x[2],x[3],x[4],x[5]) for x in entries))
        dates=[]
        for d in t["days"]:
            key=(d,signature)
            if t["number"] and key in unique:
                duplicates+=1
                continue
            if t["number"]: unique.add(key)
            dates.append(d)
        if dates:
            t["days"]=dates
            result.append(t)
    return {"schema_version":1,"timezone":"Europe/Berlin","source":{"name":"GTFS.de / DELFI e.V.",
        "url":URL,"license":"Creative Commons 4.0","credit":"https://gtfs.de/de/feeds/de_fv/"},
        "time_unit":"seconds since GTFS service-day origin; may exceed 86400",
        "stop_columns":["sequence","stop_id","arrival","departure","pickup_type","drop_off_type"],
        "stops":dict(sorted(stops.items())),"trips":result},duplicates

def validate(data,today,previous=None):
    counts=collections.Counter()
    names=collections.defaultdict(set)
    numbered=0
    international=0
    for t in data["trips"]:
        numbered+=bool(t["number"])
        # International coverage is assessed by actual stop names separately; no guessed country codes.
        stop_names={data["stops"][s[1]]["name"] for s in t["stops"]}
        for d in t["days"]:
            counts[d]+=1
            names[d].update(stop_names)
    upcoming=[today+dt.timedelta(days=i) for i in range(7)]
    for d in upcoming:
        key=d.isoformat()
        if counts[key]<100:
            raise ValueError(f"Coverage too low for {key}: {counts[key]} ICE journeys")
        missing=[h for h in HUBS if not any(h.casefold() in n.casefold() for n in names[key])]
        if missing: raise ValueError(f"Missing hubs on {key}: {missing}")
    if previous:
        for d in upcoming:
            key=d.isoformat()
            old=previous.get("daily_counts",{}).get(key,0)
            if old>=100 and counts[key]<old*0.70:
                raise ValueError(f"Suspicious day coverage drop on {key}: {old} -> {counts[key]}")
    # A valid schedule may contain no individual train numbers.
    if any(t["number"] and t.get("number_source")!="trip_short_name" for t in data["trips"]):
        raise ValueError("Train number without trip-level provenance")
    return {"trip_patterns":len(data["trips"]),"numbered_patterns":numbered,"numbering_policy":"trip_short_name only; ambiguous route labels excluded",
            "today_numbered_journeys":sum(bool(t["number"]) and today.isoformat() in t["days"] for t in data["trips"]),
            "stops":len(data["stops"]),"service_days":len(counts),
            "daily_counts":dict(sorted(counts.items())),"today":today.isoformat(),
            "today_journeys":counts[today.isoformat()],
            "first_service_date":min(counts),"last_service_date":max(counts),
            "checked_hubs":list(HUBS),"seven_day_coverage_passed":True,
            "overnight_patterns":sum(t["stops"][-1][2]>=86400 for t in data["trips"]),
            "international_stop_examples":sorted({s["name"] for s in data["stops"].values() if any(x in s["name"].casefold() for x in ("amsterdam","bruxelles","brüssel","paris","basel","zürich","wien","innsbruck","salzburg","liège","utrecht","arnhem"))})[:40]}

def encoded(value):
    return (json.dumps(value,ensure_ascii=False,separators=(",",":"),sort_keys=True)+"\n").encode()

def atomic(path,payload):
    temp=path.with_suffix(path.suffix+".tmp")
    temp.write_bytes(payload)
    os.replace(temp,path)

def retain_previous_service_days(data, previous_data, today):
    """Keep up to two previous days if the new rolling feed no longer contains them."""
    if not previous_data:
        return []
    wanted={(today-dt.timedelta(days=i)).isoformat() for i in (1,2)}
    present={d for t in data["trips"] for d in t["days"]}
    missing=wanted-present
    retained=set()
    by_id={t["id"]:t for t in data["trips"]}
    for old in previous_data.get("trips",[]):
        dates=sorted(missing.intersection(old["days"]))
        if not dates: continue
        copy=dict(old,days=dates)
        if copy.get("number_source")!="trip_short_name":
            copy["number"]=None
            copy["number_source"]=None
        for entry in copy["stops"]:
            key=entry[1]
            data["stops"].setdefault(key,previous_data["stops"][key])
        current=by_id.get(copy["id"])
        same=current and all(current.get(k)==copy.get(k) for k in ("number","number_source","route_label","route_id","service_id","shape_id","headsign","stops"))
        if same:
            current["days"]=sorted(set(current["days"]+dates))
        else:
            if current:
                copy["source_trip_id"]=copy.get("source_trip_id",copy["id"])
                copy["id"]=copy["id"]+"@"+dates[0]
                while copy["id"] in by_id: copy["id"]+="~"
            by_id[copy["id"]]=copy
            data["trips"].append(copy)
        retained.update(dates)
    data["trips"].sort(key=lambda t:t["id"])
    return sorted(retained)

def self_test():
    assert seconds("25:10:00")==90600
    assert seconds("00:00:00")==0
    for invalid in ("", "12:60:00", "-1:00:00"):
        try: seconds(invalid)
        except ValueError: pass
        else: raise AssertionError("Invalid time accepted")
    assert product({"route_short_name":"IC 123"},{"trip_short_name":"123"}) is None
    assert product({"route_short_name":"ICE 123"},{})=="ICE"
    assert product({"route_short_name":"ICE 50"},{"trip_short_name":"ICE 50"})=="ICE"
    assert product({"route_short_name":"ICE 50"},{"trip_short_name":"1652"})=="ICE 1652"
    assert product({"route_short_name":"ICE 50"},{"trip_short_name":"ICE 1652"})=="ICE 1652"
    assert product({"route_short_name":"ICE"},{"trip_short_name":"123"})=="ICE 123"
    assert product({"route_short_name":"ICE"},{})=="ICE"
    today=dt.date(2026,12,15)
    trip={"id":"x","days":["2026-12-14"],"stops":[[1,"a",86000,86000,"0","0"],[2,"b",90000,90000,"0","0"]]}
    previous={"trips":[trip],"stops":{"a":{"name":"A"},"b":{"name":"B"}}}
    current={"trips":[],"stops":{}}
    assert retain_previous_service_days(current,previous,today)==["2026-12-14"]
    assert current["trips"][0]["stops"][-1][2]==90000
    assert set(current["stops"])=={"a","b"}
    assert retain_previous_service_days(current,previous,today)==[]
    print("Self-tests passed: ICE filter, midnight times, previous-day retention",flush=True)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--feed",type=pathlib.Path,help="Local GTFS ZIP for reproducible checks")
    parser.add_argument('--self-test',action='store_true')
    args=parser.parse_args()
    self_test()
    if args.self_test: return
    today=dt.datetime.now(TZ).date()
    previous=json.loads(STATUS.read_text()) if STATUS.exists() else None
    if args.feed:
        with zipfile.ZipFile(args.feed) as z: data,dupes=make_snapshot(z,today)
    else:
        with tempfile.TemporaryFile() as temp:
            request=urllib.request.Request(URL,headers={"User-Agent":"ICE-Radar/0.4 (https://github.com/hhhihihihpdwwd/ice-radar)"})
            with urllib.request.urlopen(request,timeout=90) as response:
                while chunk:=response.read(1024*1024): temp.write(chunk)
            temp.seek(0)
            with zipfile.ZipFile(temp) as z: data,dupes=make_snapshot(z,today)
    previous_data=json.loads(OUT.read_text()) if OUT.exists() else None
    retained=retain_previous_service_days(data,previous_data,today)
    report=validate(data,today,previous)
    report["retained_previous_service_days"]=retained
    payload=encoded(data)
    if len(payload)>25_000_000: raise ValueError("Timetable exceeds size budget")
    report.update({"schema_version":1,"checked_at":dt.datetime.now(dt.timezone.utc).isoformat(),
                   "sha256":hashlib.sha256(payload).hexdigest(),"bytes":len(payload),"duplicate_day_instances_removed":dupes,
                   "source":data["source"],"mode":"scheduled, not live"})
    atomic(OUT,payload)
    atomic(STATUS,encoded(report))
    print(json.dumps(report,ensure_ascii=False,indent=2),flush=True)

if __name__=="__main__":
    main()
