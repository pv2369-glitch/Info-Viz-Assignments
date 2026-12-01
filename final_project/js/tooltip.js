const tip = document.getElementById("tooltip");

export function showTip(event, html) {
  tip.innerHTML = html;
  tip.hidden = false;
  shownByTap = true;
  const pad = 14;
  const { innerWidth: w, innerHeight: h } = window;
  const box = tip.getBoundingClientRect();
  let x = event.clientX + pad;
  let y = event.clientY + pad;
  if (x + box.width > w - 8) x = event.clientX - box.width - pad;
  if (y + box.height > h - 8) y = event.clientY - box.height - pad;
  tip.style.left = x + "px";
  tip.style.top = y + "px";
}

export function hideTip() {
  tip.hidden = true;
}

// touch screens send no hover, so a tap replays a mousemove at that spot; a tap on nothing with a tooltip closes it
let shownByTap = false;
document.addEventListener("pointerdown", (e) => {
  if (e.pointerType !== "touch") return;
  shownByTap = false;
  e.target.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: e.clientX, clientY: e.clientY }));
  if (!shownByTap) hideTip();
}, true);
