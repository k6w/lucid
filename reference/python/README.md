# Python reference

`deblur.py` is the original NumPy/SciPy implementation of the deblurring pipeline. The TypeScript engine in `src/engine` is a port of it, and the fixtures in `tests/fixtures` are generated from it.

Requires Python 3 with `numpy`, `scipy` and `pillow`. Run the scripts from the repository root:

| Script | Writes |
|---|---|
| `python -I reference/python/make_fixtures.py` | Engine fixtures in `tests/fixtures` |
| `python -I reference/python/make_detection_fixtures.py` | The detection evaluation set in `tests/fixtures/detection` |
| `python -I reference/python/make_samples.py` | The blurred and restored sample photographs in `public/samples` |
