import { COLORS, FORMAT, TRANSITION_MS, MIN_RATE_KNOWN } from "../config.js";
import { groupCounts, getSelection, filterSet, isFilteredExcept } from "../state.js";
import { showTooltip, hideTooltip, damageLine } from "../tooltip.js";
import { barFill } from "../key.js";

const MARGIN = { top: 18, right: 40, bottom: 22, left: 112 };
const GAP = 26;
const N_WIDTH = 50;
const STEP = 26;
const COUNT_SHARE = 0.45;
const RATE_STEP = 0.1;
const DOT_RADIUS = 4.5;
const charts = [];

export function rowAt(chart, py) {
  const { y } = chart;
  const i = Math.floor((py - y.range()[0]) / y.step());
  return y.domain()[Math.max(0, Math.min(y.domain().length - 1, i))];
}

// % damaging only counts strikes where damage was recorded, hidden if too few
function rateOf(counts) {
  return counts.known >= MIN_RATE_KNOWN ? counts.damaging / counts.known : null;
}

function rateText(counts) {
  if (counts.known === 0) return "no damage recorded";
  if (counts.known < MIN_RATE_KNOWN) return "too few to rate";
  return FORMAT.pct(counts.damaging / counts.known);
}

function severityLine(chart, counts) {
  const parts = chart.damageLevels
    .map((level, i) => ({ level, n: counts.byDamage[i] }))
    .filter(({ level, n }) => level.damaging && n > 0)
    .map(({ level, n }) => `${level.label} ${FORMAT.count(n)}`);
  return parts.length ? parts.join(" · ") : "No damaging strikes";
}

function sharesOf(chart) {
  const total = d3.sum(chart.knownCodes, (code) => chart.current[code].strikes);
  return chart.labels.map((label, code) => (total > 0 ? chart.current[code].strikes / total : 0));
}

function tooltipHtml(chart, code) {
  const counts = chart.current[code];
  const filtered = isFilteredExcept(chart.dimension);
  return [
    `<strong>${chart.formatLabel(chart.labels[code])}</strong>`,
    `${FORMAT.count(counts.strikes)} strikes${filtered ? " matching the other filters" : ""}`,
    ...(filtered ? [] : [`${FORMAT.pct(chart.allShares[code])} of all strikes`]),
    counts.known > 0 && counts.known < MIN_RATE_KNOWN ? `Fewer than ${MIN_RATE_KNOWN} strikes with recorded damage: too few to rate` : damageLine(counts),
    severityLine(chart, counts),
    `Damage not recorded: ${FORMAT.count(counts.byDamage[chart.unknownDamage])}`,
  ].join("<br>");
}

export function attachHover(chart, target) {
  target
    .on("mousemove.tip", (event) => {
      const code = rowAt(chart, d3.pointer(event, chart.svg.node())[1]);
      chart.highlight.attr("y", chart.y(code)).attr("visibility", "visible");
      showTooltip(tooltipHtml(chart, code), event);
    })
    .on("mouseleave.tip", () => {
      chart.highlight.attr("visibility", "hidden");
      hideTooltip();
    });
}

export function toggleCode(chart, code) {
  const selected = new Set(getSelection(chart.dimension));
  if (selected.has(code)) {
    selected.delete(code);
  } else {
    selected.add(code);
  }
  filterSet(chart.dimension, [...selected]);
}

// shared by species, height and phase: share bar + % damaging bar/dot + n
export function createRowChart(spec) {
  const container = document.querySelector(spec.selector);
  const { width, height } = container.getBoundingClientRect();
  const left = spec.labelWidth ?? MARGIN.left;
  const unknownCode = spec.unknown === undefined ? -1 : spec.labels.indexOf(spec.unknown);
  const knownCodes = spec.labels.map((label, code) => code).filter((code) => code !== unknownCode);
  const available = (height - MARGIN.top - MARGIN.bottom) / knownCodes.length;
  const step = spec.fit ? Math.min(STEP, available) : STEP;
  const plotBottom = MARGIN.top + knownCodes.length * step;

  const allTotals = new Array(spec.labels.length).fill(0);
  spec.strikes.forEach((d) => {
    allTotals[d[spec.field]] += d.n;
  });
  const allKnown = d3.sum(knownCodes, (code) => allTotals[code]);
  const allShares = allTotals.map((n) => n / allKnown);

  const countWidth = (width - left - MARGIN.right - N_WIDTH - GAP) * COUNT_SHARE;
  const y = d3.scaleBand()
    .domain(spec.upward ? [...knownCodes].reverse() : knownCodes)
    .range([MARGIN.top, plotBottom])
    .padding(0.25);
  const x = d3.scaleLinear()
    .domain([0, d3.max(knownCodes, (code) => allShares[code])])
    .nice()
    .range([left, left + countWidth]);
  const r = d3.scaleLinear()
    .range([left + countWidth + GAP, width - MARGIN.right - N_WIDTH]);

  const svgHeight = plotBottom + MARGIN.bottom;
  if (!spec.fit) container.style.flex = "0 0 auto";
  const svg = d3.select(container)
    .append("svg")
    .attr("viewBox", [0, 0, width, svgHeight])
    .attr("preserveAspectRatio", "xMinYMin meet")
    .style("height", spec.fit ? null : `${svgHeight}px`);

  const header = (xPos, text) => svg.append("text")
    .attr("x", xPos)
    .attr("y", MARGIN.top - 6)
    .attr("font-size", 13)
    .attr("fill", COLORS.ink)
    .text(text);
  header(x.range()[0], spec.unknown === undefined ? "% of strikes" : "% of strikes recorded");
  header(r.range()[0], "% damaging");
  header(width - 2, "n").attr("text-anchor", "end");

  const countAxis = svg.append("g")
    .attr("transform", `translate(0,${plotBottom})`)
    .call(countAxisOf(x));
  const rateAxis = svg.append("g").attr("transform", `translate(0,${plotBottom})`);
  svg.append("g")
    .attr("transform", `translate(${left},0)`)
    .call(d3.axisLeft(y).tickSize(0).tickPadding(6).tickFormat((code) => spec.formatLabel(spec.labels[code])));
  svg.append("line")
    .attr("x1", r.range()[0])
    .attr("x2", r.range()[0])
    .attr("y1", MARGIN.top)
    .attr("y2", plotBottom)
    .attr("stroke", COLORS.ink);

  const rows = svg.append("g")
    .selectAll("g")
    .data(knownCodes)
    .join("g")
    .attr("transform", (code) => `translate(0,${y(code)})`);

  const fullBar = (selection, cls) => selection.append("rect")
    .attr("class", cls)
    .attr("x", x(0))
    .attr("width", (code) => x(allShares[code]) - x(0))
    .attr("height", y.bandwidth());
  fullBar(rows, "context").attr("fill", COLORS.context).attr("stroke", COLORS.outline);
  fullBar(rows, "bar").attr("fill", COLORS.neutral);
  fullBar(rows, "selected-outline")
    .attr("fill", "none")
    .attr("stroke", COLORS.ink)
    .attr("stroke-width", 1.5)
    .attr("visibility", "hidden");
  rows.append("rect")
    .attr("class", "marker")
    .attr("x", 2)
    .attr("width", 5)
    .attr("height", y.bandwidth())
    .attr("fill", COLORS.accent)
    .attr("visibility", "hidden");
  if (spec.rateMark === "dot") {
    rows.append("line")
      .attr("x1", r.range()[0])
      .attr("x2", r.range()[1])
      .attr("y1", y.bandwidth() / 2)
      .attr("y2", y.bandwidth() / 2)
      .attr("stroke", COLORS.line);
    rows.append("circle")
      .attr("class", "rate-dot")
      .attr("cx", r.range()[0])
      .attr("cy", y.bandwidth() / 2)
      .attr("r", DOT_RADIUS)
      .attr("fill", COLORS.damage)
      .attr("stroke", COLORS.ink)
      .attr("stroke-width", 0.75);
  } else {
    rows.append("rect")
      .attr("class", "rate-bar")
      .attr("x", r.range()[0])
      .attr("width", 0)
      .attr("height", y.bandwidth())
      .attr("fill", COLORS.damage);
  }
  rows.append("text")
    .attr("class", "rate")
    .attr("x", r.range()[0] + 4)
    .attr("y", y.bandwidth() / 2)
    .attr("dy", "0.35em")
    .attr("font-size", 13)
    .attr("fill", COLORS.ink)
    .attr("stroke", "#ffffff")
    .attr("stroke-width", 4)
    .attr("paint-order", "stroke");

  rows.append("text")
    .attr("class", "n")
    .attr("x", width - 2)
    .attr("y", y.bandwidth() / 2)
    .attr("dy", "0.35em")
    .attr("text-anchor", "end")
    .attr("font-size", 13)
    .attr("fill", COLORS.ink);

  if (spec.dividerBefore !== undefined) {
    const dividerY = y(spec.labels.indexOf(spec.dividerBefore)) - (y.step() - y.bandwidth()) / 2;
    svg.append("line")
      .attr("x1", 2)
      .attr("x2", width - 2)
      .attr("y1", dividerY)
      .attr("y2", dividerY)
      .attr("stroke", COLORS.outline)
      .attr("stroke-dasharray", "4 3");
  }

  const highlight = svg.append("rect")
    .attr("x", x(0))
    .attr("width", width - MARGIN.right - x(0))
    .attr("height", y.bandwidth())
    .attr("fill", "none")
    .attr("stroke", COLORS.ink)
    .attr("stroke-dasharray", "4 3")
    .attr("pointer-events", "none")
    .attr("visibility", "hidden");

  const chart = {
    svg, x, y, r, rows, rateAxis, countAxis, highlight, unknownCode, knownCodes, allShares,
    plot: { left: x(0), right: width - MARGIN.right, top: MARGIN.top, bottom: plotBottom },
    dimension: spec.dimension,
    rateGroup: spec.rateGroup,
    fixedRateMax: spec.rateMax,
    labelGap: spec.rateMark === "dot" ? DOT_RADIUS + 5 : 4,
    labels: spec.labels,
    formatLabel: spec.formatLabel,
    unknownName: spec.unknownName,
    damageLevels: spec.damageLevels,
    unknownDamage: spec.damageLevels.findIndex((level) => level.damaging === null),
    current: groupCounts(spec.dimension, spec.labels.length),
  };

  if (spec.unknownButton === undefined) {
    charts.push(chart);
    return chart;
  }

  chart.unknownButton = d3.select(spec.unknownButton)
    .on("click", () => toggleCode(chart, unknownCode))
    .on("mouseenter", (event) => {
      const counts = chart.current[unknownCode];
      showTooltip(`<strong>${spec.unknownName}</strong><br>${FORMAT.count(counts.strikes)} strikes<br>${damageLine(counts)}`, event);
    })
    .on("mouseleave", hideTooltip);

  charts.push(chart);
  return chart;
}

function countAxisOf(x) {
  return d3.axisBottom(x).ticks(3).tickFormat(d3.format(".0%")).tickSizeOuter(0);
}

function fitShares(chart, shares) {
  const max = d3.max(chart.knownCodes, (code) => Math.max(shares[code], chart.allShares[code]));
  chart.x.domain([0, max || 1]).nice();
  chart.countAxis.transition().duration(TRANSITION_MS).call(countAxisOf(chart.x));
  chart.rows.select(".context")
    .transition()
    .duration(TRANSITION_MS)
    .attr("width", (code) => chart.x(chart.allShares[code]) - chart.x(0));
}

function renderChart(chart, rateMax) {
  const { x, r, rows } = chart;
  const selected = getSelection(chart.dimension);
  r.domain([0, rateMax]);
  const shares = sharesOf(chart);
  fitShares(chart, shares);

  chart.rateAxis.transition()
    .duration(TRANSITION_MS)
    .call(d3.axisBottom(r).tickValues(d3.range(0, rateMax + 1e-9, rateMax > 0.6 ? 0.25 : rateMax > 0.3 ? 0.2 : RATE_STEP)).tickFormat(d3.format(".0%")).tickSizeOuter(0));

  rows.select(".bar")
    .transition()
    .duration(TRANSITION_MS)
    .attr("width", (code) => x(shares[code]) - x(0))
    .attr("fill", (code) => barFill(selected, code));
  rows.select(".rate-bar")
    .transition()
    .duration(TRANSITION_MS)
    .attr("width", (code) => r(rateOf(chart.current[code]) ?? 0) - r(0));
  rows.select(".rate-dot")
    .attr("visibility", (code) => (rateOf(chart.current[code]) === null ? "hidden" : "visible"))
    .transition()
    .duration(TRANSITION_MS)
    .attr("cx", (code) => r(rateOf(chart.current[code]) ?? 0));
  rows.select(".n").text((code) => FORMAT.compact(chart.current[code].known));
  rows.select(".rate")
    .text((code) => rateText(chart.current[code]))
    .transition()
    .duration(TRANSITION_MS)
    .attr("x", (code) => r(rateOf(chart.current[code]) ?? 0) + chart.labelGap);
  rows.select(".selected-outline")
    .attr("visibility", (code) => (selected.includes(code) ? "visible" : "hidden"))
    .transition()
    .duration(TRANSITION_MS)
    .attr("width", (code) => x(shares[code]) - x(0));
  rows.select(".marker").attr("visibility", (code) => (selected.includes(code) ? "visible" : "hidden"));

  if (!chart.unknownButton) return;
  const unknown = chart.current[chart.unknownCode];
  const total = d3.sum(chart.current, (c) => c.strikes);
  const share = total > 0 ? unknown.strikes / total : 0;
  chart.unknownButton
    .text(`${chart.unknownName}: ${FORMAT.count(unknown.strikes)} (${FORMAT.share(share)})`)
    .attr("aria-pressed", selected.includes(chart.unknownCode));
}

// height and phase share one rate axis so they line up
export function updateRowCharts() {
  charts.forEach((chart) => {
    chart.current = groupCounts(chart.dimension, chart.labels.length);
  });
  d3.group(charts, (chart) => chart.rateGroup).forEach((group) => {
    const rates = group.flatMap((chart) => chart.y.domain().map((code) => rateOf(chart.current[code]) ?? 0));
    const fitted = Math.max(1, Math.ceil(d3.max(rates) / RATE_STEP)) / (1 / RATE_STEP);
    group.forEach((chart) => renderChart(chart, chart.fixedRateMax ?? fitted));
  });
}
