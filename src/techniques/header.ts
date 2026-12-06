// C. Frame header (SOF), E. markers / colour space, F. progressive scans.
import { describeScan, frame, scanHeader, splice } from "../jpeg/parse";
import type { Stage, Technique } from "../engine/types";
import { replaceRandom, scans, window } from "./util";

const SOF = "Frame header (SOF)";
const MARK = "Markers & colour space";
const PROG = "Progressive scans";

function needFrame(st: Stage) {
  const f = frame(st.bytes, st.parsed.segments);
  if (!f) throw new Error("no SOF segment");
  return f;
}

function patch(st: Stage, at: number, bytes: number[], segment: string, note: string) {
  const out = st.bytes.slice();
  out.set(bytes, at);
  return { bytes: out, changes: [{ segment, offset: at, before: st.bytes.slice(at, at + bytes.length), after: out.slice(at, at + bytes.length), note }] };
}

export const headerTechniques: Technique[] = [
  {
    id: "sof-width", title: "Change width", category: SOF, base: "baseline",
    weight: 1.5,
    terms: ["shear", "skew", "diagonal tear", "stride error"],
    params: [{ key: "width", label: "Width (px)", min: 16, max: 2048, step: 1, default: 1040 }],
    why(p, input) {
      const f = needFrame(input);
      const mcuW = 8 * Math.max(...f.components.map((c) => c.h));
      const realCols = Math.ceil(f.width / mcuW), cols = Math.ceil(p.width / mcuW);
      const crop = cols * mcuW - p.width;
      const head =
        `The scan data is unchanged. Only the width field goes from ${f.width} to ${p.width} px. The decoder lays out the scan in ${mcuW}-px-wide MCUs, ` +
        `so what matters is ceil(width / ${mcuW}): ${realCols} MCU columns in the real data, ${cols} now. `;
      const shear = cols === realCols
        ? "That's the same number of columns, so rows wrap exactly where they did before and there is no shear. "
        : `Each row now ${cols > realCols ? `takes ${cols - realCols} MCU(s) from the start of the next row` : `gives its last ${realCols - cols} MCU(s) to the next row`}, ` +
          "so the offset builds down the image and the picture leans diagonally, like raw pixels read with the wrong stride. " +
          `Any width from ${(cols - 1) * mcuW + 1} to ${cols * mcuW} gives this exact same lean. `;
      const tail = crop
        ? `Within that range, the width only sets how much of the last MCU column gets shown: ${crop} px of it is decoded but cropped off the right edge.`
        : "The width is an exact multiple of the MCU size, so nothing is cropped.";
      return head + shear + tail;
    },
    apply(st, p) {
      const f = needFrame(st);
      const w = Math.max(1, Math.min(65535, Math.round(p.width)));
      return patch(st, f.widthAt, [w >> 8, w & 255], "SOF width", `${f.width} → ${w}`);
    },
  },
  {
    id: "sof-height", title: "Change height", category: SOF, base: "baseline",
    weight: 0.4,
    terms: ["crop", "grey fill", "overscan"],
    params: [{ key: "height", label: "Height (px)", min: 16, max: 2048, step: 1, default: 1280 }],
    why(p, input) {
      const f = needFrame(input);
      return p.height >= f.height
        ? `The height field goes from ${f.height} to ${p.height} px, but the scan only holds ${f.height} px of rows. The decoder runs out of data for the extra ${p.height - f.height} px, so that area is filled the way truncated data is: mid-grey, or whatever the decoder uses as padding.`
        : `The height field goes from ${f.height} to ${p.height} px. The decoder stops early and ignores the leftover scan data, so this is a clean crop at the bottom. Height is the one header field that's safe to lower.`;
    },
    apply(st, p) {
      const f = needFrame(st);
      const h = Math.max(1, Math.min(65535, Math.round(p.height)));
      return patch(st, f.heightAt, [h >> 8, h & 255], "SOF height", `${f.height} → ${h}`);
    },
  },
  {
    id: "sof-y-qtable", title: "Point luma at the chroma quant table", category: SOF, base: "baseline",
    terms: ["wrong table", "contrast shift", "texture boost"],
    params: [],
    why: () =>
      "Each SOF component entry names its quantization table (Tq). Pointing Y at table 1, the chroma table with its much larger values, " +
      "means luma coefficients get multiplied by the wrong numbers. It's like the DQT boosts, but with the shape of the chroma table: " +
      "block brightness gets pushed around and texture gets amplified. How visible this is depends on the encoder quality. " +
      "At quality 90 the two tables are fairly close, so on this fixture it's subtle; on a low-quality JPEG the chroma table is much coarser and the effect is strong.",
    apply(st) {
      const f = needFrame(st);
      return patch(st, f.components[0].at + 2, [1], "SOF Y.Tq", "table 0 → 1");
    },
  },
  {
    id: "sof-sampling", title: "Wrong luma sampling factor", category: SOF, base: "baseline",
    weight: 0.4,
    terms: ["MCU mismatch", "mosaic", "scramble"],
    params: [],
    why: () =>
      "An MCU (minimum coded unit) is defined by the sampling factors. With Y at 2×2, each MCU holds 4 Y blocks, 1 Cb and 1 Cr, covering 16×16 px. " +
      "Claiming Y is 1×1 makes the decoder expect 1 Y, 1 Cb and 1 Cr per 8×8 MCU. The bitstream still decodes in sync, " +
      "but nearly every block is assigned to the wrong component and position. Luma blocks become colour, colour becomes luma, and the image is reassembled as a scrambled mosaic.",
    apply(st) {
      const f = needFrame(st);
      return patch(st, f.components[0].at + 1, [0x11], "SOF Y sampling", `${f.components[0].h}×${f.components[0].v} → 1×1`);
    },
  },
  {
    id: "adobe-rgb", title: "Claim RGB instead of YCbCr (Adobe APP14)", category: MARK, base: "baseline",
    weight: 1.2,
    terms: ["colour space confusion", "green/purple cast", "false colour"],
    params: [],
    why: () =>
      "The pixel data is YCbCr. Removing the JFIF APP0 marker (which forces YCbCr) and adding an Adobe APP14 marker with transform=0 " +
      "tells the decoder the three channels are already R, G and B, so no colour conversion runs. " +
      "So Y (brightness) becomes the red channel, Cb becomes green and Cr becomes blue. In neutral areas Cb=Cr=128, so green and blue sit at half intensity: " +
      "black turns teal (0,128,128), white turns salmon pink (255,128,128) and mid-grey stays grey. Saturated colours shift into odd pastels.",
    apply(st) {
      const segs = st.parsed.segments;
      const app0 = segs.find((s) => s.name === "APP0");
      const adobe = Uint8Array.of(0xff, 0xee, 0x00, 0x0e, 0x41, 0x64, 0x6f, 0x62, 0x65, 0x00, 0x64, 0, 0, 0, 0, 0);
      let out = st.bytes;
      const changes = [];
      if (app0) {
        changes.push({ segment: "APP0 (JFIF)", offset: app0.start, before: out.slice(app0.start, app0.end), after: new Uint8Array(), note: "removed" });
        out = splice(out, app0.start, app0.end - app0.start);
      }
      out = splice(out, 2, 0, adobe);
      changes.push({ segment: "APP14 (Adobe)", offset: 2, before: new Uint8Array(), after: adobe, note: "inserted, transform = 0 (RGB)" });
      return { bytes: out, changes };
    },
  },
  {
    id: "prog-dc", title: "Corrupt the DC scan only", category: PROG, base: "progressive",
    terms: ["colour blocks", "per-pass damage"],
    params: [{ key: "count", label: "Bytes replaced", min: 1, max: 40, step: 1, default: 6 }],
    why: () =>
      "A progressive JPEG stores the image in several scans: first the DC (block averages) for every component, then bands of AC frequencies, then refinement bits. " +
      "Damaging only the first scan corrupts block averages, which gives blotchy 8×8 colour and brightness errors. " +
      "The later AC scans still decode correctly, so crisp edges and texture are drawn on top of the wrong colours.",
    apply(st, p, rng) {
      const s = scans(st)[0];
      return replaceRandom(st, rng.sample(window(st, s, 0, 100), p.count), rng, `SOS #1 (${describeScan(scanHeader(st.bytes, s))})`, s);
    },
  },
  {
    id: "prog-ac", title: "Corrupt one luma AC scan", category: PROG, base: "progressive",
    terms: ["texture noise", "detail corruption", "per-pass damage"],
    params: [{ key: "count", label: "Bytes replaced", min: 1, max: 40, step: 1, default: 6 }],
    why: () =>
      "Only the scan carrying low-frequency luma AC gets damaged. Block averages and colour come from scans that weren't touched, " +
      "so overall colour and layout survive, while texture inside blocks turns to DCT-pattern noise from the hit onward. " +
      "In progressive mode, damage to a scan only affects the coefficients that scan carries.",
    apply(st, p, rng) {
      const s = scans(st).find((x) => { const h = scanHeader(st.bytes, x); return h.comps.length === 1 && h.comps[0] === 1 && h.ss === 1 && h.ah === 0; });
      if (!s) throw new Error("no first luma AC scan (needs a progressive JPEG)");
      return replaceRandom(st, rng.sample(window(st, s, 0, 100), p.count), rng, `SOS (${describeScan(scanHeader(st.bytes, s))})`, s);
    },
  },
  {
    id: "prog-chroma-ac-swap", title: "Swap Cb/Cr detail scans", category: PROG, base: "progressive",
    terms: ["channel swap", "chroma texture", "subtle"],
    params: [],
    why: () =>
      "The obvious way to swap Cb and Cr is to reorder or relabel the components in a baseline file, but libjpeg-turbo (used by Chrome and Firefox) rejects that outright: " +
      "an interleaved scan has to list its components in frame order. A progressive file sends each chroma channel's AC (detail) in its own single-component scan, " +
      "so the component ID byte in those scan headers can be swapped. Cb's detail is decoded into Cr and the reverse, while the DC scan (block averages) is left alone. " +
      "So the overall colours stay correct and only colour texture at edges trades places. It's a useful demonstration that most colour information lives in DC.",
    apply(st) {
      const out = st.bytes.slice();
      const changes = [];
      for (const s of scans(st)) {
        const h = scanHeader(st.bytes, s);
        if (h.comps.length !== 1 || h.ss === 0 || (h.comps[0] !== 2 && h.comps[0] !== 3)) continue;
        const at = s.payload + 1;
        out[at] = 5 - h.comps[0];
        changes.push({ segment: `SOS (${describeScan(h)})`, offset: at, before: st.bytes.slice(at, at + 1), after: out.slice(at, at + 1), note: `component ${h.comps[0]} → ${out[at]}` });
      }
      if (!changes.length) throw new Error("no single-component chroma AC scans (needs a progressive JPEG)");
      return { bytes: out, changes };
    },
  },
  {
    id: "prog-drop", title: "Drop the high-frequency luma scan", category: PROG, base: "progressive",
    weight: 0.5,
    terms: ["blur", "lost detail", "frozen load"],
    params: [],
    why: () =>
      "Removing a whole AC scan (header and data) is something the decoder can live with: those coefficients just stay zero. " +
      "The image gets softer exactly in the frequency band that scan carried. It looks like a progressive JPEG that stopped loading partway, frozen at an earlier pass.",
    apply(st) {
      const s = scans(st).find((x) => { const h = scanHeader(st.bytes, x); return h.comps.length === 1 && h.comps[0] === 1 && h.ss > 1 && h.ah === 0; });
      if (!s) throw new Error("no high-frequency luma scan (needs a progressive JPEG)");
      const a = s.start, b = s.scan!.end;
      return { bytes: splice(st.bytes, a, b - a), changes: [{ segment: `SOS (${describeScan(scanHeader(st.bytes, s))})`, offset: a, before: st.bytes.slice(a, b), after: new Uint8Array(), note: "whole scan removed" }] };
    },
  },
];
