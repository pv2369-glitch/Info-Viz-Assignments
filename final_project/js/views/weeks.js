import { COLORS, FORMAT, TRANSITION_MS } from "../config.js";
import { filters, byWeek, setFilter } from "../state.js";
import { showTip, hideTip } from "../tooltip.js";
import { frame } from "../frame.js";
import { srTable } from "../srtable.js";

const M = { top: 26, right: 10, bottom: 18, left: 40 };
let data, f, gY, gBars, gYears, gAnnot, gBrush, brush;
let rows = [];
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
  gY = f.svg.append("g").attr("class", "axis");
  gBars = f.svg.append("g");
  gYears = f.svg.append("g").attr("class", "axis");
  gAnnot = f.svg.append("g").attr("pointer-events", "none");
  gBrush = f.svg.append("g").attr("class", "brush");
  brush = d3.brushX().on("end", brushed);
}

function weekAt(px) {
  return Math.max(0, Math.min(data.weeks.length - 1, Math.floor((px - x.range()[0]) / x.step())));
}

function brushed(event) {
  if (!event.sourceEvent) return;
  if (!event.selection) {
    setFilter("weeks", null);
    return;
  }
  const [a, b] = event.selection;
  setFilter("weeks", [weekAt(a + x.step() / 2), weekAt(b - x.step() / 2)]);
}

// re-check the claim for the current selection: do heavy-delay weeks inherit more than light ones?
function weeksClaim(rows) {
  const full = rows.filter((d) => d.wk.days === 7 && d.own + d.inh > 0).sort((a, b) => (a.own + a.inh) - (b.own + b.inh));
  if (full.length < 8) return "Too few weeks with delays in this selection to compare heavy and light weeks.";
  const q = Math.floor(full.length / 4);
  const share = (ds) => d3.sum(ds, (d) => d.inh) / d3.sum(ds, (d) => d.own + d.inh);
  const lo = share(full.slice(0, q));
  const hi = share(full.slice(-q));
  const nums = `the heaviest quarter of weeks inherited <b>${FORMAT.pct0(hi)}</b> of their delay, the lightest quarter <b>${FORMAT.pct0(lo)}</b>`;
  if (hi - lo >= 0.01) return `In bad weeks more of the delay is inherited: ${nums}.`;
  return `In this selection heavy weeks don't inherit more: ${nums}.`;
}

const weekText = (wk) => {
  const end = new Date(+wk.start + 6 * 864e5);
  return `${FORMAT.short(wk.start)} – ${FORMAT.day(end)}`;
};

export function updateWeeks(ms = TRANSITION_MS) {
  if (!ready) return;
  const { w, h } = f.size;
  rows = byWeek().map((d) => ({ wk: data.weeks[d.key], own: d.value.dm - d.value.im, inh: d.value.im }));
  srTable("weeks-table", "Delay minutes per week", ["Week", "Own delay (min)", "Inherited (min)"],
    rows.map((d) => [weekText(d.wk), FORMAT.int(Math.round(d.own)), FORMAT.int(Math.round(d.inh))]));
  x.range([M.left, w - M.right]);
  y.domain([0, d3.max(rows, (d) => d.own + d.inh) || 1]).nice().range([h - M.bottom, M.top]);
  const sel = filters.weeks;
  const inSel = (d) => !sel || (d.wk.i >= sel[0] && d.wk.i <= sel[1]);

  gY.attr("transform", `translate(${M.left},0)`)
    .transition().duration(ms)
    .call(d3.axisLeft(y).ticks(3).tickFormat(FORMAT.minutes).tickSize(-(w - M.left - M.right)));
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

  const years = data.weeks.filter((wk, i) => i > 0 && wk.start.getUTCFullYear() !== data.weeks[i - 1].start.getUTCFullYear());
  gYears.selectAll("text")
    .data(years)
    .join("text")
    .attr("x", (wk) => x(wk.i))
    .attr("y", h - 3)
    .text((wk) => wk.start.getUTCFullYear());
  gYears.selectAll("line")
    .data(years.slice(1))
    .join("line")
    .attr("x1", (wk) => x(wk.i) - x.step() * 0.08)
    .attr("x2", (wk) => x(wk.i) - x.step() * 0.08)
    .attr("y1", M.top - 4)
    .attr("y2", h - M.bottom + 4)
    .attr("stroke", COLORS.faint);

  d3.select("#weeks-sub").html(weeksClaim(rows));

  // name the worst full week of whatever is selected
  const full = rows.filter((d) => d.wk.days === 7);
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
        `Delay minutes: <b>${FORMAT.minutes(tot)}</b><br>Inherited: <b>${tot ? FORMAT.pct(d.inh / tot) : "–"}</b>`);
    })
    .on("mouseleave.tip", hideTip);
}
