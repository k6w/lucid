"""Generate the blur-detection evaluation set for tests/engine/detection.

Run from the repo root:  python -I reference/python/make_detection_fixtures.py

Takes greyscale crops of the sample photos, blurs them with deblur.blur() over a grid of motion
lengths / angles and gaussian sigmas (plus unblurred crops), adds light noise, and writes one
8-bit greyscale PNG per case to tests/fixtures/detection with a manifest.json of ground truth.

The sample photos are phone pictures with some softness of their own, so they are first
downscaled by 2 (Lanczos): that keeps the "sharp" crops sharp at pixel level and lets each
256 px crop cover more of the scene.
"""
import io
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

import deblur as D  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(HERE))
OUT = os.path.join(ROOT, "tests", "fixtures", "detection")
os.makedirs(OUT, exist_ok=True)
for fn in os.listdir(OUT):
    if fn.endswith(".png") or fn == "manifest.json":
        os.remove(os.path.join(OUT, fn))

SIZE = 256          # crop side
MARGIN = 64         # blurred with this much context so the crop has no boundary effects
SCALE = 0.5         # downscale of the source photos
LENGTHS = [8, 10, 14, 20, 26, 35, 45]
SIGMAS = [1.5, 2.5, 4, 5, 6]
ANGLES = list(range(-90, 90, 15))  # 12 directions; -90 and 90 are the same
NOISES = [0.002, 0.005, 0.01]


def crop_centres(img):
    """The image centre (what the estimator looks at by default) and the most textured other spot."""
    g = np.asarray(img.convert("L"), dtype=np.float64) / 255.0
    h, w = g.shape
    half = SIZE // 2 + MARGIN
    centres = [(w // 2, h // 2)]
    gx = np.abs(np.diff(g, axis=1))[:-1, :]
    gy = np.abs(np.diff(g, axis=0))[:, :-1]
    e = gx + gy
    best, arg = -1.0, None
    for cy in range(half, h - half, 32):
        for cx in range(half, w - half, 32):
            if abs(cx - w // 2) < SIZE and abs(cy - h // 2) < SIZE:
                continue  # must not overlap the centre crop much
            s = e[cy - SIZE // 2:cy + SIZE // 2, cx - SIZE // 2:cx + SIZE // 2].mean()
            if s > best:
                best, arg = s, (cx, cy)
    centres.append(arg)
    return centres


def luma_crop(img):
    a = np.asarray(img.convert("L"), dtype=np.float64) / 255.0
    return a[MARGIN:MARGIN + SIZE, MARGIN:MARGIN + SIZE]


def finish(a, noise, seed, jpeg):
    rng = np.random.default_rng(seed)
    if noise > 0:
        a = a + rng.normal(0, noise, a.shape)
    out = Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8), "L")
    if jpeg:
        buf = io.BytesIO()
        out.save(buf, "JPEG", quality=jpeg)
        out = Image.open(io.BytesIO(buf.getvalue())).convert("L")
    return out


def photo_path(name):
    folder = ("public", "samples") if name == "police" else ("reference", "python", "photos")
    return os.path.join(ROOT, *folder, name + ".jpg")


cases = []
seed = 1
angle_i = 0
for photo in ["police", "sign", "cafe"]:
    src = Image.open(photo_path(photo)).convert("RGB")
    src = src.resize((round(src.width * SCALE), round(src.height * SCALE)), Image.LANCZOS)
    for ci, (cx, cy) in enumerate(crop_centres(src)):
        half = SIZE // 2 + MARGIN
        big = src.crop((cx - half, cy - half, cx + half, cy + half))
        source = f"{photo}{ci}"
        plan = [("none", 0, 0, 0)]
        for L in LENGTHS:
            plan.append(("motion", L, ANGLES[angle_i % len(ANGLES)], 0))
            angle_i += 5  # coprime with 12: every length meets every direction across the crops
        for s in SIGMAS:
            plan.append(("gaussian", s, 0, 0))
        plan.append(("motion", 18, ANGLES[angle_i % len(ANGLES)], 75))  # JPEG-compressed
        angle_i += 5
        # one noisier case per crop, alternating kinds
        plan.append(("motion", 22, ANGLES[angle_i % len(ANGLES)], -1) if ci == 0 else ("gaussian", 3, 0, -1))
        angle_i += 5
        for kind, size, angle, flag in plan:
            noise = 0.02 if flag == -1 else NOISES[seed % len(NOISES)]
            jpeg = flag if flag > 0 else 0
            blurred = big if kind == "none" else D.blur(big, kind, size, angle)
            img = finish(luma_crop(blurred), noise, seed, jpeg)
            seed += 1
            tag = "sharp" if kind == "none" else f"{kind}_{size:g}" + (f"_{angle}" if kind == "motion" else "")
            fn = f"{source}_{tag}" + (f"_q{jpeg}" if jpeg else "") + ".png"
            img.save(os.path.join(OUT, fn), optimize=True)
            cases.append({
                "file": fn, "source": source, "kind": kind, "size": size,
                "angle": angle, "noise": noise, "jpeg": jpeg,
            })

# --- full-resolution cases: full-size photos are usually saved as JPEG (quality 95 here), and JPEG
# removes the top frequencies, which the half-size crops above do not show. Blur the whole photo, JPEG it, and keep the central 512 px patch: that is
# exactly what the estimator analyses on the full image, so the crop gives the same answer.
FULL = 512
FULL_PLAN = [("sign", s) for s in (2, 3, 4, 5, 6)] + [("sign", 0)] + [
    (p, s) for p in ("police", "cafe") for s in (2, 4, 6)]
fullres = []
for photo, sigma in FULL_PLAN:
    src = Image.open(photo_path(photo)).convert("RGB")
    img = src if sigma == 0 else D.blur(src, "gaussian", sigma, 0, noise=0.001)
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=95)
    img = Image.open(io.BytesIO(buf.getvalue())).convert("L")
    left, top = (img.width - FULL) // 2, (img.height - FULL) // 2
    img = img.crop((left, top, left + FULL, top + FULL))
    fn = f"full_{photo}_" + ("sharp" if sigma == 0 else f"gaussian_{sigma:g}") + "_q95.png"
    img.save(os.path.join(OUT, fn), optimize=True)
    fullres.append({
        "file": fn, "source": photo, "kind": "none" if sigma == 0 else "gaussian", "size": sigma,
        "angle": 0, "noise": 0.001, "jpeg": 95,
    })

manifest = {
    "description": "Blur-detection evaluation set; see reference/python/make_detection_fixtures.py",
    "width": SIZE, "height": SIZE,
    "cases": cases,
    "fullres": fullres,
}
with open(os.path.join(OUT, "manifest.json"), "w", newline="\n") as f:
    json.dump(manifest, f, indent=1)
total = sum(os.path.getsize(os.path.join(OUT, c["file"])) for c in cases + fullres)
print(f"{len(cases)} + {len(fullres)} full-resolution cases, {total / 1e6:.2f} MB")
