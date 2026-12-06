import { parse } from "../jpeg/parse";
import { Rng } from "../jpeg/rng";
import { TECHNIQUES } from "../techniques";
import type { Layer, Recipe, Stage } from "./types";

export function initialStage(bytes: Uint8Array): Stage {
  return { bytes, parsed: parse(bytes), trail: [] };
}

export function defaults(id: string): Record<string, number> {
  const t = TECHNIQUES.get(id);
  if (!t) throw new Error(`unknown technique ${id}`);
  return Object.fromEntries(t.params.map((p) => [p.key, p.default]));
}

/**
 * Apply one layer. Never throws: a layer that is off, or that can't apply to this
 * input (e.g. needs a progressive file), passes the bytes through and records why.
 */
export function applyLayer(stage: Stage, layer: Layer): Stage {
  const t = TECHNIQUES.get(layer.technique);
  const params = t ? { ...defaults(layer.technique), ...layer.params } : layer.params;
  const base = { layer, title: t?.title ?? layer.technique, terms: t?.terms ?? [], changes: [] };
  if (!t) return { ...stage, trail: [...stage.trail, { ...base, why: "", skipped: "error", error: `unknown technique ${layer.technique}` }] };
  if (layer.off) return { ...stage, trail: [...stage.trail, { ...base, why: "", skipped: "off" }] };
  try {
    const { bytes, changes } = t.apply(stage, params, new Rng(layer.seed));
    return { bytes, parsed: parse(bytes), trail: [...stage.trail, { ...base, why: t.why(params, stage), changes }] };
  } catch (e) {
    return { ...stage, trail: [...stage.trail, { ...base, why: "", skipped: "error", error: (e as Error).message ?? String(e) }] };
  }
}

/** All intermediate stages: stages[0] is the input, stages[i+1] is after recipe[i]. */
export function run(input: Uint8Array, recipe: Recipe): Stage[] {
  const stages = [initialStage(input)];
  for (const layer of recipe) stages.push(applyLayer(stages[stages.length - 1], layer));
  return stages;
}
