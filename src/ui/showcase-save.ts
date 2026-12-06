// Dev-only writes to public/showcase/ through the Vite plugin in vite.config.ts.
import { run } from "../engine/apply";
import { embedRecipe } from "../engine/recipe";
import type { Recipe } from "../engine/types";
import { TECHNIQUES } from "../techniques";
import type { Source } from "./source";

export const canSaveShowcase = import.meta.env.DEV;

/** Default title from the layer names, e.g. "Scale chroma quantizers + Insert bytes". */
export const autoTitle = (recipe: Recipe) =>
  recipe.filter((L) => !L.off).map((L) => TECHNIQUES.get(L.technique)?.title ?? L.technique).join(" + ") || "Untitled";

/** Render the recipe on the source and save final + source + recipe. Returns the entry id. */
export async function saveShowcase(source: Source, recipe: Recipe, title: string, note?: string): Promise<{ id: string; path: string }> {
  if (!recipe.some((L) => !L.off)) throw new Error("add at least one layer first");
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "piece";
  const created = new Date().toISOString();
  // local date + slug + short random suffix, so one-click saves never collide
  const id = `${new Date().toLocaleDateString("sv")}-${slug}-${Math.random().toString(36).slice(2, 6)}`;
  const layers = structuredClone(recipe);
  const final = embedRecipe(run(source.bytes, layers).at(-1)!.bytes, { layers, source: source.name, created });
  const r = await fetch("/__showcase", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id, title, note: note || undefined, sourceName: source.name, created, recipe: layers,
      final: b64(final), source: b64(source.bytes) }),
  });
  const res = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(res.error ?? `HTTP ${r.status}`);
  return { id, path: res.path };
}

export async function deleteShowcase(id: string) {
  await fetch(`/__showcase?id=${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function renameShowcase(id: string, title: string, note?: string) {
  const r = await fetch(`/__showcase?id=${encodeURIComponent(id)}`, {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ title, note }),
  });
  if (!r.ok) throw new Error(`rename failed (${r.status})`);
}

function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
