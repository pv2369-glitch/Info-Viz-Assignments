import { FORMAT, MIN_LATE_FOR_SHARE, MIN_LATE_HOUR } from "./config.js";
import { resetZoom } from "./views/map.js";
import { filters, totals, setFilter, resetFilters, isBusy } from "./state.js";

let data;
let grand;

export function scopeText() {
  const parts = [];
  if (filters.airport !== null) parts.push("at " + data.airports[filters.airport].code);
  if (filters.airlines.length) parts.push("on " + airlinesText());
  if (filters.hours) parts.push("departing " + hoursText());
  parts.push(filters.weeks ? datesText() : "in 2023–25");
  return parts.join(" ");
}

function airlinesText() {
  const names = filters.airlines.map((i) => data.airlines[i].name).sort();
  if (names.length <= 2) return names.join(" and ");
  return `${names.length} airlines`;
}

export function hoursText() {
  if (!filters.hours) return "All day";
  const [a, b] = filters.hours;
  const t = (h) => String(h).padStart(2, "0") + ":00";
  return t(a) + "–" + t((b + 1) % 24);
}

export function datesText() {
  if (!filters.weeks) return "Jan 1, 2023 – Dec 31, 2025";
  const [lo, hi] = filters.weeks;
  const first = new Date(Math.max(data.weeks[lo].start, Date.UTC(2023, 0, 1)));
  const last = new Date(Math.min(+data.weeks[hi].start + 6 * 864e5, Date.UTC(2025, 11, 31)));
  return FORMAT.day(first) + " – " + FORMAT.day(last);
}

export function initHeader(d) {
  data = d;
  grand = { ...totals() };
  // the About text reads its cut-offs from config, so it can't drift from the charts
  const facts = { minLate: FORMAT.int(MIN_LATE_FOR_SHARE), minHour: FORMAT.int(MIN_LATE_HOUR), linkRate: FORMAT.pct(d.linkRate) };
  d3.selectAll("[data-fact]").text(function () { return facts[this.dataset.fact]; });
  d3.select("#airline-clear").on("click", () => setFilter("airlines", []));
  d3.select("#airport-clear").on("click", () => setFilter("airport", null));
  d3.select("#dates-clear").on("click", () => setFilter("weeks", null));
  d3.select("#hours-clear").on("click", () => setFilter("hours", null));
  d3.select("#reset").on("click", () => {
    resetFilters();
    resetZoom();
  });
  document.addEventListener("mapzoom", (e) => {
    zoomed = e.detail > 1;
    refreshReset();
  });
  const about = document.getElementById("about");
  const close = () => {
    try { localStorage.setItem("about-seen", "1"); } catch {}
    about.close();
  };
  d3.select("#about-open").on("click", () => about.showModal());
  d3.select("#about-close").on("click", close);
  about.addEventListener("click", (e) => {
    const r = about.getBoundingClientRect();
    if (e.target === about && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) close();
  });
  about.addEventListener("cancel", () => {
    try { localStorage.setItem("about-seen", "1"); } catch {}
  });
  let seen = false;
  try { seen = localStorage.getItem("about-seen") === "1"; } catch {}
  if (!seen) about.showModal();
}

let zoomed = false;
function refreshReset() {
  const any = filters.airlines.length || filters.airport !== null || filters.weeks || filters.hours;
  d3.select("#reset").property("disabled", !any && !zoomed);
}

export function updateHeader() {
  document.body.classList.toggle("is-busy", isBusy());
  refreshReset();
  d3.select("#hours-text").text(hoursText());
  d3.select("#hours-clear").property("hidden", !filters.hours);
  d3.select("#hours-chip").classed("is-set", !!filters.hours);
  if (isBusy()) return;
  const t = totals();
  const share = t.dm ? t.im / t.dm : 0;
  d3.select("#title").text(t.dm
    ? `${FORMAT.pct0(share)} of delay minutes ${scopeText()} were inherited from the plane's previous flight`
    : `No delayed flights ${scopeText()}`);

  d3.select("#airline-text").text(filters.airlines.length ? (filters.airlines.length <= 2 ? airlinesText() : `${filters.airlines.length} airlines`) : "All airlines");
  d3.select("#airline-chip").classed("is-set", filters.airlines.length > 0);
  d3.select("#airline-clear").property("hidden", !filters.airlines.length);
  const ap = filters.airport === null ? null : data.airports[filters.airport];
  d3.select("#airport-text").text(ap ? ap.code : "All airports");
  d3.select("#airport-clear").property("hidden", !ap);
  d3.select("#airport-chip").classed("is-set", !!ap);
  d3.select("#dates-text").text(datesText());
  d3.select("#dates-clear").property("hidden", !filters.weeks);
  d3.select("#dates-chip").classed("is-set", !!filters.weeks);

  const filtered = filters.airlines.length > 0 || filters.airport !== null || filters.weeks || filters.hours;
  d3.select("#kpi-delay").text(FORMAT.minutes(t.dm));
  d3.select("#kpi-delay-note").text(filtered ? `${FORMAT.pct(t.dm / grand.dm)} of all ${FORMAT.minutes(grand.dm)}` : `on ${FORMAT.int(t.lt)} late arrivals`);
  d3.select("#kpi-inh").text(FORMAT.pct(share));
  d3.select("#kpi-inh-note").text(filtered ? `all flights: ${FORMAT.pct(grand.im / grand.dm)}` : `${FORMAT.minutes(t.im)} minutes`);
  d3.select("#kpi-chains").text(FORMAT.int(t.ch));
  d3.select("#kpi-chains-note").text(t.ch ? `${FORMAT.minutes(t.ho)} min handed to later flights` : "");
  d3.select("#kpi-ontime").text(t.n ? FORMAT.pct(t.ot / t.n) : "–");
  d3.select("#kpi-ontime-note").text(`of ${FORMAT.int(t.n)} scheduled flights`);
}
