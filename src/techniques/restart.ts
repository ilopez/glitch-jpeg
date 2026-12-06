// Restart markers (DRI + RSTn) and how they contain damage.
import { splice } from "../jpeg/parse";
import type { Technique } from "../engine/types";
import { firstScan, replaceRandom, window } from "./util";

const CAT = "Restart markers (DRI/RST)";

function rstOffsets(d: Uint8Array, start: number, end: number): number[] {
  const out: number[] = [];
  for (let p = start; p < end - 1; p++) if (d[p] === 0xff && d[p + 1] >= 0xd0 && d[p + 1] <= 0xd7) out.push(p);
  return out;
}

export const restartTechniques: Technique[] = [
  {
    id: "rst-sprinkle", title: "Byte sprinkle with restart markers", category: CAT, base: "restart",
    terms: ["contained damage", "resync", "banding", "RST"],
    params: [{ key: "count", label: "Bytes replaced", min: 1, max: 60, step: 1, default: 12 }],
    why: () =>
      "This file has a DRI (restart interval) of one MCU row, with an RSTn marker between rows. " +
      "At each RST the decoder resets both its bit reader and the DC predictors to zero. " +
      "So the same random corruption that ruins the rest of a normal JPEG stays inside single 16-px stripes. " +
      "Each stripe ends cleanly at the next marker, and there's no lasting colour drift. Compare this with the plain byte sprinkle.",
    apply(st, p, rng) {
      const s = firstScan(st);
      const d = st.bytes;
      const pos = window(st, s, 0, 100).filter((q) => d[q - 2] !== 0xff && d[q + 2] !== 0xff);
      return replaceRandom(st, rng.sample(pos, p.count), rng, "SOS scan", s);
    },
  },
  {
    id: "rst-drop", title: "Delete one restart interval", category: CAT, base: "restart",
    weight: 0.5,
    terms: ["row drop", "skip", "resync", "decoder-dependent"],
    params: [{ key: "row", label: "MCU row", min: 1, max: 62, step: 1, default: 32 }],
    why: (p) =>
      `The bytes between two RST markers are exactly one 16-px MCU row (row ${p.row}). Removing them breaks the RST0…RST7 numbering. ` +
      "libjpeg sees the out-of-sequence marker and has to guess how to realign. Depending on the decoder, the missing row is filled grey " +
      "or everything below moves up one row. This is a good one to compare across browsers.",
    apply(st, p) {
      const s = firstScan(st);
      const r = rstOffsets(st.bytes, s.scan!.start, s.scan!.end);
      if (r.length < 2) throw new Error("no restart markers in this file (use a DRI-encoded JPEG)");
      const k = Math.min(Math.max(p.row - 1, 0), r.length - 2);
      const a = r[k], b = r[k + 1];
      return { bytes: splice(st.bytes, a, b - a), changes: [{ segment: "SOS scan", offset: a, before: st.bytes.slice(a, b), after: new Uint8Array(), note: `interval starting at RST${st.bytes[a + 1] - 0xd0} removed` }] };
    },
  },
];
