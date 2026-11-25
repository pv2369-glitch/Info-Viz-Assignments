import { FORMAT, GROUND_BIN, HEIGHT_SPLIT_LABEL, MIN_KNOWN_DAMAGE } from "./config.js";
import { getSelection } from "./state.js";

const monthRange = (labels) => (labels.length > 1 ? `${labels[0]}–${labels[labels.length - 1]}` : labels[0]);

const heightRange = (labels) => {
  const pretty = labels.map((label) => (label === GROUND_BIN ? "ground" : label.replace("-", "–")));
  if (labels.length === 1 && labels[0] === GROUND_BIN) return "on the ground";
  return pretty.length > 1 ? `${pretty[0]} to ${pretty[pretty.length - 1]} ft` : `${pretty[0]} ft`;
};

function describeAirports(codes, lookups) {
  const chosen = new Set(codes);
  const byState = d3.group(lookups.airportStates.map((state, i) => i), (i) => lookups.airportStates[i]);
  const states = [...byState]
    .filter(([code, ids]) => code in lookups.stateNames && ids.length > 1 && ids.every((i) => chosen.has(i)))
    .map(([code]) => code);
  const covered = new Set(states.flatMap((code) => byState.get(code)));
  const rest = codes.filter((i) => !covered.has(i)).map((i) => lookups.airportIds[i]);
  const parts = [];
  if (states.length) parts.push(`all airports in ${states.map((code) => lookups.stateNames[code]).join(", ")}`);
  if (rest.length) parts.push(rest.length > 3 ? `${rest.slice(0, 2).join(", ")} and ${rest.length - 2} more airports` : rest.join(", "));
  return parts.join(" + ");
}

const DESCRIBERS = {
  month: { labels: "monthLabels", format: monthRange },
  monthOfYear: { labels: "monthNames", format: (labels) => labels.join(", ") },
  height: { labels: "height", format: heightRange, missing: "height not recorded" },
  phase: { labels: "phase", format: (labels) => labels.join(" or "), missing: "phase not recorded" },
  species: { labels: "species", format: (labels) => labels.join(" or ") },
  airport: { describeCodes: describeAirports },
  time: { labels: "time", format: (labels) => labels.join(" or "), missing: "time not recorded" },
  size: { labels: "size", format: (labels) => `${labels.join(" or ")} animals`, missing: "animal size not recorded" },
};

function describe(spec, labels, unknown) {
  const known = labels.filter((label) => label !== unknown);
  const parts = [];
  if (known.length) parts.push(spec.format(known));
  if (known.length < labels.length) parts.push(spec.missing);
  return parts.join(" or ");
}

function describeSelection(lookups) {
  return Object.entries(DESCRIBERS)
    .map(([name, spec]) => {
      const codes = [...getSelection(name)].sort((a, b) => a - b);
      if (!codes.length) return null;
      if (spec.describeCodes) return spec.describeCodes(codes, lookups);
      return describe(spec, codes.map((c) => lookups[spec.labels][c]), lookups.unknown);
    })
    .filter(Boolean);
}

// re-check the title claim (above vs below 500 ft) for the current selection
function claimText(t) {
  if (t.low.known < MIN_KNOWN_DAMAGE || t.high.known < MIN_KNOWN_DAMAGE) {
    return "Small sample: too few strikes with known height and damage to compare low and high strikes.";
  }
  const high = t.high.damaging / t.high.known;
  const low = t.low.damaging / t.low.known;
  const numbers = `${FORMAT.pct(high)} of strikes above ${HEIGHT_SPLIT_LABEL} were damaging vs ${FORMAT.pct(low)} at or below`;
  if (high > low) return `Higher strikes do more damage: ${numbers}.`;
  return `In this selection, higher strikes are not more damaging: ${numbers}.`;
}

const capitalise = (text) => text.charAt(0).toUpperCase() + text.slice(1);

export function renderSubtitle(lookups, t, grand) {
  const parts = describeSelection(lookups);
  const firstYear = lookups.months[0].slice(0, 4);
  const lastYear = lookups.months[lookups.months.length - 1].slice(0, 4);
  const scope = parts.length
    ? `${capitalise(parts.join(" · "))}: ${FORMAT.count(t.strikes)} of ${FORMAT.count(grand.strikes)} strikes`
    : `All ${FORMAT.count(grand.strikes)} strikes at US airports, ${firstYear}–${lastYear}`;
  d3.select("#subtitle").text(`${scope}. ${claimText(t)}`);
}
