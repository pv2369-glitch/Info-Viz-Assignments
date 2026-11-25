import { COLORS, FORMAT, GROUND_BIN, LOW_HEIGHT_BINS, HEIGHT_SPLIT_LABEL, MIN_KNOWN_DAMAGE } from "../config.js";
import { getSelection, filterSet } from "../state.js";
import { createRowChart, attachHover, rowAt } from "./rowChart.js";

let chart;

export function heightLabel(label) {
  if (label === GROUND_BIN) return "Ground";
  return `${label.replace("-", "–")} ft`;
}

function selectFromBrush(event) {
  if (!event.sourceEvent) return;
  const keepUnknown = getSelection("height").includes(chart.unknownCode) ? [chart.unknownCode] : [];
  if (event.selection) {
    const [top, bottom] = event.selection;
    const inside = chart.y.domain().filter((code) => {
      const centre = chart.y(code) + chart.y.bandwidth() / 2;
      return centre >= top && centre <= bottom;
    });
    filterSet("height", [...inside, ...keepUnknown]);
  } else {
    const code = rowAt(chart, d3.pointer(event.sourceEvent, chart.svg.node())[1]);
    const known = getSelection("height").filter((c) => c !== chart.unknownCode);
    const next = known.length === 1 && known[0] === code ? [] : [code];
    filterSet("height", [...next, ...keepUnknown]);
  }
}

export function initHeight(selector, lookups, strikes) {
  chart = createRowChart({
    selector,
    strikes,
    dimension: "height",
    field: "h",
    labels: lookups.height,
    unknown: lookups.unknown,
    damageLevels: lookups.damage,
    rateGroup: "envelope",
    fit: true,
    upward: true,
    formatLabel: heightLabel,
    unknownName: "Height not recorded",
    unknownButton: "#height-unknown",
  });

  const { left, right, top, bottom } = chart.plot;
  chart.brush = d3.brushY()
    .extent([[left, top], [right, bottom]])
    .on("end", selectFromBrush);
  chart.brushLayer = chart.svg.append("g").call(chart.brush);
  chart.brushLayer.select(".selection")
    .attr("fill", COLORS.accent)
    .attr("fill-opacity", 0.08)
    .attr("stroke", COLORS.accent);
  attachHover(chart, chart.brushLayer);
  drawSplit(lookups);
}

// dashed line at 500 ft for the annotation
function drawSplit(lookups) {
  const { y } = chart;
  const lowCodes = LOW_HEIGHT_BINS.map((label) => lookups.height.indexOf(label));
  const splitY = d3.min(lowCodes, (code) => y(code)) - (y.step() - y.bandwidth()) / 2;
  chart.svg.insert("line", "g")
    .attr("x1", chart.plot.left - 4)
    .attr("x2", chart.plot.right)
    .attr("y1", splitY)
    .attr("y2", splitY)
    .attr("stroke", COLORS.ink)
    .attr("stroke-width", 1.5)
    .attr("stroke-dasharray", "5 3")
    .attr("pointer-events", "none");
}

function splitNote(t) {
  if (t.low.known < MIN_KNOWN_DAMAGE || t.high.known < MIN_KNOWN_DAMAGE) {
    return `Too few strikes with recorded height and damage to compare above and below ${HEIGHT_SPLIT_LABEL}`;
  }
  const high = t.high.damaging / t.high.known;
  const low = t.low.damaging / t.low.known;
  const numbers = `Above ${HEIGHT_SPLIT_LABEL}: ${FORMAT.pct(high)} damaging vs ${FORMAT.pct(low)} at or below`;
  if (high > low) return `${numbers} (${d3.format(".1f")(high / low)}× as likely)`;
  return `${numbers} (not higher in this selection)`;
}

export function renderHeightNote(t) {
  const note = d3.select("#height-note");
  note.selectAll("*").remove();
  note.text("");
  note.append("span").attr("class", "annotation-mark");
  note.append("span").text(splitNote(t));
}

export function updateHeight() {
  const { y } = chart;
  const known = getSelection("height").filter((c) => c !== chart.unknownCode);
  const extent = known.length ? [y(d3.max(known)), y(d3.min(known)) + y.bandwidth()] : null;
  chart.brushLayer.call(chart.brush.move, extent);
}
