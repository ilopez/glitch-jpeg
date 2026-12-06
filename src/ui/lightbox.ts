import { el } from "./dom";

/**
 * Full-size viewer with blink comparison between two images.
 * Space or holding the mouse button flips; 1/2 pick a side; Esc or the backdrop closes.
 */
export function openLightbox(views: { label: string; src: string }[], startIndex = 0) {
  let i = startIndex;
  const img = el("img", { alt: "" });
  const label = el("span", { class: "lb-label" });
  const tabs = views.map((v, k) => {
    const b = el("button", { class: "chip" }, `${k + 1} · ${v.label}`);
    b.onclick = (e) => { e.stopPropagation(); show(k); };
    return b;
  });
  const box = el("div", { class: "lightbox" },
    el("div", { class: "lb-bar" }, ...tabs, el("span", { class: "lb-hint" }, views.length > 2 ? "1–9 or click = pick · space = next · hold mouse = show source · esc = close" : "click or 1/2 = pick · space = flip · hold mouse = show the other · esc = close")),
    el("div", { class: "lb-stage" }, img, label));

  function show(k: number) {
    i = k;
    img.src = views[i].src;
    label.textContent = views[i].label;
    tabs.forEach((t, n) => t.classList.toggle("on", n === i));
  }
  const flip = () => show((i + 1) % views.length);

  function close() {
    box.remove();
    window.removeEventListener("keydown", onKey);
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape") close();
    else if (e.key === " ") { e.preventDefault(); flip(); }
    else if (/^[1-9]$/.test(e.key) && Number(e.key) <= views.length) show(Number(e.key) - 1);
  }

  // hold-to-compare on the image; click elsewhere closes
  // hold = compare against the source (view 0; or the last view when already on the source)
  let heldFrom: number | null = null;
  img.onmousedown = (e) => { e.preventDefault(); heldFrom = i; show(i === 0 ? views.length - 1 : 0); };
  img.onmouseup = img.onmouseleave = () => { if (heldFrom !== null) { show(heldFrom); heldFrom = null; } };
  img.onclick = (e) => e.stopPropagation();
  box.onclick = close;

  window.addEventListener("keydown", onKey);
  document.body.append(box);
  show(i);
}
