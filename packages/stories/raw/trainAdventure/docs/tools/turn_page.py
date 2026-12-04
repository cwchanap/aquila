"""Replace the green inside front cover (left page) of the open sketchbook with a turned cream sheet.
Usage: python3 turn_page.py <shot> in.png out.png   (shots: name_list, notebook_fallen, last_name)
Pillow + numpy only. Keeps the spiral rings and the hand holding the cover; the sheet gets a soft
moonlight dapple, a shade towards the spine, a light edge and a small shadow on the cover rim."""
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

COVER_LUM = 46.0
SHOTS = {
    # sheet polygon (inset from the cover), x where the spiral zone starts, hand region polygon (or None),
    # sample box on the right page for the cream colour, seed
    'name_list': dict(sheet=[(268,60),(690,104),(662,852),(224,808)], ring_x=99999,
                      hand=[(150,270),(325,270),(325,400),(285,430),(272,470),(272,740),(150,740)],
                      cream_box=(1050,120,1380,860), seed=11),
    'notebook_fallen': dict(sheet=[(384,240),(716,272),(712,864),(312,848)], ring_x=99999, hand=None,
                      cream_box=(1000,300,1320,860), seed=12),
    'last_name': dict(sheet=[(-10,166),(176,166),(176,945),(-10,945)], ring_x=99999, hand=None,   # edge stops left of the ring loops (they curve back into the cover from x~182)
                      cream_box=(400,150,1300,900), seed=13),
}

def blur(a, r):
    im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)) if a.ndim == 2 else None
    return np.array(im.filter(ImageFilter.GaussianBlur(r))).astype(np.float32)

def poly_mask(size, poly, feather=0.0):
    m = Image.new('L', size, 0)
    ImageDraw.Draw(m).polygon(poly, fill=255)
    if feather: m = m.filter(ImageFilter.GaussianBlur(feather))
    return np.array(m).astype(np.float32) / 255.0

def drop_small(mask, min_area):
    # remove 8-connected blobs smaller than min_area (mask is a float array of 0/1)
    from collections import deque
    m = mask > 0.5
    seen = np.zeros_like(m)
    H, W = m.shape
    out = np.zeros_like(m)
    for y, x in zip(*np.nonzero(m)):
        if seen[y, x]: continue
        comp, q = [], deque([(y, x)])
        seen[y, x] = True
        while q:
            cy, cx = q.popleft(); comp.append((cy, cx))
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    ny, nx = cy + dy, cx + dx
                    if 0 <= ny < H and 0 <= nx < W and m[ny, nx] and not seen[ny, nx]:
                        seen[ny, nx] = True; q.append((ny, nx))
        if len(comp) >= min_area:
            for cy, cx in comp: out[cy, cx] = True
    return out.astype(np.float32)

def main(shot, src, dst):
    cfg = SHOTS[shot]
    im = Image.open(src).convert('RGB')
    W, H = im.size
    a = np.array(im).astype(np.float32)
    lum = a.mean(axis=2)
    rng = np.random.default_rng(cfg['seed'])
    # --- cream colour sampled from the right page, away from ink
    x0, y0, x1, y1 = cfg['cream_box']
    cream = np.median(a[y0:y1, x0:x1].reshape(-1, 3), axis=0)
    # --- lighting field: soft moonlight dapple + shade towards the spine + paper grain
    coarse = rng.random((H // 90 + 2, W // 90 + 2)).astype(np.float32)
    dap = np.array(Image.fromarray((coarse * 255).astype(np.uint8)).resize((W, H), Image.BICUBIC)).astype(np.float32) / 255.0
    dap = np.array(Image.fromarray((dap * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(22))).astype(np.float32) / 255.0
    dap = np.clip((dap - 0.35) * 2.2, 0, 1)
    light = 0.94 + 0.12 * dap
    ys, xs = np.mgrid[0:H, 0:W].astype(np.float32)
    spine = max(p[0] for p in cfg['sheet'])
    light *= 1.0 - 0.10 * np.exp(-((spine - xs).clip(0) / 60.0))     # a slight curl shade by the spine
    light *= 1.0 - 0.06 * np.clip((xs.min() + 0 - xs) / 1e9, 0, 1)
    grain = rng.normal(0, 1.6, (H, W)).astype(np.float32)
    sheet = cream[None, None, :] * light[..., None] + grain[..., None]
    # --- masks
    S = poly_mask((W, H), cfg['sheet'], 0.8)
    # spiral zone: keep ring pixels (brighter metal or its dark gaps)
    ring = (lum > 62) & (xs > cfg['ring_x'] + 10)
    rimg = Image.fromarray((ring * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(5)).filter(ImageFilter.MaxFilter(11))
    ring = np.array(rimg).astype(np.float32) / 255.0
    ring = drop_small(ring, 400)
    # hand: brighter than the cover, only inside the hand polygon
    hand = np.zeros((H, W), np.float32)
    if cfg['hand']:
        hp = poly_mask((W, H), cfg['hand'])
        chroma = a[..., 0] - a[..., 1]
        hand = np.clip((chroma - 6.0) / 12.0, 0, 1) * (lum > 30) * hp * (xs <= cfg['ring_x'])
        hand = np.array(Image.fromarray((hand * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.6))).astype(np.float32) / 255.0
    # shadow cast on the cover by the hand etc.: darker than the cover -> darken the sheet the same way
    lb = blur(lum, 1.5)
    shade = np.clip(lb / 36.0, 0.35, 1.0)
    shade = np.where(xs > cfg['ring_x'], 1.0, shade)
    shade = 1.0 - (1.0 - shade) * 0.9
    sheet = sheet * shade[..., None]
    keep = np.clip(np.maximum(ring, 0), 0, 1)
    alpha_sheet = S * (1.0 - keep) * (1.0 - hand)
    out = a * (1 - alpha_sheet[..., None]) + sheet * alpha_sheet[..., None]
    # hand fringe: pixels that mix hand and green keep the hand part, replace the green part
    fr = hand * (1.0 - hand) * S
    out = out + fr[..., None] * (sheet - COVER_LUM) * 0.0
    # --- sheet edge highlight and a small shadow on the cover rim
    ob = poly_mask((W, H), cfg['sheet'], 0.0)
    inner = np.array(Image.fromarray((ob * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(5))).astype(np.float32) / 255.0
    edge = np.clip(ob - inner, 0, 1)
    edge = np.array(Image.fromarray((edge * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.8))).astype(np.float32) / 255.0
    out = out + edge[..., None] * 26.0 * (1.0 - keep[..., None]) * (1.0 - hand[..., None])
    sh = poly_mask((W, H), [(x - 2, y + 4) for x, y in cfg['sheet']], 4.0)
    sh = np.clip(sh - ob, 0, 1) * 0.55 * (1.0 - keep) * (1.0 - hand)
    out = out * (1.0 - sh[..., None])
    Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).save(dst)

if __name__ == '__main__':
    main(*sys.argv[1:4])
