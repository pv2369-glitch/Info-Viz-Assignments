import { COLORS, FORMAT, TRANSITION_MS, MIN_LATE_FOR_SHARE, shareWithNoise, noisePts } from "../config.js";
import { filters, byAirline, toggleAirline } from "../state.js";
import { showTip, hideTip } from "../tooltip.js";
import { frame } from "../frame.js";
import { srTable } from "../srtable.js";

const M = { top: 22, right: 46, bottom: 6, left: 92 };
const NOISY = 2;
let data, f, g, ready = false;
let context = new Map();
const x = d3.scaleLinear();
const y = d3.scaleBand().paddingInner(0.28);

export function initAirlines(d) {
  data = d;
  f = frame("#airlines", () => {
    ready = true;
    updateAirlines(0);
  });
  g = f.svg.append("g");
  g.append("line").attr("class", "mid").attr("stroke", COLORS.ink);
  g.append("text").attr("class", "mid-label label-strong").attr("text-anchor", "middle");
  g.append("text").attr("class", "side-l label-muted").attr("text-anchor", "start").text("less inherited");
  g.append("text").attr("class", "side-r label-muted").attr("text-anchor", "end").text("more inherited");
  g.append("g").attr("class", "rows");

  // each airline vs the overall average with no filters, shown in the tooltip when a filter is on
  const sums = d3.rollup(data.cube, (v) => ({ im: d3.sum(v, (d) => d.im), dm: d3.sum(v, (d) => d.dm) }), (d) => d.a);
  const all = d3.sum(data.cube, (d) => d.im) / d3.sum(data.cube, (d) => d.dm);
  context = new Map([...sums].map(([a, s]) => [a, (s.dm ? s.im / s.dm : 0) - all]));
}

export function updateAirlines(ms = TRANSITION_MS) {
  if (!ready) return;
  const { w, h } = f.size;
  // every airline keeps a row, so rows don't jump around when one airport has only a few carriers
  const got = new Map(byAirline().map((d) => [d.key, d.value]));
  const rows = data.airlines.map((al) => ({ al, v: got.get(al.i) || { n: 0, dm: 0, im: 0, lt: 0 } }));
  const tot = rows.reduce((s, d) => ({ im: s.im + d.v.im, dm: s.dm + d.v.dm }), { im: 0, dm: 0 });
  const avg = tot.dm ? tot.im / tot.dm : 0;
  rows.forEach((d) => {
    d.none = d.v.dm <= 0;
    d.share = d.none ? 0 : d.v.im / d.v.dm;
    d.diff = d.none ? 0 : d.share - avg;
    d.thin = !d.none && d.v.lt < MIN_LATE_FOR_SHARE;
  });
  // fixed order (unfiltered ranking) so a filter changes bar lengths, never row positions
  rows.sort((a, b) => context.get(b.al.i) - context.get(a.al.i));

  const solid = rows.filter((d) => !d.thin && !d.none);
  // the all-flights number stays in the tooltip; a second bar per row read as noise
  const showCtx = filters.airport !== null || !!filters.weeks || !!filters.hours;
  const ctxDiff = (d) => context.get(d.al.i);
  const lim = Math.max(0.05, d3.max(solid, (d) => Math.abs(d.diff)) || 0);
  // the label carries its +- range once that's big enough to change how two airlines compare
  const noise = (d) => noisePts(d.v.lt) || 0;
  const label = (d) => FORMAT.pct(d.share) + (noise(d) >= NOISY ? ` ±${noise(d)}` : "");
  const right = M.right + (solid.some((d) => noise(d) >= NOISY) ? 18 : 0);
  x.domain([-lim, lim]).range([M.left, w - right]);
  y.domain(rows.map((d) => d.al.code)).range([M.top, h - M.bottom]);
  const x0 = x(0);

  g.select(".mid").attr("x1", x0).attr("x2", x0).attr("y1", M.top - 6).attr("y2", h - M.bottom);
  g.select(".mid-label").attr("x", x0).attr("y", 11).text(`average ${FORMAT.pct(avg)}`);
  g.select(".side-l").attr("x", M.left).attr("y", 11);
  g.select(".side-r").attr("x", w - right).attr("y", 11);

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
      d.thin ? `<b>${d.al.name}</b><br>Only ${FORMAT.int(d.v.lt)} late flights here, too few for a reliable share (${FORMAT.pct(d.share)})` : `<b>${d.al.name}</b><br>Inherited: <b>${shareWithNoise(d.share, d.v.lt)}</b>, ${FORMAT.pp(d.diff)} vs average<br>` +
      (showCtx ? `With no filters: ${FORMAT.pp(ctxDiff(d))} vs average<br>` : "") +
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
    .attr("x", (d) => (d.thin ? x0 : Math.min(x0, x(d.diff))))
    .attr("width", (d) => (d.thin ? 0 : Math.abs(x(d.diff) - x0)))
    .attr("fill", (d) => (isSel(d) ? COLORS.coral : grey(d) ? COLORS.neutral : d.diff >= 0 ? COLORS.teal : COLORS.slate))
    .attr("opacity", 1);
  row.select(".name")
    .attr("x", M.left - 8)
    .attr("y", y.bandwidth() / 2 + 4)
    .attr("font-weight", (d) => (isSel(d) ? 700 : 400))
    .style("fill", (d) => (d.none || d.thin ? COLORS.muted : null))
    .text((d) => d.al.name);
  row.select(".val")
    .attr("y", y.bandwidth() / 2 + 4)
    .attr("text-anchor", (d) => (d.none || d.thin || d.diff >= 0 ? "start" : "end"))
    // under 200 late flights a share is mostly noise, so say how many there were instead of drawing a bar
    .text((d) => (d.none ? (d.v.n ? "no delays" : "no flights") : d.thin ? `only ${FORMAT.int(d.v.lt)} late flights` : label(d)))
    .transition()
    .duration(ms)
    .attr("x", (d) => {
      if (d.none || d.thin) return x0 + 4;
      return d.diff >= 0 ? x(d.diff) + 4 : x(d.diff) - 4;
    });

  // name labels sit left of the axis; keep negative values clear of them
  row.select(".val").filter((d) => d.diff < 0 && x(d.diff) - (noise(d) >= NOISY ? 58 : 40) < M.left).attr("text-anchor", "start")
    .transition().duration(ms).attr("x", x0 + 4);

  srTable("airlines-table", `Inherited share of delay minutes by airline; average ${FORMAT.pct(avg)}`, ["Airline", "Inherited share", "Versus average", "Delay minutes"],
    rows.map((d) => [d.al.name, d.none ? (d.v.n ? "no delays" : "no flights") : d.thin ? `only ${d.v.lt} late flights` : shareWithNoise(d.share, d.v.lt), d.none ? "" : FORMAT.pp(d.diff), FORMAT.int(Math.round(d.v.dm))]));
  const best = solid[solid.length - 1];
  const worst = solid[0];
  d3.select("#air-sub").html(solid.length > 1
    ? `<b>${worst.al.name}</b> inherits the most (${FORMAT.pct0(worst.share)}), <b>${best.al.name}</b> the least (${FORMAT.pct0(best.share)}).`
    : solid.length ? "" : `Too few late flights in this selection to compare airlines (each has under ${MIN_LATE_FOR_SHARE}).`);
}
