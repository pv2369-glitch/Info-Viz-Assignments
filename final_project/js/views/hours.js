import { COLORS, FORMAT, TRANSITION_MS, MIN_LATE_HOUR } from "../config.js";
import { filters, byHour, setFilter, rowPasses } from "../state.js";
import { loadAirport } from "../data.js";
import { showTip, hideTip } from "../tooltip.js";
import { frame } from "../frame.js";
import { srTable } from "../srtable.js";

const M = { top: 18, right: 10, bottom: 22, left: 36 };
const HOURS = d3.range(24);
const hourLabel = (h) => String(h).padStart(2, "0") + ":00";

let pressX = null;
let data, f, gBars, gAxis, gY, gAvg, gLabels, gBrush, brush;
let context = [];
let rows = [];
let ready = false;
let requestId = 0;
const x = d3.scaleBand().domain(HOURS).paddingInner(0.18);
const y = d3.scaleLinear();

export function initHours(d) {
  data = d;
  f = frame("#hours", () => {
    ready = true;
    // a resize keeps the data, so redraw straight away (printing needs it done before the page is captured)
    if (rows.length) draw(0);
    else updateHours(0);
  });
  gY = f.svg.append("g").attr("class", "axis");
  gBars = f.svg.append("g");
  gAvg = f.svg.append("g");
  gLabels = f.svg.append("g").attr("pointer-events", "none");
  gAxis = f.svg.append("g").attr("class", "axis");
  gBrush = f.svg.append("g").attr("class", "brush");
  brush = d3.brushX().on("start", (e) => { if (e.sourceEvent) pressX = d3.pointer(e.sourceEvent, f.svg.node())[0]; }).on("end", brushed);

  // all flights, no filters: shown in the tooltip when a filter is on
  const sums = HOURS.map((h) => ({ h, lt: 0, dm: 0, im: 0 }));
  for (const r of data.hours) {
    sums[r.h].lt += r.lt;
    sums[r.h].dm += r.dm;
    sums[r.h].im += r.im;
  }
  const floor = 0.02 * d3.max(sums, (d) => d.lt);
  context = sums.map((d) => ({ h: d.h, share: d.dm ? d.im / d.dm : 0, thin: d.lt < floor }));
}

function hourAt(px) {
  const i = Math.floor((px - x.range()[0]) / x.step());
  return Math.max(0, Math.min(23, i));
}

function brushed(event) {
  if (!event.sourceEvent) return;
  const px = d3.pointer(event.sourceEvent, f.svg.node())[0];
  const sel = filters.hours;
  // a press that barely moves is a click, even on the picked range (where the brush would otherwise drag it):
  // clicking a picked hour clears the filter, clicking any other hour picks it
  if (!event.selection || (pressX !== null && Math.abs(px - pressX) < 4)) {
    const h = hourAt(px);
    const inside = sel && h >= sel[0] && h <= sel[1];
    setFilter("hours", inside ? null : [h, h]);
  } else {
    const [a, b] = event.selection;
    let lo = hourAt(a + x.step() / 2), hi = hourAt(b - x.step() / 2);
    // a drag narrower than one bar would round to an empty range, so it picks the hour it's on
    if (hi < lo) lo = hi = hourAt((a + b) / 2);
    setFilter("hours", [lo, hi]);
  }
  pressX = null;
  // snap the box to whole bars even when the filter didn't change (then nothing redraws)
  const now = filters.hours;
  gBrush.call(brush.move, now ? [x(now[0]), x(now[1]) + x.bandwidth()] : null);
}

async function collect() {
  if (filters.airport === null) {
    return byHour().map((d) => ({ h: d.key, ...d.value }));
  }
  const file = await loadAirport(data.airports[filters.airport].code);
  const acc = HOURS.map((h) => ({ h, lt: 0, dm: 0, im: 0 }));
  const t = file.hours;
  for (let i = 0; i < t.h.length; i++) {
    if (!rowPasses(t.w[i], t.a[i])) continue;
    const r = acc[t.h[i]];
    r.lt += t.lt[i];
    r.dm += t.dm[i];
    r.im += t.im[i];
  }
  return acc;
}

export async function updateHours(ms = TRANSITION_MS) {
  if (!ready) return;
  const id = ++requestId;
  const got = await collect();
  if (id !== requestId) return;
  const byH = new Map(got.map((d) => [d.h, d]));
  // night hours have few flights; they're drawn like any hour but never named as the highest or lowest
  const floor = Math.max(MIN_LATE_HOUR, 0.02 * (d3.max(got, (d) => d.lt) || 0));
  rows = HOURS.map((h) => {
    const d = byH.get(h) || { lt: 0, dm: 0, im: 0 };
    return { h, lt: d.lt, dm: d.dm, im: d.im, share: d.dm ? d.im / d.dm : 0, thin: d.lt < floor };
  });
  draw(ms);
}

function draw(ms) {
  const { w, h } = f.size;
  x.range([M.left, w - M.right]);
  const drawn = rows.filter((d) => d.dm > 0);
  const solid = drawn.filter((d) => !d.thin);
  const showCtx = filters.airlines.length > 0 || filters.airport !== null || !!filters.weeks;
  // one axis for every filter so a taller bar always means a higher share; it only stretches for a share past 70%
  y.domain([0, Math.min(1, Math.max(0.7, (d3.max(drawn, (d) => d.share) || 0) * 1.12))]).range([h - M.bottom, M.top]);
  const sel = filters.hours;
  const inSel = (d) => !sel || (d.h >= sel[0] && d.h <= sel[1]);

  gY.attr("transform", `translate(${M.left},0)`)
    .transition().duration(ms)
    .call(d3.axisLeft(y).ticks(4, "%").tickSize(-(w - M.left - M.right)));
  gY.select(".domain").remove();
  gY.selectAll("line").attr("stroke", COLORS.rule).attr("stroke-opacity", 0.6);
  gAxis.attr("transform", `translate(0,${h - M.bottom})`)
    .call(d3.axisBottom(x).tickValues(HOURS.filter((v) => v % 3 === 0)).tickFormat(hourLabel).tickSize(0).tickPadding(6))
    .call((s) => s.select(".domain").attr("stroke", COLORS.ink));

  gBars.selectAll("rect")
    .data(rows, (d) => d.h)
    .join((enter) => enter.append("rect").attr("y", y(0)).attr("height", 0))
    .attr("x", (d) => x(d.h))
    .attr("width", x.bandwidth())
    .attr("rx", 2)
    .attr("stroke", (d) => (inSel(d) ? "none" : COLORS.outline))
    .attr("stroke-width", 0.8)
    .attr("fill", (d) => (inSel(d) ? COLORS.teal : COLORS.neutral))
    .transition()
    .duration(ms)
    .attr("y", (d) => y(d.share))
    .attr("height", (d) => Math.max(0, y(0) - y(d.share)));

  const tot = rows.reduce((s, d) => ({ im: s.im + d.im, dm: s.dm + d.dm }), { im: 0, dm: 0 });
  const avg = tot.dm ? tot.im / tot.dm : 0;
  gAvg.selectAll("*").remove();
  if (tot.dm) {
    gAvg.append("line").attr("x1", M.left).attr("x2", w - M.right).attr("y1", y(avg)).attr("y2", y(avg))
      .attr("stroke", COLORS.ink).attr("stroke-dasharray", "4 3");
    // put the label over whichever end has no bar reaching the line (usually the quiet night hours)
    const clear = (hs) => hs.every((hr) => rows[hr].share < avg - 0.04);
    const atLeft = clear([0, 1, 2, 3]) || !clear([20, 21, 22, 23]);
    gAvg.append("text").attr("class", "label halo").attr("y", y(avg) - 4)
      .attr("x", atLeft ? M.left + 4 : w - M.right).attr("text-anchor", atLeft ? "start" : "end")
      .text(`all hours ${FORMAT.pct0(avg)}`);
  }

  const lo = d3.least(solid, (d) => d.share);
  const hi = d3.greatest(solid, (d) => d.share);
  gLabels.selectAll("text")
    .data(lo && hi && lo !== hi ? [lo, hi] : [])
    .join("text")
    .attr("class", "label-strong")
    .attr("text-anchor", "middle")
    .attr("x", (d) => x(d.h) + x.bandwidth() / 2)
    .attr("y", (d) => y(d.share) - 4)
    .text((d) => FORMAT.pct0(d.share));

  brush.extent([[M.left, M.top - 6], [w - M.right, h - M.bottom]]);
  gBrush.call(brush);
  gBrush.call(brush.move, sel ? [x(sel[0]), x(sel[1]) + x.bandwidth()] : null);
  gBrush.select(".overlay")
    .on("mousemove.tip", (e) => {
      const d = rows[hourAt(d3.pointer(e, f.svg.node())[0])];
      showTip(e, `<b>${hourLabel(d.h)}-${hourLabel((d.h + 1) % 24)}</b><br>` +
        (d.dm ? `Inherited: <b>${FORMAT.pct(d.share)}</b><br>Late flights: ${FORMAT.int(d.lt)}` : "No delayed flights") +
        (showCtx ? `<br>All flights: ${FORMAT.pct(context[d.h].share)}` : ""));
    })
    .on("mouseleave.tip", hideTip);

  srTable("hours-table", "Inherited share of delay minutes by scheduled departure hour", ["Hour", "Inherited share", "Late flights"],
    rows.map((d) => [hourLabel(d.h), d.dm ? FORMAT.pct(d.share) : "no delays", FORMAT.int(d.lt)]));
  // say so only when a quiet hour would otherwise have been the highest or lowest
  const skipped = lo && hi && drawn.some((d) => d.thin && (d.share > hi.share || d.share < lo.share));
  d3.select("#hours-sub").html(lo && hi
    ? `Flights at ${hourLabel(lo.h)} inherit the least (<b>${FORMAT.pct0(lo.share)}</b>) and at ${hourLabel(hi.h)} the most (<b>${FORMAT.pct0(hi.share)}</b>).` +
      (skipped ? " Hours with few late flights aren't counted." : "")
    : drawn.length ? "Too few late flights here to say which hour inherits the most." : "No delayed flights in this selection.");
}
