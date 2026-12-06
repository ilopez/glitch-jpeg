// Recipes travel inside exported JPEGs as a COM segment, so a file posted elsewhere can be
// dropped back in and replayed or remixed (if the site didn't strip metadata).
import { parse, splice } from "../jpeg/parse";
import type { Recipe } from "./types";

const PREFIX = "glitch-jpeg/1 ";

export interface RecipeFile { layers: Recipe; source?: string; created?: string }

export function embedRecipe(bytes: Uint8Array, rf: RecipeFile): Uint8Array {
  const body = new TextEncoder().encode(PREFIX + JSON.stringify(rf));
  if (body.length > 65533) throw new Error("recipe too large for a COM segment");
  const seg = new Uint8Array(4 + body.length);
  seg.set([0xff, 0xfe, (body.length + 2) >> 8, (body.length + 2) & 255]);
  seg.set(body, 4);
  return splice(bytes, 2, 0, seg); // right after SOI; decoders ignore COM
}

export function extractRecipe(bytes: Uint8Array): RecipeFile | null {
  const dec = new TextDecoder();
  for (const s of parse(bytes).segments) {
    if (s.name !== "COM") continue;
    const text = dec.decode(bytes.subarray(s.payload, s.end));
    if (!text.startsWith(PREFIX)) continue;
    try {
      const rf = JSON.parse(text.slice(PREFIX.length)) as RecipeFile;
      if (Array.isArray(rf.layers)) return rf;
    } catch { /* not ours */ }
  }
  return null;
}
