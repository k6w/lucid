import io
import time
from flask import Flask, request, send_file, send_from_directory, abort, jsonify
from PIL import Image
import deblur as D

app = Flask(__name__, static_folder="static", static_url_path="/static")
app.config["MAX_CONTENT_LENGTH"] = 60 * 1024 * 1024
Image.MAX_IMAGE_PIXELS = 120_000_000


def _img():
    f = request.files.get("image")
    if not f:
        abort(400, "No image uploaded")
    try:
        im = Image.open(f.stream)
        im.load()
        return im
    except Exception:
        abort(400, "Unreadable image")


def _png(im, ms=None):
    b = io.BytesIO()
    im.save(b, "PNG")
    b.seek(0)
    r = send_file(b, mimetype="image/png")
    if ms is not None:
        r.headers["X-Time-Ms"] = str(ms)
    return r


def _f(name, default, lo, hi):
    try:
        v = float(request.form.get(name, default))
    except ValueError:
        abort(400, f"Bad value for {name}")
    return min(max(v, lo), hi)


def _kind():
    k = request.form.get("kind", "motion")
    if k not in ("motion", "gaussian"):
        abort(400, "Bad blur type")
    return k


@app.get("/")
def index():
    return send_from_directory("static", "index.html")


@app.post("/api/deblur")
def api_deblur():
    method = request.form.get("method", "wiener")
    if method not in ("wiener", "rl", "tikhonov"):
        abort(400, "Bad method")
    t = time.perf_counter()
    out = D.deblur(_img(), _kind(), _f("size", 15, 0.5, 150), _f("angle", 0, -180, 180), method,
                   _f("strength", 0.01, 1e-6, 10), int(_f("iters", 30, 1, 200)),
                   int(_f("max_side", 2400, 200, 4000)), _f("sharpen", 0, 0, 300))
    return _png(out, round((time.perf_counter() - t) * 1000))


@app.post("/api/blur")
def api_blur():
    return _png(D.blur(_img(), _kind(), _f("size", 15, 0.5, 150), _f("angle", 0, -180, 180), _f("noise", 0, 0, 0.1)))


@app.post("/api/estimate")
def api_estimate():
    return jsonify(D.estimate(_img()))


if __name__ == "__main__":
    print("Lucid running at http://127.0.0.1:5000")
    app.run("127.0.0.1", 5000, threaded=True)
