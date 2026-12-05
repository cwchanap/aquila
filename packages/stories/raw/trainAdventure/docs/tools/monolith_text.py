#!/usr/bin/env python3
"""Engrave the monolith's inscription onto the Platform 1b/2a/3b act 16 backgrounds.

Image models cannot spell Chinese, so every shot that shows the monolith's face is rendered
with a completely blank face and this script cuts the text act 16 L29-L33 reads aloud:
終焉祭壇 large, then 上一站:亡者峽谷 and 下一站:永恆之森 small below it. The same text goes
on every shot, so the stone reads the same wherever it appears.

Usage:  monolith_text.py <shot> <in.png> <out.png>
        monolith_text.py --list
SHOTS holds, per shot, where the text block starts and how it sits on the face (all in
image pixels, found by eye on the render). Needs Pillow, numpy and the font below.
"""
import argparse
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

FONT = "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc"
BIG = "終焉祭壇"
SMALL = ["上一站：亡者峽谷", "下一站：永恆之森"]
SS = 4  # supersampling of the flat text sheet

# org: top-left of the large row. slope: baseline rise per pixel to the right (negative =
# rises). lean: x shift per pixel down the face. big_w / big_h: one large character on the
# face, narrower than tall because the face is seen at an angle. gap: between large
# characters. small_w / small_h / small_gap: the same for the small lines. rows: top of each
# small line below the large row. depth: how dark the cut is.
SHOTS = {
    "monolith": dict(org=(358, 150), slope=-0.188, lean=-0.22, big_w=66, big_h=92, gap=9,
                     small_w=18, small_h=23, small_gap=3, rows=(38, 72), depth=0.6),
    "baffled": dict(org=(286, 160), slope=-0.194, lean=-0.045, big_w=47, big_h=56, gap=7,
                    small_w=14, small_h=18, small_gap=1, rows=(24, 46), depth=0.55),
    "lake_reveal": dict(org=(280, 160), slope=-0.194, lean=-0.045, big_w=47, big_h=56, gap=7,
                        small_w=14, small_h=18, small_gap=1, rows=(24, 46), depth=0.55),
    "rule_think": dict(org=(286, 160), slope=-0.194, lean=-0.045, big_w=47, big_h=56, gap=7,
                       small_w=14, small_h=18, small_gap=1, rows=(24, 46), depth=0.55),
    "choice": dict(org=(917, 190), slope=-0.216, lean=-0.062, big_w=24, big_h=29, gap=4,
                   small_w=7, small_h=9, small_gap=1, rows=(12, 23), depth=0.55),
}


def put(sheet, ch, x, y, w, h, bold):
    """Draw one character in a square cell, squash it to w x h and thicken it a little."""
    cell = Image.new("L", (h * SS, h * SS), 0)
    font = ImageFont.truetype(FONT, int(h * SS * 0.88))
    ImageDraw.Draw(cell).text((h * SS // 2, h * SS // 2), ch, font=font, fill=255, anchor="mm")
    cell = cell.resize((w * SS, h * SS), Image.LANCZOS)
    k = max(3, int(h * SS * bold) | 1)
    cell = cell.filter(ImageFilter.MaxFilter(k))
    sheet.paste(cell, (x * SS, y * SS), cell)


def text_sheet(c):
    """Flat sheet of the inscription: x along the baseline, y down the face."""
    n = len(BIG)
    w = n * c["big_w"] + (n - 1) * c["gap"]
    h = c["big_h"] + c["rows"][1] + c["small_h"]
    sheet = Image.new("L", (w * SS, h * SS), 0)
    for i, ch in enumerate(BIG):
        put(sheet, ch, i * (c["big_w"] + c["gap"]), 0, c["big_w"], c["big_h"], 0.03)
    for r, line in enumerate(SMALL):
        lw = len(line) * (c["small_w"] + c["small_gap"]) - c["small_gap"]
        x0 = (w - lw) // 2
        for i, ch in enumerate(line):
            put(sheet, ch, x0 + i * (c["small_w"] + c["small_gap"]), c["big_h"] + c["rows"][r],
                c["small_w"], c["small_h"], 0.04)
    return sheet.resize((w, h), Image.LANCZOS)


def engrave(img, c):
    sheet = text_sheet(c)
    H, W = img.shape[:2]
    ox, oy = c["org"]
    # forward map sheet (x, y) -> image (ox + x + lean*y, oy + slope*x + y); PIL wants the inverse
    a, b, d, e = 1.0, c["lean"], c["slope"], 1.0
    det = a * e - b * d
    ia, ib, id_, ie = e / det, -b / det, -d / det, a / det
    cx = -(ia * ox + ib * oy)
    cy = -(id_ * ox + ie * oy)
    m = sheet.transform((W, H), Image.AFFINE, (ia, ib, cx, id_, ie, cy), resample=Image.BICUBIC)
    m = np.asarray(m.filter(ImageFilter.GaussianBlur(0.7)), dtype=np.float32) / 255
    f = img.astype(np.float32)
    lum = f.mean(axis=2, keepdims=True)
    cut = f * (1 - c["depth"] * m[..., None]) + 0.05 * lum * m[..., None]
    # the lower wall of each cut catches the flame's light from above
    mb = np.asarray(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.1)),
                    dtype=np.float32) / 255
    gy = (np.roll(mb, -1, axis=0) - np.roll(mb, 1, axis=0)) / 2
    lit = np.clip(-gy * 2.2, 0, 1)
    cut += lit[..., None] * np.array([120, 140, 135], dtype=np.float32) * 0.45
    return np.clip(cut, 0, 255).astype(np.uint8)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("shot", nargs="?")
    ap.add_argument("src", nargs="?")
    ap.add_argument("dst", nargs="?")
    ap.add_argument("--list", action="store_true")
    a = ap.parse_args()
    if a.list or not a.shot:
        print("\n".join(SHOTS))
        return 0
    img = np.asarray(Image.open(a.src).convert("RGB"))
    Image.fromarray(engrave(img, SHOTS[a.shot])).save(a.dst)
    return 0


if __name__ == "__main__":
    sys.exit(main())
