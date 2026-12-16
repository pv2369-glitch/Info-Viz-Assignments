import json
from pathlib import Path

import numpy as np
import pandas as pd

DATA = Path(__file__).resolve().parent.parent / "data"
SHUFFLES = 10000

def quarter_shares(delay, inherited):
    order = np.argsort(delay)
    n = len(delay) // 4
    light, bad = order[:n], order[-n:]
    return inherited[bad].sum() / delay[bad].sum(), inherited[light].sum() / delay[light].sum()

def bad_weeks(cube, week_days):
    weeks = cube.groupby("w")[["dm", "im"]].sum()
    weeks = weeks[np.array(week_days) == 7]
    delay, inherited = weeks.dm.to_numpy(), weeks.im.to_numpy()
    share = inherited / delay
    bad, light = quarter_shares(delay, inherited)
    print(f"Worst quarter of weeks: {bad:.1%} inherited, lightest quarter: {light:.1%}")

    # shuffle the shares between weeks to see how often the gap is this big by chance
    rng = np.random.default_rng(2026)
    hits = 0
    for _ in range(SHUFFLES):
        b, l = quarter_shares(delay, rng.permutation(share) * delay)
        hits += b - l >= bad - light
    print(f"{hits} of {SHUFFLES} shuffles gave a gap this big")

def hub_share(flights):
    hubs = flights.origin.value_counts().index[:5]
    return (flights.origin.isin(hubs) | flights.dest.isin(hubs)).mean() * 100

def airlines(cube, names):
    flights = pd.read_pickle(DATA / "bts" / "derived" / "flights.pkl")
    flights = flights[flights.order >= 0].sort_values("order")
    previous = flights.groupby("plane", sort=False, observed=True)[["date", "dep_time", "arr_time", "arr_delay", "late"]].shift()

    # scheduled time on the ground, landing earlier than it left means it landed the next day
    landed = previous.date + pd.to_timedelta(previous.arr_time // 100 * 60 + previous.arr_time % 100, unit="m")
    landed += pd.to_timedelta((previous.arr_time < previous.dep_time).astype(int), unit="D")
    ground = (flights.sched - landed).dt.total_seconds() / 60
    flights["ground"] = ground.where(flights.linked & ground.between(0, 12 * 60))
    made_up = (previous.arr_delay - flights.dep_delay).clip(lower=0)
    flights["made_up"] = made_up.where(flights.linked & (previous.late == 1))

    flights["padding"] = flights.dep_delay - flights.arr_delay

    per_day = flights.groupby(["airline", "plane", "date"], observed=True).size()
    by_airline = flights.groupby("airline", observed=True)
    totals = cube.groupby("a")[["dm", "im"]].sum()
    table = pd.DataFrame({
        "flights per plane per day": per_day.groupby("airline", observed=True).mean(),
        "minutes on ground": by_airline.ground.median(),
        "made up on ground": by_airline.made_up.median(),
        "made up in flight": by_airline.padding.median(),
        "% at top 5 airports": by_airline[["origin", "dest"]].apply(hub_share),
    })
    table["inherited %"] = (totals.im / totals.dm * 100).to_numpy()
    table.index = names
    print(table.sort_values("inherited %", ascending=False).round(1).to_string())

def chain_lengths():
    flights = pd.read_pickle(DATA / "bts" / "derived" / "chain_flights.pkl")
    size = flights.groupby("chain").size()
    print(f"{(size == 2).mean():.0%} of chains stop after one hand-off, {(size >= 5).mean():.0%} reach 5 flights or more, the longest has {size.max()}")

def years(cube, weeks):
    year = cube.w.map(lambda w: int(weeks[w][:4]))
    totals = cube.groupby(year)[["dm", "im"]].sum()
    # the week starting Dec 26, 2022 only has Jan 1 in it
    for y, t in totals.drop(2022).iterrows():
        print(f"{y}: {t.dm / 1e6:.1f}M delay minutes, {t.im / t.dm:.1%} inherited")

if __name__ == "__main__":
    cube = pd.read_csv(DATA / "cube.csv")
    lookups = json.loads((DATA / "lookups.json").read_text())
    bad_weeks(cube, lookups["week_days"])
    airlines(cube, [name for code, name in lookups["airlines"]])
    chain_lengths()
    years(cube, lookups["weeks"])
