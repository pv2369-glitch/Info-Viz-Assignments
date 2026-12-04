import { COLORS, FORMAT, TRANSITION_MS } from "../config.js";
import { filters, byWeek, setFilter } from "../state.js";
import { showTip, hideTip } from "../tooltip.js";
import { frame } from "../frame.js";
import { srTable } from "../srtable.js";

const M = { top: 26, right: 10, bottom: 30, left: 40 };
const WEEK = 7 * 864e5;
const MONTHS = d3.utcFormat("%b");
let data, f, gBands, gY, gBars, gYears, gAnnot, gBrush, brush;
let rows = [];
let pressX = null;
let ready = false;
const x = d3.scaleBand().paddingInner(0.15);
const y = d3.scaleLinear();

export function initWeeks(d) {
  data = d;
  x.domain(data.weeks.map((w) => w.i));
  f = frame("#weeks", () => {
    ready = true;
    updateWeeks(0);
  });
  gBands = f.svg.append("g");
  gY = f.svg.append("g").attr("class", "axis");
  gBars = f.svg.append("g");
  gYears = f.svg.append("g").attr("class", "axis");
  gAnnot = f.svg.append("g").attr("pointer-events", "none");
  gBrush = f.svg.append("g").attr("class", "brush");
  brush = d3.brushX().on("start", (e) => { if (e.sourceEvent) pressX = d3.pointer(e.sourceEvent, f.svg.node())[0]; }).on("brush", brushing).on("end", brushed);
}

function weekAt(px) {
  return Math.max(0, Math.min(data.weeks.length - 1, Math.floor((px - x.range()[0]) / x.step())));
}

const rangeText = (i0, i1) => {
  const a = data.weeks[i0], b = data.weeks[i1];
  const n = i1 - i0 + 1;
  return `${FORMAT.day(a.start)} - ${FORMAT.day(new Date(+b.start + 6 * 864e5))} (${n} week${n === 1 ? "" : "s"})`;
};

// while dragging, say exactly which weeks the brush will pick
function brushing(event) {
  if (!event.sourceEvent || !event.selection) return;
  const [a, b] = event.selection;
  const i0 = weekAt(a + x.step() / 2), i1 = weekAt(b - x.step() / 2);
  gAnnot.selectAll("*").remove();
  if (i1 < i0) return;
  const { w } = f.size;
  gAnnot.append("text").attr("class", "annot halo")
    .attr("x", Math.max(M.left + 120, Math.min(w - M.right - 120, (a + b) / 2))).attr("y", M.top - 6)
    .attr("text-anchor", "middle").text(rangeText(i0, i1));
}

function brushed(event) {
  if (!event.sourceEvent) return;
  const px = d3.pointer(event.sourceEvent, f.svg.node())[0];
  // a click anywhere clears the dates, including on the picked range (where the brush would otherwise drag it)
  if (!event.selection || (pressX !== null && Math.abs(px - pressX) < 4)) setFilter("weeks", null);
  else {
    const [a, b] = event.selection;
    let lo = weekAt(a + x.step() / 2), hi = weekAt(b - x.step() / 2);
    // a drag narrower than one bar would round to an empty range, so it picks the week it's on
    if (hi < lo) lo = hi = weekAt((a + b) / 2);
    setFilter("weeks", [lo, hi]);
  }
  pressX = null;
  const now = filters.weeks;
  gBrush.call(brush.move, now ? [x(now[0]), x(now[1]) + x.bandwidth()] : null);
}

// re-check the claim for the current selection: do heavy-delay weeks inherit more than light ones?
function weeksClaim(rows) {
  const full = rows.filter((d) => d.wk.days === 7 && d.own + d.inh > 0).sort((a, b) => (a.own + a.inh) - (b.own + b.inh));
  if (full.length < 8) return "Too few weeks with delays here to compare bad weeks with light ones.";
  const q = Math.floor(full.length / 4);
  const share = (ds) => d3.sum(ds, (d) => d.inh) / d3.sum(ds, (d) => d.own + d.inh);
  const lo = share(full.slice(0, q));
  const hi = share(full.slice(-q));
  const nums = `In the worst quarter of weeks <b>${FORMAT.pct0(hi)}</b> of delay was inherited, against <b>${FORMAT.pct0(lo)}</b> in the lightest quarter.`;
  if (hi - lo >= 0.01) return `Bad weeks inherit more of their delay. ${nums}`;
  return `Here bad weeks don't inherit more. ${nums}`;
}

const weekText = (wk) => {
  const end = new Date(+wk.start + 6 * 864e5);
  return `${FORMAT.short(wk.start)} - ${FORMAT.day(end)}`;
};

export function updateWeeks(ms = TRANSITION_MS) {
  if (!ready) return;
  const { w, h } = f.size;
  rows = byWeek().map((d) => ({ wk: data.weeks[d.key], own: d.value.dm - d.value.im, inh: d.value.im }));
  srTable("weeks-table", "Delay minutes per week", ["Week", "Own delay (min)", "Inherited (min)"],
    rows.map((d) => [weekText(d.wk), FORMAT.int(Math.round(d.own)), FORMAT.int(Math.round(d.inh))]));
  x.range([M.left, w - M.right]);
  const top = d3.max(rows, (d) => d.own + d.inh) || 0;
  y.domain([0, top || 1]).nice().range([h - M.bottom, M.top]);
  const sel = filters.weeks;
  const inSel = (d) => !sel || (d.wk.i >= sel[0] && d.wk.i <= sel[1]);

  gY.attr("transform", `translate(${M.left},0)`)
    .transition().duration(ms)
    .call(d3.axisLeft(y).ticks(3).tickValues(top ? null : [0]).tickFormat(FORMAT.minutes).tickSize(-(w - M.left - M.right)));
  gY.select(".domain").remove();
  gY.selectAll("line").attr("stroke", COLORS.rule).attr("stroke-opacity", 0.6);

  const col = gBars.selectAll("g.wk")
    .data(rows, (d) => d.wk.i)
    .join((enter) => {
      const e = enter.append("g").attr("class", "wk");
      e.append("rect").attr("class", "inh").attr("fill", COLORS.teal).attr("y", y(0)).attr("height", 0);
      e.append("rect").attr("class", "own").attr("fill", COLORS.slate).attr("y", y(0)).attr("height", 0);
      e.append("rect").attr("class", "edge").attr("fill", "none").attr("y", y(0)).attr("height", 0);
      return e;
    })
    .attr("opacity", (d) => (d.wk.days < 7 ? 0.5 : 1));
  col.select(".inh").attr("fill", (d) => (inSel(d) ? COLORS.teal : COLORS.neutral));
  col.select(".own").attr("fill", (d) => (inSel(d) ? COLORS.slate : COLORS.neutral));
  // light grey alone is too faint on white, so unselected weeks get one outline around the whole column
  col.select(".edge").attr("x", (d) => x(d.wk.i)).attr("width", x.bandwidth())
    .attr("stroke", (d) => (inSel(d) ? "none" : COLORS.outline)).attr("stroke-width", 0.6)
    .transition().duration(ms).attr("y", (d) => y(d.inh + d.own)).attr("height", (d) => Math.max(0, y(0) - y(d.inh + d.own)));
  col.select(".inh").attr("x", (d) => x(d.wk.i)).attr("width", x.bandwidth())
    .transition().duration(ms).attr("y", (d) => y(d.inh)).attr("height", (d) => Math.max(0, y(0) - y(d.inh)));
  col.select(".own").attr("x", (d) => x(d.wk.i)).attr("width", x.bandwidth())
    .transition().duration(ms).attr("y", (d) => y(d.inh + d.own)).attr("height", (d) => Math.max(0, y(d.inh) - y(d.inh + d.own)));

  // months placed by date, so a label sits under the weeks it covers; alternate months get a faint band to aim the brush
  const t0 = +data.weeks[0].start;
  const [r0, r1] = x.range();
  const px = (t) => Math.max(r0, Math.min(r1, r0 + ((t - t0) / WEEK) * x.step()));
  const last = data.weeks[data.weeks.length - 1];
  const months = d3.utcMonth.range(d3.utcYear.floor(new Date(t0 + 6 * 864e5)), new Date(+last.start + last.days * 864e5))
    .map((m, i) => ({ m, i, x0: px(+m), x1: px(+d3.utcMonth.offset(m, 1)) }))
    .filter((d) => d.x1 - d.x0 > 1);
  const mw = d3.median(months, (d) => d.x1 - d.x0);
  const label = mw >= 24 ? MONTHS : mw >= 9 ? (m) => MONTHS(m)[0] : (m) => (m.getUTCMonth() % 3 ? "" : MONTHS(m)[0]);
  gBands.selectAll("rect")
    .data(months.filter((d) => d.m.getUTCMonth() % 2), (d) => +d.m)
    .join("rect")
    .attr("x", (d) => d.x0).attr("width", (d) => d.x1 - d.x0)
    .attr("y", M.top - 4).attr("height", h - M.bottom - M.top + 4)
    .attr("fill", COLORS.band);
  gYears.selectAll("text.month")
    .data(months, (d) => +d.m)
    .join("text").attr("class", "month")
    .attr("x", (d) => (d.x0 + d.x1) / 2).attr("y", h - M.bottom + 12)
    .attr("text-anchor", "middle")
    .text((d) => label(d.m));
  const years = months.filter((d) => d.m.getUTCMonth() === 0);
  gYears.selectAll("text.year")
    .data(years, (d) => +d.m)
    .join("text").attr("class", "year")
    .attr("x", (d) => d.x0 + 1).attr("y", h - 2)
    .text((d) => d.m.getUTCFullYear());
  gYears.selectAll("line")
    .data(years.slice(1), (d) => +d.m)
    .join("line")
    .attr("x1", (d) => d.x0).attr("x2", (d) => d.x0)
    .attr("y1", M.top - 4).attr("y2", h - 1)
    .attr("stroke", COLORS.faint);

  d3.select("#weeks-sub").html(weeksClaim(rows.filter(inSel)));

  // name the worst full week of whatever is selected
  const full = rows.filter((d) => d.wk.days === 7 && inSel(d));
  const peak = d3.greatest(full, (d) => d.own + d.inh);
  gAnnot.selectAll("*").remove();
  if (peak && peak.own + peak.inh > 0) {
    const px = x(peak.wk.i) + x.bandwidth() / 2;
    const py = y(peak.own + peak.inh);
    const right = px < w * 0.7;
    gAnnot.append("path").attr("class", "annot-line").attr("d", `M${px},${py - 2}V${M.top - 10}H${px + (right ? 8 : -8)}`);
    gAnnot.append("text").attr("class", "annot halo").attr("x", px + (right ? 11 : -11)).attr("y", M.top - 6)
      .attr("text-anchor", right ? "start" : "end")
      .text(`Worst week: ${weekText(peak.wk)}`);
  }

  brush.extent([[M.left, M.top - 2], [w - M.right, h - M.bottom]]);
  gBrush.call(brush);
  gBrush.call(brush.move, sel ? [x(sel[0]), x(sel[1]) + x.bandwidth()] : null);
  gBrush.select(".overlay")
    .on("mousemove.tip", (e) => {
      const d = rows.find((r) => r.wk.i === weekAt(d3.pointer(e, f.svg.node())[0]));
      if (!d) return;
      const tot = d.own + d.inh;
      showTip(e, `<b>${weekText(d.wk)}</b>${d.wk.days < 7 ? ` (${d.wk.days} days)` : ""}<br>` +
        `Delay minutes: <b>${FORMAT.minutes(tot)}</b><br>Inherited: <b>${tot ? FORMAT.pct(d.inh / tot) : "-"}</b>`);
    })
    .on("mouseleave.tip", hideTip);
}
