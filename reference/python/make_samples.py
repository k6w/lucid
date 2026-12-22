"""Adds the synthetic blur to the police sample in public/samples.

The street and menu samples have real blur, and every restored version comes from Lucid's neural
engine (see public/samples/CREDITS.txt), so neither is made here.

Run from the repository root: python -I reference/python/make_samples.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from PIL import Image
import deblur as D

OUT = Path(__file__).resolve().parents[2] / "public" / "samples"

src = Image.open(OUT / "police.jpg").convert("RGB")
D.blur(src, "motion", 26, 4, noise=0.001).save(OUT / "police_blur.jpg", quality=95)
print(src.size, D.estimate(Image.open(OUT / "police_blur.jpg")))
