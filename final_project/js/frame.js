const root = document.documentElement;
const setScale = () => root.style.setProperty("--k", Math.min(1.4, Math.max(1, innerWidth / 1440)).toFixed(3));
setScale();
addEventListener("resize", setScale);
export const textScale = () => parseFloat(getComputedStyle(root).getPropertyValue("--k")) || 1;

export function frame(selector, onResize, margins) {
  const base = margins ? { ...margins } : null;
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
    svg.attr("width", w).attr("height", h).attr("viewBox", `0 0 ${w} ${h}`);
    if (base) {
      const k = textScale();
      for (const key in base) margins[key] = Math.round(base[key] * k);
    }
    onResize(size);
  };
  let printing = false;
  document.addEventListener("printlayout", measure);
  addEventListener("beforeprint", () => { printing = true; });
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
