"""Deconvolution core: Wiener, Richardson-Lucy, and Tikhonov (regularized) deblurring."""
import numpy as np
from scipy import fft as _sf
from PIL import Image, ImageDraw, ImageFilter


def _rfft2(a, s=None):
    return _sf.rfft2(a, s=s, workers=-1)


def _irfft2(a, s=None):
    return _sf.irfft2(a, s=s, workers=-1)


def _pad_fast(a, pad):
    """Symmetric-pad to FFT-friendly dimensions; returns padded array and crop slices."""
    h, w = a.shape[:2]
    H, W = _sf.next_fast_len(h + 2 * pad, real=True), _sf.next_fast_len(w + 2 * pad, real=True)
    t, l = (H - h) // 2, (W - w) // 2
    p = np.pad(a, ((t, H - h - t), (l, W - w - l), (0, 0)), mode="symmetric")
    return p, (slice(t, t + h), slice(l, l + w))


def gaussian_psf(sigma):
    r = max(1, int(np.ceil(sigma * 3)))
    y, x = np.mgrid[-r:r + 1, -r:r + 1]
    k = np.exp(-(x ** 2 + y ** 2) / (2 * sigma ** 2))
    return k / k.sum()


def motion_psf(length, angle_deg):
    length = max(1.0, float(length))
    size = int(np.ceil(length)) | 1
    size = max(size, 3)
    s = 8  # supersample for smooth line
    img = Image.new("L", (size * s, size * s), 0)
    c = size * s / 2
    a = np.deg2rad(angle_deg)
    dx, dy = np.cos(a) * length * s / 2, -np.sin(a) * length * s / 2
    ImageDraw.Draw(img).line([(c - dx, c - dy), (c + dx, c + dy)], fill=255, width=s)
    k = np.asarray(img.resize((size, size), Image.BOX), dtype=np.float64)
    return k / k.sum()


def make_psf(kind, size, angle):
    return gaussian_psf(size) if kind == "gaussian" else motion_psf(size, angle)


def _otf(psf, shape):
    pad = np.zeros(shape, np.float32)
    pad[:psf.shape[0], :psf.shape[1]] = psf
    pad = np.roll(pad, (-(psf.shape[0] // 2), -(psf.shape[1] // 2)), axis=(0, 1))
    return _rfft2(pad)


def _wiener(ch, H, k):
    G = _rfft2(ch)
    F = np.conj(H) / (np.abs(H) ** 2 + k) * G
    return _irfft2(F, s=ch.shape)


def _rl(ch, H, iters):
    shape = ch.shape
    est = np.full(shape, 0.5, np.float32)
    eps = 1e-6
    for _ in range(iters):
        conv = _irfft2(_rfft2(est) * H, s=shape)
        ratio = ch / np.maximum(conv, eps)
        est = est * _irfft2(_rfft2(ratio) * np.conj(H), s=shape)
        est = np.clip(est, 0, 1.5)
    return est


def _tikhonov(ch, H, lam):
    # Laplacian-regularized least squares
    lap = np.array([[0, -1, 0], [-1, 4, -1], [0, -1, 0]], float)
    L = _otf(lap, ch.shape)
    G = _rfft2(ch)
    F = np.conj(H) / (np.abs(H) ** 2 + lam * np.abs(L) ** 2 + 1e-8) * G
    return _irfft2(F, s=ch.shape)


def _fit(img, size, max_side):
    """Downscale to max_side; blur size (given in original pixels) scales with it."""
    img = img.convert("RGB")
    f = 1.0
    if max(img.size) > max_side:
        f = max_side / max(img.size)
        img = img.resize((max(1, round(img.width * f)), max(1, round(img.height * f))), Image.LANCZOS)
    return img, max(0.5, size * f)


def deblur(img, kind="motion", size=15.0, angle=0.0, method="wiener",
           strength=0.01, iters=30, max_side=2000, sharpen=0.0):
    img, size = _fit(img, size, max_side)
    a = np.asarray(img, dtype=np.float32) / 255.0
    psf = make_psf(kind, size, angle)
    pad = max(psf.shape)
    a, crop = _pad_fast(a, pad)
    H = _otf(psf, a.shape[:2])
    out = np.empty_like(a)
    for c in range(3):
        ch = a[..., c]
        if method == "rl":
            out[..., c] = _rl(ch, H, int(iters))
        elif method == "tikhonov":
            out[..., c] = _tikhonov(ch, H, strength)
        else:
            out[..., c] = _wiener(ch, H, strength)
    out = out[crop]
    res = Image.fromarray((np.clip(out, 0, 1) * 255).astype(np.uint8))
    if sharpen > 0:
        res = res.filter(ImageFilter.UnsharpMask(radius=1.4, percent=int(sharpen), threshold=2))
    return res


def blur(img, kind="motion", size=15.0, angle=0.0, noise=0.0, max_side=2000):
    """Synthetic blur, to test the deblurrer against a known ground truth."""
    img, size = _fit(img, size, max_side)
    a = np.asarray(img, dtype=np.float64) / 255.0
    psf = make_psf(kind, size, angle)
    pad = max(psf.shape)
    a, crop = _pad_fast(a, pad)
    H = _otf(psf, a.shape[:2])
    out = np.stack([_irfft2(_rfft2(a[..., c]) * H, s=a.shape[:2]) for c in range(3)], -1)
    out = out[crop]
    if noise > 0:
        out = out + np.random.default_rng(0).normal(0, noise, out.shape)
    return Image.fromarray((np.clip(out, 0, 1) * 255).astype(np.uint8))


def _autocorr_at(D, ux, uy, lags):
    """Autocorrelation of D at integer lags along direction (ux,uy), normalised."""
    from scipy.ndimage import map_coordinates
    F = _rfft2(D - D.mean(), s=(D.shape[0] * 2, D.shape[1] * 2))
    ac = _irfft2(np.abs(F) ** 2)
    ac = np.fft.fftshift(ac) / ac[0, 0]
    cy, cx = D.shape[0], D.shape[1]
    ys = cy + lags * uy
    xs = cx + lags * ux
    return map_coordinates(ac, [ys, xs], order=1)


def estimate(img, max_side=2000):
    """Estimate blur type / size / angle from the image alone.
    Motion: gradient energy is minimal along the motion direction, and the gradient
    autocorrelation has a negative peak at the blur length.
    Gaussian: fit the radial spectrum fall-off."""
    img = img.convert("L")
    f = 1.0
    if max(img.size) > max_side:
        f = max_side / max(img.size)
        img = img.resize((round(img.width * f), round(img.height * f)), Image.LANCZOS)
    a = np.asarray(img, dtype=np.float64) / 255.0
    h, w = a.shape
    c = min(h, w, 512)
    g = a[(h - c) // 2:(h - c) // 2 + c, (w - c) // 2:(w - c) // 2 + c]
    gx = np.diff(g, axis=1)[:-1, :]
    gy = np.diff(g, axis=0)[:, :-1]
    T = np.array([[np.mean(gx * gx), np.mean(gx * gy)], [np.mean(gx * gy), np.mean(gy * gy)]])
    w_, v_ = np.linalg.eigh(T)            # ascending
    ratio = w_[1] / max(w_[0], 1e-12)
    vx, vy = v_[:, 0]                     # min-energy direction (image coords)
    ang = np.degrees(np.arctan2(-vy, vx))
    ang = (ang + 90) % 180 - 90

    # --- Gaussian candidate from spectrum
    win = np.hanning(c)[:, None] * np.hanning(c)[None, :]
    P = np.abs(np.fft.fftshift(np.fft.fft2((g - g.mean()) * win))) ** 2
    yy, xx = np.indices(P.shape)
    fr = np.hypot(yy - c // 2, xx - c // 2) / c
    bins = np.minimum((fr * c).astype(int), c // 2 - 1)
    rad = np.bincount(bins.ravel(), P.ravel()) / np.maximum(np.bincount(bins.ravel()), 1)
    fq = (np.arange(len(rad)) / c)
    floor = np.median(rad[int(len(rad) * 0.85):]) + 1e-12
    ok = (fq > 0.02) & (fq < 0.35) & (rad > floor * 8)
    sigma = 0.0
    if ok.sum() >= 6:
        yv = np.log(rad[ok]) + 2 * np.log(fq[ok])
        b = np.polyfit(fq[ok] ** 2, yv, 1)[0]
        sigma = float(np.sqrt(max(-b, 0) / (4 * np.pi ** 2) / 2)) if b < 0 else 0.0

    if ratio < 1.35:  # isotropic -> out-of-focus style
        conf = float(np.clip(sigma / 2, 0, 1)) * 0.7
        return dict(kind="gaussian", size=round(max(sigma, 0.8) / f, 1), angle=0.0, confidence=round(conf, 2))

    th = np.radians(ang)
    ux, uy = np.cos(th), -np.sin(th)       # along motion, image coords
    vx2, vy2 = -uy, ux                      # perpendicular
    Du = gx[:c - 2, :c - 2] * ux + gy[:c - 2, :c - 2] * uy
    Dv = gx[:c - 2, :c - 2] * vx2 + gy[:c - 2, :c - 2] * vy2
    lags = np.arange(2, 120, dtype=float)
    d = _autocorr_at(Du, ux, uy, lags) - _autocorr_at(Dv, vx2, vy2, lags)
    k = int(np.argmin(d))
    length = lags[k]
    conf = float(np.clip(-d[k] * 6, 0, 1) * np.clip((ratio - 1) / 2, 0, 1) ** 0.5)
    return dict(kind="motion", size=round(float(length) / f, 1), angle=round(float(ang), 1), confidence=round(conf, 2))
