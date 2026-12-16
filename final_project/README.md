# Delay Hand-offs

Dashboard showing how late planes pass delay on to their next flights, using 22.5 million U.S. flights from 2023 to 2025.

Information Visualization, CS-GY 6313-A

**Live site:** https://pv2369-glitch.github.io/Info-Viz-Assignments/final_project/

## Run the dashboard

The built data is already in `data/`. From this folder:

```
python -m http.server 8000
```

Open http://localhost:8000 to view the dashboard. An internet connection is required because D3, crossfilter and the map outline load from a CDN. Opening `index.html` directly will not work.

## Example

1. Click ORD on the map to see where delays that started at O'Hare went.
2. Drag from 17:00 to 20:00 on the hours chart.
3. Use the arrows in "One plane's day" to go through the 10 biggest chains.
4. Press Reset and drag across a few weeks in the bottom chart.

## Rebuild the data

This is only needed to recreate `data/` from the original files and needs about 5 GB of disk space.

1. Install pandas and numpy:

```
pip install -r requirements.txt
```

2. Download the 36 monthly zips of the [BTS Marketing Carrier On-Time Performance table](https://www.transtats.bts.gov/DL_SelectFields.aspx?gnoyr_VQ=FGK&QO_fu146_anzr=b0-gvzr) into `data/bts/` without unzipping them. The addresses only differ in the year and month at the end (`2023_1` to `2025_12`):

```
https://transtats.bts.gov/PREZIP/On_Time_Marketing_Carrier_On_Time_Performance_Beginning_January_2018_2023_1.zip
```

3. Download [airports.csv](https://davidmegginson.github.io/ourairports-data/airports.csv) from OurAirports into `data/ourairports/`.

4. Run the scripts in this order:

```
python scripts/link_flights.py
python scripts/build_dashboard_data.py
python scripts/build_chain_files.py
python scripts/report_findings.py
```

| Script | What it does |
|---|---|
| `link_flights.py` | Links each flight to the same plane's previous one |
| `build_dashboard_data.py` | Totals by week, airline, airport and hour |
| `build_chain_files.py` | Delay chains for the plane view |
| `report_findings.py` | Prints the airline, week and chain numbers in the report |

## How flights are linked

Two flights are linked if the plane's previous flight landed at the airport the next one leaves from, and their scheduled departures are at most 24 hours apart. The delay counts as handed on if the previous flight landed 15 or more minutes late and the airline reported late-aircraft minutes on the next one. A chain is a late flight plus every flight its delay was handed on to.
