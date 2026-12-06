// Random recipes. Uses Math.random for *choosing* (the choices are recorded in the
// recipe); each layer's own seed makes the result exactly reproducible.
import { TECHNIQUE_LIST, TECHNIQUES } from "../techniques";
import { applyLayer, defaults, initialStage } from "./apply";
import type { Layer, Recipe, Stage } from "./types";

export const randomSeed = () => 1 + Math.floor(Math.random() * 99999);

/** Random value in the middle 60% of each parameter's range, snapped to its step. */
export function randomParams(id: string): Record<string, number> {
  const t = TECHNIQUES.get(id)!;
  const params = defaults(id);
  for (const p of t.params) {
    const v = p.min + (p.max - p.min) * (0.2 + 0.6 * Math.random());
    params[p.key] = +(Math.round(v / p.step) * p.step).toFixed(4);
  }
  return params;
}

/** Weighted pick: techniques that wipe most of the image (truncate etc.) come up less often. */
export function randomTechnique(exclude?: string): string {
  const pool = TECHNIQUE_LIST.filter((t) => t.id !== exclude);
  let r = Math.random() * pool.reduce((a, t) => a + (t.weight ?? 1), 0);
  for (const t of pool) if ((r -= t.weight ?? 1) <= 0) return t.id;
  return pool[pool.length - 1].id;
}

export function randomLayer(): Layer {
  const id = randomTechnique();
  return { technique: id, params: randomParams(id), seed: randomSeed() };
}

/**
 * Build a recipe layer by layer against the real input, rerolling any layer that would be
 * skipped (wrong file type, or structure already destroyed by an earlier layer).
 * `make(i)` proposes layer i; it is retried up to `tries` times.
 */
export function applicableRecipe(input: Uint8Array, n: number, make: (i: number) => Layer = () => randomLayer(), tries = 12): Recipe {
  let st: Stage = initialStage(input);
  const out: Recipe = [];
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < tries; k++) {
      const L = k === 0 ? make(i) : randomLayer();
      const next = applyLayer(st, L);
      if (!next.trail[next.trail.length - 1].skipped || k === tries - 1) { out.push(L); st = next; break; }
    }
  }
  return out;
}
