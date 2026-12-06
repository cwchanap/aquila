#!/usr/bin/env python3
"""Engrave readable Chinese onto the Platform 1b/2a/3b backgrounds (acts 15-16).

Image models cannot spell Chinese, so every shot whose carving must be read is rendered
with a blank face or panel and this script cuts the text:
- the monolith (act 16 L29-L33): 終焉祭壇 large, then 上一站:亡者峽谷 and 下一站:永恆之森
  small below it, the same on every shot, so the stone reads the same wherever it appears;
- the timetable on the back of the 亡者峽谷 sign (act 15): 終焉祭壇 in the blank panel that
  ends the fourth line (the other lines are glyphs and numerals the model draws itself).

Usage:  engrave_text.py <shot> <in.png> <out.png>
        engrave_text.py --list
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
# small line below the large row. depth: how dark the cut is. blur (optional): softness of
# the cut, for a slab that is out of focus. big / small (optional): other text than the
# monolith's. light (optional): colour of the light that catches the lower wall of each cut
# (default: the act 16 flame). bold (optional): stroke weight of the large row (default 0.03).
SHOTS = {
    "monolith": dict(org=(363, 150), slope=-0.19, lean=-0.226, big_w=66, big_h=92, gap=9,
                     small_w=18, small_h=23, small_gap=3, rows=(38, 72), depth=0.6),
    "baffled": dict(org=(394, 156), slope=-0.181, lean=-0.048, big_w=45, big_h=53, gap=7,
                    small_w=13, small_h=17, small_gap=1, rows=(23, 44), depth=0.55),
    "lake_reveal": dict(org=(373, 150), slope=-0.161, lean=-0.049, big_w=49, big_h=58, gap=7,
                        small_w=15, small_h=19, small_gap=1, rows=(25, 48), depth=0.55),
    "rule_think": dict(org=(281, 155), slope=-0.188, lean=-0.055, big_w=45, big_h=53, gap=7,
                       small_w=13, small_h=17, small_gap=1, rows=(23, 44), depth=0.5, blur=1.4),
    "timetable": dict(org=(835, 616), slope=0.0, lean=0.0, big_w=84, big_h=80, gap=18,
                      small=[], depth=0.8, blur=0.6, light=(150, 128, 190), bold=0.045),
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
    big, small = c.get("big", BIG), c.get("small", SMALL)
    n = len(big)
    w = n * c["big_w"] + (n - 1) * c["gap"]
    h = c["big_h"] + (c["rows"][len(small) - 1] + c["small_h"] if small else 0)
    sheet = Image.new("L", (w * SS, h * SS), 0)
    for i, ch in enumerate(big):
        put(sheet, ch, i * (c["big_w"] + c["gap"]), 0, c["big_w"], c["big_h"], c.get("bold", 0.03))
    for r, line in enumerate(small):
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
    m = np.asarray(m.filter(ImageFilter.GaussianBlur(c.get("blur", 0.7))), dtype=np.float32) / 255
    f = img.astype(np.float32)
    lum = f.mean(axis=2, keepdims=True)
    cut = f * (1 - c["depth"] * m[..., None]) + 0.05 * lum * m[..., None]
    # the lower wall of each cut catches the light from above
    mb = np.asarray(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.1)),
                    dtype=np.float32) / 255
    gy = (np.roll(mb, -1, axis=0) - np.roll(mb, 1, axis=0)) / 2
    lit = np.clip(-gy * 2.2, 0, 1)
    cut += lit[..., None] * np.array(c.get("light", (120, 140, 135)), dtype=np.float32) * 0.45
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
    if a.shot not in SHOTS:
        ap.error(f"unknown shot {a.shot!r}; known: {', '.join(SHOTS)}")
    if not (a.src and a.dst):
        ap.error("give the shot, the input PNG and the output PNG")
    img = np.asarray(Image.open(a.src).convert("RGB"))
    Image.fromarray(engrave(img, SHOTS[a.shot])).save(a.dst)
    return 0


if __name__ == "__main__":
    sys.exit(main())
