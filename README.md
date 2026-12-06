# glitch.jpeg

A browser toolkit for **JPEG glitch art** that explains itself. Every glitch is a
byte-level edit to a real JPEG file, and every one comes with an explanation from the
decoder's point of view: what changed in the file, and why the decoder turns that
change into the effect you see.

Everything runs client-side. The browser's own JPEG decoder renders the broken bytes,
so you see exactly what a browser does with them (and decoders do differ once a file
is invalid). There is no server and nothing is uploaded.

## Modes

- **Discover**: 24 techniques on a 1024×1024 test card, one at a time. Original next to
  glitched, a map of the file's segments with the changed bytes marked, the hex before
  and after, common glitch terms ("databending", "shear", "channel swap"…) and the
  decoder-level why. Every parameter has a slider and an exact number box.
- **Generate**: grids of random recipes (1, 2, 3, 5 or 1–4 layers) on your own image.
  Paste (Ctrl+V), drop or open a file. Every batch is kept in history (`[` `]`),
  ☆ saves favourites, "⟳ more" makes variations. Click any image to step through its
  stages in a lightbox; Esc twice returns to the grid at the same scroll position.
- **Create**: a layer stack. Reorder, toggle, duplicate, reroll the technique / params /
  seed of any layer, and inspect each layer's byte changes on its actual input.
  Export a JPEG with the recipe embedded in a COM segment; drop it back in to replay it.
- **Showcase**: curated pieces with their recipe and source, steppable layer by layer.

## Techniques

| Part of the file | Techniques |
|---|---|
| Entropy-coded data (scan) | bit flip, byte sprinkle, insert, delete, repeat, swap chunks, truncate |
| Restart markers (DRI/RST) | sprinkle with restart markers, drop one restart interval |
| Quantization tables (DQT) | luma DC boost, luma AC scale, single-frequency spike, chroma scale |
| Huffman tables (DHT) | AC run/size symbol swap, DC size category swap |
| Frame header (SOF) | width, height, luma → chroma quant table, wrong sampling factor |
| Markers & colour space | Adobe APP14 "this is RGB" |
| Progressive scans | corrupt the DC scan, corrupt one AC scan, swap Cb/Cr detail scans, drop a scan |

See [FINDINGS.md](FINDINGS.md) for things that turned out to be surprising while
building it (libjpeg-turbo rejects reordered components, "safe" Huffman swaps still
desync, and more).

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # static site in dist/
npm run deploy     # build + wrangler deploy (Cloudflare Workers static assets)
```

`npm run render-all -- <dir>` applies every technique to its test card from Node, for
checking output outside the browser. `python3 tools/fixtures.py` regenerates the test
cards (needs Pillow; progressive and restart-marker JPEGs can't be made with canvas).

## Showcase

While `npm run dev` is running, ☆ in Generate (or "★ Save to showcase" in Create) writes
a piece to `public/showcase/<date>-<slug>/` as `final.jpg` (recipe embedded),
`source.jpg` and `entry.json`. That folder is gitignored: it is published by deploying
from your machine, not committed. The save endpoint only exists on the dev server.

## Layout

- `src/jpeg/`: segment parser, typed views of DQT / DHT / SOF / SOS, seeded RNG
- `src/engine/`: layers and recipes (`run(bytes, recipe)`), random recipes, COM embedding
- `src/techniques/`: one file per part of the file; add a `Technique` and it appears everywhere
- `src/ui/`: Discover, Generate, Create, Showcase, lightbox, source handling (IndexedDB)
- `public/fixtures/`: the test card as baseline, restart-marker and progressive JPEGs
