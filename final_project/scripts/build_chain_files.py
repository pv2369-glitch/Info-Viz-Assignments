import json
from pathlib import Path

import pandas as pd

DATA = Path(__file__).resolve().parent.parent / "data"
DERIVED = DATA / "bts" / "derived"
OUT = DATA / "chains"

WEEK_LEVELS = 9
HOUR_LEVELS = 6
SHARDS = 2048
TOP = 10

def write_json(path, data):
    path.write_text(json.dumps(data, separators=(",", ":")))

def clock(hhmm):
    hours = (hhmm // 100 % 24).astype(str).str.zfill(2)
    minutes = (hhmm % 100).astype(str).str.zfill(2)
    return hours + ":" + minutes

def load_chains():
    chains = pd.read_pickle(DERIVED / "chains.pkl")
    chains["plane"] = chains["plane"].astype(str)
    chains["date"] = chains.date.dt.strftime("%Y-%m-%d")
    chains["minutes"] = chains.minutes.round().astype(int)
    return chains.sort_values(["minutes", "chain"], ascending=[False, True])

def load_flights():
    flights = pd.read_pickle(DERIVED / "chain_flights.pkl")
    flights["dep_time"] = clock(flights.dep_time)
    flights["arr_time"] = clock(flights.arr_time)
    for col in ["own", "late_aircraft", "arr_delay"]:
        flights[col] = flights[col].round().astype("Int64").astype(object)
    return flights

def top_chains(chains):
    # top 10 for blocks of 1, 2, 4, 8... weeks and hours, the browser merges them to cover any range
    tops = []
    for week_level in range(WEEK_LEVELS):
        for hour_level in range(HOUR_LEVELS):
            blocks = chains.assign(weeks=week_level * 256 + chains.w // 2**week_level, hours=hour_level * 32 + chains.h // 2**hour_level)
            tops.append(blocks.groupby(["weeks", "a", "hours"]).head(TOP))
            # -1 = all airlines
            tops.append(blocks.groupby(["weeks", "hours"]).head(TOP).assign(a=-1))
    return pd.concat(tops).sort_values(["minutes", "chain"], ascending=[False, True], kind="stable")

def write_rankings(chains):
    for block, rows in top_chains(chains).groupby("weeks"):
        write_json(OUT / "rank" / f"{block}.json", {"a": rows.a.tolist(), "h": rows.hours.tolist(), "m": rows.minutes.tolist(), "c": rows.chain.tolist()})
    for airport, rows in chains.groupby("origin"):
        write_json(OUT / "airport" / f"{airport}.json", {"w": rows.w.tolist(), "a": rows.a.tolist(), "h": rows.h.tolist(),"m": rows.minutes.tolist(), "c": rows.chain.tolist()})


def write_flights(chains, flights):
    cols = ["origin", "dest", "dep_time", "arr_time", "own", "late_aircraft", "arr_delay"]
    legs = {}
    for chain, *leg in flights[["chain"] + cols].itertuples(index=False, name=None):
        legs.setdefault(chain, []).append([None if x is pd.NA else x for x in leg])

    # a million chains is too many files, so group them into 2048
    files = {}
    for c in chains.itertuples():
        row = [c.a, c.w, c.h, c.minutes, c.date, c.plane, legs[c.chain]]
        files.setdefault(c.chain % SHARDS, {})[c.chain] = row
    for shard, rows in files.items():
        write_json(OUT / "legs" / f"{shard}.json", rows)


if __name__ == "__main__":
    for folder in ["rank", "airport", "legs"]:
        (OUT / folder).mkdir(parents=True, exist_ok=True)
    chains = load_chains()
    write_rankings(chains)
    write_flights(chains, load_flights())
    print(f"{len(chains):,} chains written to {OUT}")
