import { safePositions, type Segment } from "../jpeg/parse";
import type { Rng } from "../jpeg/rng";
import type { Change, Stage } from "../engine/types";

export function scans(st: Stage): Segment[] {
  return st.parsed.segments.filter((s) => s.name === "SOS" && s.scan);
}

export function firstScan(st: Stage): Segment {
  const s = scans(st)[0];
  if (!s?.scan) throw new Error("no scan data found");
  return s;
}

/** Safe positions inside a scan, restricted to a [from%, to%] window of its length. */
export function window(st: Stage, s: Segment, fromPct: number, toPct: number): number[] {
  const { start, end } = s.scan!;
  const len = end - start;
  const lo = start + (len * fromPct) / 100, hi = start + (len * toPct) / 100;
  return safePositions(st.bytes, start, end).filter((p) => p >= lo && p <= hi);
}

export const pctOf = (s: Segment, p: number) =>
  `${((100 * (p - s.scan!.start)) / (s.scan!.end - s.scan!.start)).toFixed(1)}% into scan`;

export function replaceRandom(st: Stage, positions: number[], rng: Rng, label: string, s: Segment) {
  const out = st.bytes.slice();
  const changes: Change[] = [];
  for (const p of positions.sort((a, b) => a - b)) {
    let b = rng.byte();
    if (b === out[p]) b = (b + 1) % 255;
    out[p] = b;
    changes.push({ segment: label, offset: p, before: st.bytes.slice(p, p + 1), after: out.slice(p, p + 1), note: pctOf(s, p) });
  }
  return { bytes: out, changes };
}

/** Next safe cut point at or after p (so we never split a FF 00 pair or a marker). */
export function nextSafe(st: Stage, s: Segment, p: number): number {
  const d = st.bytes;
  let q = Math.max(p, s.scan!.start + 1);
  while (q < s.scan!.end && (d[q - 1] === 0xff || d[q] === 0xff || d[q] === 0x00)) q++;
  return q;
}
