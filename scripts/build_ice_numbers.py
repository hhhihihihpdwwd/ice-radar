#!/usr/bin/env python3
"""Match scheduled ICE train numbers from a documented number-bearing feed.
No line-number fallback. A match needs two distinct ordered stations, matching
scheduled times and a service day. Ambiguous numbers are never published.
"""
import argparse, collections, datetime as dt, hashlib, json, math, os, pathlib, re, tempfile, unicodedata, urllib.request, zipfile
from zoneinfo import ZoneInfo
from build_ice_timetable import rows, days_for, seconds, encoded, atomic
CATALOG="https://data.opentransportdata.swiss/api/3/action/package_show?id=timetable-2027-gtfs2020"
CREDIT="https://data.opentransportdata.swiss/en/dataset/timetable-2027-gtfs2020"
OUT=pathlib.Path("ice-numbers.json")
STATUS=pathlib.Path("ice-number-status.json")
TZ=ZoneInfo("Europe/Berlin")
UA="ICE-Radar/0.9 (https://github.com/hhhihihihpdwwd/ice-radar)"
def get(url,timeout=100):
    return urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":UA}),timeout=timeout)
def normalize(n):
    n="".join(c for c in unicodedata.normalize("NFKD",n.casefold()) if not unicodedata.combining(c))
    n=re.sub(r"\s*\(.*?\)","",n)
    n=re.sub(r"\s+(?:gl\.?|gleis|platform)\s*[\w-]+$","",n)
    n=re.sub(r"\b(?:hauptbahnhof)\b","hbf",n)
    return re.sub(r"[^a-z0-9]","",n)
def station_match(a,b):
    if normalize(a["name"])!=normalize(b["name"]):return False
    return math.hypot((a["lon"]-b["lon"])*73000,(a["lat"]-b["lat"])*111000)<=800
def origin(d):
    # GTFS: local noon minus 12 elapsed hours; handles midnight and DST.
    return int(dt.datetime.combine(dt.date.fromisoformat(d),dt.time(12),TZ).timestamp())-43200
def ice_route(r):
    return bool(re.match(r"^ICE(?:\s|\d|$)",(r.get("route_short_name") or "").strip(),re.I)
                or re.match(r"^InterCity[\s-]*Express\b",(r.get("route_long_name") or "").strip(),re.I))
def source_trips(z,window):
    calendars=days_for(z,window)
    routes={r["route_id"] for r in rows(z,"routes.txt") if ice_route(r)}
    trips={}
    for t in rows(z,"trips.txt"):
        if t["route_id"] not in routes:continue
        n=re.fullmatch(r"(?:ICE\s*)?([0-9]{1,5})",(t.get("trip_short_name") or "").strip(),re.I)
        if not n or not calendars.get(t["service_id"]):continue
        trips[t["trip_id"]]={"id":t["trip_id"],"number":"ICE "+str(int(n.group(1))),"days":sorted(calendars[t["service_id"]]),"stops":[]}
    needed=set()
    for r in rows(z,"stop_times.txt"):
        t=trips.get(r["trip_id"])
        if t is None:continue
        try:a,b=seconds(r["arrival_time"]),seconds(r["departure_time"])
        except (ValueError,TypeError):continue
        t["stops"].append((int(r["stop_sequence"]),r["stop_id"],a,b));needed.add(r["stop_id"])
    stations={}
    for s in rows(z,"stops.txt"):
        if s["stop_id"] not in needed:continue
        try:stations[s["stop_id"]]={"name":s["stop_name"],"lon":float(s["stop_lon"]),"lat":float(s["stop_lat"])}
        except (ValueError,TypeError):continue
    for t in trips.values():t["stops"].sort()
    return [t for t in trips.values() if len(t["stops"])>=2 and all(s[1] in stations for s in t["stops"])],stations
def match(timetable, candidates, stations):
    # Index source events by calendar-day timestamp minute and station name.
    idx=collections.defaultdict(list)
    for t in candidates:
        for d in t["days"]:
            o=origin(d)
            for i,s in enumerate(t["stops"]):
                name=normalize(stations[s[1]]["name"])
                for event,sec in enumerate(s[2:4]):
                    idx[(name,(o+sec)//60,event)].append((t["id"],d,t["number"],i,s[1],o+sec))
    result={};ambiguous=0
    for t in timetable["trips"]:
        for d in t["days"]:
            hits=collections.defaultdict(set);o=origin(d)
            for i,s in enumerate(t["stops"]):
                a=timetable["stops"][s[1]];name=normalize(a["name"])
                for event,sec in enumerate(s[2:4]):
                    absolute=o+sec
                    for offset in (-1,0,1):
                        for tid,day,num,j,sid,stamp in idx.get((name,absolute//60+offset,event),()):
                            if abs(stamp-absolute)<=60 and station_match(a,stations[sid]):
                                hits[(tid,day,num)].add((i,j,name))
            qualified=[]
            for (tid,day,num),h in hits.items():
                # Independent stations in travel order; repeated platform entries do not count.
                if any(i<k and j<l and name!=other for i,j,name in h for k,l,other in h):
                    qualified.append((tid,day,num,h))
            numbers={x[2] for x in qualified}
            if len(numbers)>1:ambiguous+=1;continue
            if len(numbers)==1:
                tid,day,num,h=max(qualified,key=lambda q:len({v[2] for v in q[3]}))
                if t.get("number") and t["number"]!=num:ambiguous+=1;continue
                result[t["id"]+"@"+d]={"number":num,"source":"swiss_gtfs","source_trip_id":tid,"source_service_date":day,"matched_stations":len({v[2] for v in h})}
    return result,ambiguous
def self_test():
    day="2026-12-14"
    stops={"a":{"name":"Basel SBB","lon":7.59,"lat":47.54},"b":{"name":"Zürich HB","lon":8.54,"lat":47.37}}
    t={"stops":stops,"trips":[{"id":"g","days":[day],"stops":[[1,"a",36000,36000],[2,"b",39600,39600]]}]}
    s={"id":"s","number":"ICE 71","days":[day],"stops":[[1,"a",36000,36000],[2,"b",39600,39600]]}
    key="g@"+day
    assert match(t,[s],stops)[0][key]["number"]=="ICE 71"
    assert not match(t,[dict(s,id="x",number="ICE 72"),s],stops)[0]
    assert not match(t,[dict(s,stops=[[1,"a",36000,36000]])],stops)[0]
    assert not match(t,[dict(s,days=["2026-12-15"])],stops)[0]
    assert not match(t,[dict(s,stops=[[1,"b",39600,39600],[2,"a",36000,36000]])],stops)[0]
    print("Number matching self-tests passed: ambiguity, date, direction, two-station requirement",flush=True)
def main():
    parser=argparse.ArgumentParser();parser.add_argument("--self-test",action="store_true");args=parser.parse_args()
    self_test()
    if args.self_test:return
    raw=pathlib.Path("ice-timetable.json").read_bytes();t=json.loads(raw);checksum=hashlib.sha256(raw).hexdigest()
    today=dt.datetime.now(TZ).date()
    window=[today+dt.timedelta(days=i) for i in range(-3,32)]
    result={};ambiguous=0;source_state="unavailable";count=0;resource=None
    try:
        with get(CATALOG,30) as f:catalog=json.load(f)
        resources=[r for r in catalog["result"]["resources"] if re.fullmatch(r"GTFS_FP2027_\d{8}\.zip",r.get("name",""),re.I)]
        if not resources:raise ValueError("No current Swiss GTFS ZIP in catalog")
        r=max(resources,key=lambda x:x["name"]);resource=r["url"]
        if not resource.startswith("https://"):raise ValueError("Unexpected data URL")
        with tempfile.TemporaryFile() as temp:
            with get(resource,120) as f:
                while chunk:=f.read(1024*1024):temp.write(chunk)
            temp.seek(0)
            with zipfile.ZipFile(temp) as z:candidates,stations=source_trips(z,window)
        count=len(candidates)
        if not count:raise ValueError("No numbered ICE trips in source")
        result,ambiguous=match(t,candidates,stations)
        source_state="checked"
    except Exception as e:
        print("Number source unavailable:",str(e),flush=True)
        if OUT.exists():
            old=json.loads(OUT.read_text())
            if old.get("timetable_sha256")==checksum:
                result=old.get("assignments",{});source_state="cached"
    # Count both source-native and supplemental numbers separately.
    today_key=today.isoformat()
    native=sum(bool(x.get("number")) and today_key in x["days"] for x in t["trips"])
    enriched=sum(not x.get("number") and x["id"]+"@"+today_key in result for x in t["trips"] if today_key in x["days"])
    data={"schema_version":1,"timetable_sha256":checksum,"sources":{"swiss_gtfs":{"name":"Open Data Mobilität Schweiz / Geschäftsstelle SKI","url":CREDIT,"resource":resource}},"assignments":result}
    payload=encoded(data);atomic(OUT,payload)
    status={"checked_at":dt.datetime.now(dt.timezone.utc).isoformat(),"today":today_key,"today_native":native,"today_enriched":enriched,"today_total":sum(today_key in x["days"] for x in t["trips"]),"source_state":source_state,"source_trip_patterns":count,"matched_day_instances":len(result),"ambiguous_day_instances":ambiguous,"sha256":hashlib.sha256(payload).hexdigest(),"timetable_sha256":checksum}
    atomic(STATUS,encoded(status));print(json.dumps(status,ensure_ascii=False),flush=True)
if __name__=="__main__":main()
