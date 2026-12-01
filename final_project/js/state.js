import { loadHours } from "./data.js";

const MEASURES = ["n", "c", "ot", "lt", "dm", "im", "ch", "ho"];
const HOUR_MEASURES = ["lt", "dm", "im"];

export const filters = { airlines: [], airport: null, weeks: null, hours: null };
const listeners = [];
const dims = {};
const groups = {};
let baseRows;
let cubeHours = null;
let pending = 0;

function reducer(keys) {
  const init = () => Object.fromEntries(keys.map((k) => [k, 0]));
  const add = (p, d) => {
    for (const k of keys) p[k] += d[k];
    return p;
  };
  const remove = (p, d) => {
    for (const k of keys) p[k] -= d[k];
    return p;
  };
  return [add, remove, init];
}

// the main cube is all hours by default, or the picked hour slices stacked together
function buildCube(rows) {
  const cf = crossfilter(rows);
  dims.week = cf.dimension((d) => d.w);
  dims.airline = cf.dimension((d) => d.a);
  dims.airport = cf.dimension((d) => d.o);
  const r = reducer(MEASURES);
  groups.week = dims.week.group().reduce(...r);
  groups.airline = dims.airline.group().reduce(...r);
  groups.airport = dims.airport.group().reduce(...r);
  groups.total = cf.groupAll().reduce(...r);
}

export function initState(data) {
  baseRows = data.cube;
  buildCube(baseRows);
  const hf = crossfilter(data.hours);
  dims.hWeek = hf.dimension((d) => d.w);
  dims.hAirline = hf.dimension((d) => d.a);
  dims.hour = hf.dimension((d) => d.h);
  groups.hour = dims.hour.group().reduce(...reducer(HOUR_MEASURES));
}

export const totals = () => groups.total.value();
export const byWeek = () => groups.week.all();
export const byAirline = () => groups.airline.all();
export const byAirport = () => groups.airport.all();
export const byHour = () => groups.hour.all();
export const isBusy = () => pending > 0;

export function hourPasses(h) {
  return !filters.hours || (h >= filters.hours[0] && h <= filters.hours[1]);
}

// the same filters, for rows that live outside crossfilter (per-airport files)
export function rowPasses(w, a, h) {
  if (filters.airlines.length && !filters.airlines.includes(a)) return false;
  if (filters.weeks && (w < filters.weeks[0] || w > filters.weeks[1])) return false;
  if (h !== undefined && !hourPasses(h)) return false;
  return true;
}

async function syncCube() {
  const key = filters.hours ? filters.hours.join("-") : null;
  if (key === cubeHours) return;
  if (!filters.hours) {
    buildCube(baseRows);
  } else {
    const hs = d3.range(filters.hours[0], filters.hours[1] + 1);
    pending++;
    listeners.forEach((fn) => fn());
    const parts = await Promise.all(hs.map(loadHours));
    pending--;
    if ((filters.hours ? filters.hours.join("-") : null) !== key) return;
    buildCube(parts.length === 1 ? parts[0] : parts.flat());
  }
  cubeHours = key;
}

async function apply() {
  await syncCube();
  const picked = new Set(filters.airlines);
  dims.airline.filter(picked.size ? (a) => picked.has(a) : null);
  dims.hAirline.filter(picked.size ? (a) => picked.has(a) : null);
  const w = filters.weeks;
  dims.week.filter(w ? [w[0], w[1] + 1] : null);
  dims.hWeek.filter(w ? [w[0], w[1] + 1] : null);
  dims.airport.filter(filters.airport === null ? null : filters.airport);
  listeners.forEach((fn) => fn());
}

export function setFilter(key, value) {
  filters[key] = value;
  return apply();
}

export function resetFilters() {
  filters.airlines = [];
  filters.airport = null;
  filters.weeks = null;
  filters.hours = null;
  return apply();
}

export function toggleAirline(i) {
  const s = new Set(filters.airlines);
  if (s.has(i)) s.delete(i);
  else s.add(i);
  return setFilter("airlines", [...s]);
}

export const onChange = (fn) => listeners.push(fn);
