import { defaults, run } from "../engine/apply";
import type { Base, Layer, Stage, Technique } from "../engine/types";
import { TECHNIQUE_LIST } from "../techniques";
import { el, jpegUrl, meanDiff } from "./dom";
import { openLightbox } from "./lightbox";
import { changesTable, fmtDelta, ImageSlot, paramEditor, perFrame, segmentMap } from "./widgets";

interface Result { tech: Technique; layer: Layer; stage: Stage }

const renderOne = (fixture: Uint8Array, layer: Layer) => run(fixture, [layer])[1];

export function mountDiscover(
  root: HTMLElement, fixtures: Record<Base, Uint8Array>,
  openInCreate: (base: Base, layer: Layer) => void,
) {
  const baseUrls = Object.fromEntries(Object.entries(fixtures).map(([k, v]) => [k, jpegUrl(v)])) as Record<Base, string>;
  const results: Result[] = TECHNIQUE_LIST.map((tech) => {
    const layer = { technique: tech.id, params: defaults(tech.id), seed: 1 };
    return { tech, layer, stage: renderOne(fixtures[tech.base], layer) };
  });
  const cardImgs = new Map<string, ImageSlot>();

  // ---- filters
  const categories = [...new Set(TECHNIQUE_LIST.map((t) => t.category))];
  const terms = [...new Set(TECHNIQUE_LIST.flatMap((t) => t.terms))].sort();
  let catFilter: string | null = null, termFilter: string | null = null;

  const grid = el("div", { class: "grid" });
  const detail = el("aside", { class: "detail empty" }, el("p", {}, "Pick a technique to see what changed and why."));

  const chips: [HTMLElement, () => boolean][] = [];
  const chip = (label: string, isOn: () => boolean, toggle: () => void) => {
    const c = el("button", { class: "chip" }, label);
    c.onclick = () => { toggle(); refresh(); };
    chips.push([c, isOn]);
    return c;
  };
  const filters = el("section", { class: "filters" },
    el("div", { class: "row" }, el("b", {}, "Part of the file"),
      ...categories.map((c) => chip(c, () => catFilter === c, () => (catFilter = catFilter === c ? null : c)))),
    el("div", { class: "row" }, el("b", {}, "Looks like"),
      ...terms.map((t) => chip(t, () => termFilter === t, () => (termFilter = termFilter === t ? null : t)))),
  );

  let selected: string | null = null;

  function refresh() {
    chips.forEach(([c, on]) => c.classList.toggle("on", on()));
    grid.replaceChildren();
    for (const cat of categories) {
      if (catFilter && cat !== catFilter) continue;
      const items = results.filter((r) => r.tech.category === cat && (!termFilter || r.tech.terms.includes(termFilter)));
      if (!items.length) continue;
      grid.append(el("h2", {}, cat));
      for (const r of items) {
        let slot = cardImgs.get(r.tech.id);
        if (!slot) { slot = new ImageSlot(r.tech.title); slot.show(r.stage.bytes); cardImgs.set(r.tech.id, slot); }
        const err = r.stage.trail[0].error;
        const card = el("button", { class: "card" + (r.tech.id === selected ? " sel" : "") },
          err ? el("div", { class: "err" }, err) : slot.img,
          el("span", { class: "t" }, r.tech.title),
          el("span", { class: "terms" }, r.tech.terms.slice(0, 3).join(" · ")));
        card.onclick = () => { selected = r.tech.id; refresh(); showDetail(r); };
        grid.append(card);
      }
    }
  }

  function showDetail(r: Result) {
    const t = r.tech;
    const input = fixtures[t.base];
    detail.classList.remove("empty");
    const imgA = el("img", { src: baseUrls[t.base], alt: "original" });
    const status = el("p", { class: "status" });
    const slotB = new ImageSlot("glitched", (ok) => {
      if (!ok) { status.textContent = "This browser refused to decode the file (try another browser — decoders differ)."; return; }
      const d = meanDiff(imgA, slotB.img);
      status.textContent = `${r.stage.bytes.length.toLocaleString()} bytes (${fmtDelta(r.stage.bytes.length - input.length)})` +
        (d === null ? "" : ` · mean pixel change ${d.toFixed(1)}/255`) + (r.stage.parsed.error ? ` · parser: ${r.stage.parsed.error}` : "");
    });
    const views = () => [{ label: "original", src: imgA.src }, { label: "glitched", src: slotB.img.src }];
    imgA.onclick = () => openLightbox(views(), 0);
    slotB.img.onclick = () => openLightbox(views(), 1);

    const why = el("p", { class: "why" });
    const changes = el("div", { class: "changes" });
    const map = el("div");
    const params = { ...r.layer.params };
    const seed = { value: r.layer.seed };

    const update = () => {
      r.layer = { technique: t.id, params: { ...params }, seed: seed.value };
      r.stage = renderOne(input, r.layer);
      const exp = r.stage.trail[0];
      if (exp.error) { status.textContent = `Technique failed: ${exp.error}`; changes.replaceChildren(); return; }
      status.textContent = "decoding…";
      slotB.show(r.stage.bytes);
      cardImgs.get(t.id)?.show(r.stage.bytes);
      why.textContent = exp.why;
      changes.replaceChildren(changesTable(exp.changes));
      map.replaceChildren(segmentMap(input, exp.changes.map((c) => c.offset)));
    };

    const toCreate = el("button", { class: "chip action" }, "Open in Create →");
    toCreate.onclick = () => openInCreate(t.base, { ...r.layer, params: { ...r.layer.params } });

    detail.replaceChildren(
      el("div", { class: "detail-head" }, el("h2", {}, t.title), toCreate),
      el("p", { class: "cat" }, t.category, " · on ", el("code", {}, `testcard-${t.base}.jpg`)),
      el("div", { class: "terms" }, ...t.terms.map((x) => el("span", { class: "chip static" }, x))),
      el("div", { class: "compare" }, el("figure", {}, imgA, el("figcaption", {}, "original")), el("figure", {}, slotB.img, el("figcaption", {}, "glitched"))),
      status,
      el("h3", {}, "Why it looks like this"), why,
      el("h3", {}, "Parameters"), paramEditor(t, params, seed, perFrame(update)),
      el("h3", {}, "Where in the file"), map,
      el("h3", {}, "Byte changes"), changes,
    );
    update();
  }

  root.replaceChildren(filters, el("div", { class: "layout" }, grid, detail));
  refresh();
}
