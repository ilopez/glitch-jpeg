// Minimal JPEG segment parser. Tolerant: corrupted files (from earlier layers)
// return whatever segments could be read plus an `error`.

export const MARKER_NAMES: Record<number, string> = {
  0xd8: "SOI", 0xd9: "EOI", 0xc0: "SOF0", 0xc1: "SOF1", 0xc2: "SOF2",
  0xc4: "DHT", 0xdb: "DQT", 0xda: "SOS", 0xdd: "DRI", 0xfe: "COM",
};
for (let i = 0; i < 16; i++) MARKER_NAMES[0xe0 + i] = `APP${i}`;

export interface Segment {
  name: string;
  marker: number;
  start: number;   // offset of 0xFF
  payload: number; // first byte after the length field
  end: number;     // end of marker segment (exclusive). For SOS this is the header end.
  scan?: { start: number; end: number }; // entropy-coded data following an SOS
}

export interface Parsed {
  segments: Segment[];
  error?: string;
}

const isRst = (m: number) => m >= 0xd0 && m <= 0xd7;

export function parse(d: Uint8Array): Parsed {
  const segments: Segment[] = [];
  if (d[0] !== 0xff || d[1] !== 0xd8) return { segments, error: "missing SOI" };
  segments.push({ name: "SOI", marker: 0xd8, start: 0, payload: 2, end: 2 });
  let i = 2;
  while (i + 1 < d.length) {
    if (d[i] !== 0xff) return { segments, error: `expected marker at ${i}` };
    while (d[i + 1] === 0xff) i++;
    const m = d[i + 1];
    const name = MARKER_NAMES[m] ?? `FF${hex2(m)}`;
    if (m === 0xd9) {
      segments.push({ name, marker: m, start: i, payload: i + 2, end: i + 2 });
      return { segments };
    }
    if (i + 3 >= d.length) break;
    const len = (d[i + 2] << 8) | d[i + 3];
    const s: Segment = { name, marker: m, start: i, payload: i + 4, end: i + 2 + len };
    segments.push(s);
    i = s.end;
    if (m === 0xda) {
      let j = i;
      while (j + 1 < d.length && !(d[j] === 0xff && d[j + 1] !== 0 && !isRst(d[j + 1]))) j++;
      s.scan = { start: i, end: Math.min(j, d.length) };
      i = j;
    }
  }
  return { segments, error: "no EOI" };
}

export const hex2 = (n: number) => n.toString(16).toUpperCase().padStart(2, "0");

export function hex(b: Uint8Array, max = 24): string {
  const parts = Array.from(b.subarray(0, max), hex2);
  return parts.join(" ") + (b.length > max ? ` … (${b.length} bytes)` : "");
}

export const u16 = (d: Uint8Array, p: number) => (d[p] << 8) | d[p + 1];

export function splice(d: Uint8Array, start: number, deleteCount: number, insert: Uint8Array = new Uint8Array()) {
  const out = new Uint8Array(d.length - deleteCount + insert.length);
  out.set(d.subarray(0, start), 0);
  out.set(insert, start);
  out.set(d.subarray(start + deleteCount), start + insert.length);
  return out;
}

/** Offsets in [start,end) that can be changed without creating or breaking a marker / stuffed byte. */
export function safePositions(d: Uint8Array, start: number, end: number): number[] {
  const out: number[] = [];
  for (let p = start + 2; p < end - 2; p++) {
    if (d[p] !== 0xff && d[p - 1] !== 0xff && d[p + 1] !== 0x00 && d[p + 1] !== 0xff) out.push(p);
  }
  return out;
}

/** Zigzag index -> [row, col] in the 8x8 block. */
export const ZIGZAG: [number, number][] = (() => {
  const z: [number, number][] = [];
  for (let s = 0; s < 15; s++) {
    const cells: [number, number][] = [];
    for (let r = 0; r <= s; r++) if (r < 8 && s - r < 8) cells.push([r, s - r]);
    z.push(...(s % 2 ? cells : cells.reverse()));
  }
  return z;
})();
export const zz = (row: number, col: number) => ZIGZAG.findIndex(([r, c]) => r === row && c === col);

// ---- typed views of specific segments ----

export interface QTable { id: number; precision: number; valuesAt: number }
export function quantTables(d: Uint8Array, segs: Segment[]): QTable[] {
  const out: QTable[] = [];
  for (const s of segs.filter((x) => x.name === "DQT")) {
    let p = s.payload;
    while (p < s.end) {
      const pq = d[p] >> 4, id = d[p] & 15;
      out.push({ id, precision: pq, valuesAt: p + 1 });
      p += 1 + 64 * (pq + 1);
    }
  }
  return out;
}

export interface HTable { cls: number; id: number; counts: number; symbols: number; n: number }
export function huffTables(d: Uint8Array, segs: Segment[]): HTable[] {
  const out: HTable[] = [];
  for (const s of segs.filter((x) => x.name === "DHT")) {
    let p = s.payload;
    while (p < s.end) {
      let n = 0;
      for (let k = 1; k <= 16; k++) n += d[p + k];
      out.push({ cls: d[p] >> 4, id: d[p] & 15, counts: p + 1, symbols: p + 17, n });
      p += 17 + n;
    }
  }
  return out;
}

export interface Frame {
  seg: Segment; height: number; width: number; heightAt: number; widthAt: number;
  components: { id: number; h: number; v: number; tq: number; at: number }[];
}
export function frame(d: Uint8Array, segs: Segment[]): Frame | undefined {
  const s = segs.find((x) => x.marker >= 0xc0 && x.marker <= 0xc3);
  if (!s) return;
  const p = s.payload, n = d[p + 5];
  const components = Array.from({ length: n }, (_, i) => {
    const at = p + 6 + 3 * i;
    return { id: d[at], h: d[at + 1] >> 4, v: d[at + 1] & 15, tq: d[at + 2], at };
  });
  return { seg: s, heightAt: p + 1, widthAt: p + 3, height: u16(d, p + 1), width: u16(d, p + 3), components };
}

export interface ScanHeader { seg: Segment; comps: number[]; ss: number; se: number; ah: number; al: number }
export function scanHeader(d: Uint8Array, s: Segment): ScanHeader {
  const p = s.payload, n = d[p];
  const comps = Array.from({ length: n }, (_, i) => d[p + 1 + 2 * i]);
  const q = p + 1 + 2 * n;
  return { seg: s, comps, ss: d[q], se: d[q + 1], ah: d[q + 2] >> 4, al: d[q + 2] & 15 };
}
export const describeScan = (h: ScanHeader) =>
  `components [${h.comps.join(",")}], coefficients ${h.ss}–${h.se}` + (h.ah || h.al ? `, bits Ah=${h.ah} Al=${h.al}` : "");
