// UI pieces shared by Discover and Create.
import type { Change, Technique } from "../engine/types";
import { hex, parse } from "../jpeg/parse";
import { el, jpegUrl } from "./dom";

export const fmtDelta = (n: number) => (n === 0 ? "same size" : `${n > 0 ? "+" : ""}${n.toLocaleString()}`);

/** Run fn at most once per animation frame (for slider drags). */
export function perFrame(fn: () => void): () => void {
  let queued = false;
  return () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fn(); });
  };
}

/**
 * An <img> whose blob URL is replaced safely: the previous URL is freed only once the
 * new image has loaded or failed, never while the browser may still be fetching it.
 */
export class ImageSlot {
  readonly img: HTMLImageElement;
  private stale: string[] = [];
  constructor(alt: string, private onSettled?: (ok: boolean) => void) {
    this.img = el("img", { alt });
    this.img.onload = () => this.settle(true);
    this.img.onerror = () => this.settle(false);
  }
  show(bytes: Uint8Array) {
    if (this.img.src.startsWith("blob:")) this.stale.push(this.img.src);
    this.img.src = jpegUrl(bytes);
  }
  private settle(ok: boolean) {
    this.stale.splice(0).forEach((u) => URL.revokeObjectURL(u));
    this.onSettled?.(ok);
  }
}

/** Slider + exact number box per parameter, plus a seed box with a reroll button. */
export function paramEditor(
  t: Technique, params: Record<string, number>, seed: { value: number },
  onChange: () => void,
): HTMLElement {
  const rows = t.params.map((p) => {
    const attrs = { min: String(p.min), max: String(p.max), step: String(p.step), value: String(params[p.key] ?? p.default) };
    const range = el("input", { type: "range", ...attrs });
    const num = el("input", { type: "number", class: "num", ...attrs });
    range.oninput = () => { params[p.key] = Number(range.value); num.value = range.value; onChange(); };
    // typed values are exact and may go outside the slider range (techniques clamp)
    num.oninput = () => {
      if (num.value === "" || Number.isNaN(Number(num.value))) return;
      params[p.key] = Number(num.value); range.value = num.value; onChange();
    };
    return el("div", { class: "param" }, el("span", {}, p.label), range, num);
  });
  const seedIn = el("input", { type: "number", class: "num", min: "1", value: String(seed.value) });
  seedIn.oninput = () => { seed.value = Number(seedIn.value) || 1; onChange(); };
  const reroll = el("button", { class: "chip", title: "random seed" }, "🎲 reroll");
  reroll.onclick = (e) => {
    e.preventDefault();
    seed.value = 1 + Math.floor(Math.random() * 99999); seedIn.value = String(seed.value); onChange();
  };
  return el("div", { class: "params" }, ...rows,
    el("div", { class: "param" }, el("span", {}, "Seed"), el("div", { class: "seedrow" }, reroll), seedIn));
}

export function changesTable(changes: Change[]): HTMLElement {
  if (!changes.length) return el("p", { class: "status" }, "No bytes changed.");
  return el("table", {},
    el("tr", {}, el("th", {}, "Segment"), el("th", {}, "Offset"), el("th", {}, "Before"), el("th", {}, "After")),
    ...changes.map((c) => el("tr", {},
      el("td", {}, c.segment, c.note ? el("small", {}, c.note) : ""),
      el("td", { class: "mono" }, `0x${c.offset.toString(16).toUpperCase()}`),
      el("td", { class: "mono" }, c.before.length ? hex(c.before, 16) : "—"),
      el("td", { class: "mono" }, c.after.length ? hex(c.after, 16) : "—"))));
}

const SEG_COLORS: Record<string, string> = {
  SOI: "#888", EOI: "#888", DQT: "#e9b44c", DHT: "#9b72cf",
  SOF0: "#4ca3e9", SOF1: "#4ca3e9", SOF2: "#4ca3e9", DRI: "#c66", SOS: "#e0607e", scan: "#3a3a48", COM: "#5c9",
};
const colorOf = (n: string) => SEG_COLORS[n] ?? (n.startsWith("APP") ? "#6a8" : "#555");

/** Segment map of a file, with change offsets marked. Headers get a minimum width so they stay visible. */
export function segmentMap(d: Uint8Array, offsets: number[]): HTMLElement {
  const { segments } = parse(d);
  const parts: { name: string; start: number; end: number }[] = [];
  for (const s of segments) {
    parts.push({ name: s.name, start: s.start, end: s.end });
    if (s.scan) parts.push({ name: "scan", start: s.scan.start, end: s.scan.end });
  }
  const weight = (p: { start: number; end: number }) => Math.max(1.2, (100 * (p.end - p.start)) / d.length);
  const sum = parts.reduce((a, p) => a + weight(p), 0);
  const bar = el("div", { class: "bar" });
  let x = 0;
  for (const p of parts) {
    const w = (100 * weight(p)) / sum;
    const seg = el("div", { class: "seg", title: `${p.name}  0x${p.start.toString(16)}–0x${p.end.toString(16)}  (${(p.end - p.start).toLocaleString()} bytes)` });
    seg.style.cssText = `left:${x}%;width:${w}%;background:${colorOf(p.name)}`;
    bar.append(seg);
    for (const o of offsets) {
      if (o >= p.start && o < Math.max(p.end, p.start + 1)) {
        const m = el("div", { class: "hit" });
        m.style.left = `${x + (w * (o - p.start)) / Math.max(1, p.end - p.start)}%`;
        bar.append(m);
      }
    }
    x += w;
  }
  const legend = el("div", { class: "legend" },
    ...[...new Set(parts.map((p) => p.name))].map((n) => {
      const sw = el("i"); sw.style.background = colorOf(n);
      return el("span", {}, sw, n === "scan" ? "entropy-coded data" : n);
    }),
    el("span", {}, el("i", { class: "hitkey" }), "change"));
  return el("div", { class: "segmap" }, bar, legend);
}
