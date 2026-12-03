#!/usr/bin/env python3
"""Composite legible handwritten page text onto the blank sketchbook pages of the
Platform 1b/2a/3a acts 15-Final backgrounds.

Codex renders the pages completely blank (image models cannot spell Chinese).
This script writes the story's text on top: dark-blue kai handwriting, multiplied into
the paper so the shading and grain of the render show through, plus the black strike
lines and the red circle the story describes.

Usage:  overlay_text.py <shot> <in.png> <out.png>
        overlay_text.py --list
The page corners per shot live in SHOTS (TL, TR, BR, BL of the writable area, in image
pixels, found by eye on the render). Needs Pillow + numpy and the fonts below.
"""
import argparse
import math
import random
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

UKAI = "/usr/share/fonts/truetype/arphic/ukai.ttc"  # index 1 = HK (Traditional forms)
NOTO_SERIF = "/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc"  # index 0 = JP
INK = (26, 34, 86)  # blue-black ballpoint
STRIKE = (14, 12, 12)
RED = (176, 24, 30)

PLAN_TITLE = "計畫目標:引導目標人物抵達『終焉祭壇』"
PLAN_STEPS = [
    "步驟一:跟隨選定目標,將其引導至『迷霧之森』主要道路。",
    "步驟二:引導目標前往『月光林地』精靈村莊。精靈們會暗中協助,確保目標繼續前進。",
    "步驟三:帶領目標前往『銀月湖』。",
    "步驟四:在『銀月湖』以回到原世界為誘餌,誘導目標簽訂精靈契約。",
    "步驟五:將簽訂契約的目標帶往『終焉祭壇』。",
]
NAMES = ["李杰", "田中健太", "佐藤拓海", "伊藤誠", "山本浩二", "中村隼人", "小林雄大", "斎藤蓮"]

# One page, one state (Final: 八個名字,其中七個被劃上橫線; only 山本浩二, the fifth, is circled and not struck).
SEVEN_STRUCK = {0, 1, 2, 3, 5, 6, 7}

SS = 2  # supersampling of the flat page


class Fonts:
    def __init__(self, size):
        self.main = ImageFont.truetype(UKAI, size, index=1)
        self.alt = ImageFont.truetype(NOTO_SERIF, size, index=0)
        self._missing = {}

    def has(self, ch):
        if ch not in self._missing:
            a = np.array(self._glyph(self.main, ch))
            b = np.array(self._glyph(self.main, "￿"))
            self._missing[ch] = a.shape == b.shape and (a == b).all() or a.sum() == 0
        return not self._missing[ch]

    @staticmethod
    def _glyph(font, ch):
        im = Image.new("L", (160, 160), 0)
        ImageDraw.Draw(im).text((20, 20), ch, font=font, fill=255)
        return im

    def pick(self, ch):
        return self.main if self.has(ch) else self.alt


NO_LINE_START = "』」。，、：！？"
NO_LINE_END = "『「"
FULLWIDTH = {":": "：", ",": "，"}  # the story types ASCII; handwriting uses the wide marks


def wrap(text, fonts, max_w):
    """Break text into lines no wider than max_w pixels, between any two characters,
    but never starting a line with a closing mark."""
    text = "".join(FULLWIDTH.get(c, c) for c in text)
    lines, cur = [], ""
    for ch in text:
        if fonts.pick(ch).getlength(cur + ch) > max_w and cur and ch not in NO_LINE_START:
            if cur[-1] in NO_LINE_END and len(cur) > 1:  # carry an opening mark over with its word
                lines.append(cur[:-1])
                cur = cur[-1] + ch
            else:
                lines.append(cur)
                cur = ch
        else:
            cur += ch
    if cur:
        lines.append(cur)
    return lines


def write_line(mask, text, x, y, fonts, rng, jitter=1.0):
    """Handwrite one line with the baseline at y; return its (x0, y0, x1, y1)."""
    cx = x
    for ch in text:
        f = fonts.pick(ch)
        adv = f.getlength(ch)
        glyph = Image.new("L", (int(adv * 2), int(f.size * 2)), 0)
        ImageDraw.Draw(glyph).text((int(adv * 0.5), int(f.size * 0.3)), ch, font=f, fill=255)
        glyph = glyph.rotate(rng.uniform(-3.0, 3.0) * jitter, resample=Image.BICUBIC)
        glyph = glyph.point(lambda v, k=rng.uniform(0.82, 1.0): int(v * k))
        gx = int(cx - adv * 0.5 + rng.uniform(-1.5, 1.5) * jitter)
        gy = int(y - f.size * 0.3 - f.size * 0.85 + rng.uniform(-2.5, 2.5) * jitter)
        region = mask.crop((gx, gy, gx + glyph.width, gy + glyph.height))
        mask.paste(ImageChops_lighter(region, glyph), (gx, gy))
        cx += adv * rng.uniform(0.96, 1.03)
    return (x, y - fonts.main.size * 0.95, cx, y + fonts.main.size * 0.15)


def ImageChops_lighter(a, b):
    from PIL import ImageChops

    return ImageChops.lighter(a, b)


def wavy_line(mask, x0, y, x1, width, rng, wobble=3.0):
    pts = []
    n = max(6, int((x1 - x0) / 25))
    for i in range(n + 1):
        t = i / n
        pts.append((x0 + (x1 - x0) * t, y + rng.uniform(-wobble, wobble) + math.sin(t * 5) * wobble * 0.5))
    ImageDraw.Draw(mask).line(pts, fill=255, width=int(width), joint="curve")


def red_circle(mask, box, rng, width):
    x0, y0, x1, y1 = box
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    rx, ry = (x1 - x0) / 2, (y1 - y0) / 2
    pts = []
    steps = 90
    start = rng.uniform(0, 6.28)
    for i in range(steps + 1):
        a = start + (i / steps) * 6.28 * 1.07  # overshoots the start: a hand-drawn loop
        k = 1 + 0.05 * math.sin(a * 2.3) + rng.uniform(-0.015, 0.015) + 0.06 * (i / steps)
        pts.append((cx + rx * k * math.cos(a), cy + ry * k * math.sin(a)))
    ImageDraw.Draw(mask).line(pts, fill=255, width=int(width), joint="curve")


def solve_perspective(quad_dst, w, h):
    """PIL coefficients mapping destination pixels (the page quad) back to the flat page."""
    src = [(0, 0), (w, 0), (w, h), (0, h)]
    a = []
    for (x, y), (u, v) in zip(quad_dst, src):
        a.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        a.append([0, 0, 0, x, y, 1, -v * x, -v * y])
    b = [c for p in src for c in p]
    return np.linalg.solve(np.array(a, float), np.array(b, float))


def composite(base, layers, quad, flat_size):
    """layers: list of (mask 'L' at flat size, rgb colour, strength, blur_px)."""
    w, h = flat_size
    coef = solve_perspective(quad, w, h)
    out = np.array(base.convert("RGB"), np.float32) / 255
    for mask, colour, strength, blur in layers:
        warped = mask.transform(base.size, Image.PERSPECTIVE, tuple(coef), Image.BICUBIC)
        warped = warped.filter(ImageFilter.GaussianBlur(0.6 + blur))
        a = np.array(warped, np.float32)[..., None] / 255 * strength
        tint = np.array(colour, np.float32) / 255
        out = out * (1 - a + a * tint)  # multiply: ink darkens the paper, grain shows through
    return Image.fromarray((np.clip(out, 0, 1) * 255).astype(np.uint8))


def new_mask(w, h):
    return Image.new("L", (w * SS, h * SS), 0)


# ------------------------------------------------------------------ page layouts
def layout_plan(w, h, rng):
    fonts = Fonts(int(h * 0.043 * SS))
    ink = new_mask(w, h)
    x0, y = int(w * 0.09 * SS), int(h * 0.075 * SS)
    max_w = int(w * 0.80 * SS)
    lead = int(fonts.main.size * 1.38)
    for ln in wrap(PLAN_TITLE, fonts, max_w):
        write_line(ink, ln, x0, y, fonts, rng)
        y += lead
    y += int(lead * 0.5)
    for step in PLAN_STEPS:
        for i, ln in enumerate(wrap(step, fonts, max_w - fonts.main.size)):
            write_line(ink, ln, x0 if i == 0 else x0 + fonts.main.size, y, fonts, rng)
            y += lead
        y += int(lead * 0.2)
    return [(ink, INK, 0.92, 0.0)]


def layout_names(w, h, rng, struck, circled, focus=None, blur_others=0.0, size=0.075):
    """Eight names, one per line. struck/circled are name indexes; focus=index keeps only
    that line (and its strike) sharp, blur_others px on the rest. Every line has its own
    seeded pen, so the same page looks identical in every shot that shows it."""
    fonts = Fonts(int(h * size * SS))
    ink, sharp = new_mask(w, h), new_mask(w, h)
    strike, strike_sharp, red = new_mask(w, h), new_mask(w, h), new_mask(w, h)
    x0, y = int(w * 0.14 * SS), int(h * 0.12 * SS)
    lead = int(fonts.main.size * 1.55)
    for i, name in enumerate(NAMES):
        in_focus = focus is not None and i == focus
        pen = random.Random(7000 + i)
        bx0, by0, bx1, by1 = write_line(sharp if in_focus else ink, name, x0, y, fonts, pen)
        mid = (by0 + by1) / 2 + fonts.main.size * 0.20
        if i in struck:
            wavy_line(strike_sharp if in_focus else strike, bx0 - fonts.main.size * 0.25, mid,
                      bx1 + fonts.main.size * 0.3, fonts.main.size * 0.11, pen)
        if i in circled:
            pad = fonts.main.size * 0.4
            red_circle(red, (bx0 - pad, by0 - pad * 0.7, bx1 + pad, by1 + pad * 0.7), pen, fonts.main.size * 0.07)
        y += lead
    if focus is None:
        return [(ink, INK, 0.92, 0.0), (strike, STRIKE, 0.93, 0.0), (red, RED, 0.9, 0.0)]
    return [
        (ink, INK, 0.85, blur_others),
        (strike, STRIKE, 0.85, blur_others),
        (sharp, INK, 0.95, 0.0),
        (strike_sharp, STRIKE, 0.93, 0.0),
        (red, RED, 0.9, blur_others),
    ]


# shot -> flat page size, builder, page quad (TL, TR, BR, BL in image pixels, found by eye / edge
# profiles on the 2026-12-03 renders; the page of last_name runs past the right and bottom edges).
SHOTS = {
    "plan_page": dict(
        size=(880, 1100),
        build=lambda w, h, r: layout_plan(w, h, r),
        quad=[(738, 72), (1362, 70), (1394, 862), (718, 866)],
    ),
    "name_list": dict(
        size=(880, 1100),
        build=lambda w, h, r: layout_names(w, h, r, SEVEN_STRUCK, {4}),
        quad=[(727, 71), (1360, 71), (1396, 861), (716, 862)],
    ),
    "notebook_fallen": dict(
        size=(880, 1100),
        build=lambda w, h, r: layout_names(w, h, r, SEVEN_STRUCK, {4}),
        quad=[(791, 245), (1295, 247), (1360, 862), (765, 863)],
    ),
    "last_name": dict(
        size=(880, 1100),
        build=lambda w, h, r: layout_names(w, h, r, SEVEN_STRUCK, {4}, focus=0, blur_others=9.0),
        quad=[(288, 125), (1912, 108), (1930, 2160), (285, 2166)],
    ),
}


def run(shot, src, dst, quad=None, seed=7):
    spec = SHOTS[shot]
    quad = quad or spec["quad"]
    if quad is None:
        sys.exit(f"{shot}: set its page quad first")
    w, h = spec["size"]
    rng = random.Random(seed)
    layers = spec["build"](w, h, rng)
    out = composite(Image.open(src), layers, quad, (w * SS, h * SS))
    out.save(dst)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("shot", nargs="?")
    ap.add_argument("src", nargs="?")
    ap.add_argument("dst", nargs="?")
    ap.add_argument("--quad", help="x1,y1,x2,y2,x3,y3,x4,y4 = TL,TR,BR,BL (overrides the table)")
    ap.add_argument("--list", action="store_true")
    a = ap.parse_args()
    if a.list or not a.shot:
        print("\n".join(SHOTS))
        sys.exit(0)
    q = None
    if a.quad:
        v = [float(t) for t in a.quad.split(",")]
        q = list(zip(v[0::2], v[1::2]))
    run(a.shot, a.src, a.dst, q)
