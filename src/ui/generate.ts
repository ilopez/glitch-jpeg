// Generate: grids of random recipes on the current source, with a persistent history
// of every batch and favourites. Recipes live in localStorage; each batch/favourite
// records its source id, and source images live in IndexedDB (see sourcedb.ts).
import { run } from "../engine/apply";
import { embedRecipe } from "../engine/recipe";
import { applicableRecipe, randomLayer, randomParams, randomSeed } from "../engine/random";
import type { Recipe } from "../engine/types";
import { TECHNIQUES } from "../techniques";
import { el } from "./dom";
import { download } from "./create";
import { autoTitle, canSaveShowcase, deleteShowcase, saveShowcase } from "./showcase-save";
import { sourcePicker, type Source, type SourceStore } from "./source";
import { ImageSlot } from "./widgets";

const HISTORY = "glitch-jpeg/history";
const FAVS = "glitch-jpeg/favourites";
const MAX_BATCHES = 100;

interface Batch { id: number; created: string; label: string; recipes: Recipe[]; sourceId?: string; sourceName?: string }
/** `sourceId` is missing on favourites saved before sources were stored. */
interface Fav { recipe: Recipe; source: string; sourceId?: string; created: string; showcaseId?: string }

const LAYER_OPTIONS: { label: string; n: () => number }[] = [
  { label: "1", n: () => 1 },
  { label: "2", n: () => 2 },
  { label: "3", n: () => 3 },
  { label: "5", n: () => 5 },
  { label: "mix 1–4", n: () => 1 + Math.floor(Math.random() * 4) },
];

export function mountGenerate(root: HTMLElement, store: SourceStore, openInCreate: (r: Recipe) => void) {
  let history: Batch[] = loadJson(HISTORY, []);
  let favs: Fav[] = loadJson(FAVS, []);
  let cursor = history.length - 1; // index into history; -1 = nothing yet
  let showingFavs = false;
  let layerOpt = 0, batchSize = 12;

  // a newly picked image gets a fresh batch right away, so the grid always shows it
  const picker = sourcePicker(store, (rf) => openInCreate(rf.layers), () => generate());
  picker.attachDrop(root);
  // Only cells without a known source depend on the current image, but redraw anyway
  // (keeping the scroll position) so the heading and those cells stay accurate.
  store.subscribe(() => { rememberScroll(); draw(); });

  // ---------- controls
  const layerChips = LAYER_OPTIONS.map((o, i) => {
    const c = el("button", { class: "chip" }, o.label);
    c.onclick = () => { layerOpt = i; syncControls(); };
    return c;
  });
  const sizeSel = el("select", {}, ...[6, 12, 24, 48].map((n) => el("option", { value: String(n) }, `${n} images`)));
  sizeSel.value = String(batchSize);
  sizeSel.onchange = () => { batchSize = Number(sizeSel.value); };
  const genBtn = el("button", { class: "chip action big" }, "🎲 Generate");
  genBtn.onclick = () => generate();

  const back = el("button", { class: "chip", title: "previous batch ( [ )" }, "◀");
  const fwd = el("button", { class: "chip", title: "next batch ( ] )" }, "▶");
  const where = el("span", { class: "dim" });
  back.onclick = () => go(cursor - 1);
  fwd.onclick = () => go(cursor + 1);
  const favBtn = el("button", { class: "chip" });
  favBtn.onclick = () => { rememberScroll(); showingFavs = !showingFavs; draw(); };
  const clearBtn = el("button", { class: "chip", title: "forget all batches (favourites are kept)" }, "Clear history");
  clearBtn.onclick = () => {
    if (!confirm("Forget all generated batches? Favourites are kept.")) return;
    history = []; cursor = -1; saveHistory(); draw();
  };

  const grid = el("div", { class: "gen-grid" });
  const heading = el("div", { class: "gen-heading" });

  root.replaceChildren(el("div", { class: "gen" },
    el("section", { class: "gen-controls" },
      el("div", { class: "gen-source" }, picker.ui),
      el("div", { class: "gen-row" },
        el("span", { class: "dim" }, "layers per image"), ...layerChips,
        sizeSel, genBtn, el("span", { class: "dim small" }, "(g)")),
      el("div", { class: "gen-row" }, back, where, fwd, favBtn, clearBtn)),
    heading, grid));

  window.addEventListener("keydown", (e) => {
    if (root.closest(".view")?.hasAttribute("hidden") || (e.target as HTMLElement).matches("input, select, textarea")) return;
    if (e.key === "g") generate();
    else if (e.key === "[") go(cursor - 1);
    else if (e.key === "]") go(cursor + 1);
  });

  function syncControls() {
    layerChips.forEach((c, i) => c.classList.toggle("on", i === layerOpt));
    back.toggleAttribute("disabled", showingFavs || cursor <= 0);
    fwd.toggleAttribute("disabled", showingFavs || cursor >= history.length - 1);
    where.textContent = history.length ? `batch ${cursor + 1} / ${history.length}` : "no batches yet";
    favBtn.textContent = showingFavs ? "← back to batches" : `★ Favourites (${favs.length})`;
    favBtn.classList.toggle("on", showingFavs);
  }

  function generate() {
    const opt = LAYER_OPTIONS[layerOpt];
    const src = store.current;
    pushBatch(`${opt.label} layer${opt.label === "1" ? "" : "s"}`, src, Array.from({ length: batchSize }, () => applicableRecipe(src.bytes, opt.n())));
  }

  /** Variations: half keep the techniques with fresh params/seeds, half reroll one layer. */
  async function variations(r: Recipe, from: string, srcId?: string) {
    const out: Recipe[] = [];
    // variations are made on the same image as the cell they came from
    const source = (srcId && await store.resolve(srcId)) || store.current;
    const src = source.bytes;
    for (let i = 0; i < batchSize; i++) {
      if (i % 2 === 0) {
        // same techniques, fresh params and seeds
        out.push(applicableRecipe(src, r.length, (j) => ({ technique: r[j].technique, params: randomParams(r[j].technique), seed: randomSeed() })));
      } else {
        // keep everything but reroll one layer
        const pick = Math.floor(Math.random() * r.length);
        out.push(applicableRecipe(src, r.length, (j) => (j === pick ? randomLayer() : structuredClone(r[j]))));
      }
    }
    pushBatch(`variations of ${from}`, source, out);
  }

  function pushBatch(label: string, src: Source, recipes: Recipe[]) {
    rememberScroll();
    history.push({ id: Date.now(), created: new Date().toISOString(), label, recipes, sourceId: src.id, sourceName: src.name });
    if (history.length > MAX_BATCHES) history = history.slice(-MAX_BATCHES);
    cursor = history.length - 1;
    showingFavs = false;
    saveHistory();
    draw();
  }

  function go(i: number) {
    if (i < 0 || i >= history.length) return;
    rememberScroll();
    cursor = i; showingFavs = false; draw();
  }

  // Scroll position per batch (and for favourites), so moving between them keeps your place.
  const scrollBy = new Map<string, number>();
  const viewKey = () => (showingFavs ? "favs" : String(history[cursor]?.id ?? "none"));
  const rememberScroll = () => { if (!root.closest(".view")?.hasAttribute("hidden")) scrollBy.set(viewKey(), window.scrollY); };

  // Render cells progressively so a big batch on a big photo doesn't freeze the page.
  let drawToken = 0;
  function draw() {
    syncControls();
    const token = ++drawToken;
    grid.querySelectorAll("img").forEach((i) => i.src.startsWith("blob:") && URL.revokeObjectURL(i.src));
    grid.replaceChildren();
    const b = history[cursor];
    const nodes: HTMLElement[] = [];
    const cells: ReturnType<typeof cell>[] = [];
    if (showingFavs) {
      // group favourites by the image they were made on
      const groups = new Map<string, Fav[]>();
      for (const f of favs) {
        const k = f.sourceId ?? "?";
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k)!.push(f);
      }
      let n = 0;
      for (const [k, fs] of groups) {
        nodes.push(el("h3", { class: "gen-group" }, k === "?"
          ? `Source unknown (saved before sources were stored), shown on ${store.current.name}`
          : `${fs[0].source} · ${fs.length} favourite${fs.length === 1 ? "" : "s"}`));
        for (const f of fs) { const c = cell(f.recipe, `★${++n}`, f.sourceId); cells.push(c); nodes.push(c.node); }
      }
      heading.textContent = favs.length ? `Favourites · ${groups.size} source image${groups.size === 1 ? "" : "s"}` : "No favourites yet. Click ☆ on any image.";
    } else {
      (b?.recipes ?? []).forEach((r, i) => { const c = cell(r, `${cursor + 1}.${i + 1}`, b.sourceId); cells.push(c); nodes.push(c.node); });
      heading.textContent = b
        ? `Batch ${cursor + 1}: ${b.label} · ${new Date(b.created).toLocaleString()} · on ${b.sourceName ?? `${store.current.name} (original source unknown)`}`
        : "Pick a source, choose how many layers, and press Generate.";
    }
    grid.append(...nodes);
    // cells have a fixed aspect ratio, so the layout is final before the images render
    if (!root.closest(".view")?.hasAttribute("hidden")) {
      const y = scrollBy.get(viewKey());
      window.scrollTo(0, y ?? Math.min(window.scrollY, grid.offsetTop - 120));
    }
    void (async () => {
      for (const c of cells) {
        if (token !== drawToken) return;
        await c.render();
        await new Promise((r) => setTimeout(r, 0));
      }
    })();
  }

  /** Source bytes for a cell: its own image if known and still stored, else the current one. */
  async function sourceFor(srcId?: string): Promise<Source> {
    return (srcId && await store.resolve(srcId)) || store.current;
  }

  function cell(recipe: Recipe, tag: string, srcId?: string) {
    const slot = new ImageSlot(tag, (ok) => { if (!ok) node.classList.add("undecodable"); });
    const favOf = () => favs.find((f) => sameRecipe(f.recipe, recipe));
    const star = el("button", { class: "mini star" });
    const syncStar = (busy = false) => {
      const f = favOf();
      star.textContent = busy ? "…" : f ? "★" : "☆";
      star.classList.toggle("on", !!f);
      star.title = canSaveShowcase
        ? (f ? (f.showcaseId ? "in showcase + favourites · click to remove" : "favourite · click to remove") : "save to showcase (and favourites)")
        : (f ? "favourite · click to remove" : "favourite");
    };
    syncStar();
    const persist = () => { localStorage.setItem(FAVS, JSON.stringify(favs)); syncStar(); syncControls(); };
    star.onclick = async (e) => {
      e.stopPropagation();
      const f = favOf();
      if (f) {
        // un-star: remove from favourites and from the showcase
        favs = favs.filter((x) => x !== f);
        persist();
        if (f.showcaseId) { await deleteShowcase(f.showcaseId); toast(`Removed from showcase`); }
        if (showingFavs) { rememberScroll(); draw(); }
        return;
      }
      syncStar(true);
      const src = await sourceFor(srcId);
      const fav: Fav = { recipe, source: src.name, sourceId: src.id, created: new Date().toISOString() };
      if (canSaveShowcase) {
        try {
          const { id } = await saveShowcase(src, recipe, autoTitle(recipe));
          fav.showcaseId = id;
          toast(`Saved to showcase · rename it in the Showcase tab`);
        } catch (err) { toast(`Showcase save failed: ${(err as Error).message} (kept as favourite)`); }
      }
      favs.push(fav);
      persist();
    };
    const more = el("button", { class: "mini", title: "more like this" }, "⟳ more");
    more.onclick = (e) => { e.stopPropagation(); void variations(recipe, tag, srcId); };
    const dl = el("button", { class: "mini", title: "download this JPEG (recipe embedded)" }, "⬇");
    dl.onclick = async (e) => {
      e.stopPropagation();
      const src = await sourceFor(srcId);
      const fin = run(src.bytes, recipe).at(-1)!.bytes;
      download(new Blob([embedRecipe(fin, { layers: recipe, source: src.name, created: new Date().toISOString() }) as BlobPart], { type: "image/jpeg" }),
        `${src.name}-${tag.replace(/[^\w.]/g, "")}.jpg`);
    };
    const caption = el("div", { class: "gc-cap" });
    const node = el("div", { class: "gcell", title: "open in Create" },
      el("div", { class: "gc-img" }, slot.img, el("span", { class: "gc-tag" }, tag)),
      el("div", { class: "gc-bar" }, caption, el("div", { class: "gc-btns" }, more, dl, star)));
    // open on the image this was made on
    node.onclick = async () => {
      const src = await sourceFor(srcId);
      if (src.id !== store.current.id) store.set(src);
      openInCreate(structuredClone(recipe));
    };
    // caption is filled up front so cell heights are final before scroll is restored
    const fillCaption = (errors: (string | null)[] = []) => {
      const skipped = errors.filter(Boolean).length;
      caption.replaceChildren(
        ...recipe.flatMap((L, i) => [i ? " → " : "",
          el("span", { class: errors[i] ? "skip" : "", title: errors[i] ?? "" }, TECHNIQUES.get(L.technique)?.title ?? L.technique)]),
        skipped ? el("small", { class: "warn" }, ` (${skipped} skipped)`) : "");
    };
    fillCaption();

    return {
      node,
      async render() {
        const src = await sourceFor(srcId);
        const stages = run(src.bytes, recipe);
        const fin = stages[stages.length - 1];
        slot.show(fin.bytes);
        fillCaption(fin.trail.map((x) => x.skipped === "error" ? x.error ?? "skipped" : null));
      },
    };
  }

  const toastEl = el("div", { class: "toast", hidden: "" });
  document.body.append(toastEl);
  let toastTimer = 0;
  function toast(msg: string) {
    toastEl.textContent = msg; toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (toastEl.hidden = true), 2500);
  }

  function saveHistory() {
    try { localStorage.setItem(HISTORY, JSON.stringify(history)); }
    catch { history = history.slice(-Math.floor(history.length / 2)); localStorage.setItem(HISTORY, JSON.stringify(history)); }
  }

  draw();
}

const sameRecipe = (a: Recipe, b: Recipe) => JSON.stringify(a) === JSON.stringify(b);

function loadJson<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback; } catch { return fallback; }
}
