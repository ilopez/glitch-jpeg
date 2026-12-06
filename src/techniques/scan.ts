// A. Entropy-coded data: the Huffman bitstream after SOS.
import { splice } from "../jpeg/parse";
import type { Technique } from "../engine/types";
import { firstScan, nextSafe, pctOf, replaceRandom, window } from "./util";

const CAT = "Entropy data (scan)";

const DESYNC =
  "The scan is one continuous Huffman bitstream. Nothing marks where one block ends and the next begins, " +
  "so the decoder only knows where it is by reading codes in order. ";
const DC_DRIFT =
  "Each block's DC value (its average brightness or colour) is stored as a difference from the previous block " +
  "of the same component. So one bad DC value shifts every block after it, which is why the colour cast below a hit is permanent.";

export const scanTechniques: Technique[] = [
  {
    id: "bitflip", title: "Single bit flip", category: CAT, base: "baseline",
    terms: ["bit rot", "desync", "colour drift", "smear"],
    params: [{ key: "at", label: "Position in scan (%)", min: 0, max: 100, step: 1, default: 12 }],
    why: (p) => DESYNC +
      `Flipping one bit about ${p.at}% of the way in makes the decoder read a different (or invalid) code there, ` +
      "so it takes the wrong number of bits and every later code is misaligned. " +
      "The blocks are stored in MCU order (left to right, top to bottom), so everything above the hit is untouched. " +
      "From the hit on, you see garbage blocks until the stream happens to fall back onto a real code boundary. " + DC_DRIFT,
    apply(st, p, rng) {
      const s = firstScan(st);
      const pos = rng.pick(window(st, s, p.at, p.at + 3));
      const bit = rng.int(0, 8);
      let nb = st.bytes[pos] ^ (1 << bit);
      if (nb === 0xff) nb = st.bytes[pos] ^ 1;
      const out = st.bytes.slice(); out[pos] = nb;
      return { bytes: out, changes: [{ segment: "SOS scan", offset: pos, before: st.bytes.slice(pos, pos + 1), after: out.slice(pos, pos + 1), note: `bit ${bit} flipped, ${pctOf(s, pos)}` }] };
    },
  },
  {
    id: "sprinkle", title: "Random byte sprinkle (classic databending)", category: CAT, base: "baseline",
    weight: 1.5,
    terms: ["databending", "block noise", "colour bands", "tearing"],
    params: [
      { key: "count", label: "Bytes replaced", min: 1, max: 60, step: 1, default: 12 },
      { key: "from", label: "From (%)", min: 0, max: 100, step: 1, default: 5 },
      { key: "to", label: "To (%)", min: 0, max: 100, step: 1, default: 95 },
    ],
    why: (p) => DESYNC +
      `With ${p.count} separate hits, each one knocks the decoder out of sync and produces a burst of nonsense coefficients. ` +
      "Those blocky textures are DCT basis patterns you are seeing directly. Then the stream eventually resyncs. " +
      "Every hit also adds another permanent DC offset, so the image turns into stacked bands of different colour casts: the stereotypical glitched-JPEG look. " + DC_DRIFT,
    apply(st, p, rng) {
      const s = firstScan(st);
      return replaceRandom(st, rng.sample(window(st, s, p.from, p.to), p.count), rng, "SOS scan", s);
    },
  },
  {
    id: "insert", title: "Insert bytes", category: CAT, base: "baseline",
    terms: ["slip", "shift", "horizontal displacement"],
    params: [
      { key: "at", label: "Position in scan (%)", min: 0, max: 100, step: 1, default: 40 },
      { key: "n", label: "Bytes inserted", min: 1, max: 64, step: 1, default: 6 },
    ],
    why: (p) => DESYNC +
      `Inserting ${p.n} bytes adds ${p.n * 8} extra bits. After a short burst of garbage the decoder lands back on valid codes, ` +
      "but every block after that point goes into the wrong MCU position. The rest of the image slides sideways and wraps onto the next row, " +
      "so the shift looks stepped or diagonal. It usually carries a DC colour offset too. " + DC_DRIFT,
    apply(st, p, rng) {
      const s = firstScan(st);
      const pos = rng.pick(window(st, s, p.at, p.at + 3));
      const ins = Uint8Array.from({ length: p.n }, () => rng.byte());
      return { bytes: splice(st.bytes, pos, 0, ins), changes: [{ segment: "SOS scan", offset: pos, before: new Uint8Array(), after: ins, note: `${p.n} bytes inserted, ${pctOf(s, pos)}` }] };
    },
  },
  {
    id: "delete", title: "Delete a chunk", category: CAT, base: "baseline",
    weight: 0.6,
    terms: ["slip", "jump cut", "missing rows"],
    params: [
      { key: "at", label: "Position in scan (%)", min: 0, max: 100, step: 1, default: 40 },
      { key: "n", label: "Bytes deleted", min: 1, max: 40000, step: 100, default: 4000 },
    ],
    why: (p) =>
      `Deleting ${p.n} bytes deletes the blocks they encoded. Once the decoder resyncs, it puts the later blocks earlier than they belong, ` +
      "so the content jumps. Material from further down the image shows up early, with a visible seam. " +
      "The decoder then runs out of data before the bottom of the frame, and the missing blocks come out mid-grey (all coefficients zero).",
    apply(st, p, rng) {
      const s = firstScan(st);
      const a = rng.pick(window(st, s, p.at, p.at + 3));
      const b = nextSafe(st, s, Math.min(a + p.n, s.scan!.end - 2));
      return { bytes: splice(st.bytes, a, b - a), changes: [{ segment: "SOS scan", offset: a, before: st.bytes.slice(a, b), after: new Uint8Array(), note: `${b - a} bytes removed, ${pctOf(s, a)}` }] };
    },
  },
  {
    id: "repeat", title: "Repeat a chunk", category: CAT, base: "baseline",
    weight: 1.3,
    terms: ["stutter", "echo", "duplication"],
    params: [
      { key: "at", label: "Position in scan (%)", min: 0, max: 100, step: 1, default: 38 },
      { key: "n", label: "Chunk size (bytes)", min: 16, max: 40000, step: 100, default: 6000 },
      { key: "times", label: "Repeats", min: 1, max: 8, step: 1, default: 1 },
    ],
    why: (p) =>
      `Copying a run of bytes right after itself (${p.times}×) makes the decoder decode the same blocks again. ` +
      "A stretch of the image repeats, wrapped across MCU rows, and everything after it is pushed later, so the bottom gets cut off. " +
      "The DC predictor carries over across each seam, so every copy tends to have its own colour offset.",
    apply(st, p, rng) {
      const s = firstScan(st);
      const a = rng.pick(window(st, s, p.at, p.at + 3));
      const b = nextSafe(st, s, Math.min(a + p.n, s.scan!.end - 2));
      const chunk = st.bytes.slice(a, b);
      const ins = new Uint8Array(chunk.length * p.times);
      for (let i = 0; i < p.times; i++) ins.set(chunk, i * chunk.length);
      return { bytes: splice(st.bytes, b, 0, ins), changes: [{ segment: "SOS scan", offset: b, before: new Uint8Array(), after: ins, note: `bytes ${a}–${b} repeated ${p.times}×` }] };
    },
  },
  {
    id: "swap-chunks", title: "Swap two chunks", category: CAT, base: "baseline",
    weight: 1.3,
    terms: ["shuffle", "patchwork", "displacement"],
    params: [
      { key: "a", label: "Chunk A at (%)", min: 0, max: 100, step: 1, default: 22 },
      { key: "b", label: "Chunk B at (%)", min: 0, max: 100, step: 1, default: 65 },
      { key: "n", label: "Chunk size (bytes)", min: 16, max: 30000, step: 100, default: 3000 },
    ],
    why: () =>
      "Two regions of the bitstream trade places, so two horizontal stretches of the image trade places. " +
      "Each chunk boundary lands in the middle of a code, so every seam is a desync point with a short garbage burst and a DC colour shift.",
    apply(st, p, rng) {
      const s = firstScan(st);
      let a1 = rng.pick(window(st, s, Math.min(p.a, p.b), Math.min(p.a, p.b) + 2));
      let a2 = rng.pick(window(st, s, Math.max(p.a, p.b), Math.max(p.a, p.b) + 2));
      const b1 = nextSafe(st, s, Math.min(a1 + p.n, a2 - 1));
      const b2 = nextSafe(st, s, Math.min(a2 + p.n, s.scan!.end - 2));
      const d = st.bytes;
      const A = d.slice(a1, b1), B = d.slice(a2, b2);
      const out = new Uint8Array(d.length);
      let o = 0;
      for (const part of [d.subarray(0, a1), B, d.subarray(b1, a2), A, d.subarray(b2)]) { out.set(part, o); o += part.length; }
      return { bytes: out, changes: [
        { segment: "SOS scan", offset: a1, before: A, after: B, note: "chunk A replaced by B" },
        { segment: "SOS scan", offset: a2, before: B, after: A, note: "chunk B replaced by A" },
      ] };
    },
  },
  {
    id: "truncate", title: "Truncate (early EOI)", category: CAT, base: "baseline",
    weight: 0.25,
    terms: ["truncation", "incomplete download", "grey fill"],
    params: [{ key: "at", label: "Cut at (%)", min: 1, max: 99, step: 1, default: 60 }],
    why: (p) =>
      `The scan ends ${100 - p.at}% early. The decoder pads the missing bits and decodes the rest as all-zero coefficients. ` +
      "A block with only zeros comes out of the inverse DCT flat. After the +128 level shift that's Y=Cb=Cr=128, which converts to RGB grey (128,128,128). " +
      "It's the same thing you see on a half-loaded image.",
    apply(st, p) {
      const s = firstScan(st);
      const cut = nextSafe(st, s, s.scan!.start + Math.floor(((s.scan!.end - s.scan!.start) * p.at) / 100));
      const eoi = Uint8Array.of(0xff, 0xd9);
      const out = new Uint8Array(cut + 2); out.set(st.bytes.subarray(0, cut)); out.set(eoi, cut);
      return { bytes: out, changes: [{ segment: "SOS scan → EOI", offset: cut, before: st.bytes.slice(cut), after: eoi, note: `${st.bytes.length - cut} bytes cut, EOI appended` }] };
    },
  },
];
