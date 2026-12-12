import { COLORS, FORMAT, TRANSITION_MS, MIN_LATE_FOR_SHARE } from "../config.js";
import { filters, byAirline, toggleAirline } from "../state.js";
import { showTip, hideTip } from "../tooltip.js";
import { frame, textScale } from "../frame.js";
import { srTable } from "../srtable.js";

const M = { top: 22, right: 46, bottom: 20, left: 92 };
let data, f, g, ready = false;
let context = new Map();
let allAvg = 0;
const ctx = document.createElement("canvas").getContext("2d");
const fonts = new Map();
function textWidth(node, text) {
  let font = fonts.get(node.getAttribute("class"));
  if (!font) {
    const cs = getComputedStyle(node);
    font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    fonts.set(node.getAttribute("class"), font);
  }
  ctx.font = font;
  return ctx.measureText(text).width;
}
const x = d3.scaleLinear();
const y = d3.scaleBand().paddingInner(0.28);

export function initAirlines(d) {
  data = d;
  f = frame("#airlines", () => {
    fonts.clear();
    ready = true;
    updateAirlines(0);
  }, M);
  g = f.svg.append("g");
  g.append("g").attr("class", "axis x-axis");
  g.append("line").attr("class", "y-line").attr("stroke", COLORS.ink);
  g.append("text").attr("class", "mean-tick label-strong").attr("text-anchor", "middle");
  g.append("line").attr("class", "mid").attr("stroke", COLORS.ink);
  g.append("text").attr("class", "mid-label label-strong").attr("text-anchor", "middle");
  g.append("text").attr("class", "side-l label-muted").attr("text-anchor", "start").text("less inherited");
  g.append("text").attr("class", "side-r label-muted").attr("text-anchor", "end").text("more inherited");
  g.append("g").attr("class", "rows");
  g.append("text").attr("class", "probe-name label").attr("visibility", "hidden");

  const sums = d3.rollup(data.cube, (v) => ({ im: d3.sum(v, (d) => d.im), dm: d3.sum(v, (d) => d.dm) }), (d) => d.a);
  allAvg = d3.sum(data.cube, (d) => d.im) / d3.sum(data.cube, (d) => d.dm);
  context = new Map([...sums].map(([a, s]) => [a, (s.dm ? s.im / s.dm : 0) - allAvg]));
}

export function updateAirlines(ms = TRANSITION_MS) {
  if (!ready) return;
  const { w, h } = f.size;
  const got = new Map(byAirline().map((d) => [d.key, d.value]));
  const rows = data.airlines.map((al) => ({ al, v: got.get(al.i) || { n: 0, dm: 0, im: 0, lt: 0 } }));
  const avg = allAvg;
  rows.forEach((d) => {
    d.none = d.v.dm <= 0;
    d.share = d.none ? 0 : d.v.im / d.v.dm;
    d.diff = d.none ? 0 : d.share - avg;
    d.thin = !d.none && d.v.lt < MIN_LATE_FOR_SHARE;
  });
  rows.sort((a, b) => context.get(b.al.i) - context.get(a.al.i));

  const drawn = rows.filter((d) => !d.none);
  const solid = drawn.filter((d) => !d.thin);
  const showCtx = filters.airport !== null || !!filters.weeks || !!filters.hours;
  const ctxDiff = (d) => context.get(d.al.i);
  const lim = Math.max(0.25, Math.ceil((d3.max(drawn, (d) => d.diff) || 0) * 20) / 20);
  const label = (d, short) => FORMAT.pct(d.share) + (d.thin ? (short ? ` (${FORMAT.int(d.v.lt)} late)` : ` (${FORMAT.int(d.v.lt)} late flights)`) : "");
  const probe0 = g.select(".probe-name").node();
  M.left = Math.ceil(d3.max(data.airlines, (al) => textWidth(probe0, al.name))) + 14;
  const right = Math.ceil(textWidth(probe0, "00.0%")) + 10;
  x.domain([-avg, lim]).range([M.left, w - right]);
  y.domain(rows.map((d) => d.al.code)).range([M.top, h - M.bottom]);
  const x0 = x(0);

  const share = d3.scaleLinear().domain([0, avg + lim]).range(x.range());
  const ticks = d3.range(0, avg + lim + 1e-9, 0.1);
  const axisG = g.select(".x-axis").attr("transform", `translate(0,${h - M.bottom})`);
  axisG.transition().duration(ms)
    .call(d3.axisBottom(share).tickValues(ticks).tickFormat(d3.format(".0%")).tickSize(-(h - M.bottom - M.top + 6)).tickSizeOuter(0).tickPadding(5));
  axisG.selectAll(".tick line").attr("stroke-opacity", 0.6);
  axisG.select(".domain").attr("stroke", COLORS.ink);
  axisG.selectAll(".tick text").attr("visibility", (v) => (Math.abs(share(v) - share(avg)) > 36 * textScale() ? null : "hidden"));
  g.select(".y-line").attr("x1", M.left).attr("x2", M.left).attr("y1", M.top - 6).attr("y2", h - M.bottom);
  g.select(".mean-tick").attr("y", h - M.bottom + 5).attr("dy", "0.71em").text(FORMAT.pct(avg)).transition().duration(ms).attr("x", x0);
  g.select(".mid").attr("y1", M.top - 6).attr("y2", h - M.bottom).transition().duration(ms).attr("x1", x0).attr("x2", x0);
  const top = Math.round(11 * textScale());
  g.select(".mid-label").attr("y", top).text("all flights").transition().duration(ms).attr("x", x0);
  g.select(".side-l").attr("x", M.left).attr("y", top);
  g.select(".side-r").attr("x", w - right).attr("y", top);
  const half = textWidth(g.select(".mid-label").node(), "all flights") / 2;
  g.select(".side-l").attr("visibility", M.left + textWidth(g.select(".side-l").node(), "less inherited") + 6 > x0 - half ? "hidden" : null);
  g.select(".side-r").attr("visibility", w - right - textWidth(g.select(".side-r").node(), "more inherited") - 6 < x0 + half ? "hidden" : null);

  const picked = new Set(filters.airlines);
  const isSel = (d) => picked.has(d.al.i);
  const row = g.select(".rows").selectAll("g.row")
    .data(rows, (d) => d.al.code)
    .join((enter) => {
      const r = enter.append("g").attr("class", "row hit");
      r.append("rect").attr("class", "hitbox").attr("fill", "transparent");
      r.append("rect").attr("class", "selbox").attr("fill", "none").attr("stroke", COLORS.coral).attr("stroke-width", 2).attr("rx", 4);
      r.append("rect").attr("class", "bar").attr("x", x0).attr("width", 0);
      r.append("text").attr("class", "name label").attr("text-anchor", "end");
      r.append("text").attr("class", "val label-muted");
      return r;
    })
    .on("click", (e, d) => toggleAirline(d.al.i))
    .on("mousemove", (e, d) => showTip(e, d.none ? `<b>${d.al.name}</b><br>${d.v.n ? "No delayed flights" : "No flights"} in this selection` :
      `<b>${d.al.name}</b><br>Inherited: <b>${FORMAT.pct(d.share)}</b>, ${FORMAT.pp(d.diff)} vs all flights<br>` +
      (showCtx ? `With no filters: ${FORMAT.pp(ctxDiff(d))}<br>` : "") +
      `Delay minutes: ${FORMAT.minutes(d.v.dm)}<br>Late arrivals: ${FORMAT.int(d.v.lt)}`))
    .on("mouseleave", hideTip);

  row.transition().duration(ms).attr("transform", (d) => `translate(0,${y(d.al.code)})`);
  row.select(".hitbox").attr("x", 0).attr("width", w).attr("y", -y.step() * 0.14).attr("height", y.step());
  const grey = (d) => picked.size && !isSel(d);
  row.select(".selbox")
    .attr("x", 2)
    .attr("y", -y.step() * 0.12)
    .attr("width", w - 4)
    .attr("height", y.bandwidth() + y.step() * 0.24)
    .attr("visibility", (d) => (isSel(d) ? "visible" : "hidden"));
  row.select(".bar")
    .attr("y", 0)
    .attr("height", y.bandwidth())
    .attr("rx", 2)
    .attr("stroke", (d) => (!isSel(d) && (grey(d) || d.diff < 0) ? COLORS.outline : "none"))
    .attr("stroke-width", 0.8)
    .transition()
    .duration(ms)
    .attr("x", (d) => Math.min(x0, x(d.diff)))
    .attr("width", (d) => Math.abs(x(d.diff) - x0))
    .attr("fill", (d) => (isSel(d) ? COLORS.coral : grey(d) ? COLORS.neutral : d.diff >= 0 ? COLORS.teal : COLORS.slate))
    .attr("opacity", 1);
  row.select(".name")
    .attr("x", M.left - 8)
    .attr("y", y.bandwidth() / 2 + 4)
    .attr("font-weight", (d) => (isSel(d) ? 700 : 400))
    .style("fill", (d) => (d.none ? COLORS.muted : null))
    .text((d) => d.al.name);
  const val = row.select(".val").attr("y", y.bandwidth() / 2 + 4);
  const probe = val.node();
  rows.forEach((d) => {
    const end = x(d.diff);
    const long = d.none ? (d.v.n ? "no delays" : "no flights") : label(d);
    const short = d.none ? long : label(d, true);
    const lw = textWidth(probe, long), sw = textWidth(probe, short);
    d.lx = x0 + 4; d.la = "start"; d.lf = null; d.lt = long;
    if (d.none) return;
    if (d.diff >= 0) {
      if (end + 4 + lw <= w - 2) d.lx = end + 4;
      else if (end + 4 + sw <= w - 2) { d.lx = end + 4; d.lt = short; }
      else {
        d.lx = end - 4; d.la = "end"; d.lt = short;
        d.lf = isSel(d) || !grey(d) ? "#fff" : COLORS.ink;
      }
    } else if (end - 4 - lw >= M.left + 4) { d.lx = end - 4; d.la = "end"; }
    else if (end - 4 - sw >= M.left + 4) { d.lx = end - 4; d.la = "end"; d.lt = short; }
    else if (x0 + 4 + lw > w - 2) d.lt = short;
  });
  val.text((d) => d.lt).attr("text-anchor", (d) => d.la).style("fill", (d) => d.lf)
    .transition()
    .duration(ms)
    .attr("x", (d) => d.lx);

  srTable("airlines-table", `Inherited share of delay minutes by airline. All flights: ${FORMAT.pct(avg)}`, ["Airline", "Inherited share", "Versus all flights", "Delay minutes"],
    rows.map((d) => [d.al.name, d.none ? (d.v.n ? "no delays" : "no flights") : label(d), d.none ? "" : FORMAT.pp(d.diff), FORMAT.int(Math.round(d.v.dm))]));
  const best = d3.least(solid, (d) => d.share);
  const worst = d3.greatest(solid, (d) => d.share);
  const skipped = solid.length > 1 && drawn.some((d) => d.thin && (d.share > worst.share || d.share < best.share));
  d3.select("#air-sub").html(solid.length > 1
    ? `<b>${worst.al.name}</b> inherits the most (${FORMAT.pct0(worst.share)}) and <b>${best.al.name}</b> the least (${FORMAT.pct0(best.share)}).` +
      (skipped ? ` Airlines with under ${MIN_LATE_FOR_SHARE} late flights aren't counted.` : "")
    : drawn.length ? `Too few late flights here to say which airline inherits the most.` : "No delayed flights in this selection.");
}
