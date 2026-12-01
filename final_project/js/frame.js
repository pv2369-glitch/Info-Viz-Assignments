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
    svg.attr("width", w).attr("height", h);
    onResize(size);
  };
  new ResizeObserver(() => {
    clearTimeout(timer);
    if (!size.w) measure();
    else timer = setTimeout(measure, 60);
  }).observe(el);
  return { svg, size };
}
