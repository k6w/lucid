"""Generate small reference fixtures for the TypeScript engine tests.

Run from the repo root:  python -I reference/python/make_fixtures.py

Writes tests/fixtures/manifest.json plus one little-endian .bin per array. Every array is
described in the manifest by dtype and shape so the tests can load it without a decoder.
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

import deblur as D  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(HERE))
OUT = os.path.join(ROOT, "tests", "fixtures")
os.makedirs(OUT, exist_ok=True)

manifest = {"arrays": {}, "cases": {}}


def save(name, arr):
    arr = np.ascontiguousarray(arr)
    dtype = {np.dtype(np.uint8): "uint8", np.dtype(np.float32): "float32", np.dtype(np.float64): "float64"}[arr.dtype]
    fn = name + ".bin"
    arr.astype(arr.dtype.newbyteorder("<")).tofile(os.path.join(OUT, fn))
    manifest["arrays"][name] = {"file": fn, "dtype": dtype, "shape": list(arr.shape)}


def rgb(img):
    return np.asarray(img.convert("RGB"), dtype=np.uint8)


police = Image.open(os.path.join(ROOT, "public", "samples", "police.jpg")).convert("RGB")

# --- source crop: 96x64 with plenty of edges
crop = police.crop((880, 560, 976, 624))
save("crop", rgb(crop))

# --- PSFs
psfs = {
    "psf_motion_15_0": ("motion", 15, 0),
    "psf_motion_15_30": ("motion", 15, 30),
    "psf_motion_9_-45": ("motion", 9, -45),
    "psf_motion_7.5_90": ("motion", 7.5, 90),
    "psf_motion_21.3_17": ("motion", 21.3, 17),
    "psf_motion_2_60": ("motion", 2, 60),
    "psf_motion_0.5_0": ("motion", 0.5, 0),
    "psf_gaussian_2": ("gaussian", 2, 0),
    "psf_gaussian_0.7": ("gaussian", 0.7, 0),
}
for name, (kind, size, angle) in psfs.items():
    save(name, D.make_psf(kind, size, angle))
    manifest["cases"][name] = {"kind": kind, "size": size, "angle": angle}

# --- synthetic blur (noiseless so the TS port can match it exactly)
blur_cases = {
    "blur_motion": dict(kind="motion", size=9, angle=30),
    "blur_gaussian": dict(kind="gaussian", size=1.5, angle=0),
}
for name, kw in blur_cases.items():
    save(name, rgb(D.blur(crop, **kw)))
    manifest["cases"][name] = kw

blurred = Image.fromarray(np.asarray(D.blur(crop, kind="motion", size=9, angle=30)))

# --- raw solver outputs (float32, before clipping) on one padded channel, for solver-level tests
a = np.asarray(blurred, dtype=np.float32) / 255.0
psf = D.make_psf("motion", 9, 30)
pad = max(psf.shape)
ap, _ = D._pad_fast(a, pad)
save("solver_input", ap[..., 1].astype(np.float32))
H = D._otf(psf, ap.shape[:2])
save("solver_wiener", D._wiener(ap[..., 1], H, 0.01).astype(np.float32))
save("solver_tikhonov", D._tikhonov(ap[..., 1], H, 0.005).astype(np.float32))
save("solver_rl", D._rl(ap[..., 1], H, 30).astype(np.float32))
manifest["cases"]["solver"] = {"kind": "motion", "size": 9, "angle": 30, "wiener": 0.01, "tikhonov": 0.005, "iterations": 30}

# --- full deblur() outputs (uint8)
deblur_cases = {
    "deblur_wiener": dict(kind="motion", size=9, angle=30, method="wiener", strength=0.01),
    "deblur_tikhonov": dict(kind="motion", size=9, angle=30, method="tikhonov", strength=0.005),
    "deblur_rl": dict(kind="motion", size=9, angle=30, method="rl", iters=30),
    "deblur_gaussian_wiener": dict(kind="gaussian", size=1.5, angle=0, method="wiener", strength=0.005),
    "deblur_sharpen": dict(kind="motion", size=9, angle=30, method="wiener", strength=0.01, sharpen=80),
    "deblur_maxside": dict(kind="motion", size=9, angle=30, method="wiener", strength=0.01, max_side=48),
}
for name, kw in deblur_cases.items():
    save(name, rgb(D.deblur(blurred, **kw)))
    manifest["cases"][name] = kw

# --- Lanczos downscale as done by _fit
small, _ = D._fit(crop, 1, 48)
save("resize_48", rgb(small))

# --- estimate() on a larger blurred crop (160 px tall: exercises a non-power-of-two FFT)
est_src = police.crop((700, 400, 940, 560))
est_img = D.blur(est_src, kind="motion", size=12, angle=20)
save("estimate_input", rgb(est_img))
manifest["cases"]["estimate"] = D.estimate(est_img)
est_g = D.blur(est_src, kind="gaussian", size=2.5)
save("estimate_gaussian_input", rgb(est_g))
manifest["cases"]["estimate_gaussian"] = D.estimate(est_g)

with open(os.path.join(OUT, "manifest.json"), "w") as f:
    json.dump(manifest, f, indent=1, default=float)
print("wrote", len(manifest["arrays"]), "arrays to", OUT)
print(json.dumps({k: manifest["cases"][k] for k in ("estimate", "estimate_gaussian")}, default=float))
