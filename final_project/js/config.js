export const FILES = {
  cube: "data/cube.csv",
  hours: "data/hours.csv",
  lookups: "data/lookups.json",
  airport: (code) => `data/by_airport/${code}.json`,
  hour: (h) => `data/by_hour/${String(h).padStart(2, "0")}.csv`,
  usAtlas: "https://cdn.jsdelivr.net/npm/us-atlas@3.0.1/states-10m.json",
};

// slate = a flight's own delay, teal = inherited, coral = selected (checked in analysis/72_palette_check.py)
export const COLORS = {
  ink: "#1f2a33",
  muted: "#5c6873",
  faint: "#9aa3ab",
  rule: "#d9dcd8",
  band: "#f3f4f2",
  land: "#eceae4",
  border: "#ffffff",
  slate: "#8893a0",
  slateEdge: "#7d8894",
  outline: "#7d8894",
  context: "#ffffff",
  neutral: "#d3d8dd",
  teal: "#004a55",
  coral: "#bb4120",
};

// shade for "% inherited": light slate to dark teal, interpolated in Lab
export const INHERIT_RAMP = d3.scaleSequential(d3.interpolateLab("#dfe3e8", COLORS.teal)).domain([0.15, 0.6]).clamp(true);

export const TRANSITION_MS = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 300;
export const MIN_LATE_FOR_SHARE = 200;
export const MIN_LATE_HOUR = 300;

// rough +-95% range of an inherited share, in points, by late flights behind it (analysis/73_share_noise.py, larger of airport and airline x airport)
const NOISE_PTS = [[300, 8], [500, 7], [1000, 5], [2000, 4], [5000, 3], [20000, 2]];
export const noisePts = (lt) => (NOISE_PTS.find(([n]) => lt < n) || [0, null])[1];
export const shareWithNoise = (share, lt) => {
  const pts = noisePts(lt);
  return `${d3.format(".1%")(share)} (${pts ? `±${pts} pts` : "within 1 pt"})`;
};

export const FORMAT = {
  int: d3.format(","),
  pct: d3.format(".1%"),
  pct0: d3.format(".0%"),
  pp: (v) => (v >= 0 ? "+" : "-") + d3.format(".1f")(Math.abs(v) * 100) + " pts",
  minutes: (v) => (v >= 1e6 ? d3.format(".1f")(v / 1e6) + "M" : v >= 1e3 ? d3.format(".0f")(v / 1e3) + "K" : d3.format(",")(Math.round(v))),
  day: d3.utcFormat("%b %-d, %Y"),
  short: d3.utcFormat("%b %-d"),
};
