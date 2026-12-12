import { COLORS, INHERIT_RAMP, FORMAT, TRANSITION_MS, MIN_LATE_FOR_SHARE, shareWithNoise } from "../config.js";
import { filters, byAirport, setFilter, rowPasses, totals } from "../state.js";
import { loadAirport } from "../data.js";
import { showTip, hideTip } from "../tooltip.js";
import { frame, textScale } from "../frame.js";
import { srTable } from "../srtable.js";

const MAX_EDGES = 25;
const MAX_ZOOM = 32;
const CLUSTER_MAX_ZOOM = 8;
const CLUSTER_PX = 14;
const SMALL_RADIUS = 3.5;
const TOP_LABELS = 8;
const RING = 1.8;
const HAIRLINE = 1;

let data, f, states, projection, zoom, gLandZ, gZoom, gLand, gStates, gEdges, gDots, gSel, gLabels, gLoc;
let locBox = null;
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
let rankH = 0;
let keyH = 0;
let values = new Map();
let marks = [];
let edges = [];
let ready = false;
let requestId = 0;
let zoomedFor = null;
let landBox = null, anchor = null, resizing = false;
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
  const share = v.lt >= MIN_LATE_FOR_SHARE ? shareWithNoise(v.im / v.dm, v.lt) : `too few late flights (${v.lt})`;
  const head = m.members.length > 1
    ? `<b>${m.members.length} airports around ${m.members[0].code}</b>, click to zoom in`
    : `<b>${m.members[0].code}</b> ${m.members[0].city}`;
  return `${head}<br>Delay minutes: <b>${FORMAT.int(Math.round(v.dm))}</b><br>` +
    `Inherited: <b>${share}</b><br>Delay chains started here: <b>${FORMAT.int(v.ch)}</b>`;
}

export function initMap(d) {
  data = d;
  states = topojson.feature(data.us, data.us.objects.states);
  initialDm = new Array(data.airports.length).fill(0);
  for (const row of data.cube) initialDm[row.o] += row.dm;

  f = frame("#map", resize);
  gLandZ = f.svg.append("g");
  gLand = gLandZ.append("g");
  gStates = f.svg.append("g").attr("pointer-events", "none");
  gZoom = f.svg.append("g");
  gEdges = gZoom.append("g").attr("fill", "none");
  gDots = gZoom.append("g");
  gSel = gZoom.append("g").attr("pointer-events", "none");
  gLabels = f.svg.append("g").attr("pointer-events", "none");
  gLoc = f.svg.append("g").attr("class", "locator").style("display", "none").style("cursor", "pointer");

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
  new ResizeObserver(() => {
    if (f.size.w && document.getElementById("map-legend").offsetHeight !== keyH) resize(f.size);
  }).observe(document.getElementById("map-legend"));
}

export function resetZoom() {
  if (f) f.svg.transition().duration(TRANSITION_MS).call(zoom.transform, d3.zoomIdentity);
}

function resize({ w, h }) {
  const key = document.getElementById("map-legend");
  const kh = key.offsetHeight, gap = 6, ts = textScale();
  const rMin = 90 * ts, rMax = 170 * ts;
  keyH = kh;
  projection = d3.geoAlbersUsa().fitExtent([[2, 4], [w - 2, Math.max(40, h - kh - rMin - 2 * gap)]], states);
  const [[, ly0], [, ly1]] = d3.geoPath(projection).bounds(states);
  const lh = ly1 - ly0;
  rankH = Math.max(rMin, Math.min(rMax, h - lh - kh - 2 * gap - 8));
  const y0 = Math.max(4, (h - lh - gap - kh - gap - rankH) / 2);
  const [tx, ty] = projection.translate();
  projection.translate([tx, ty + y0 - ly0]);
  landBox = d3.geoPath(projection).bounds(states);
  const chartTop = document.getElementById("map").offsetTop;
  key.style.top = `${chartTop + landBox[1][1] + gap}px`;
  d3.select("#map-rank").style("top", `${chartTop + landBox[1][1] + gap + kh + gap}px`).style("height", `${rankH}px`);
  if (values) drawRank();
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
  r.range([0, Math.max(8, Math.min(22, Math.min(w, h) / 30))]);
  width.range([0, Math.max(4, Math.min(w, h) / 45)]);
  width.domain([0, data.edgeMax]);
  const top = d3.max(data.airports, (a) => (a.xy ? initialDm[a.i] : 0)) || 1;
  r.domain([0, top]);
  rInit.domain([0, top]).range(r.range());
  drawable = data.airports.filter((a) => a.xy && initialDm[a.i] > 0).sort((a, b) => initialDm[b.i] - initialDm[a.i]);
  tree = d3.quadtree(drawable, (a) => a.xy[0], (a) => a.xy[1]);
  levels = new Map();
  drawLocator(w, h);
  zoom.extent([[0, 0], [w, h]]).translateExtent([[0, 0], [w, h]]);
  let view = d3.zoomIdentity;
  if (anchor) {
    const [[c0, d0], [c1, d1]] = landBox;
    view = d3.zoomIdentity.translate(w / 2, h / 2).scale(anchor.k).translate(-(c0 + anchor.u * (c1 - c0)), -(d0 + anchor.v * (d1 - d0)));
  } else zoomedFor = null;
  const sel = filters.airport;
  if (sel !== null && data.airports[sel].xy) gEdges.selectAll("path").attr("d", (d) => arc(data.airports[sel].xy, d.to.xy));
  resizing = true;
  f.svg.call(zoom.transform, view);
  resizing = false;
  ready = true;
  updateMap(0);
}

function levelFor(k) {
  return Math.min(maxLevel, Math.floor(Math.log2(k) + 1e-9));
}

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
  if (!resizing) setAnchor();
  updateLocator();
  gZoom.attr("transform", t);
  gLandZ.attr("transform", t);
  restyle();
  d3.select("#map-zoom-in").property("disabled", t.k >= MAX_ZOOM);
  d3.select("#map-zoom-out").property("disabled", t.k <= 1);
  d3.select("#map-zoom-reset").property("disabled", t.k <= 1);
  document.dispatchEvent(new CustomEvent("mapzoom", { detail: t.k }));
}

function drawLocator(w, h) {
  const lw = Math.max(90, Math.min(140, w * 0.16));
  const s = lw / w;
  const lh = h * s;
  const x = w - lw - 6, y = h - lh - 6;
  gLoc.attr("transform", `translate(${x},${y})`).datum({ x, y, s, lw, lh }).html("");
  gLoc.append("rect").attr("width", lw).attr("height", lh).attr("fill", "#ffffff").attr("stroke", COLORS.outline).attr("rx", 3);
  gLoc.append("g").attr("transform", `scale(${s})`).selectAll("path").data(states.features).join("path")
    .attr("d", d3.geoPath(projection)).attr("fill", COLORS.neutral);
  gLoc.append("rect").attr("class", "loc-view").attr("fill", COLORS.coral).attr("fill-opacity", 0.1)
    .attr("stroke", COLORS.coral).attr("stroke-width", 1.5);
  const move = (e) => {
    const [px, py] = d3.pointer(e, gLoc.node());
    f.svg.call(zoom.translateTo, px / s, py / s);
  };
  gLoc.call(d3.drag().on("start drag", move));
}

function updateLocator() {
  const L = gLoc.datum();
  if (!L || t.k <= 1) {
    gLoc.style("display", "none");
    locBox = null;
    return;
  }
  const { w, h } = f.size;
  const [x0, y0] = t.invert([0, 0]);
  const [x1, y1] = t.invert([w, h]);
  gLoc.style("display", null).select(".loc-view")
    .attr("x", x0 * L.s).attr("y", y0 * L.s).attr("width", (x1 - x0) * L.s).attr("height", (y1 - y0) * L.s);
  locBox = { x0: L.x - 4, x1: L.x + L.lw, y0: L.y - 4, y1: L.y + L.lh };
}

function setAnchor() {
  if (!landBox || t.k <= 1) {
    anchor = null;
    return;
  }
  const { w, h } = f.size;
  const [x, y] = t.invert([w / 2, h / 2]);
  const [[a0, b0], [a1, b1]] = landBox;
  anchor = { k: t.k, u: (x - a0) / (a1 - a0), v: (y - b0) / (b1 - b0) };
}

function zoomEnded() {
  const lv = levelFor(t.k);
  if (lv === level) return;
  level = lv;
  drawMarks(TRANSITION_MS);
}

const RANK_N = 15;
function drawRank() {
  const box = d3.select("#map-rank");
  const W = box.node().clientWidth, H = rankH;
  if (!W || !H) return;
  const ts = textScale();
  let s = box.select("svg");
  if (s.empty()) {
    s = box.append("svg").attr("role", "img");
    s.append("text").attr("class", "rank-title label-muted");
    s.append("g").attr("class", "axis rank-y");
    s.append("line").attr("class", "rank-avg");
    s.append("text").attr("class", "rank-avg-label label-muted halo");
    s.append("g").attr("class", "rank-cols");
  }
  s.attr("width", W).attr("height", H);
  const all = [...values].map(([i, v]) => ({ a: data.airports[i], v })).filter((d) => d.a.xy && d.v.n > 0);
  const top = all.sort((p, q) => q.v.dm - p.v.dm).slice(0, RANK_N).filter((d) => d.v.lt >= MIN_LATE_FOR_SHARE)
    .map((d) => ({ ...d, share: d.v.im / d.v.dm })).sort((p, q) => q.share - p.share);
  const avg = d3.sum(all, (d) => d.v.im) / (d3.sum(all, (d) => d.v.dm) || 1);
  s.attr("aria-label", `The ${top.length} busiest airports ranked by share of delay inherited`);
  const titleH = 16 * ts + 8, codeH = 12 * ts + 8, left = 34 * ts;
  s.select(".rank-title").attr("x", 0).attr("y", 12 * ts)
    .text(top.length ? `The ${top.length} busiest airports, ranked by share inherited` : "");
  const ext = d3.extent([...top.map((d) => d.share), avg]);
  const lo = Math.max(0, Math.floor(((ext[0] ?? 0.2) - 0.02) * 20) / 20), hi = Math.ceil(((ext[1] ?? 0.6) + 0.02) * 20) / 20;
  const y = d3.scaleLinear().domain([lo, hi]).range([H - codeH, titleH + 4]);
  const x = d3.scaleBand().domain(top.map((d) => d.a.i)).range([left, W]).padding(0.1);
  s.select(".rank-y").attr("transform", `translate(${left},0)`)
    .call(d3.axisLeft(y).ticks(Math.max(2, Math.floor((H - codeH - titleH) / (18 * ts)))).tickFormat(d3.format(".0%")).tickSize(-(W - left)).tickPadding(6))
    .call((g) => g.select(".domain").remove())
    .call((g) => g.selectAll("line").attr("stroke", COLORS.rule).attr("stroke-opacity", 0.6));
  s.select(".rank-avg").attr("x1", left).attr("x2", W).attr("y1", y(avg)).attr("y2", y(avg))
    .attr("stroke", COLORS.ink).attr("stroke-dasharray", "3 3");
  s.select(".rank-avg-label").attr("x", W).attr("y", y(avg) - 4).attr("text-anchor", "end")
    .text(top.length ? `all airports ${FORMAT.pct0(avg)}` : "");
  const sel = filters.airport;
  const col = s.select(".rank-cols").selectAll("g.col").data(top, (d) => d.a.i).join((en) => {
    const g = en.append("g").attr("class", "col");
    g.append("rect").attr("fill", "transparent");
    g.append("line").attr("stroke", COLORS.faint);
    g.append("circle").attr("stroke", COLORS.ink);
    g.append("text").attr("text-anchor", "middle");
    return g;
  });
  col.attr("transform", (d) => `translate(${x(d.a.i) + x.bandwidth() / 2},0)`)
    .on("mousemove", (e, d) => showTip(e, tipHtml({ members: [d.a], v: d.v })))
    .on("mouseleave", hideTip)
    .on("click", (e, d) => setFilter("airport", sel === d.a.i ? null : d.a.i));
  col.select("rect").attr("x", -x.step() / 2).attr("width", x.step()).attr("y", titleH).attr("height", H - titleH);
  col.select("line").attr("y1", H - codeH).attr("y2", (d) => y(d.share));
  col.select("circle").attr("cy", (d) => y(d.share)).attr("r", (d) => (d.a.i === sel ? 7 : 5.5) * Math.min(ts, 1.2))
    .attr("fill", (d) => INHERIT_RAMP(d.share)).attr("stroke-width", (d) => (d.a.i === sel ? 2 : 1));
  col.select("text").attr("y", H - 2).attr("class", (d) => (d.a.i === sel ? "label-strong" : "label")).text((d) => d.a.code);
}

function drawLegend() {
  const lg = d3.select("#map-legend");
  const ramp = lg.append("span");
  ramp.append("span").text("% of delay inherited ");
  ramp.append("span").text(`≤${FORMAT.pct0(INHERIT_RAMP.domain()[0])} `);
  const s = ramp.append("svg");
  const grad = s.append("defs").append("linearGradient").attr("id", "inh-grad");
  const [lo, hi] = INHERIT_RAMP.domain();
  d3.range(0, 1.01, 0.1).forEach((v) => grad.append("stop").attr("offset", v).attr("stop-color", INHERIT_RAMP(lo + v * (hi - lo))));
  s.attr("width", 100).style("height", "calc(13px + 1.25em)").style("vertical-align", "text-top");
  s.append("rect").attr("x", 0).attr("y", 2).attr("width", 100).attr("height", 9).attr("fill", "url(#inh-grad)");
  ramp.append("span").text(` ≥${FORMAT.pct0(hi)}`);
  const mid = 0.4, mx = (100 * (mid - lo)) / (hi - lo);
  s.append("line").attr("x1", mx).attr("x2", mx).attr("y1", 2).attr("y2", 14).attr("stroke", COLORS.ink).attr("stroke-width", 1);
  s.append("text").attr("class", "label-muted").attr("x", mx).attr("y", 13).attr("dy", "1em").attr("text-anchor", "middle").text(FORMAT.pct0(mid));
  const few = lg.append("span").attr("id", "map-few-key");
  const fs = few.append("svg").attr("width", 12).attr("height", 12);
  fs.append("circle").attr("cx", 6).attr("cy", 6).attr("r", 4.5).attr("fill", "#ffffff").attr("stroke", COLORS.outline);
  few.append("span").text(" too few late flights");
  lg.append("span").attr("id", "map-size-key");
  lg.append("span").attr("id", "map-line-key").style("display", "none");
}

const scaleNote = () => (filters.airlines.length || filters.weeks || filters.hours ? " (same scale as all flights)" : "");

function sampleValues(max, fracs) {
  const mag = 10 ** Math.floor(Math.log10(max));
  const top = Math.floor(max / mag) * mag;
  return fracs.map((f) => top * f).filter((v) => v >= 1);
}

function drawLineKey() {
  const vals = sampleValues(width.domain()[1], [0.1, 1]);
  const key = d3.select("#map-line-key").html("");
  key.append("span").text(`minutes handed on${scaleNote()} `);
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
  const vals = sampleValues(r.domain()[1], [0.1, 0.4, 1]);
  const rr = vals.map(r);
  const big = rr[rr.length - 1];
  const key = d3.select("#map-size-key").html("");
  key.append("span").text(`delay minutes${scaleNote()} `);
  const s = key.append("svg").attr("height", 2 * big + 2);
  let x = 1;
  vals.forEach((v, i) => {
    s.append("circle").attr("cx", x + rr[i]).attr("cy", big + 1).attr("r", rr[i])
      .attr("fill", "none").attr("stroke", COLORS.outline);
    const label = s.append("text").attr("class", "label-muted").attr("x", x + 2 * rr[i] + 4).attr("y", big + 1).attr("dy", "0.35em").text(FORMAT.minutes(v));
    x += 2 * rr[i] + 4 + label.node().getComputedTextLength() + 14;
  });
  s.attr("width", x - 14);
}

export function updateMap(ms = TRANSITION_MS) {
  if (!ready) return;
  values = new Map(byAirport().map((g) => [g.key, g.value]));
  drawSizeKey();
  drawRank();
  drawMarks(ms);

  const sel = filters.airport;
  if (sel === null) {
    requestId++;
    zoomedFor = null;
    edges = [];
    gEdges.selectAll("*").remove();
    d3.select("#map-line-key").style("display", "none");
    d3.select("#map-few-key").style("display", null);
    const rows = data.airports.filter((a) => a.xy && values.get(a.i)?.n > 0).map((a) => ({ a, v: values.get(a.i) }));
    srTable("map-table", "Airports by delay minutes, largest 30", ["Airport", "City", "Delay minutes", "Inherited share", "Delay chains started here"],
      rows.sort((a, b) => b.v.dm - a.v.dm).slice(0, 30).map((d) => [d.a.code, d.a.city, FORMAT.int(Math.round(d.v.dm)),
        d.v.lt >= MIN_LATE_FOR_SHARE ? shareWithNoise(d.v.im / d.v.dm, d.v.lt) : "too few late flights", FORMAT.int(d.v.ch)]));
    const hubs = rows.slice(0, RANK_N).filter((d) => d.v.lt >= MIN_LATE_FOR_SHARE);
    const lo = d3.least(hubs, (d) => d.v.im / d.v.dm);
    const hi = d3.greatest(hubs, (d) => d.v.im / d.v.dm);
    const pct = (d) => FORMAT.pct0(d.v.im / d.v.dm);
    d3.select("#map-sub").html(!rows.length ? "No flights match these filters."
      : hubs.length < 2 ? "Darker circles inherited more of their delay."
      : `Darker circles inherited more of their delay. At the ${hubs.length} busiest airports it ranges from <b>${pct(lo)}</b> at <b>${lo.a.code}</b> to <b>${pct(hi)}</b> at <b>${hi.a.code}</b>.`);
    drawLabels();
    return;
  }
  drawEgo(data.airports[sel]);
}

function markAt(e, fallback) {
  const [px, py] = d3.pointer(e, f.svg.node());
  let best = fallback, bd = Infinity;
  for (const m of marks) {
    const [x, y] = t.apply(m.xy);
    const d = Math.hypot(px - x, py - y);
    if (d <= Math.max(r(m.v.dm), 4) + 1 && d < bd) [best, bd] = [m, d];
  }
  return best;
}

function drawMarks(ms) {
  const before = new Map();
  marks.forEach((m) => m.members.forEach((a) => before.set(a.i, m.xy)));
  marks = buildMarks();
  markTree = d3.quadtree(marks, (m) => m.xy[0], (m) => m.xy[1]);
  const after = new Map();
  marks.forEach((m) => m.members.forEach((a) => after.set(a.i, m.xy)));
  const sel = filters.airport;
  const start = (m) => before.get(m.members[0].i) || m.xy;
  const end = (m) => after.get(m.members[0].i) || m.xy;
  const g = gDots.selectAll("g.mk")
    .data(marks, (m) => m.key)
    .join(
      (enter) => {
        const g = enter.append("g").attr("class", "mk");
        g.append("circle").attr("class", "ring").attr("fill", COLORS.land).attr("pointer-events", "none");
        g.append("circle").attr("class", "hit").attr("fill", (m) => shareFill(m.v));
        g.selectAll("circle").attr("r", 0).attr("cx", (m) => start(m)[0]).attr("cy", (m) => start(m)[1]);
        return g;
      },
      (update) => update,
      (exit) => {
        exit.selectAll("circle").transition().duration(ms).attr("cx", (m) => end(m)[0]).attr("cy", (m) => end(m)[1]);
        return exit.transition().duration(ms).attr("opacity", 0).remove();
      },
    )
    .order();
  const ring = g.select(".ring");
  const hit = g.select(".hit")
    .on("mousemove", (e, m) => showTip(e, tipHtml(markAt(e, m))))
    .on("mouseleave", hideTip)
    .on("click", (e, h) => {
      e.stopPropagation();
      const m = markAt(e, h);
      if (m.members.length > 1) return zoomTo(m);
      const i = m.members[0].i;
      setFilter("airport", filters.airport === i ? null : i);
    });
  ring.transition().duration(ms).attr("cx", (m) => m.xy[0]).attr("cy", (m) => m.xy[1]);
  hit.transition()
    .duration(ms)
    .attr("cx", (m) => m.xy[0])
    .attr("cy", (m) => m.xy[1])
    .attr("fill", (m) => (sel !== null && !(m.members.length === 1 && m.members[0].i === sel) ? COLORS.neutral : shareFill(m.v)));
  restyle();
}

function restyle() {
  const { k } = t;
  const sel = filters.airport;
  gLand.selectAll("path").attr("stroke-width", 0.8 / k);
  gDots.selectAll("circle.ring").attr("r", (m) => (r(m.v.dm) + RING) / k);
  gDots.selectAll("circle.hit")
    .attr("r", (m) => r(m.v.dm) / k)
    .attr("stroke", COLORS.outline)
    .attr("stroke-width", (m) => (m.members.length > 1 ? 1.2 : 0.8) / k)
    .attr("stroke-dasharray", (m) => (m.members.length > 1 ? `${2 / k} ${1.5 / k}` : null));
  gEdges.selectAll("path").attr("stroke-width", (d) => Math.max(HAIRLINE, width(d.m)) / k);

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
  const taken = [];
  const shown = markTree ? stateSpots
    .filter((s) => s.w * k >= STATE_LABEL_MIN[0] && s.h * k >= STATE_LABEL_MIN[1])
    .map((s) => ({ code: s.code, at: s.spots.find(free) }))
    .filter((s) => s.at && inView(t.apply(s.at)))
    .filter((s) => {
      const [x, y] = t.apply(s.at);
      const ts = textScale();
      if (boxes.some((b) => x + 12 * ts > b.x0 && x - 12 * ts < b.x1 && y + 8 * ts > b.y0 && y - 8 * ts < b.y1)) return false;
      if (taken.some(([px, py]) => Math.abs(px - x) < 22 * ts && Math.abs(py - y) < 16 * ts)) return false;
      taken.push([x, y]);
      return true;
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

const measure = document.createElement("canvas").getContext("2d");
const FONTS = { "label halo": [400, 12], "label-strong halo": [650, 12], "label-sel halo": [700, 13] };
function textWidth(text, cls) {
  const [wt, px] = FONTS[cls];
  measure.font = `${wt} ${px * textScale()}px ${getComputedStyle(document.body).fontFamily}`;
  return measure.measureText(text).width;
}

function place(items, pre = []) {
  const { w, h } = f.size;
  const boxes = [...pre];
  const hit = (b) => b.x0 < 0 || b.x1 > w || b.y0 < 0 || b.y1 > h ||
    boxes.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0);
  const out = [];
  for (const d of items) {
    const tw = textWidth(d.text, d.cls);
    const th = Math.round((d.cls === "label-sel halo" ? 16 : 14) * textScale());
    const [x, y] = d.xy;
    const g = d.gap;
    const tries = [
      { x: x + g, y: y + th / 2 - 3, anchor: "start", b: { x0: x + g, x1: x + g + tw, y0: y - th / 2, y1: y + th / 2 } },
      { x: x - g, y: y + th / 2 - 3, anchor: "end", b: { x0: x - g - tw, x1: x - g, y0: y - th / 2, y1: y + th / 2 } },
      { x, y: y - g - 3, anchor: "middle", b: { x0: x - tw / 2, x1: x + tw / 2, y0: y - g - th, y1: y - g } },
      { x, y: y + g + th - 3, anchor: "middle", b: { x0: x - tw / 2, x1: x + tw / 2, y0: y + g, y1: y + g + th } },
    ];
    const k = g * 0.7;
    for (const [sx, sy] of [[1, -1], [-1, -1], [1, 1], [-1, 1]]) {
      const bx = sx > 0 ? x + k : x - k - tw;
      const by = sy < 0 ? y - k - th : y + k;
      tries.push({ x: sx > 0 ? x + k : x - k, y: by + th - 3, anchor: sx > 0 ? "start" : "end", b: { x0: bx, x1: bx + tw, y0: by, y1: by + th } });
    }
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
  const pre = locBox ? [locBox] : [];
  const sel = filters.airport;
  const pm = sel !== null && marks.find((m) => m.members.length === 1 && m.members[0].i === sel);
  if (pm) {
    const [x, y] = t.apply(pm.xy);
    const rr = Math.max(5, r(pm.v.dm)) + 5;
    pre.push({ x0: x - rr, x1: x + rr, y0: y - rr, y1: y + rr });
  }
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
  const every = [...sums].map(([to, m]) => ({ to: data.airports[to], m }));
  const all = every.filter((d) => d.to.xy).sort((a, b) => a.m - b.m);
  const chainMin = totals().ho;
  edges = all.slice(-MAX_EDGES);
  drawLineKey();

  gEdges.selectAll("path")
    .data(edges, (d) => d.to.code)
    .join("path")
    .attr("d", (d) => arc(src.xy, d.to.xy))
    .attr("stroke", COLORS.teal)
    .attr("stroke-linecap", "round")
    .attr("stroke-opacity", 0.55);
  d3.select("#map-line-key").style("display", null);
  d3.select("#map-few-key").style("display", "none");
  restyle();
  if (zoomedFor !== src.i) {
    zoomedFor = src.i;
    const pts = [src.xy, ...edges.map((d) => d.to.xy)];
    if (!pts.every((p) => inView(t.apply(p)))) zoomToBox(d3.extent(pts, (p) => p[0]), d3.extent(pts, (p) => p[1]), 0.85);
  }

  const top = all.slice(-1)[0];
  srTable("map-table", `Late-aircraft minutes handed on from ${src.code}, by destination`, ["Destination", "City", "Minutes handed on"],
    all.slice().reverse().map((d) => [d.to.code, d.to.city, FORMAT.int(Math.round(d.m))]));
  const n = all.length;
  d3.select("#map-sub").html(n
    ? `Delays starting at <b>${src.code}</b> were passed on for <b>${FORMAT.minutes(chainMin)}</b> more minutes, most to <b>${top.to.code}</b>. ` +
      (n > MAX_EDGES ? `Lines show the top ${MAX_EDGES} of ${n} airports.` : `Lines show ${n === 1 ? "the 1 airport" : `all ${n} airports`}.`)
    : `No traced hand-offs from <b>${src.code}</b> for this selection.`);
}
