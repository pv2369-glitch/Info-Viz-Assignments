import { COLORS, INHERIT_RAMP, FORMAT, TRANSITION_MS, MIN_LATE_FOR_SHARE, shareWithNoise } from "../config.js";
import { filters, byAirport, setFilter, rowPasses } from "../state.js";
import { loadAirport } from "../data.js";
import { showTip, hideTip } from "../tooltip.js";
import { frame } from "../frame.js";
import { srTable } from "../srtable.js";

const MAX_EDGES = 25;
const MAX_ZOOM = 32;
const CLUSTER_MAX_ZOOM = 8;
const CLUSTER_PX = 14;
const SMALL_RADIUS = 3.5;
const TOP_LABELS = 8;

let data, f, states, projection, zoom, gLandZ, gZoom, gLand, gStates, gEdges, gDots, gSel, gLabels;
let stateSpots = [];
let markTree = null;
const STATE_LABEL_MIN = [26, 18];
const LABEL_CLEARANCE = 8;
const STATE_CODES = {
  Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA", Colorado: "CO", Connecticut: "CT", Delaware: "DE",
  "District of Columbia": "DC", Florida: "FL", Georgia: "GA", Hawaii: "HI", Idaho: "ID", Illinois: "IL", Indiana: "IN", Iowa: "IA",
  Kansas: "KS", Kentucky: "KY", Louisiana: "LA", Maine: "ME", Maryland: "MD", Massachusetts: "MA", Michigan: "MI", Minnesota: "MN",
  Mississippi: "MS", Missouri: "MO", Montana: "MT", Nebraska: "NE", Nevada: "NV", "New Hampshire": "NH", "New Jersey": "NJ",
  "New Mexico": "NM", "New York": "NY", "North Carolina": "NC", "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK", Oregon: "OR",
  Pennsylvania: "PA", "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT",
  Vermont: "VT", Virginia: "VA", Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY", "Puerto Rico": "PR",
};
let t = d3.zoomIdentity;
let level = 0;
let levels = new Map();
let tree, drawable = [];
let initialDm = [];
let values = new Map();
let marks = [];
let edges = [];
let ready = false;
let requestId = 0;
let zoomedFor = null;
const r = d3.scaleSqrt();
const rInit = d3.scaleSqrt();
const width = d3.scaleLinear();
const maxLevel = Math.log2(CLUSTER_MAX_ZOOM);

const empty = () => ({ n: 0, lt: 0, dm: 0, im: 0, ch: 0 });

function add(a, b) {
  return { n: a.n + b.n, lt: a.lt + b.lt, dm: a.dm + b.dm, im: a.im + b.im, ch: a.ch + b.ch };
}

function shareFill(v) {
  return v.lt >= MIN_LATE_FOR_SHARE ? INHERIT_RAMP(v.im / v.dm) : "#ffffff";
}

function arc(a, b) {
  const [x1, y1] = a;
  const [x2, y2] = b;
  const bend = 0.22;
  return `M${x1},${y1}Q${(x1 + x2) / 2 - (y2 - y1) * bend},${(y1 + y2) / 2 + (x2 - x1) * bend} ${x2},${y2}`;
}

function tipHtml(m) {
  const v = m.v;
  const share = v.lt >= MIN_LATE_FOR_SHARE ? shareWithNoise(v.im / v.dm, v.lt) : `– (${v.lt} late flights)`;
  const head = m.members.length > 1
    ? `<b>${m.members.length} airports around ${m.members[0].code}</b>, click to zoom in`
    : `<b>${m.members[0].code}</b> ${m.members[0].city}`;
  return `${head}<br>Delay minutes: <b>${FORMAT.int(Math.round(v.dm))}</b><br>` +
    `Inherited: <b>${share}</b><br>Chains started: <b>${FORMAT.int(v.ch)}</b>`;
}

export function initMap(d) {
  data = d;
  states = topojson.feature(data.us, data.us.objects.states);
  initialDm = new Array(data.airports.length).fill(0);
  for (const row of data.cube) initialDm[row.o] += row.dm;

  f = frame("#map", resize);
  // land zooms, state initials stay screen-size between land and circles, then the rest zooms
  gLandZ = f.svg.append("g");
  gLand = gLandZ.append("g");
  gStates = f.svg.append("g").attr("pointer-events", "none");
  gZoom = f.svg.append("g");
  gEdges = gZoom.append("g").attr("fill", "none");
  gDots = gZoom.append("g");
  gSel = gZoom.append("g").attr("pointer-events", "none");
  gLabels = f.svg.append("g").attr("pointer-events", "none");

  zoom = d3.zoom()
    .scaleExtent([1, MAX_ZOOM])
    .filter((e) => e.type === "wheel" || !e.button)
    .on("zoom", zoomed)
    .on("end", zoomEnded);
  f.svg.call(zoom).on("dblclick.zoom", null);
  f.svg.on("click", (e) => {
    if (e.target === f.svg.node() || e.target.parentNode === gLand.node()) setFilter("airport", null);
  });
  d3.select("#map-zoom-in").on("click", () => f.svg.transition().duration(TRANSITION_MS).call(zoom.scaleBy, 2));
  d3.select("#map-zoom-out").on("click", () => f.svg.transition().duration(TRANSITION_MS).call(zoom.scaleBy, 0.5));
  d3.select("#map-zoom-reset").on("click", resetZoom);
  drawLegend();
}

export function resetZoom() {
  if (f) f.svg.transition().duration(TRANSITION_MS).call(zoom.transform, d3.zoomIdentity);
}

function resize({ w, h }) {
  projection = d3.geoAlbersUsa().fitExtent([[2, 6], [w - 2, h - 2]], states);
  data.airports.forEach((a) => {
    a.xy = a.lat == null ? null : projection([a.lon, a.lat]);
  });
  gLand.selectAll("path")
    .data(states.features)
    .join("path")
    .attr("d", d3.geoPath(projection))
    .attr("fill", COLORS.land)
    .attr("stroke", COLORS.border);
  const path = d3.geoPath(projection);
  stateSpots = [];
  gLand.selectAll("path").each(function (feat) {
    const code = STATE_CODES[feat.properties.name];
    const [[x0, y0], [x1, y1]] = path.bounds(feat);
    if (!code || !isFinite(x0)) return;
    const c = path.centroid(feat);
    const steps = d3.range(0.1, 0.95, 0.1);
    const spots = [c, ...d3.cross(steps, steps, (a, b) => [x0 + a * (x1 - x0), y0 + b * (y1 - y0)])]
      .filter(([x, y]) => this.isPointInFill(new DOMPoint(x, y)))
      .sort((a, b) => Math.hypot(a[0] - c[0], a[1] - c[1]) - Math.hypot(b[0] - c[0], b[1] - c[1]));
    stateSpots.push({ code, w: x1 - x0, h: y1 - y0, spots });
  });
  // area tracks delay minutes (sqrt scale from 0); capped so the biggest hubs stop swallowing their neighbours
  r.range([0, Math.max(8, Math.min(22, Math.min(w, h) / 30))]);
  // width is a length, so linear from 0
  width.range([0, Math.max(4, Math.min(w, h) / 45)]);
  // one size scale for every filter, set by the busiest airport with no filters, so the key always means the same
  const top = d3.max(data.airports, (a) => (a.xy ? initialDm[a.i] : 0)) || 1;
  r.domain([0, top]);
  rInit.domain([0, top]).range(r.range());
  drawable = data.airports.filter((a) => a.xy && initialDm[a.i] > 0).sort((a, b) => initialDm[b.i] - initialDm[a.i]);
  tree = d3.quadtree(drawable, (a) => a.xy[0], (a) => a.xy[1]);
  levels = new Map();
  zoom.extent([[0, 0], [w, h]]).translateExtent([[0, 0], [w, h]]);
  f.svg.call(zoom.transform, d3.zoomIdentity);
  zoomedFor = null;
  ready = true;
  updateMap(0);
}

function levelFor(k) {
  return Math.min(maxLevel, Math.floor(Math.log2(k) + 1e-9));
}

// nearby small airports share one circle until you zoom in; big ones always stay separate
function clusterLevel(lv) {
  if (levels.has(lv)) return levels.get(lv);
  const scale = lv >= maxLevel ? 0 : 2 ** lv;
  const small = (a) => rInit(initialDm[a.i]) < SMALL_RADIUS;
  const reach = scale ? CLUSTER_PX / scale : 0;
  const taken = new Set();
  const out = [];
  for (const lead of drawable) {
    if (taken.has(lead.i)) continue;
    taken.add(lead.i);
    const members = [lead];
    if (scale && small(lead)) {
      const [cx, cy] = lead.xy;
      tree.visit((node, x0, y0, x1, y1) => {
        if (!node.length) {
          let leaf = node;
          do {
            const a = leaf.data;
            if (!taken.has(a.i) && small(a) && Math.hypot(a.xy[0] - cx, a.xy[1] - cy) < reach) {
              members.push(a);
              taken.add(a.i);
            }
            leaf = leaf.next;
          } while (leaf);
        }
        return x0 > cx + reach || x1 < cx - reach || y0 > cy + reach || y1 < cy - reach;
      });
    }
    const wsum = d3.sum(members, (a) => initialDm[a.i]);
    const xy = members.length === 1 ? lead.xy : [
      d3.sum(members, (a) => a.xy[0] * initialDm[a.i]) / wsum,
      d3.sum(members, (a) => a.xy[1] * initialDm[a.i]) / wsum,
    ];
    out.push({ key: lead.code, members, xy });
  }
  levels.set(lv, out);
  return out;
}

function buildMarks() {
  const sel = filters.airport;
  const out = [];
  for (const m of clusterLevel(level)) {
    let members = m.members;
    // the picked airport always gets its own circle
    if (sel !== null && members.length > 1 && members.some((a) => a.i === sel)) {
      const a = data.airports[sel];
      out.push({ key: a.code, members: [a], xy: a.xy });
      members = members.filter((x) => x.i !== sel);
      out.push({ key: m.key + "+", members, xy: m.xy });
    } else out.push(m);
  }
  return out
    .map((m) => ({ ...m, v: m.members.reduce((s, a) => add(s, values.get(a.i) || empty()), empty()) }))
    .filter((m) => m.v.n > 0)
    .sort((a, b) => b.v.dm - a.v.dm);
}

function zoomed(event) {
  t = event.transform;
  gZoom.attr("transform", t);
  gLandZ.attr("transform", t);
  // clusters split or merge once the zoom settles; doing it at every level the zoom passes through
  // restarts the move animation several times, which reads as circles jumping
  restyle();
  d3.select("#map-zoom-in").property("disabled", t.k >= MAX_ZOOM);
  d3.select("#map-zoom-out").property("disabled", t.k <= 1);
  d3.select("#map-zoom-reset").property("disabled", t.k <= 1);
  document.dispatchEvent(new CustomEvent("mapzoom", { detail: t.k }));
}

function zoomEnded() {
  const lv = levelFor(t.k);
  if (lv === level) return;
  level = lv;
  drawMarks(TRANSITION_MS);
}

function drawLegend() {
  const lg = d3.select("#map-legend");
  const ramp = lg.append("span");
  ramp.append("span").text("% of delay inherited ");
  const s = ramp.append("svg").attr("width", 160).attr("height", 14);
  const grad = s.append("defs").append("linearGradient").attr("id", "inh-grad");
  const [lo, hi] = INHERIT_RAMP.domain();
  d3.range(0, 1.01, 0.1).forEach((v) => grad.append("stop").attr("offset", v).attr("stop-color", INHERIT_RAMP(lo + v * (hi - lo))));
  // the ramp is clamped, so the ends read "or less" / "or more"
  s.attr("width", 176);
  s.append("text").attr("class", "label-muted").attr("x", 0).attr("y", 11).text(`≤${FORMAT.pct0(lo)}`);
  s.append("rect").attr("x", 34).attr("y", 3).attr("width", 100).attr("height", 9).attr("fill", "url(#inh-grad)");
  s.append("text").attr("class", "label-muted").attr("x", 138).attr("y", 11).text(`≥${FORMAT.pct0(hi)}`);
  lg.append("span").attr("id", "map-size-key");
  lg.append("span").attr("id", "map-line-key").style("display", "none");
}

// round sample values below the max: top/100, top/10, top, where top is the max rounded down to one digit
function sampleValues(max, fracs) {
  const mag = 10 ** Math.floor(Math.log10(max));
  const top = Math.floor(max / mag) * mag;
  return fracs.map((f) => top * f).filter((v) => v >= 1);
}

function drawLineKey() {
  const vals = sampleValues(width.domain()[1], [0.1, 1]);
  const key = d3.select("#map-line-key").html("");
  key.append("span").text("late-aircraft minutes handed on ");
  const s = key.append("svg").attr("height", 14);
  let x = 0;
  vals.forEach((v) => {
    s.append("path").attr("d", `M${x + 1},7H${x + 23}`).attr("stroke", COLORS.teal).attr("stroke-opacity", 0.55)
      .attr("stroke-width", width(v)).attr("stroke-linecap", "butt");
    s.append("text").attr("class", "label-muted").attr("x", x + 27).attr("y", 11).text(FORMAT.minutes(v));
    x += 27 + FORMAT.minutes(v).length * 7 + 12;
  });
  s.attr("width", x);
}

function drawSizeKey() {
  const vals = sampleValues(r.domain()[1], [0.01, 0.1, 1]);
  const rr = vals.map(r);
  const big = rr[rr.length - 1];
  const key = d3.select("#map-size-key").html("");
  key.append("span").text("delay minutes ");
  const s = key.append("svg").attr("height", 2 * big + 2);
  let x = 1;
  vals.forEach((v, i) => {
    s.append("circle").attr("cx", x + rr[i]).attr("cy", 2 * big + 1 - rr[i]).attr("r", rr[i])
      .attr("fill", "none").attr("stroke", COLORS.outline);
    s.append("text").attr("class", "label-muted").attr("x", x + 2 * rr[i] + 4).attr("y", 2 * big).text(FORMAT.minutes(v));
    x += 2 * rr[i] + 40;
  });
  s.attr("width", x);
}

export function updateMap(ms = TRANSITION_MS) {
  if (!ready) return;
  values = new Map(byAirport().map((g) => [g.key, g.value]));
  drawSizeKey();
  drawMarks(ms);

  const sel = filters.airport;
  if (sel === null) {
    requestId++;
    // unpicking leaves the view where it is; Reset zoom is there to go back out
    zoomedFor = null;
    edges = [];
    gEdges.selectAll("*").remove();
    d3.select("#map-line-key").style("display", "none");
    const rows = data.airports.filter((a) => a.xy && values.get(a.i)?.n > 0).map((a) => ({ a, v: values.get(a.i) }));
    const biggest = d3.greatest(rows, (d) => d.v.dm);
    const busy = rows.filter((d) => d.v.lt >= 5000).sort((a, b) => b.v.im / b.v.dm - a.v.im / a.v.dm)[0];
    srTable("map-table", "Airports by delay minutes, largest 30", ["Airport", "City", "Delay minutes", "Inherited share", "Chains started"],
      rows.sort((a, b) => b.v.dm - a.v.dm).slice(0, 30).map((d) => [d.a.code, d.a.city, FORMAT.int(Math.round(d.v.dm)),
        d.v.lt >= MIN_LATE_FOR_SHARE ? shareWithNoise(d.v.im / d.v.dm, d.v.lt) : "too few late flights", FORMAT.int(d.v.ch)]));
    // lead with the share; raw minutes mostly say which airports are big
    d3.select("#map-sub").html(biggest
      ? (busy ? `Of airports with 5,000+ late flights, <b>${busy.a.code}</b> inherited the largest share of its delay (<b>${FORMAT.pct0(busy.v.im / busy.v.dm)}</b>). ` : "") +
        `Size is delay minutes; <b>${biggest.a.code}</b> had the most.`
      : "No flights match these filters.");
    drawLabels();
    return;
  }
  drawEgo(data.airports[sel]);
}

function drawMarks(ms) {
  const before = new Map();
  marks.forEach((m) => m.members.forEach((a) => before.set(a.i, m.xy)));
  marks = buildMarks();
  markTree = d3.quadtree(marks, (m) => m.xy[0], (m) => m.xy[1]);
  const after = new Map();
  marks.forEach((m) => m.members.forEach((a) => after.set(a.i, m.xy)));
  const sel = filters.airport;
  gDots.selectAll("circle")
    .data(marks, (m) => m.key)
    .join(
      (enter) => enter.append("circle").attr("class", "hit").attr("r", 0)
        .attr("cx", (m) => (before.get(m.members[0].i) || m.xy)[0])
        .attr("cy", (m) => (before.get(m.members[0].i) || m.xy)[1])
        .attr("fill", (m) => shareFill(m.v)),
      (update) => update,
      (exit) => exit.transition().duration(ms)
        .attr("cx", (m) => (after.get(m.members[0].i) || m.xy)[0])
        .attr("cy", (m) => (after.get(m.members[0].i) || m.xy)[1])
        .attr("opacity", 0)
        .remove(),
    )
    .on("mousemove", (e, m) => showTip(e, tipHtml(m)))
    .on("mouseleave", hideTip)
    .on("click", (e, m) => {
      e.stopPropagation();
      if (m.members.length > 1) return zoomTo(m);
      const i = m.members[0].i;
      setFilter("airport", filters.airport === i ? null : i);
    })
    .order()
    .transition()
    .duration(ms)
    .attr("cx", (m) => m.xy[0])
    .attr("cy", (m) => m.xy[1])
    .attr("fill", (m) => (sel !== null && !(m.members.length === 1 && m.members[0].i === sel) ? COLORS.neutral : shareFill(m.v)));
  restyle();
}

// circles, strokes and labels keep their screen size at any zoom
function restyle() {
  const { k } = t;
  const sel = filters.airport;
  gLand.selectAll("path").attr("stroke-width", 0.8 / k);
  gDots.selectAll("circle")
    .attr("r", (m) => r(m.v.dm) / k)
    .attr("stroke", COLORS.outline)
    .attr("stroke-width", (m) => (m.members.length > 1 ? 1.2 : 0.8) / k)
    .attr("stroke-dasharray", (m) => (m.members.length > 1 ? `${2 / k} ${1.5 / k}` : null));
  gEdges.selectAll("path").attr("stroke-width", (d) => width(d.m) / k);

  gSel.selectAll("circle").remove();
  const m = sel !== null && marks.find((d) => d.members.length === 1 && d.members[0].i === sel);
  if (m) {
    const base = Math.max(5, r(m.v.dm));
    gSel.append("circle").attr("cx", m.xy[0]).attr("cy", m.xy[1]).attr("r", (base + 2) / k)
      .attr("fill", "none").attr("stroke", COLORS.coral).attr("stroke-width", 3 / k);
    gSel.append("circle").attr("cx", m.xy[0]).attr("cy", m.xy[1]).attr("r", (base + 4) / k)
      .attr("fill", "none").attr("stroke", COLORS.ink).attr("stroke-width", 1 / k);
  }
  drawLabels();
}

function inView([x, y]) {
  const { w, h } = f.size;
  return x >= 0 && x <= w && y >= 0 && y <= h;
}

// a state's initials go at the first spot inside it with no circle in the way, if the state is big enough on screen
function drawStates(boxes = []) {
  const { k } = t;
  const reach = (r.range()[1] + LABEL_CLEARANCE) / k;
  const free = ([x, y]) => {
    let ok = true;
    markTree.visit((node, x0, y0, x1, y1) => {
      if (!ok) return true;
      if (!node.length) {
        let leaf = node;
        do {
          const m = leaf.data;
          if (Math.hypot(m.xy[0] - x, m.xy[1] - y) * k < r(m.v.dm) + LABEL_CLEARANCE) ok = false;
          leaf = leaf.next;
        } while (leaf && ok);
      }
      return x0 > x + reach || x1 < x - reach || y0 > y + reach || y1 < y - reach;
    });
    return ok;
  };
  const shown = markTree ? stateSpots
    .filter((s) => s.w * k >= STATE_LABEL_MIN[0] && s.h * k >= STATE_LABEL_MIN[1])
    .map((s) => ({ code: s.code, at: s.spots.find(free) }))
    .filter((s) => s.at && inView(t.apply(s.at)))
    .filter((s) => {
      const [x, y] = t.apply(s.at);
      return !boxes.some((b) => x + 9 > b.x0 && x - 9 < b.x1 && y + 6 > b.y0 && y - 6 < b.y1);
    }) : [];
  gStates.selectAll("text")
    .data(shown, (d) => d.code)
    .join("text")
    .attr("class", "map-state")
    .attr("text-anchor", "middle")
    .attr("dy", "0.35em")
    .attr("x", (d) => t.apply(d.at)[0])
    .attr("y", (d) => t.apply(d.at)[1])
    .text((d) => d.code);
}

// labels live outside the zoom group so text never scales
const measure = document.createElement("canvas").getContext("2d");
const FONTS = { "label halo": "400 11px", "label-strong halo": "650 11.5px", "label-sel halo": "700 13px" };
function textWidth(text, cls) {
  measure.font = `${FONTS[cls]} ${getComputedStyle(document.body).fontFamily}`;
  return measure.measureText(text).width;
}

// each label tries right, left, above, below its circle and is dropped if all four hit an earlier label
function place(items, pre = []) {
  const { w, h } = f.size;
  const boxes = [...pre];
  const hit = (b) => b.x0 < 0 || b.x1 > w || b.y0 < 0 || b.y1 > h ||
    boxes.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0);
  const out = [];
  for (const d of items) {
    const tw = textWidth(d.text, d.cls);
    const th = d.cls === "label-sel halo" ? 15 : 13;
    const [x, y] = d.xy;
    const g = d.gap;
    const tries = [
      { x: x + g, y: y + th / 2 - 3, anchor: "start", b: { x0: x + g, x1: x + g + tw, y0: y - th / 2, y1: y + th / 2 } },
      { x: x - g, y: y + th / 2 - 3, anchor: "end", b: { x0: x - g - tw, x1: x - g, y0: y - th / 2, y1: y + th / 2 } },
      { x, y: y - g - 3, anchor: "middle", b: { x0: x - tw / 2, x1: x + tw / 2, y0: y - g - th, y1: y - g } },
      { x, y: y + g + th - 3, anchor: "middle", b: { x0: x - tw / 2, x1: x + tw / 2, y0: y + g, y1: y + g + th } },
    ];
    const spot = tries.find((c) => !hit(c.b));
    if (!spot) continue;
    boxes.push(spot.b);
    out.push({ ...d, ...spot });
  }
  return { out, boxes };
}

function drawLabels() {
  const radius = new Map(marks.filter((m) => m.members.length === 1).map((m) => [m.members[0].i, r(m.v.dm)]));
  const items = [];
  const pre = [];
  const sel = filters.airport;
  const pm = sel !== null && marks.find((m) => m.members.length === 1 && m.members[0].i === sel);
  if (pm) {
    const [x, y] = t.apply(pm.xy);
    const rr = Math.max(5, r(pm.v.dm)) + 5;
    pre.push({ x0: x - rr, x1: x + rr, y0: y - rr, y1: y + rr });
  }
  // the picked airport goes first so it always gets its tag
  if (pm) {
    const a = pm.members[0];
    items.push({ key: "sel", xy: t.apply(pm.xy), gap: Math.max(5, r(pm.v.dm)) + 7, text: `${a.code} ${a.city}`, cls: "label-sel halo" });
  }
  if (sel === null || !edges.length) {
    marks.filter((m) => m.members.length === 1 && m.members[0].i !== sel && inView(t.apply(m.xy)))
      .slice(0, TOP_LABELS)
      .forEach((m) => items.push({ key: m.key, xy: t.apply(m.xy), gap: r(m.v.dm) + 3, text: m.key, cls: "label-strong halo" }));
  } else {
    edges.slice(-8).reverse()
      .filter((d) => d.to.i !== sel && inView(t.apply(d.to.xy)))
      .forEach((d) => items.push({ key: d.to.code, xy: t.apply(d.to.xy), gap: (radius.get(d.to.i) || 2) + 3,
        text: `${d.to.code} ${FORMAT.minutes(d.m)}`, cls: "label halo" }));
  }
  const { out, boxes } = place(items, pre);
  drawStates(boxes);
  gLabels.selectAll("text")
    .data(out, (d) => d.key)
    .join("text")
    .attr("class", (d) => d.cls)
    .attr("text-anchor", (d) => d.anchor)
    .attr("x", (d) => d.x)
    .attr("y", (d) => d.y)
    .text((d) => d.text);
}

function zoomToBox([x0, x1], [y0, y1], fill, minK = 1) {
  const { w, h } = f.size;
  const fit = fill * Math.min(w / (x1 - x0 || 1), h / (y1 - y0 || 1));
  const k = Math.min(MAX_ZOOM, Math.max(minK, fit));
  const target = d3.zoomIdentity.translate(w / 2, h / 2).scale(k).translate(-(x0 + x1) / 2, -(y0 + y1) / 2);
  f.svg.transition().duration(TRANSITION_MS * 2).call(zoom.transform, target);
}

function zoomTo(m) {
  zoomToBox(d3.extent(m.members, (a) => a.xy[0]), d3.extent(m.members, (a) => a.xy[1]), 0.5, 2 ** (level + 1));
}

async function drawEgo(src) {
  const id = ++requestId;
  const file = await loadAirport(src.code);
  if (id !== requestId || !src.xy) return;
  const e = file.edges;
  const sums = new Map();
  for (let i = 0; i < e.to.length; i++) {
    if (rowPasses(e.w[i], e.a[i], e.h[i])) sums.set(e.to[i], (sums.get(e.to[i]) || 0) + e.m[i]);
  }
  const all = [...sums]
    .map(([to, m]) => ({ to: data.airports[to], m }))
    .filter((d) => d.to.xy)
    .sort((a, b) => a.m - b.m);
  const total = d3.sum(all, (d) => d.m);
  edges = all.slice(-MAX_EDGES);
  width.domain([0, d3.max(all, (d) => d.m) || 1]);
  drawLineKey();

  gEdges.selectAll("path")
    .data(edges, (d) => d.to.code)
    .join("path")
    .attr("d", (d) => arc(src.xy, d.to.xy))
    .attr("stroke", COLORS.teal)
    .attr("stroke-linecap", "round")
    .attr("stroke-opacity", 0.55);
  d3.select("#map-line-key").style("display", null);
  restyle();
  // only move the view if some of the picked airport's hand-offs would be off screen, so picks don't shake the map
  if (zoomedFor !== src.i) {
    zoomedFor = src.i;
    const pts = [src.xy, ...edges.map((d) => d.to.xy)];
    if (!pts.every((p) => inView(t.apply(p)))) zoomToBox(d3.extent(pts, (p) => p[0]), d3.extent(pts, (p) => p[1]), 0.85);
  }

  const top = all.slice(-1)[0];
  srTable("map-table", `Late-aircraft minutes handed on from ${src.code}, by destination`, ["Destination", "City", "Minutes handed on"],
    all.slice().reverse().map((d) => [d.to.code, d.to.city, FORMAT.int(Math.round(d.m))]));
  d3.select("#map-sub").html(all.length
    ? `Chains that started at <b>${src.code}</b> carried <b>${FORMAT.minutes(total)}</b> late-aircraft minutes to <b>${all.length}</b> airports, most to <b>${top.to.code}</b>.` +
      (all.length > MAX_EDGES ? ` Showing the top ${MAX_EDGES}.` : "")
    : `No traced hand-offs from <b>${src.code}</b> for this selection.`);
}
