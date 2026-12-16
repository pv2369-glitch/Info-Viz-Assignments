import zipfile
from pathlib import Path

import numpy as np
import pandas as pd

BTS = Path(__file__).resolve().parent.parent / "data" / "bts"
OUT = BTS / "derived" / "flights.pkl"
ZIP_NAME = "On_Time_Marketing_Carrier_On_Time_Performance_Beginning_January_2018_{}_{}.zip"
YEARS = [2023, 2024, 2025]
MAX_GAP_HOURS = 24

COLUMNS = {
    "FlightDate": "date",
    "Marketing_Airline_Network": "airline",
    "Tail_Number": "plane",
    "Origin": "origin",
    "Dest": "dest",
    "CRSDepTime": "dep_time",
    "CRSArrTime": "arr_time",
    "DepDelay": "dep_delay",
    "ArrDelay": "arr_delay",
    "ArrDel15": "late",
    "Cancelled": "cancelled",
    "CarrierDelay": "carrier",
    "WeatherDelay": "weather",
    "NASDelay": "nas",
    "SecurityDelay": "security",
    "LateAircraftDelay": "late_aircraft",
}
TEXT_COLUMNS = ["airline", "plane", "origin", "dest"]

def read_month(year, month):
    with zipfile.ZipFile(BTS / ZIP_NAME.format(year, month)) as z:
        name = next(n for n in z.namelist() if n.endswith(".csv"))
        with z.open(name) as f:
            flights = pd.read_csv(f, usecols=list(COLUMNS), low_memory=False)
    flights = flights.rename(columns=COLUMNS)
    flights[TEXT_COLUMNS] = flights[TEXT_COLUMNS].astype("category")
    return flights

def read_all():
    months = []
    for year in YEARS:
        for month in range(1, 13):
            months.append(read_month(year, month))
            print(f"{year}-{month:02d}  {len(months[-1]):,} flights", flush=True)
    flights = pd.concat(months, ignore_index=True)
    flights[TEXT_COLUMNS] = flights[TEXT_COLUMNS].astype("category")
    flights["date"] = pd.to_datetime(flights.date)
    # times are hhmm, so 1435 is 14:35
    minutes = flights.dep_time // 100 * 60 + flights.dep_time % 100
    flights["sched"] = flights.date + pd.to_timedelta(minutes, unit="m")
    flights["hour"] = flights.dep_time // 100 % 24
    return flights

def link_flights(flights):
    flown = flights[(flights.cancelled == 0) & flights.plane.notna()]
    flown = flown.sort_values(["plane", "sched"], kind="stable")
    previous = flown.groupby("plane", sort=False, observed=True)[["dest", "sched", "late"]].shift()

    # BTS doesn't link flights, so match each one to where the same plane landed last
    gap = (flown.sched - previous.sched).dt.total_seconds() / 3600
    same_airport = previous.dest.astype(object) == flown.origin.astype(object)
    linked = same_airport & gap.between(0, MAX_GAP_HOURS)

    # handed on = the plane came in late and the airline reported late aircraft minutes
    handed_on = linked & (previous.late == 1) & (flown.late_aircraft > 0)

    flights["linked"] = False
    flights["handed_on"] = False
    flights["chain"] = -1
    flights["order"] = -1
    flights.loc[flown.index, "linked"] = linked
    flights.loc[flown.index, "handed_on"] = handed_on
    # new chain whenever the delay wasn't handed on
    flights.loc[flown.index, "chain"] = (~handed_on).cumsum()
    flights.loc[flown.index, "order"] = np.arange(len(flown))
    return flights

if __name__ == "__main__":
    flights = link_flights(read_all())
    OUT.parent.mkdir(exist_ok=True)
    flights.to_pickle(OUT)
    print(f"{len(flights):,} flights, {flights.linked.sum():,} linked to the plane's previous flight, "
          f"{flights.handed_on.sum():,} with a delay handed on")
    print("saved", OUT)
