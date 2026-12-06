// B. Quantization (DQT) and D. Huffman (DHT) table edits.
import { huffTables, quantTables, zz, ZIGZAG } from "../jpeg/parse";
import type { Change, Stage, Technique } from "../engine/types";

const DQT = "Quantization tables (DQT)";
const DHT = "Huffman tables (DHT)";

/** AC luma symbol pairs, from very common to rare; the last differs in size. */
const AC_PAIRS: [number, number][] = [[0x01, 0x11], [0x21, 0x31], [0x41, 0x51], [0x01, 0x02]];

const DEQUANT = "During decoding, each coefficient is multiplied by its quantizer: value = stored × Q[k]. ";

function editQuant(st: Stage, table: number, fn: (k: number, q: number) => number, note: string) {
  const out = st.bytes.slice();
  const changes: Change[] = [];
  for (const t of quantTables(st.bytes, st.parsed.segments)) {
    if (t.id !== table || t.precision !== 0) continue;
    const at = t.valuesAt;
    for (let k = 0; k < 64; k++) out[at + k] = Math.max(1, Math.min(255, Math.round(fn(k, out[at + k]))));
    changes.push({ segment: `DQT table ${table}`, offset: at, before: st.bytes.slice(at, at + 64), after: out.slice(at, at + 64), note });
  }
  if (!changes.length) throw new Error(`no 8-bit quant table ${table}`);
  return { bytes: out, changes };
}

function swapSymbols(st: Stage, cls: number, id: number, a: number, b: number, label: string) {
  const t = huffTables(st.bytes, st.parsed.segments).find((h) => h.cls === cls && h.id === id);
  if (!t) throw new Error(`no Huffman table class ${cls} id ${id}`);
  const syms = Array.from(st.bytes.subarray(t.symbols, t.symbols + t.n));
  const i = syms.indexOf(a), j = syms.indexOf(b);
  if (i < 0 || j < 0) throw new Error(`symbols not in table`);
  const out = st.bytes.slice();
  out[t.symbols + i] = b; out[t.symbols + j] = a;
  const lo = t.symbols + Math.min(i, j), hi = t.symbols + Math.max(i, j) + 1;
  return { bytes: out, changes: [{ segment: label, offset: lo, before: st.bytes.slice(lo, hi), after: out.slice(lo, hi), note: `symbol 0x${a.toString(16).padStart(2, "0")} ↔ 0x${b.toString(16).padStart(2, "0")}` }] };
}

export const tableTechniques: Technique[] = [
  {
    id: "dqt-luma-dc", title: "Boost luma DC quantizer", category: DQT, base: "baseline",
    weight: 1.3,
    terms: ["contrast blowout", "posterize", "tile mosaic"],
    params: [{ key: "factor", label: "Q[0] multiplier", min: 0.1, max: 30, step: 0.1, default: 6 }],
    why: (p) => DEQUANT +
      `The encoder divided each block's DC (its average brightness) by Q[0], and now the decoder multiplies it back by ${p.factor}× that. ` +
      "Every block's distance from mid-grey gets exaggerated, so dark blocks go black and light blocks go white, and the 8×8 grid shows as a mosaic. " +
      "The AC detail is untouched, so edges still show inside the blown-out tiles. A factor below 1 does the opposite and fades everything toward grey.",
    apply: (st, p) => editQuant(st, 0, (k, q) => (k === 0 ? q * p.factor : q), `Q[0] ×${p.factor}`),
  },
  {
    id: "dqt-luma-ac", title: "Scale luma AC quantizers", category: DQT, base: "baseline",
    terms: ["ringing", "crosshatch", "oversharpen", "mosquito noise"],
    params: [{ key: "factor", label: "Q[1..63] multiplier", min: 0.05, max: 20, step: 0.05, default: 5 }],
    why: (p) => DEQUANT +
      `All 63 AC coefficients (texture and edge detail) are scaled by ${p.factor}×. ` +
      "Above 1, edges overshoot into bright and dark halos, and the cosine patterns show up as crosshatching inside each 8×8 block. " +
      "Flat areas, where every AC coefficient was 0, stay clean, so the effect maps where the detail is. " +
      "Below 1, detail drains away until each block is a flat tile of its average.",
    apply: (st, p) => editQuant(st, 0, (k, q) => (k ? q * p.factor : q), `Q[1..63] ×${p.factor}`),
  },
  {
    id: "dqt-spike", title: "Spike a single frequency", category: DQT, base: "baseline",
    weight: 1.3,
    terms: ["basis function", "stripes", "pattern overlay"],
    params: [
      { key: "row", label: "Vertical frequency (row)", min: 0, max: 7, step: 1, default: 0 },
      { key: "col", label: "Horizontal frequency (col)", min: 0, max: 7, step: 1, default: 3 },
      { key: "value", label: "Quantizer value", min: 1, max: 255, step: 1, default: 255 },
    ],
    why: (p) => DEQUANT +
      `Only one quantizer is changed: row ${p.row}, column ${p.col} of the 8×8 grid (zigzag index ${zz(p.row, p.col)}), set to ${p.value}. ` +
      `That's a cosine with ${p.col / 2} cycles across and ${p.row / 2} down per block. ` +
      "Wherever that coefficient was non-zero, its pattern gets stamped into the block. You are looking at one DCT basis function directly.",
    apply: (st, p) => {
      const k = zz(p.row, p.col);
      return editQuant(st, 0, (i, q) => (i === k ? p.value : q), `Q[${k}] (${ZIGZAG[k]}) = ${p.value}`);
    },
  },
  {
    id: "dqt-chroma", title: "Scale chroma quantizers", category: DQT, base: "baseline",
    weight: 1.3,
    terms: ["oversaturation", "colour bleed", "neon"],
    params: [{ key: "factor", label: "Multiplier", min: 0, max: 12, step: 0.1, default: 4 }],
    why: (p) => DEQUANT +
      `Table 1 is shared by Cb and Cr. Scaling it by ${p.factor}× scales every colour-difference coefficient, so saturation blows up and clips (or fades to grey below 1). ` +
      "Chroma is stored at half resolution (4:2:0), so the damage shows as 16×16 colour blocks that bleed past sharp luma edges.",
    apply: (st, p) => editQuant(st, 1, (_k, q) => q * p.factor, `all ×${p.factor}`),
  },
  {
    id: "dht-ac-swap", title: "Swap two AC run/size symbols", category: DHT, base: "baseline",
    terms: ["coefficient scramble", "texture shuffle", "desync"],
    params: [{ key: "pair", label: "Pair (0 common … 2 rare, 3 diff. size)", min: 0, max: 3, step: 1, default: 0 }],
    why: (p) => {
      const [a, b] = AC_PAIRS[p.pair];
      const head =
        "An AC symbol is one byte, RRRRSSSS. R is how many zero coefficients to skip, and S is how many extra bits follow for the value. " +
        `This swaps 0x${a.toString(16).padStart(2, "0")} (run ${a >> 4}, size ${a & 15}) with 0x${b.toString(16).padStart(2, "0")} (run ${b >> 4}, size ${b & 15}). `;
      if ((a & 15) !== (b & 15))
        return head + "The sizes differ, so the decoder reads the wrong number of value bits at the very first use, and the stream desyncs right away.";
      return head +
        "The sizes match, so each individual read is the right length. But the runs differ, so coefficients land at the wrong zigzag positions (wrong frequencies). " +
        "When the extra run pushes the position past 63, the decoder ends the block early, and the leftover bits get read as the next block's DC, so it desyncs after all. " +
        "How often that happens depends on how common the symbol is: swap a common pair and the image falls apart, swap a rare pair and you get only a few scrambled blocks.";
    },
    apply: (st, p) => { const [a, b] = AC_PAIRS[p.pair]; return swapSymbols(st, 1, 0, a, b, "DHT AC luma"); },
  },
  {
    id: "dht-dc-desync", title: "Swap DC size categories (desync)", category: DHT, base: "baseline",
    weight: 0.4,
    terms: ["desync", "colour drift", "garbage"],
    params: [],
    why: () =>
      "A DC symbol gives the bit length (category) of the DC difference that follows it. Swap categories 3 and 4, and the decoder reads 4 bits where 3 were written, and the reverse. " +
      "The bitstream misaligns at the first block that uses either one, which is almost right away. " +
      "Compare this with the AC swap: the same kind of table edit, but every block uses a DC symbol, so the damage is guaranteed and immediate.",
    apply: (st) => swapSymbols(st, 0, 0, 0x03, 0x04, "DHT DC luma"),
  },
];
