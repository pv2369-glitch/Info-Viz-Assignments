import { FILES } from "./config.js";
import { filters } from "./state.js";
import { topChains } from "./chains.js";

const numeric = (row) => {
  for (const k in row) row[k] = +row[k];
  return row;
};

export async function loadAll() {
  const [cube, hours, lookups, us] = await Promise.all([
    d3.csv(FILES.cube, numeric),
    d3.csv(FILES.hours, numeric),
    d3.json(FILES.lookups),
    d3.json(FILES.usAtlas),
  ]);
  const weeks = lookups.weeks.map((s, i) => ({ i, start: new Date(s + "T00:00:00Z"), days: lookups.week_days[i] }));
  const airlines = lookups.airlines.map(([code, name], i) => ({ i, code, name }));
  const airports = lookups.airports.map(([code, name, city, country, lat, lon], i) => ({ i, code, name, city, country, lat, lon }));
  return { cube, hours, weeks, airlines, airports, us, linkRate: lookups.link_rate, edgeMax: lookups.edge_max };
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

// the top 10 chains for the current filters; files are cached, so stepping through filters reuses them
const chainFiles = new Map();
const loadChainFile = (path) => {
  if (!chainFiles.has(path)) chainFiles.set(path, d3.json(path).catch((e) => (chainFiles.delete(path), Promise.reject(e))));
  return chainFiles.get(path);
};
export function loadChains({ airports, weeks }) {
  return topChains({
    w0: filters.weeks ? filters.weeks[0] : 0, w1: filters.weeks ? filters.weeks[1] : weeks.length - 1,
    h0: filters.hours ? filters.hours[0] : 0, h1: filters.hours ? filters.hours[1] : 23,
    airlines: filters.airlines, airport: filters.airport === null ? null : airports[filters.airport].code,
  }, loadChainFile);
}
