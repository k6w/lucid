"""Blurs the sample photographs in public/samples and restores them with the reference pipeline.

Run from the repository root: python -I reference/python/make_samples.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from PIL import Image
import deblur as D

OUT = Path(__file__).resolve().parents[2] / "public" / "samples"

SAMPLES = {  # name: (kind, size, angle, method, iterations)
    "police": ("motion", 26, 4, "rl", 60),
    "sign": ("gaussian", 4, 0, "rl", 80),
    "cafe": ("motion", 16, 40, "rl", 60),
}
for name, (kind, size, angle, method, iters) in SAMPLES.items():
    src = Image.open(OUT / f"{name}.jpg").convert("RGB")
    blur = D.blur(src, kind, size, angle, noise=0.001)
    blur.save(OUT / f"{name}_blur.jpg", quality=95)
    blur = Image.open(OUT / f"{name}_blur.jpg")
    D.deblur(blur, kind, size, angle, method, iters=iters).save(OUT / f"{name}_restored.jpg", quality=93)
    blur.resize((320, round(320 * blur.height / blur.width)), Image.LANCZOS).save(OUT / f"{name}_thumb.jpg", quality=85)
    print(name, src.size, D.estimate(blur))
