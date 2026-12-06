// Showcase: curated pieces shipped with the site in public/showcase/.
// Each entry has final.jpg (with the recipe embedded), source.jpg and entry.json.
import { run } from "../engine/apply";
import type { Recipe } from "../engine/types";
import { TECHNIQUES } from "../techniques";
import { el, jpegUrl } from "./dom";
import { openLightbox } from "./lightbox";
import { canSaveShowcase, deleteShowcase, renameShowcase } from "./showcase-save";
import type { SourceStore } from "./source";

export interface ShowcaseEntry { id: string; title: string; note?: string; sourceName: string; created: string; recipe: Recipe }

export async function fetchShowcase(): Promise<ShowcaseEntry[]> {
  try {
    const r = await fetch(`showcase/index.json?t=${Date.now()}`);
    if (!r.ok) return [];
    return ((await r.json()).entries ?? []) as ShowcaseEntry[];
  } catch { return []; }
}

const fetchBytes = async (path: string) => new Uint8Array(await (await fetch(path)).arrayBuffer());

export function mountShowcase(root: HTMLElement, store: SourceStore, remix: (r: Recipe) => void) {
  const grid = el("div", { class: "sc-grid" });
  const intro = el("p", { class: "dim sc-intro" });
  root.replaceChildren(el("div", { class: "sc" }, el("h2", {}, "Showcase"), intro, grid));

  async function refresh() {
    const entries = await fetchShowcase();
    intro.textContent = entries.length
      ? "Click a piece to step through how it was made: the source, each layer, and the final image."
      : canSaveShowcase
        ? "Nothing here yet. In Create, use “★ Save to showcase” to add a piece (dev server only), then commit public/showcase/."
        : "Nothing here yet.";
    grid.replaceChildren(...entries.map(card));
  }

  function card(e: ShowcaseEntry): HTMLElement {
    const base = `showcase/${e.id}/`;
    const img = el("img", { src: `${base}final.jpg`, alt: e.title, loading: "lazy" });
    const layers = el("ol", { class: "sc-layers" },
      ...e.recipe.filter((L) => !L.off).map((L) => el("li", {}, TECHNIQUES.get(L.technique)?.title ?? L.technique)));
    const remixBtn = el("button", { class: "chip" }, "Remix in Create");
    remixBtn.onclick = async (ev) => {
      ev.stopPropagation();
      store.set({ name: e.sourceName, bytes: await fetchBytes(`${base}source.jpg`) });
      remix(structuredClone(e.recipe));
    };
    const actions = el("div", { class: "row" }, remixBtn);
    if (canSaveShowcase) {
      const ren = el("button", { class: "chip", title: "dev only: change title / note" }, "Rename");
      ren.onclick = async (ev) => {
        ev.stopPropagation();
        const title = prompt("Title", e.title);
        if (title === null || !title.trim()) return;
        const note = prompt("Note (optional)", e.note ?? "");
        await renameShowcase(e.id, title.trim(), note?.trim() || undefined);
        void refresh();
      };
      const del = el("button", { class: "chip", title: "dev only: remove from public/showcase" }, "Remove");
      del.onclick = async (ev) => {
        ev.stopPropagation();
        if (!confirm(`Remove “${e.title}” from the showcase?`)) return;
        await deleteShowcase(e.id);
        void refresh();
      };
      actions.append(ren, del);
    }
    const node = el("article", { class: "sc-card" },
      el("div", { class: "sc-img" }, img),
      el("div", { class: "sc-body" },
        el("h3", {}, e.title),
        e.note ? el("p", {}, e.note) : "",
        el("p", { class: "dim small" }, `${new Date(e.created).toLocaleDateString()} · ${e.recipe.length} layer${e.recipe.length === 1 ? "" : "s"} on ${e.sourceName}`),
        layers, actions));
    node.onclick = async () => {
      const stages = run(await fetchBytes(`${base}source.jpg`), e.recipe);
      openLightbox(stages.map((s, i) => ({
        label: i === 0 ? "source" : i === stages.length - 1 ? e.title : `layer ${i}: ${TECHNIQUES.get(e.recipe[i - 1].technique)?.title ?? ""}`,
        src: i === stages.length - 1 ? img.src : jpegUrl(s.bytes),
      })), stages.length - 1);
    };
    return node;
  }

  window.addEventListener("hashchange", () => { if (location.hash.startsWith("#/showcase")) void refresh(); });
  void refresh();
}
