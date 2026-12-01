import { FILES } from "./config.js";

const numeric = (row) => {
  for (const k in row) row[k] = +row[k];
  return row;
};

export async function loadAll() {
  const [cube, hours, lookups, us, topChains] = await Promise.all([
    d3.csv(FILES.cube, numeric),
    d3.csv(FILES.hours, numeric),
    d3.json(FILES.lookups),
    d3.json(FILES.usAtlas),
    d3.json(FILES.topChains),
  ]);
  const weeks = lookups.weeks.map((s, i) => ({ i, start: new Date(s + "T00:00:00Z"), days: lookups.week_days[i] }));
  const airlines = lookups.airlines.map(([code, name], i) => ({ i, code, name }));
  const airports = lookups.airports.map(([code, name, city, country, lat, lon], i) => ({ i, code, name, city, country, lat, lon }));
  return { cube, hours, weeks, airlines, airports, us, topChains, linkRate: lookups.link_rate };
}

const cache = new Map();
export function loadAirport(code) {
  if (!cache.has(code)) cache.set(code, d3.json(FILES.airport(code)));
  return cache.get(code);
}

const hourCache = new Map();
export function loadHours(h) {
  if (!hourCache.has(h)) hourCache.set(h, d3.csv(FILES.hour(h), numeric));
  return hourCache.get(h);
}
