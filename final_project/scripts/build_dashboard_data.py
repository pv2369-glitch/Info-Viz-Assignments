import json
from pathlib import Path

import numpy as np
import pandas as pd

DATA = Path(__file__).resolve().parent.parent / "data"
DERIVED = DATA / "bts" / "derived"
AIRPORTS_CSV = DATA / "ourairports" / "airports.csv"

CAUSES = ["carrier", "weather", "nas", "security", "late_aircraft"]
AIRLINES = {
    "AA": "American", "AS": "Alaska", "B6": "JetBlue", "DL": "Delta", "F9": "Frontier",
    "G4": "Allegiant", "HA": "Hawaiian", "NK": "Spirit", "UA": "United", "WN": "Southwest",
}

# w week, a airline, o airport, h hour, n flights, c cancelled, ot on time, lt late, dm delay minutes, im inherited minutes, ch chains started, ho minutes handed on
DELAY_TOTALS = {"lt": ("is_late", "sum"), "dm": ("delay", "sum"), "im": ("late_aircraft", "sum")}
ALL_TOTALS = {
    "n": ("is_late", "size"), "c": ("cancelled", "sum"), "ot": ("on_time", "sum"), **DELAY_TOTALS,
    "ch": ("starts_chain", "sum"), "ho": ("minutes_passed", "sum"),
}

def monday_of(dates):
    return dates - pd.to_timedelta(dates.dt.day_of_week, unit="D")

def add_up(flights, keys, totals):
    return flights.groupby(keys).agg(**totals).round().astype("int64").reset_index()

def write_json(path, data):
    path.write_text(json.dumps(data, separators=(",", ":")))

def load_flights():
    flights = pd.read_pickle(DERIVED / "flights.pkl")
    for col in ["airline", "origin", "dest"]:
        flights[col] = flights[col].astype(str)
    flights[CAUSES] = flights[CAUSES].fillna(0)
    flights["delay"] = flights[CAUSES].sum(axis=1)
    flights["own"] = flights.delay - flights.late_aircraft
    flights["is_late"] = (flights.late == 1).astype(int)
    flights["on_time"] = ((flights.cancelled == 0) & flights.arr_delay.notna() & (flights.late == 0)).astype(int)
    return flights

def find_chains(flights):
    # chain = a late flight + the flights its delay was handed on to
    flown = flights[flights.chain >= 0]
    size = flown.groupby("chain").size()
    first = flown[~flown.handed_on]
    first = first[(first.late == 1) & (first.chain.map(size) > 1)]
    later = flown[flown.handed_on & flown.chain.isin(first.chain)]
    minutes = later.groupby("chain").late_aircraft.sum()
    first = first.assign(minutes=first.chain.map(minutes))
    return flown, first, later

def write_totals(flights):
    cube = add_up(flights, ["w", "a", "o"], ALL_TOTALS)
    cube.to_csv(DATA / "cube.csv", index=False)
    add_up(flights, ["w", "a", "h"], DELAY_TOTALS).to_csv(DATA / "hours.csv", index=False)

    # same table split by hour so the page only loads the hours picked
    folder = DATA / "by_hour"
    folder.mkdir(exist_ok=True)
    by_hour = add_up(flights, ["h", "w", "a", "o"], ALL_TOTALS)
    for hour, rows in by_hour.groupby("h"):
        rows.drop(columns="h").to_csv(folder / f"{hour:02d}.csv", index=False)

    return cube

def count_handoffs(first, later):
    # week, airline and hour are from the flight that started the chain
    start = first[["chain", "origin", "w", "a", "h"]].rename(columns={"origin": "source"})
    later = later[["chain", "origin", "late_aircraft"]].merge(start, on="chain")
    later = later[later.source != later.origin]
    return later.groupby(["source", "origin", "a", "w", "h"]).agg(
        m=("late_aircraft", "sum"), l=("chain", "size")).reset_index()

def write_airports(flights, handoffs, airports):
    folder = DATA / "by_airport"
    folder.mkdir(exist_ok=True)
    number = {code: i for i, code in enumerate(airports)}
    hours = add_up(flights[flights.is_late == 1], ["o", "w", "a", "h"], DELAY_TOTALS)
    for code in airports:
        out = handoffs[handoffs.source == code]
        own = hours[hours.o == number[code]]
        write_json(folder / f"{code}.json", {
            "edges": {
                "to": [number[x] for x in out.origin], "a": out.a.tolist(), "w": out.w.tolist(),
                "h": out.h.tolist(), "m": out.m.round().astype(int).tolist(), "l": out.l.tolist(),
            },
            "hours": {col: own[col].tolist() for col in ["w", "a", "h", "lt", "dm", "im"]},
        })

def airport_places(airports):
    cols = ["ident", "name", "latitude_deg", "longitude_deg", "iso_country", "municipality", "iata_code", "type"]
    places = pd.read_csv(AIRPORTS_CSV, usecols=cols, keep_default_na=False)
    places = places[~places.type.isin(["closed", "heliport"])]
    by_iata = places[places.iata_code.isin(airports)]
    # some US airports have no IATA code in OurAirports, so try K + code
    missing = set(airports) - set(by_iata.iata_code)
    by_icao = places[places.ident.isin(["K" + code for code in missing])]
    by_icao = by_icao.assign(iata_code=by_icao.ident.str[1:])
    places = pd.concat([by_iata, by_icao]).sort_values("type")
    return places.drop_duplicates("iata_code").set_index("iata_code")

def write_lookups(flights, handoffs, airports, airlines, weeks):
    places = airport_places(airports)
    days = flights.groupby("w").date.nunique()
    in_us = places.index[places.iso_country == "US"]
    us_pairs = handoffs[handoffs.source.isin(in_us) & handoffs.origin.isin(in_us)]
    flown = flights.cancelled == 0
    write_json(DATA / "lookups.json", {
        "weeks": [f"{week:%Y-%m-%d}" for week in weeks],
        "week_days": days.tolist(),
        "link_rate": round(float(flights.linked.sum() / flown.sum()), 4),
        "airlines": [[code, AIRLINES[code]] for code in airlines],
        "airports": [[code, p["name"], p.municipality, p.iso_country,
                      round(float(p.latitude_deg), 3), round(float(p.longitude_deg), 3)]
                     for code, p in places.loc[airports].iterrows()],
        "edge_max": int(round(us_pairs.groupby(["source", "origin"]).m.sum().max())),
    })

def save_chains(flown, first):
    first[["chain", "origin", "w", "a", "h", "date", "plane", "minutes"]].to_pickle(DERIVED / "chains.pkl")
    flights = flown[flown.chain.isin(first.chain)].sort_values("order")
    cols = ["chain", "origin", "dest", "dep_time", "arr_time", "own", "late_aircraft", "arr_delay"]
    flights[cols].to_pickle(DERIVED / "chain_flights.pkl")

def main():
    flights = load_flights()
    monday = monday_of(flights.date)
    weeks = pd.DatetimeIndex(np.sort(monday.unique()))
    airlines = sorted(flights.airline.unique())
    airports = sorted(set(flights.origin) | set(flights.dest))
    flights["w"] = np.searchsorted(weeks, monday)
    flights["a"] = flights.airline.map({code: i for i, code in enumerate(airlines)})
    flights["o"] = flights.origin.map({code: i for i, code in enumerate(airports)})
    flights["h"] = flights.hour

    flown, first, later = find_chains(flights)
    flights["starts_chain"] = 0
    flights["minutes_passed"] = 0.0
    flights.loc[first.index, "starts_chain"] = 1
    flights.loc[first.index, "minutes_passed"] = first.minutes

    cube = write_totals(flights)
    handoffs = count_handoffs(first, later)
    write_airports(flights, handoffs, airports)
    write_lookups(flights, handoffs, airports, airlines, weeks)
    save_chains(flown, first)

    total = cube.sum()
    print(f"{total.n:,} flights, {total.dm:,} delay minutes, {total.im / total.dm:.1%} inherited")
    print(f"{total.ch:,} delay chains, {len(airports)} airports, {len(weeks)} weeks")

if __name__ == "__main__":
    main()