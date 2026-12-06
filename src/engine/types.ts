import type { Parsed } from "../jpeg/parse";
import type { Rng } from "../jpeg/rng";

/** One step in a recipe. Pure data, so recipes serialize to JSON. */
export interface Layer {
  technique: string;
  params: Record<string, number>;
  seed: number;
  /** Disabled layers pass their input through untouched. */
  off?: boolean;
}
export type Recipe = Layer[];

export interface Change {
  segment: string;     // human label, e.g. "SOS scan", "DQT table 0"
  offset: number;      // offset in the layer's INPUT bytes
  before: Uint8Array;
  after: Uint8Array;
  note?: string;
}

export interface Explanation {
  layer: Layer;
  title: string;
  terms: string[];
  why: string;
  changes: Change[];
  /** Set when the layer was skipped (off) or could not apply to its input. */
  skipped?: "off" | "error";
  error?: string;
}

/** What flows from layer to layer. Segments are re-parsed after every layer. */
export interface Stage {
  bytes: Uint8Array;
  parsed: Parsed;
  trail: Explanation[];
}

export interface ParamSpec {
  key: string; label: string; min: number; max: number; step: number; default: number;
}

export type Base = "baseline" | "restart" | "progressive";

export interface Technique {
  id: string;
  title: string;
  category: string;
  terms: string[];
  /** Which fixture Discover shows it on (some need restart markers or progressive scans). */
  base: Base;
  params: ParamSpec[];
  /** Relative chance of being picked by random generation (default 1). */
  weight?: number;
  /** Decoder-level explanation. May use params and the input file (e.g. its real width). */
  why: (p: Record<string, number>, input: Stage) => string;
  apply: (input: Stage, p: Record<string, number>, rng: Rng) => { bytes: Uint8Array; changes: Change[] };
}
