import { FORMAT } from "./config.js";
import { resetZoom } from "./views/map.js";
import { filters, totals, setFilter, resetFilters, isBusy } from "./state.js";

let data;
let grand;

export function scopeText() {
  const parts = [];
  if (filters.airport !== null) parts.push("at " + data.airports[filters.airport].code);
  if (filters.airlines.length) parts.push("on " + airlinesText());
  if (filters.hours) parts.push("departing " + hoursText());
  // the dates chip already says 2023-25, so the title only names dates when they are filtered
  if (filters.weeks) parts.push("from " + datesText().replace(" - ", " to "));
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
  return t(a) + "-" + t((b + 1) % 24);
}

export function datesText() {
  if (!filters.weeks) return "Jan 1, 2023 - Dec 31, 2025";
  const [lo, hi] = filters.weeks;
  const first = new Date(Math.max(data.weeks[lo].start, Date.UTC(2023, 0, 1)));
  const last = new Date(Math.min(+data.weeks[hi].start + 6 * 864e5, Date.UTC(2025, 11, 31)));
  return FORMAT.day(first) + " - " + FORMAT.day(last);
}

// printable area that fits both Letter and A4 landscape with 0.3in margins, in CSS px
const PAPER = [998, 736];
const PRINT_W = 1280;

function printLayout(on) {
  const root = document.documentElement;
  root.classList.toggle("print-layout", on);
  if (!on) return;
  // one fixed width for every window, so text prints at about 6.5pt or more (11px labels × 998/1280);
  // copying a wide window's width would shrink it below what paper can show. Height follows the paper
  const w = PRINT_W;
  root.style.setProperty("--print-w", `${w}px`);
  root.style.setProperty("--print-h", `${Math.round((w * PAPER[1]) / PAPER[0])}px`);
  root.style.setProperty("--print-s", PAPER[0] / w);
}

export function initHeader(d) {
  data = d;
  grand = { ...totals() };
  d3.select("#airline-clear").on("click", () => setFilter("airlines", []));
  d3.select("#airport-clear").on("click", () => setFilter("airport", null));
  d3.select("#dates-clear").on("click", () => setFilter("weeks", null));
  d3.select("#hours-clear").on("click", () => setFilter("hours", null));
  d3.select("#reset").on("click", () => {
    resetFilters();
    resetZoom();
  });
  d3.select("#export").on("click", () => window.print());
  // the charts are redrawn at the paper's size and the screen layout is put straight back, all before the
  // browser paints, so the page never visibly jumps. The print CSS then lays the page out at that same size
  addEventListener("beforeprint", () => {
    printLayout(true);
    document.dispatchEvent(new Event("printlayout"));
    // zero-length transitions still wait for the next frame, which a print doesn't give them
    for (let i = 0; i < 3; i++) d3.timerFlush();
    printLayout(false);
  });
  document.addEventListener("mapzoom", (e) => {
    zoomed = e.detail > 1;
    refreshReset();
  });
}

// the title is the finding, so a long filtered one shrinks to fit its two lines instead of being cut off
function fitTitle() {
  const h1 = document.getElementById("title");
  h1.style.fontSize = "";
  // the header always has room for a two-line title, so filters never change its height (and the charts' size)
  const cs = getComputedStyle(h1);
  const caveat = document.querySelector(".caveat");
  h1.parentNode.style.minHeight = `${2 * parseFloat(cs.lineHeight) + parseFloat(cs.marginBottom) + caveat.offsetHeight}px`;
  let size = parseFloat(cs.fontSize);
  while (h1.scrollHeight > h1.clientHeight + 1 && size > 15) {
    size -= 1;
    h1.style.fontSize = `${size}px`;
  }
}
window.addEventListener("resize", fitTitle);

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
    ? `${FORMAT.pct0(share)} of delay ${scopeText()} was inherited from the plane's last flight`.replace("  ", " ")
    : `No delayed flights ${scopeText()}`.trim());
  fitTitle();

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
  // with no delay minutes there is no share to show, and 0.0% would read as "nothing inherited"
  d3.select("#kpi-inh").text(t.dm ? FORMAT.pct(share) : "-");
  d3.select("#kpi-inh-note").text(!t.dm ? "no delays in this selection" : filtered ? `all flights: ${FORMAT.pct(grand.im / grand.dm)}` : `${FORMAT.minutes(t.im)} minutes`);
  d3.select("#kpi-chains").text(FORMAT.int(t.ch));
  d3.select("#kpi-chains-note").text(t.ch ? `${FORMAT.minutes(t.ho)} min handed to later flights` : "");
  d3.select("#kpi-ontime").text(t.n ? FORMAT.pct(t.ot / t.n) : "-");
  d3.select("#kpi-ontime-note").text(t.n ? `of ${FORMAT.int(t.n)} scheduled flights` : "no flights in this selection");
}
