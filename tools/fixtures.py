#!/usr/bin/env python3
"""Generate the base fixtures for the glitch-jpeg app.

Builds a 1024x1024 test image and encodes it as baseline, restart-marker (DRI, one
MCU row per interval) and progressive JPEGs. Canvas can't produce the last two,
so they are made here once and committed.

Usage: python3 tools/fixtures.py [--out public/fixtures]
"""
import argparse, io, math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

SIZE = 1024
HERE = Path(__file__).resolve().parent

# ---------------------------------------------------------------- test image

def make_test_image() -> Image.Image:
    s, h = SIZE, SIZE // 2
    yy, xx = np.mgrid[0:h, 0:h].astype(np.float32)
    img = np.zeros((s, s, 3), np.float32)

    # TL: hue sweep (x) x brightness (y) -> shows chroma errors
    hue = xx / h * 6
    c = 1 - yy / h * 0.85
    x_ = c * (1 - np.abs(hue % 2 - 1))
    sect = hue.astype(int) % 6
    r = np.choose(sect, [c, x_, 0 * c, 0 * c, x_, c])
    g = np.choose(sect, [x_, c, c, x_, 0 * c, 0 * c])
    b = np.choose(sect, [0 * c, 0 * c, x_, c, c, x_])
    img[:h, :h] = np.stack([r, g, b], -1) * 255

    # TR: grey ramp top, checkerboards of 1/2/4/8/16 px below -> luma + frequency
    tr = np.zeros((h, h), np.float32)
    tr[:128] = np.tile(np.linspace(0, 255, h), (128, 1))
    for i, p in enumerate([1, 2, 4, 8, 16, 32]):
        y0 = 128 + i * 64
        band = ((np.arange(h)[None, :] // p + np.arange(64)[:, None] // p) % 2) * 255
        tr[y0:y0 + 64] = band
    img[:h, h:] = tr[..., None]

    # BL: colour bars (SMPTE-ish) over a smooth vertical ramp
    bars = [(192, 192, 192), (192, 192, 0), (0, 192, 192), (0, 192, 0),
            (192, 0, 192), (192, 0, 0), (0, 0, 192), (16, 16, 16)]
    bw = h // len(bars)
    for i, col in enumerate(bars):
        img[h:h + 352, i * bw:(i + 1) * bw] = col
    ramp = np.linspace(0, 255, h)[None, :, None] * np.array([1, .6, .2])[None, None]
    img[h + 352:, :h] = np.broadcast_to(ramp, (h - 352, h, 3))

    # BR: zone plate (all frequencies/orientations) -> aliasing & basis-function effects
    cx = xx - h / 2; cy = yy - h / 2
    zp = 127.5 + 127.5 * np.cos((cx ** 2 + cy ** 2) * math.pi / (2 * h))
    img[h:, h:] = zp[..., None] * np.array([1, .85, .7])

    im = Image.fromarray(img.clip(0, 255).astype(np.uint8))
    d = ImageDraw.Draw(im)
    for k in range(0, s + 1, 128):  # 128px grid = 8 MCUs (16px) per cell
        d.line([(k, 0), (k, s)], fill=(255, 0, 255), width=1)
        d.line([(0, k), (s, k)], fill=(255, 0, 255), width=1)
    for i, t in enumerate(["HUE x VALUE", "LUMA / FREQ", "BARS / RAMP", "ZONE PLATE"]):
        x, y = (i % 2) * h + 10, (i // 2) * h + 10
        d.rectangle([x - 4, y - 2, x + 8 * len(t) + 4, y + 14], fill=(0, 0, 0))
        d.text((x, y), t, fill=(255, 255, 255))
    return im


def encode(im, **kw) -> bytes:
    b = io.BytesIO()
    im.save(b, "JPEG", quality=90, subsampling="4:2:0", optimize=False, **kw)
    return b.getvalue()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(HERE.parent / "public" / "fixtures"))
    out = Path(ap.parse_args().out); out.mkdir(parents=True, exist_ok=True)
    src = make_test_image()
    src.save(out / "testcard.png")
    for name, kw in {"baseline": {}, "restart": {"restart_marker_rows": 1},
                     "progressive": {"progressive": True}}.items():
        data = encode(src, **kw)
        (out / f"testcard-{name}.jpg").write_bytes(data)
        print(f"{name:12s} {len(data):>8,d} bytes")


if __name__ == "__main__":
    main()
