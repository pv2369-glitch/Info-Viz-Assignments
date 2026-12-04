// draws charts at the panel's real pixel size so text stays the same size on any screen
export function frame(selector, onResize) {
  const el = document.querySelector(selector);
  const svg = d3.select(el).append("svg");
  const size = { w: 0, h: 0 };
  let timer;
  const measure = () => {
    const w = Math.floor(el.clientWidth);
    const h = Math.floor(el.clientHeight);
    if (w === size.w && h === size.h) return;
    size.w = w;
    size.h = h;
    // the viewBox lets the print CSS shrink a chart into its panel if it was ever drawn at the wrong size
    svg.attr("width", w).attr("height", h).attr("viewBox", `0 0 ${w} ${h}`);
    onResize(size);
  };
  // while printing, charts only redraw when the page is laid out for paper (header.js), and do it at once;
  // any other print-time resize is ignored so the printout never catches a chart half-redrawn
  let printing = false;
  document.addEventListener("printlayout", measure);
  addEventListener("beforeprint", () => { printing = true; });
  // Chrome and Edge fire afterprint while the print dialog is still open and may redraw the preview later,
  // so the charts stay at paper size until the person is back on the page
  const back = () => {
    if (!printing) return;
    printing = false;
    measure();
  };
  addEventListener("afterprint", () => {
    for (const type of ["pointermove", "pointerdown", "keydown", "wheel", "resize"]) addEventListener(type, back, { once: true });
  });
  new ResizeObserver(() => {
    if (printing) return;
    clearTimeout(timer);
    if (!size.w) measure();
    else timer = setTimeout(measure, 60);
  }).observe(el);
  return { svg, size };
}
