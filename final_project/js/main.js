import { loadAll } from "./data.js";
import { initState, onChange, isBusy } from "./state.js";
import { initHeader, updateHeader } from "./header.js";
import { initMap, updateMap } from "./views/map.js";
import { initAirlines, updateAirlines } from "./views/airlines.js";
import { initHours, updateHours } from "./views/hours.js";
import { initPlane, updatePlane } from "./views/plane.js";
import { initWeeks, updateWeeks } from "./views/weeks.js";

function showLoadError(err) {
  console.error(err);
  document.querySelector(".load-error").classList.add("show");
  d3.select("#load-error-detail").text(err && err.message ? `(${err.message})` : "");
}

async function start() {
  if (typeof d3 === "undefined" || typeof crossfilter === "undefined") throw new Error("D3 or crossfilter did not load");
  const data = await loadAll();
  initState(data);
  initHeader(data);
  initMap(data);
  initAirlines(data);
  initHours(data);
  initPlane(data);
  initWeeks(data);

  const update = () => {
    updateHeader();
    if (isBusy()) return;
    updateMap();
    updateAirlines();
    updateHours();
    updatePlane();
    updateWeeks();
  };
  onChange(update);
  update();
  const page = document.querySelector(".page");
  page.classList.remove("is-loading");
  page.removeAttribute("aria-busy");
}

start().catch(showLoadError);
