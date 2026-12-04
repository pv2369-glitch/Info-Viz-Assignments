import { COLORS, FORMAT, TRANSITION_MS } from "../config.js";
import { loadChains } from "../data.js";
import { showTip, hideTip } from "../tooltip.js";
import { frame } from "../frame.js";
import { srTable } from "../srtable.js";

const M = { top: 30, right: 22, bottom: 24, left: 44 };
let data, f, gGrid, gAxis, gGround, gAir, gDots, gLabels, gHit, gKey;
let chains = [];
let failed = false;
let index = 0;
let ready = false;
let requestId = 0;
const x = d3.scaleLinear();
const y = d3.scaleLinear();
const toMin = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
const clock = (m) => String(Math.floor((m % 1440) / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");

export function initPlane(d) {
  data = d;
  f = frame("#plane", () => {
    ready = true;
    draw(0);
  });
  gGrid = f.svg.append("g").attr("class", "axis");
  gAxis = f.svg.append("g").attr("class", "axis");
  gGround = f.svg.append("g");
  gAir = f.svg.append("g");
  gDots = f.svg.append("g");
  gLabels = f.svg.append("g").attr("pointer-events", "none");
  gHit = f.svg.append("g");
  gKey = f.svg.append("g");
  [["flying", null], ["on the ground", "3 3"]].forEach(([t, dash], i) => {
    const k = gKey.append("g").attr("transform", `translate(${i * 64},0)`);
    k.append("line").attr("x1", 0).attr("x2", 14).attr("y1", 5).attr("y2", 5)
      .attr("stroke", dash ? COLORS.outline : COLORS.ink).attr("stroke-width", 2).attr("stroke-dasharray", dash);
    k.append("text").attr("class", "label-muted").attr("x", 18).attr("y", 9).text(t);
  });
  // a print taken mid-animation would catch marks halfway, so jump to the end
  addEventListener("beforeprint", () => ready && draw(0));
  d3.select("#plane-prev").on("click", () => step(-1));
  d3.select("#plane-next").on("click", () => step(1));
}

function step(dir) {
  index = Math.max(0, Math.min(chains.length - 1, index + dir));
  draw(TRANSITION_MS);
}

export async function updatePlane() {
  const id = ++requestId;
  let next = [];
  try {
    next = await loadChains(data);
    failed = false;
  } catch {
    failed = true;
  }
  if (id !== requestId) return;
  chains = next;
  index = 0;
  // the first chain appears in place; animating from nothing flies every mark in from the corner
  if (ready) draw(gAir.selectAll("line").empty() ? 0 : TRANSITION_MS);
}

// scheduled times only carry the clock, so roll past midnight whenever a time goes backwards
function timeline(c) {
  let day = 0, last = -1;
  const t = (s) => {
    let m = toMin(s) + day;
    if (m < last) { day += 1440; m += 1440; }
    last = m;
    return m;
  };
  return c.legs.map(([o, dst, dep, arr, own, inh, delay], i) => {
    const t0 = t(dep), t1 = t(arr);
    const late = delay != null ? delay : own + inh;
    return { i, o, dst, dep, arr, own, inh, t0, t1, y0: inh, y1: late };
  });
}

function draw(ms) {
  const { w, h } = f.size;
  const c = chains[index];
  d3.select("#plane-prev").property("disabled", index <= 0);
  d3.select("#plane-next").property("disabled", index >= chains.length - 1);
  d3.select("#plane-count").text(chains.length ? `${index + 1} of ${chains.length}` : "");
  gKey.attr("transform", `translate(${w - M.right - 140},4)`);
  if (!c) {
    [gGrid, gAxis, gGround, gAir, gDots, gLabels, gHit].forEach((s) => s.selectAll("*").remove());
    const msg = failed ? "Couldn't load the plane data. Check your connection and try again." : "No traced chains for this selection.";
    d3.select("#plane-sub").text(msg);
    srTable("plane-table", msg, [], []);
    return;
  }
  const legs = timeline(c);
  x.domain([legs[0].t0, legs[legs.length - 1].t1]).range([M.left, w - M.right]);
  y.domain([0, d3.max(legs, (d) => Math.max(d.y0, d.y1)) * 1.12 || 1]).nice(4).range([h - M.bottom, M.top]);

  gGrid.attr("transform", `translate(${M.left},0)`)
    .transition().duration(ms)
    .call(d3.axisLeft(y).ticks(4).tickFormat((v) => v + (v === y.ticks(4).at(-1) ? " min" : "")).tickSize(-(w - M.left - M.right)));
  gGrid.select(".domain").remove();
  gGrid.selectAll("line").attr("stroke", COLORS.rule).attr("stroke-opacity", 0.6);
  // clock-hour ticks, spaced to fit; the first one past midnight says it's the next day
  const [a, b] = x.domain();
  const stepH = [1, 2, 3, 4, 6, 12].find((s) => ((b - a) / (s * 60)) * 52 < w - M.left - M.right) || 24;
  const ticks = d3.range(Math.ceil(a / (stepH * 60)) * stepH * 60, b + 1, stepH * 60);
  const nextDay = ticks.find((t) => t >= 1440);
  gAxis.attr("transform", `translate(0,${h - M.bottom})`)
    .call(d3.axisBottom(x).tickValues(ticks).tickFormat((m) => (m === nextDay ? "+1 day " : "") + clock(m)).tickSize(3).tickPadding(4))
    .call((s) => s.select(".domain").attr("stroke", COLORS.ink));

  gAir.selectAll("line")
    .data(legs, (d) => d.i)
    .join("line")
    .attr("stroke", COLORS.ink)
    .attr("stroke-width", 2)
    .attr("stroke-linecap", "round")
    .transition().duration(ms)
    .attr("x1", (d) => x(d.t0)).attr("y1", (d) => y(d.y0))
    .attr("x2", (d) => x(d.t1)).attr("y2", (d) => y(d.y1));

  // on the ground the lateness holds until the next departure, then steps to how late that flight left
  const ground = legs.slice(1).map((n) => ({ p: legs[n.i - 1], n }));
  gGround.selectAll("path")
    .data(ground, (d) => d.n.i)
    .join("path")
    .attr("fill", "none")
    .attr("stroke", COLORS.outline)
    .attr("stroke-width", 2)
    .attr("stroke-dasharray", "3 3")
    .transition().duration(ms)
    .attr("d", (d) => `M${x(d.p.t1)},${y(d.p.y1)}H${x(d.n.t0)}V${y(d.n.y0)}`);

  const stops = [{ k: 0, code: legs[0].o, t: legs[0].t0, v: legs[0].y0 }]
    .concat(legs.map((d) => ({ k: d.i + 1, code: d.dst, t: d.t1, v: d.y1 })));
  gDots.selectAll("circle")
    .data(stops, (d) => d.k)
    .join("circle")
    .attr("r", 3.5)
    .attr("fill", "#fff")
    .attr("stroke", COLORS.ink)
    .attr("stroke-width", 1.5)
    .transition().duration(ms)
    .attr("cx", (d) => x(d.t)).attr("cy", (d) => y(d.v));

  // airport codes by the dots, placed greedily (peak first, then ends, then the rest), above or else below; drop what still collides
  const peak = d3.greatest(stops, (d) => d.v);
  const isPeak = (d) => d.k === peak.k;
  const text = (d) => (isPeak(d) ? `${d.code} ${d.v} min late` : d.code);
  const cls = (d) => (isPeak(d) ? "label-strong halo" : "label halo");
  const anchor = (d) => (d.k === 0 ? "start" : d.k === stops.length - 1 ? "end" : "middle");
  const probe = gLabels.append("text").attr("y", 0);
  const measure = (d) => probe.attr("class", cls(d)).text(text(d)).node().getBBox();
  const placed = [[w - M.right - 140, w - M.right, 0, 18]];
  const hits = (b) => placed.some((p) => b[0] < p[1] + 3 && p[0] < b[1] + 3 && b[2] < p[3] + 1 && p[2] < b[3] + 1);
  const order = [peak, stops[0], stops[stops.length - 1], ...stops].filter((d, i, all) => all.indexOf(d) === i);
  const shown = [];
  for (const d of order) {
    const bb = measure(d), wd = bb.width, cx = x(d.t), cy = y(d.v);
    const x0 = anchor(d) === "start" ? cx : anchor(d) === "end" ? cx - wd : cx - wd / 2;
    const box = (ty) => [x0, x0 + wd, ty + bb.y, ty + bb.y + bb.height];
    const spot = [cy - 8, cy + 18].find((ty) => ty + bb.y >= 0 && ty <= h - M.bottom - 2 && !hits(box(ty)));
    if (spot === undefined && d !== peak) continue;
    const ty = spot ?? cy - 8;
    placed.push(box(ty));
    shown.push({ ...d, ty });
  }
  probe.remove();
  gLabels.selectAll("text")
    .data(shown, (d) => d.k)
    .join("text")
    .attr("class", cls)
    .attr("text-anchor", anchor)
    .text(text)
    .transition().duration(ms)
    .attr("x", (d) => x(d.t)).attr("y", (d) => d.ty);

  gHit.selectAll("rect")
    .data(legs, (d) => d.i)
    .join("rect")
    .attr("fill", "transparent")
    .attr("x", (d) => (d.i ? (x(legs[d.i - 1].t1) + x(d.t0)) / 2 : M.left))
    .attr("width", (d) => (d.i === legs.length - 1 ? w - M.right : (x(d.t1) + x(legs[d.i + 1].t0)) / 2) - (d.i ? (x(legs[d.i - 1].t1) + x(d.t0)) / 2 : M.left))
    .attr("y", M.top)
    .attr("height", h - M.top - M.bottom)
    .on("mousemove", (e, d) => showTip(e, `<b>${d.o} → ${d.dst}</b>, scheduled ${d.dep}-${d.arr}<br>` +
      `Left <b>${d.inh}</b> min late because the plane came in late<br>` +
      `Arrived <b>${d.y1}</b> min late` + (d.own > 0 ? ` (${d.own} min of new delay on this flight)` : "") +
      (d.i ? `<br>${Math.max(0, legs[d.i - 1].y1 - d.inh)} min made up on the ground at ${d.o}` : "")))
    .on("mouseleave", hideTip);

  const al = data.airlines[c.a];
  const date = FORMAT.day(new Date(c.date + "T00:00:00Z"));
  const first = legs[0], end = legs[legs.length - 1];
  const later = legs.length - 1, flights = later === 1 ? "flight" : "flights";
  srTable("plane-table", `Flights of tail ${c.tail}, minutes behind schedule`, ["From", "To", "Scheduled departure", "Scheduled arrival", "Left late (min)", "Arrived late (min)"],
    legs.map((d) => [d.o, d.dst, d.dep, d.arr, d.inh, d.y1]));
  // these are the biggest chains, not a typical plane, so the subtitle says so; narrow panels get the short form
  const sub = d3.select("#plane-sub").html(`Chain <b>#${index + 1}</b> is ${al.name} plane ${c.tail} on ${date}. It landed <b>${first.y1}</b> min late after its first flight from ` +
    `<b>${first.o}</b> and was <b>${end.y1}</b> min late <b>${later}</b> ${flights} later.`).node();
  if (sub.scrollHeight > sub.clientHeight + 1)
    sub.innerHTML = `Chain <b>#${index + 1}</b> (${c.tail}) landed <b>${first.y1}</b> min late from <b>${first.o}</b> and was <b>${end.y1}</b> min late ${later} ${flights} later.`;
}
