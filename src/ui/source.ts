// The current source image, shared by Generate and Create, plus the picker UI for it.
import { extractRecipe, type RecipeFile } from "../engine/recipe";
import type { Base } from "../engine/types";
import { frame, parse } from "../jpeg/parse";
import { el } from "./dom";
import { getSource, putSource, sourceId } from "./sourcedb";

/** `id` is a content hash for user images (stored in IndexedDB) or `testcard-<base>` for fixtures. */
export interface Source { id: string; name: string; bytes: Uint8Array; fixture?: Base; note?: string }
export type NewSource = Omit<Source, "id"> & { id?: string };

const CURRENT = "glitch-jpeg/current-source";

export class SourceStore {
  private subs = new Set<(s: Source) => void>();
  current: Source;
  constructor(readonly fixtures: Record<Base, Uint8Array>, initial: Base = "baseline") {
    this.current = this.fixture(initial);
  }
  fixture(b: Base): Source { return { id: `testcard-${b}`, name: `testcard-${b}`, bytes: this.fixtures[b], fixture: b }; }

  /** Switch source. User images are saved to IndexedDB so batches/favourites can find them later. */
  private userPicked = false;
  /** Called by the picker so a slow startup restore can't override what the user just chose. */
  markPicked() { this.userPicked = true; }
  set(s: NewSource) {
    const full: Source = { ...s, id: s.id ?? (s.fixture ? `testcard-${s.fixture}` : sourceId(s.bytes)) };
    if (!full.fixture) void putSource({ id: full.id, name: full.name, note: full.note, bytes: full.bytes });
    localStorage.setItem(CURRENT, full.id);
    this.current = full;
    this.subs.forEach((f) => f(full));
  }
  subscribe(f: (s: Source) => void) { this.subs.add(f); }

  /** Look up any source by id (fixture or stored image). */
  async resolve(id: string): Promise<Source | undefined> {
    const fx = (Object.keys(this.fixtures) as Base[]).find((b) => `testcard-${b}` === id);
    if (fx) return this.fixture(fx);
    const s = await getSource(id);
    return s && { id: s.id, name: s.name, note: s.note, bytes: s.bytes };
  }

  /** Bring back the source that was current before a reload. */
  async restore() {
    const id = localStorage.getItem(CURRENT);
    if (!id || id === this.current.id) return;
    const s = await this.resolve(id);
    if (s && !this.userPicked) this.set(s);
  }
}

/**
 * Source picker: file button, test-card buttons, info line, and a banner for files that
 * carry an embedded recipe. Call `attachDrop(view)` to accept drops on a whole view.
 */
export function sourcePicker(store: SourceStore, onRecipe: (rf: RecipeFile) => void, onPicked?: () => void) {
  /** The user chose a new source (file, paste, drop, test card). */
  const pick = (s: NewSource) => { store.markPicked(); store.set(s); onPicked?.(); };
  const info = el("div", { class: "source-info" });
  const banner = el("div", { class: "banner", hidden: "" });
  const fileIn = el("input", { type: "file", accept: "image/*,.json", hidden: "" });
  const openBtn = el("button", { class: "chip action" }, "Open image…");
  openBtn.onclick = () => fileIn.click();
  fileIn.onchange = () => { if (fileIn.files?.[0]) void openFile(fileIn.files[0]); fileIn.value = ""; };
  const fixtureBtns = (["baseline", "restart", "progressive"] as Base[]).map((b) => {
    const btn = el("button", { class: "chip" }, b);
    btn.onclick = () => { banner.hidden = true; pick(store.fixture(b)); };
    return btn;
  });

  function refresh(s: Source) {
    const f = frame(s.bytes, parse(s.bytes).segments);
    info.replaceChildren(el("b", {}, s.name), " ",
      el("span", { class: "dim" }, `${s.bytes.length.toLocaleString()} bytes` + (f ? ` · ${f.width}×${f.height} · ${f.seg.name}` : "") + (s.note ? ` · ${s.note}` : "")));
    fixtureBtns.forEach((b) => b.classList.toggle("on", s.fixture === b.textContent));
  }
  store.subscribe(refresh);
  refresh(store.current);

  const flash = (msg: string) => { banner.replaceChildren(el("p", { class: "warn" }, msg)); banner.hidden = false; };

  async function openFile(f: File) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    const stem = f.name.replace(/\.[^.]+$/, "");
    banner.hidden = true;
    if (f.name.endsWith(".json")) {
      try { onRecipe(JSON.parse(new TextDecoder().decode(bytes)) as RecipeFile); }
      catch (e) { flash(`Not a recipe: ${(e as Error).message}`); }
      return;
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      const rf = extractRecipe(bytes);
      const previous = store.current;
      pick({ name: stem, bytes });
      if (rf) {
        // the file is now the source; offer to replay its recipe on the clean image instead
        const loadBtn = el("button", { class: "chip" }, `Apply its recipe to ${previous.name} instead`);
        loadBtn.onclick = () => { banner.hidden = true; store.set(previous); onRecipe(rf); };
        banner.replaceChildren(el("p", {}, `“${f.name}” is now the source. It also carries a glitch-jpeg recipe (${rf.layers.length} layers` +
          (rf.source ? `, made from ${rf.source}` : "") + ").") , loadBtn);
        banner.hidden = false;
      }
      return;
    }
    // not a JPEG: let the browser decode it and re-encode it as a baseline JPEG
    try {
      const bmp = await createImageBitmap(new Blob([bytes as BlobPart]));
      const c = document.createElement("canvas");
      c.width = bmp.width; c.height = bmp.height;
      c.getContext("2d")!.drawImage(bmp, 0, 0);
      const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", 0.9));
      if (!blob) throw new Error("encode failed");
      pick({ name: stem, bytes: new Uint8Array(await blob.arrayBuffer()), note: "re-encoded by the browser (q90)" });
    } catch (e) {
      flash(`Couldn't open ${f.name}: ${(e as Error).message}`);
    }
  }

  // Paste (Ctrl+V): image data from the clipboard, or an image URL as text.
  // Both pickers listen; only the one on the visible view acts.
  window.addEventListener("paste", (e) => {
    if (!ui.isConnected || ui.offsetParent === null) return;
    if ((e.target as HTMLElement).matches?.("input, textarea")) return;
    const cd = e.clipboardData;
    if (!cd) return;
    const file = [...cd.files].find((f) => f.type.startsWith("image/"));
    if (file) {
      e.preventDefault();
      const ext = file.type.split("/")[1] ?? "png";
      void openFile(new File([file], `pasted-${new Date().toTimeString().slice(0, 8).replace(/:/g, "")}.${ext}`, { type: file.type }));
      return;
    }
    const text = cd.getData("text/plain").trim();
    if (/^https?:\/\/\S+$/i.test(text)) {
      e.preventDefault();
      void fetch(text)
        .then(async (r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const blob = await r.blob();
          if (!blob.type.startsWith("image/")) throw new Error(`not an image (${blob.type || "unknown type"})`);
          const name = decodeURIComponent(new URL(text).pathname.split("/").pop() || "pasted-url");
          await openFile(new File([blob], name, { type: blob.type }));
        })
        .catch((err) => flash(`Couldn't load that URL: ${err.message}. Many sites block this (CORS); right-click the image → "Copy image" and paste that instead.`));
    }
  });

  function attachDrop(view: HTMLElement) {
    view.addEventListener("dragover", (e) => { e.preventDefault(); view.classList.add("dropping"); });
    view.addEventListener("dragleave", (e) => { if (e.target === view) view.classList.remove("dropping"); });
    view.addEventListener("drop", (e) => {
      e.preventDefault(); view.classList.remove("dropping");
      const f = e.dataTransfer?.files[0];
      if (f) void openFile(f);
    });
  }

  const ui = el("div", { class: "source-picker" },
    info,
    el("div", { class: "row" }, openBtn, fileIn, el("span", { class: "dim" }, "or drop / paste (Ctrl+V)")),
    el("div", { class: "row" }, el("span", { class: "dim" }, "test cards:"), ...fixtureBtns),
    banner);
  return { ui, attachDrop };
}
