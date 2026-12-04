import { COLORS, FORMAT, TRANSITION_MS, MIN_LATE_FOR_SHARE } from "../config.js";
import { filters, byAirline, toggleAirline } from "../state.js";
import { showTip, hideTip } from "../tooltip.js";
import { frame } from "../frame.js";
import { srTable } from "../srtable.js";

const M = { top: 22, right: 46, bottom: 20, left: 92 };
let data, f, g, ready = false;
let context = new Map();
let allAvg = 0;
// text is measured on an off-screen canvas: asking the SVG would force a page layout mid-animation for every label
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
    ready = true;
    updateAirlines(0);
  });
  g = f.svg.append("g");
  g.append("g").attr("class", "axis x-axis");
  g.append("line").attr("class", "y-line").attr("stroke", COLORS.ink);
  g.append("text").attr("class", "mean-tick label-strong").attr("text-anchor", "middle");
  g.append("line").attr("class", "mid").attr("stroke", COLORS.ink);
  g.append("text").attr("class", "mid-label label-strong").attr("text-anchor", "middle");
  g.append("text").attr("class", "side-l label-muted").attr("text-anchor", "start").text("less inherited");
  g.append("text").attr("class", "side-r label-muted").attr("text-anchor", "end").text("more inherited");
  g.append("g").attr("class", "rows");

  // each airline vs the overall average with no filters, shown in the tooltip when a filter is on
  const sums = d3.rollup(data.cube, (v) => ({ im: d3.sum(v, (d) => d.im), dm: d3.sum(v, (d) => d.dm) }), (d) => d.a);
  allAvg = d3.sum(data.cube, (d) => d.im) / d3.sum(data.cube, (d) => d.dm);
  context = new Map([...sums].map(([a, s]) => [a, (s.dm ? s.im / s.dm : 0) - allAvg]));
}

export function updateAirlines(ms = TRANSITION_MS) {
  if (!ready) return;
  const { w, h } = f.size;
  // every airline keeps a row, so rows don't jump around when one airport has only a few carriers
  const got = new Map(byAirline().map((d) => [d.key, d.value]));
  const rows = data.airlines.map((al) => ({ al, v: got.get(al.i) || { n: 0, dm: 0, im: 0, lt: 0 } }));
  // the centre is always the all-flights average, so a filter moves the bars, never the line they're measured from
  const avg = allAvg;
  rows.forEach((d) => {
    d.none = d.v.dm <= 0;
    d.share = d.none ? 0 : d.v.im / d.v.dm;
    d.diff = d.none ? 0 : d.share - avg;
    d.thin = !d.none && d.v.lt < MIN_LATE_FOR_SHARE;
  });
  // fixed order (unfiltered ranking) so a filter changes bar lengths, never row positions
  rows.sort((a, b) => context.get(b.al.i) - context.get(a.al.i));

  // every share is drawn (the data is every flight, not a sample); small groups carry their count in the label
  // and are never named in the subtitle, so a few late flights can't make an airline "the most"
  const drawn = rows.filter((d) => !d.none);
  const solid = drawn.filter((d) => !d.thin);
  // the all-flights number stays in the tooltip; a second bar per row read as noise
  const showCtx = filters.airport !== null || !!filters.weeks || !!filters.hours;
  const ctxDiff = (d) => context.get(d.al.i);
  // the axis starts at 0% like any chart; its right end holds +25 pts over the average for every airline overall and
  // over any dates, and only widens, in 5-pt steps, when a selection has an airline further out
  const lim = Math.max(0.25, Math.ceil((d3.max(drawn, (d) => d.diff) || 0) * 20) / 20);
  // small groups say how many late flights the share comes from; the short form is for tight spots
  const label = (d, short) => FORMAT.pct(d.share) + (d.thin ? (short ? ` (${FORMAT.int(d.v.lt)} late)` : ` (${FORMAT.int(d.v.lt)} late flights)`) : "");
  const right = M.right + 18;
  x.domain([-avg, lim]).range([M.left, w - right]);
  y.domain(rows.map((d) => d.al.code)).range([M.top, h - M.bottom]);
  const x0 = x(0);

  // the axis reads in shares, not points from the average, so a bar's end gives the airline's own number
  const share = d3.scaleLinear().domain([0, avg + lim]).range(x.range());
  // round ticks every 10%; any label that would crowd the average's own label is hidden, its gridline kept
  const ticks = d3.range(0, avg + lim + 1e-9, 0.1);
  // the axis moves with the bars (same duration) so nothing jumps while they glide
  const axisG = g.select(".x-axis").attr("transform", `translate(0,${h - M.bottom})`);
  axisG.transition().duration(ms)
    .call(d3.axisBottom(share).tickValues(ticks).tickFormat(d3.format(".0%")).tickSize(-(h - M.bottom - M.top + 6)).tickSizeOuter(0).tickPadding(5));
  axisG.selectAll(".tick line").attr("stroke-opacity", 0.6);
  axisG.select(".domain").attr("stroke", COLORS.ink);
  axisG.selectAll(".tick text").attr("visibility", (v) => (Math.abs(share(v) - share(avg)) > 36 ? null : "hidden"));
  g.select(".y-line").attr("x1", M.left).attr("x2", M.left).attr("y1", M.top - 6).attr("y2", h - M.bottom);
  g.select(".mean-tick").attr("y", h - M.bottom + 14).text(FORMAT.pct(avg)).transition().duration(ms).attr("x", x0);
  g.select(".mid").attr("y1", M.top - 6).attr("y2", h - M.bottom).transition().duration(ms).attr("x1", x0).attr("x2", x0);
  g.select(".mid-label").attr("y", 11).text("all flights").transition().duration(ms).attr("x", x0);
  g.select(".side-l").attr("x", M.left).attr("y", 11);
  g.select(".side-r").attr("x", w - right).attr("y", 11);
  // the side words drop out when a narrow panel has no room for them beside the centre label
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
  // labels sit past the bar end. One that would run off the right tries its short form, then goes inside the bar;
  // a negative one that would run into the airline names goes just right of the centre line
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

  srTable("airlines-table", `Inherited share of delay minutes by airline; all flights ${FORMAT.pct(avg)}`, ["Airline", "Inherited share", "Versus all flights", "Delay minutes"],
    rows.map((d) => [d.al.name, d.none ? (d.v.n ? "no delays" : "no flights") : label(d), d.none ? "" : FORMAT.pp(d.diff), FORMAT.int(Math.round(d.v.dm))]));
  // rows keep the no-filter order, so the highest and lowest are looked up, not taken from the ends
  const best = d3.least(solid, (d) => d.share);
  const worst = d3.greatest(solid, (d) => d.share);
  // say so only when a small airline would otherwise have topped or bottomed the list
  const skipped = solid.length > 1 && drawn.some((d) => d.thin && (d.share > worst.share || d.share < best.share));
  d3.select("#air-sub").html(solid.length > 1
    ? `<b>${worst.al.name}</b> inherits the most (${FORMAT.pct0(worst.share)}) and <b>${best.al.name}</b> the least (${FORMAT.pct0(best.share)}).` +
      (skipped ? ` Airlines with under ${MIN_LATE_FOR_SHARE} late flights aren't counted.` : "")
    : drawn.length ? `Too few late flights here to say which airline inherits the most.` : "No delayed flights in this selection.");
}
