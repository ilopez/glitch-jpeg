import { defaults, run } from "../engine/apply";
import { randomLayer, randomParams, randomSeed, randomTechnique } from "../engine/random";
import { embedRecipe, type RecipeFile } from "../engine/recipe";
import type { Base, Layer, Recipe, Stage } from "../engine/types";
import { TECHNIQUE_LIST, TECHNIQUES } from "../techniques";
import { el } from "./dom";
import { openLightbox } from "./lightbox";
import { autoTitle, canSaveShowcase, saveShowcase } from "./showcase-save";
import { sourcePicker, type SourceStore } from "./source";
import { changesTable, fmtDelta, ImageSlot, paramEditor, perFrame, segmentMap } from "./widgets";

const STORE = "glitch-jpeg/create";

export interface CreateApi {
  /** Discover's "Open in Create": append a layer (switching test card if the source is one). */
  addFrom(base: Base, layer: Layer): void;
  /** Replace the stack with a recipe (from Generate, or a dropped file). */
  load(recipe: Recipe, opts?: { fromGenerate?: boolean }): void;
}

export function mountCreate(root: HTMLElement, store: SourceStore): CreateApi {
  const saved = load();
  if (saved?.fixture && store.current.fixture !== saved.fixture) store.set(store.fixture(saved.fixture));
  let layers: Layer[] = saved?.layers ?? [];
  let sel = Math.min(saved?.sel ?? layers.length - 1, layers.length - 1); // -1 = source
  let stages: Stage[] = [];

  // ---------- left: source + layer stack
  const picker = sourcePicker(store, (rf) => api.load(rf.layers));
  picker.attachDrop(root);
  store.subscribe(() => render());

  const list = el("ol", { class: "layers" });
  const techSelect = el("select", {},
    ...[...new Set(TECHNIQUE_LIST.map((t) => t.category))].map((cat) =>
      el("optgroup", { label: cat },
        ...TECHNIQUE_LIST.filter((t) => t.category === cat).map((t) => el("option", { value: t.id }, t.title)))));
  const addBtn = el("button", { class: "chip action" }, "+ Add layer");
  addBtn.onclick = () => insertLayer({ technique: techSelect.value, params: defaults(techSelect.value), seed: randomSeed() });
  const randBtn = el("button", { class: "chip" }, "🎲 Random layer");
  randBtn.onclick = () => insertLayer(randomLayer());
  const clearBtn = el("button", { class: "chip" }, "Clear all");
  clearBtn.onclick = () => { layers = []; sel = -1; render(); };

  const left = el("section", { class: "c-left" },
    el("h3", {}, "Source"), picker.ui,
    el("h3", {}, "Layers ", el("small", { class: "dim" }, "applied top to bottom")),
    list,
    el("div", { class: "row add" }, techSelect, addBtn),
    el("div", { class: "row" }, randBtn, clearBtn),
  );

  // ---------- center: preview
  const status = el("p", { class: "status" });
  const preview = new ImageSlot("preview", (ok) => {
    if (!ok) status.textContent = "This browser refused to decode this stage (try another browser; decoders differ).";
  });
  const previewLabel = el("div", { class: "preview-label" });
  /** Lightbox over every stage: source, after each layer, final. */
  function stagesLightbox(start: number) {
    const views = thumbs.map((t, i) => ({
      label: i === 0 ? "source" : i === layers.length ? (layers.length > 1 ? `final (layer ${i})` : "glitched") : `layer ${i}: ${TECHNIQUES.get(layers[i - 1].technique)?.title ?? ""}`,
      src: t.img.src,
    }));
    openLightbox(views, start);
  }
  preview.img.onclick = () => stagesLightbox(sel + 1);

  // Esc in Create (with no lightbox open) returns to Generate if that's where we came from.
  let cameFromGenerate = false;
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || root.hasAttribute("hidden") || document.querySelector(".lightbox")) return;
    if ((e.target as HTMLElement).matches?.("input, select, textarea")) return;
    if (cameFromGenerate) goBack();
  });
  window.addEventListener("hashchange", () => {
    if (!location.hash.startsWith("#/create")) { cameFromGenerate = false; backBtn.hidden = true; }
  });
  function goBack() {
    cameFromGenerate = false;
    backBtn.hidden = true;
    history.back(); // the hash change restores Generate's scroll position
  }
  const embed = el("input", { type: "checkbox", checked: "" });
  const dlBtn = el("button", { class: "chip action" }, "⬇ Download JPEG");
  dlBtn.onclick = () => exportJpeg();
  const jsonBtn = el("button", { class: "chip" }, "⬇ Recipe .json");
  jsonBtn.onclick = () => download(new Blob([JSON.stringify(recipeFile(), null, 2)], { type: "application/json" }), `${store.current.name}-recipe.json`);
  const backBtn = el("button", { class: "chip action", hidden: "" }, "← Back to Generate (Esc)");
  backBtn.onclick = () => goBack();
  // Save to showcase (dev server only; writes into public/showcase/ for commit + deploy)
  const scTitle = el("input", { type: "text", placeholder: "title (optional)", maxlength: "80" });
  const scNote = el("input", { type: "text", placeholder: "note (optional)", maxlength: "300" });
  const scSave = el("button", { class: "chip action" }, "Save");
  const scMsg = el("span", { class: "dim small" });
  const scForm = el("div", { class: "row sc-form", hidden: "" }, scTitle, scNote, scSave, scMsg);
  const scBtn = el("button", { class: "chip" }, "★ Save to showcase");
  scBtn.onclick = () => { scForm.hidden = !scForm.hidden; if (!scForm.hidden) scTitle.focus(); };
  scSave.onclick = () => void saveToShowcase();
  scTitle.onkeydown = (e) => { if (e.key === "Enter") void saveToShowcase(); };

  const center = el("section", { class: "c-center" },
    backBtn,
    el("div", { class: "preview" }, preview.img, previewLabel),
    status,
    el("div", { class: "row" }, dlBtn, el("label", { class: "dim" }, embed, " embed recipe (COM segment)"), jsonBtn,
      ...(canSaveShowcase ? [scBtn] : [])),
    scForm,
  );

  // ---------- right: inspector for the selected layer
  const right = el("aside", { class: "c-right detail" });
  root.replaceChildren(el("div", { class: "create" }, left, center, right));

  // ---------- behaviour
  let thumbs: ImageSlot[] = [];
  const rerender = perFrame(render);

  function render() {
    const source = store.current;
    stages = run(source.bytes, layers);
    save();

    while (thumbs.length < stages.length) thumbs.push(new ImageSlot("stage"));
    thumbs.length = stages.length;
    stages.forEach((s, i) => showIfChanged(thumbs[i], s.bytes));
    list.replaceChildren(listItem(-1), ...layers.map((_, i) => listItem(i)));

    const st = stages[sel + 1];
    preview.show(st.bytes);
    previewLabel.textContent = sel < 0 ? "source" : `after layer ${sel + 1} of ${layers.length}`;
    const fin = stages[stages.length - 1];
    status.textContent = `${st.bytes.length.toLocaleString()} bytes (${fmtDelta(st.bytes.length - source.bytes.length)} vs source)` +
      (st.parsed.error ? ` · parser: ${st.parsed.error}` : "") + (sel !== layers.length - 1 ? ` · final: ${fin.bytes.length.toLocaleString()} bytes` : "");
    inspector();
  }

  const lastShown = new WeakMap<ImageSlot, Uint8Array>();
  function showIfChanged(slot: ImageSlot, bytes: Uint8Array) {
    const prev = lastShown.get(slot);
    if (prev && prev.length === bytes.length && prev.every((v, i) => v === bytes[i])) return;
    lastShown.set(slot, bytes);
    slot.show(bytes);
  }

  function listItem(i: number): HTMLElement {
    const thumb = thumbs[i + 1].img;
    if (i < 0) {
      const li = el("li", { class: "layer src" + (sel === -1 ? " sel" : "") }, thumb,
        el("div", { class: "lt" }, el("b", {}, "Source"), el("small", {}, store.current.name)));
      li.onclick = () => { sel = -1; render(); };
      return li;
    }
    const L = layers[i], t = TECHNIQUES.get(L.technique);
    const exp = stages[i + 1].trail[i];
    const on = el("input", { type: "checkbox", title: "enable / disable" });
    on.checked = !L.off;
    on.onclick = (e) => { e.stopPropagation(); L.off = !on.checked; render(); };
    const btn = (label: string, title: string, fn: () => void) => {
      const b = el("button", { class: "mini", title }, label);
      b.onclick = (e) => { e.stopPropagation(); fn(); render(); };
      return b;
    };
    const summary = t ? t.params.map((p) => `${p.key} ${L.params[p.key] ?? p.default}`).join(", ") : "";
    const li = el("li", { class: "layer" + (sel === i ? " sel" : "") + (L.off ? " off" : "") + (exp.skipped === "error" ? " bad" : "") },
      on, thumb,
      el("div", { class: "lt" },
        el("b", {}, `${i + 1}. ${t?.title ?? L.technique}`),
        el("small", {}, exp.skipped === "error" ? `⚠ ${exp.error}` : [summary, `seed ${L.seed}`].filter(Boolean).join(" · "))),
      el("div", { class: "lbtns" },
        btn("🎲", "reroll everything on this layer", () => { layers[i] = randomLayer(); sel = i; }),
        btn("↑", "move up", () => { if (i > 0) { [layers[i - 1], layers[i]] = [layers[i], layers[i - 1]]; sel = i - 1; } }),
        btn("↓", "move down", () => { if (i < layers.length - 1) { [layers[i + 1], layers[i]] = [layers[i], layers[i + 1]]; sel = i + 1; } }),
        btn("⧉", "duplicate", () => { layers.splice(i + 1, 0, structuredClone(L)); sel = i + 1; }),
        btn("✕", "delete", () => { layers.splice(i, 1); sel = Math.min(sel, layers.length - 1); })));
    li.onclick = () => { sel = i; render(); };
    return li;
  }

  function inspector() {
    if (sel < 0) {
      right.replaceChildren(el("h2", {}, "Source"),
        el("p", { class: "why" }, layers.length
          ? "Select a layer to see its parameters, what it changed and why. Each layer works on the output of the one above it, so offsets and explanations are computed on that layer's actual input."
          : "Add a layer to start, or use Generate to explore random recipes and bring one back here."),
        el("h3", {}, "File structure"), segmentMap(store.current.bytes, []));
      return;
    }
    const L = layers[sel], t = TECHNIQUES.get(L.technique);
    const input = stages[sel], exp = stages[sel + 1].trail[sel];
    if (!t) { right.replaceChildren(el("p", {}, `Unknown technique ${L.technique}`)); return; }
    const seed = { value: L.seed };
    const editor = paramEditor(t, L.params, seed, () => { L.seed = seed.value; rerender(); });
    const dice = (label: string, title: string, fn: () => void) => {
      const b = el("button", { class: "chip", title }, label);
      b.onclick = () => { fn(); render(); };
      return b;
    };
    const diceRow = el("div", { class: "row dice" },
      dice("🎲 technique", "swap in a different random technique", () => {
        const id = randomTechnique(L.technique);
        layers[sel] = { technique: id, params: randomParams(id), seed: randomSeed() };
      }),
      dice("🎲 params", "random parameters, same technique and seed", () => { L.params = randomParams(L.technique); }),
      dice("🎲 seed", "same parameters, new random positions", () => { L.seed = randomSeed(); }),
      dice("↺ defaults", "reset parameters to defaults", () => { L.params = defaults(L.technique); }));

    const body: (HTMLElement | string)[] = [];
    if (exp.skipped === "off") body.push(el("p", { class: "status" }, "This layer is switched off; its input passes through unchanged."));
    else if (exp.skipped === "error") body.push(el("p", { class: "warn" }, `Couldn't apply to this input: ${exp.error}. ` +
      `It passes the input through unchanged. Earlier layers may have destroyed the structure it needs, or it needs a different kind of file (try the "${t.base}" test card).`));
    else body.push(
      el("h3", {}, "Why it looks like this"), el("p", { class: "why" }, exp.why),
      el("h3", {}, "Where in its input"), segmentMap(input.bytes, exp.changes.map((c) => c.offset)),
      el("h3", {}, "Byte changes"), el("div", { class: "changes" }, changesTable(exp.changes)));
    if (sel > 0 && !exp.skipped) body.push(el("p", { class: "dim small" },
      `Offsets refer to layer ${sel + 1}'s input (the output of layer ${sel}), not the original file.`));
    right.replaceChildren(
      el("h2", {}, `${sel + 1}. ${t.title}`),
      el("p", { class: "cat" }, t.category),
      el("div", { class: "terms" }, ...t.terms.map((x) => el("span", { class: "chip static" }, x))),
      diceRow,
      el("h3", {}, "Parameters"), editor,
      ...body);
  }

  function insertLayer(L: Layer) {
    layers.splice(sel + 1, 0, L);
    sel += 1;
    render();
  }

  const recipeFile = (): RecipeFile => ({ layers, source: store.current.name, created: new Date().toISOString() });

  function exportJpeg() {
    let out = stages[stages.length - 1].bytes;
    if (embed.checked) {
      try { out = embedRecipe(out, recipeFile()); } catch (e) { status.textContent = (e as Error).message; }
    }
    download(new Blob([out as BlobPart], { type: "image/jpeg" }), `${store.current.name}-glitch.jpg`);
  }

  async function saveToShowcase() {
    const title = scTitle.value.trim() || autoTitle(layers);
    scMsg.textContent = "saving…";
    try {
      const { path } = await saveShowcase(store.current, layers, title, scNote.value.trim());
      scMsg.textContent = `saved to ${path}`;
      scTitle.value = ""; scNote.value = "";
    } catch (e) { scMsg.textContent = `failed: ${(e as Error).message}`; }
  }

  function save() {
    localStorage.setItem(STORE, JSON.stringify({ layers, sel, fixture: store.current.fixture }));
  }

  const api: CreateApi = {
    addFrom(base, layer) {
      // keep the user's own image; only switch between test cards
      if (store.current.fixture && store.current.fixture !== base) store.set(store.fixture(base));
      sel = layers.length - 1;
      insertLayer(layer);
    },
    load(recipe, opts) {
      layers = recipe.filter((L) => TECHNIQUES.has(L.technique)).map((L) => ({ ...L, params: { ...L.params } }));
      sel = layers.length - 1;
      render();
      cameFromGenerate = !!opts?.fromGenerate;
      backBtn.hidden = !cameFromGenerate;
      if (opts?.fromGenerate) stagesLightbox(layers.length);
    },
  };

  render();
  return api;
}

function load(): { layers: Layer[]; sel: number; fixture?: Base } | null {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? "null");
    if (v && Array.isArray(v.layers)) return { ...v, layers: v.layers.filter((L: Layer) => TECHNIQUES.has(L.technique)) };
  } catch { /* ignore */ }
  return null;
}

export function download(blob: Blob, name: string) {
  const a = el("a", { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

