<div align="center">

# Lucid

**Motion blur is math. So is undoing it.**

Deblur photographs in your browser. No upload, no server, no account.

[**Open the live demo →**](https://k6w.github.io/lucid/)

[![CI](https://github.com/k6w/lucid/actions/workflows/ci.yml/badge.svg)](https://github.com/k6w/lucid/actions/workflows/ci.yml)
[![Deploy](https://github.com/k6w/lucid/actions/workflows/pages.yml/badge.svg)](https://github.com/k6w/lucid/actions/workflows/pages.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![Dependencies](https://img.shields.io/badge/runtime%20dependencies-0-141414)

<br>

<img src="docs/screenshots/studio.png" alt="The Lucid studio comparing a motion-blurred police car with the restored frame" width="920">

</div>

<br>

| Blurred | Restored |
|:---:|:---:|
| <img src="public/samples/police_blur.jpg" alt="Motion-blurred photograph of a police car" width="440"> | <img src="public/samples/police_restored.jpg" alt="The same photograph after deconvolution" width="440"> |
| 26 px of horizontal motion blur | Richardson–Lucy, 60 iterations |

## What it does

When a camera or its subject moves during an exposure, every point of light is smeared along the same path. That smear is a convolution with a known shape, and a convolution can be inverted. Lucid measures the smear, then divides it back out.

- **Detects the blur for you.** Type, length and direction are read from the image's own frequency spectrum.
- **Three solvers.** Wiener for instant results, Richardson–Lucy for the cleanest detail, Tikhonov for noisy or compressed frames.
- **Live preview.** Drag a slider or the kernel dial and watch the frame sharpen.
- **Region select.** Draw a box around a plate or a sign and deblur only that, at full resolution.
- **Batch and video.** Run the same settings over a folder of photos or over frames pulled from a clip, and download a zip.
- **Case reports.** Export a printable record with the original, the result, the exact settings and SHA-256 hashes, and verify files against it later.
- **Private by construction.** Everything runs in a Web Worker on your machine. The page makes no network requests with your images.

## The studio

<img src="docs/screenshots/site.png" alt="The Lucid landing page" width="920">

| Action | How |
|---|---|
| Open an image | Drop it, paste it, or choose a file |
| Compare | Drag the divider, or hold <kbd>Space</kbd> to see the original |
| Zoom and pan | Scroll to zoom, drag to pan, <kbd>F</kbd> to fit, <kbd>1</kbd> for actual pixels |
| Set the blur angle | Drag the kernel dial |
| Select a region | <kbd>R</kbd>, then drag; arrow keys nudge, <kbd>Esc</kbd> clears |
| Keep a result | **Render full quality** adds it to the filmstrip |
| Chain passes | Double-click a filmstrip result to use it as the new input |

## How it works

A blurred photograph $y$ is the sharp scene $x$ convolved with a blur kernel $h$, plus noise:

$$y = h * x + n$$

In the frequency domain the convolution becomes a multiplication, $Y = H \cdot X + N$, so recovering $X$ is a carefully regularised division.

| Solver | Update | Use it when |
|---|---|---|
| **Wiener** | $\hat{X} = \dfrac{\overline{H}}{\lvert H \rvert^2 + K}\, Y$ | You are still finding the right blur settings. One pass, near-instant. |
| **Richardson–Lucy** | $x_{k+1} = x_k \cdot \left( \tilde{h} * \dfrac{y}{h * x_k} \right)$ | The frame is clean and you want the most detail. Iterative and slower. |
| **Tikhonov** | $\hat{X} = \dfrac{\overline{H}}{\lvert H \rvert^2 + \lambda \lvert L \rvert^2}\, Y$ | The frame is noisy or heavily compressed. Penalises roughness. |

**Detection** works on the same idea in reverse. A linear motion blur multiplies the spectrum by a sinc, which leaves evenly spaced dark stripes perpendicular to the motion; their orientation gives the angle and their spacing gives the length. A focus blur dims every direction alike, and the rate of fall-off gives its size.

On a 90-image evaluation set built from the sample photographs:

| | Result |
|---|---|
| Blur type identified correctly | 100% |
| Motion angle error, median | 0.5° |
| Motion length error, median | 0.7% |
| Focus blur size error, median | 2.5% |
| Sharp images flagged as blurred | 0% |

These figures are for synthetic blur applied to small crops of real photographs. Blur from an actual camera is messier and will be estimated less accurately. On the three full-size sample photographs, both motion blurs are read to within 0.5 px and 1°, while the focus-blurred street sign is identified correctly but its size is read as σ 2 px against a true σ 4 px. Treat a detected value as a starting point and fine-tune it by eye.

## What it cannot do

- **It cannot invent detail.** If the blur destroyed the information, no setting brings it back. Lucid never fills gaps with plausible-looking guesses, which is why it uses classical deconvolution and not a generative model.
- **It assumes one uniform blur.** A straight-line motion or a Gaussian focus blur across the whole frame. Curved camera shake, a moving object against a still background, and depth-dependent focus blur only partly fit.
- **Noise and compression set the ceiling.** Heavy JPEG artifacts get amplified along with the detail.
- **A result is an enhancement, not a measurement.** Keep the original, record the settings, and treat a restored frame as a lead to be confirmed.

## Performance

Measured on a 1920 × 1227 photograph.

| | Preview (640 px) | Full resolution |
|---|---|---|
| Wiener (Tikhonov is the same single pass) | under 0.2 s | about 0.5 to 1 s |
| Richardson–Lucy, 30 iterations | about 2 s | 15 to 25 s |

Richardson–Lucy at full resolution is the slow path: each iteration is four 2D FFTs per colour channel in plain JavaScript. Use a region to keep it quick, or find the settings with Wiener first.

## Run it locally

Requires Node 22 or newer.

```bash
git clone https://github.com/k6w/lucid.git
cd lucid
npm install
npm run dev
```

| Command | What it does |
|---|---|
| `npm run dev` | Start the dev server |
| `npm run check` | Type-check, run every test, and build |
| `npm test` | Run the test suite |
| `npm run build` | Build the static site into `dist/` |

Pushing to `main` deploys `dist/` to GitHub Pages.

## Project layout

```
src/
  engine/        Pure typed-array maths: FFT, kernels, the three solvers, the pipeline
    estimate/    Blur detection
  worker/        Web Worker host and the client the UI talks to
  app/           State store, studio session, and the context handed to features
  ui/            Router, viewer, controls, kernel dial, filmstrip, image loading
  features/
    region/      Region select
    batch/       Batch images and video frames, zip writer
    report/      Case report export and verification
  styles/        Design tokens and stylesheets
tests/           Unit tests and reference fixtures
reference/python The original NumPy implementation the engine is verified against
public/          Fonts and sample photographs
```

The engine has no dependencies and no DOM access, so it runs unchanged in a worker and in Node. Its solvers are tested against outputs of the NumPy reference and agree to about one part in a million.

Each feature is a folder that exports a single `mount(app)` function and talks to the rest of the app only through the `AppContext` interface in `src/app/context.ts`.

## Credits

Sample photographs are from Wikimedia Commons and are in the public domain under CC0. Sources are listed in [`public/samples/CREDITS.txt`](public/samples/CREDITS.txt). The blurred and restored versions were produced from them with this project.

Typeset in [Geist](https://vercel.com/font), under the SIL Open Font License.
