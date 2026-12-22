<div align="center">

# Lucid

**Motion blur, undone.**

Restore photographs blurred by a shaking hand or a moving subject, in your browser. No upload, no server, no account.

[**Open the live demo →**](https://k6w.github.io/lucid/)

[![CI](https://github.com/k6w/lucid/actions/workflows/ci.yml/badge.svg)](https://github.com/k6w/lucid/actions/workflows/ci.yml)
[![Deploy](https://github.com/k6w/lucid/actions/workflows/pages.yml/badge.svg)](https://github.com/k6w/lucid/actions/workflows/pages.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)

<br>

<img src="docs/screenshots/studio.png" alt="The Lucid studio comparing a motion-blurred street scene with the restored frame" width="920">

</div>

<br>

| Blurred | Restored |
|:---:|:---:|
| <img src="public/samples/menu_blur.jpg" alt="Night photograph of a menu board, blurred by camera shake" width="400"> | <img src="public/samples/menu_restored.jpg" alt="The same photograph after restoration" width="400"> |
| A real hand-held night shot | Restored by Lucid, default settings |

## What it does

- **Handles real motion blur.** A neural network trained on blurred and sharp photo pairs undoes curved camera shake, and subjects moving against a still background.
- **Measures the smear for you.** Auto tries four working scales on the busiest parts of the photo and keeps the sharpest.
- **Runs on your machine.** On the GPU through WebGPU, or on the CPU when there is none. Photos never leave the device.
- **Region select.** Draw a box around one moving object and restore only that.
- **Batch and video.** Run the same settings over a folder of photos or over frames pulled from a clip, and download a zip.
- **Case reports.** Export a printable record with the original, the result, the exact settings and SHA-256 hashes, and verify files against it later.
- **Classical solvers too.** Wiener, Richardson–Lucy and Tikhonov remain for one straight, even smear and for missed focus.

The first use downloads the model, about 69 MB, and a 28 MB runtime. Both are cached, and the studio then works offline.

## The studio

<img src="docs/screenshots/site.png" alt="The Lucid landing page" width="920">

| Action | How |
|---|---|
| Open an image | Drop it, paste it, or choose a file |
| Compare | Drag the divider, or hold <kbd>Space</kbd> to see the original |
| Zoom and pan | Scroll to zoom, drag to pan, <kbd>F</kbd> to fit, <kbd>1</kbd> for actual pixels |
| Still smeared | Pick a longer **Blur length** |
| Set the blur angle | Choose **Classical**, then drag the kernel dial |
| Select a region | <kbd>R</kbd>, then drag; arrow keys nudge, <kbd>Esc</kbd> clears |
| Keep a result | **Render full quality** adds it to the filmstrip |
| Chain passes | Double-click a filmstrip result to use it as the new input |

## How it works

### Neural engine

The network is [NAFNet](https://github.com/megvii-research/NAFNet) (64 channels) with the [UniMotionDeblur weights](https://huggingface.co/XintianMao1997/UniMotionDeblur), trained on seven motion-blur datasets. Lucid runs it with [ONNX Runtime Web](https://onnxruntime.ai/docs/tutorials/web/).

1. **Load.** The weights are stored at 8 bits per output channel, checked against their SHA-256, and expanded in the browser.
2. **Measure.** The network undoes smears of up to about 30 px. Longer ones are restored on a reduced copy, where the smear is shorter, at the price of fine detail.
3. **Restore.** The photo is processed in overlapping tiles whose borders are blended together, so a large photo needs no more GPU memory than a small one.

Quality on frames from the GoPro test set, which have a sharp original to compare with (PSNR in dB, higher is better):

| Frame | Blurred | Previous Lucid | Neural engine |
|---|---|---|---|
| 0384 | 25.42 | 24.73 | **30.44** |
| 0410 | 29.48 | 13.33 | **34.30** |
| 0854 | 21.99 | 21.92 | **30.55** |
| 0868 | 21.36 | 24.36 | **30.34** |
| 0881 | 21.91 | 21.54 | **34.49** |

These frames are from the test split, but the network was trained on GoPro's training split. Expect less on photographs unlike it. The browser result is tested against the original PyTorch network.

### Classical engine

A photograph $y$ with one uniform blur is the sharp scene $x$ convolved with a kernel $h$, plus noise: $y = h * x + n$. In the frequency domain that is a multiplication, so recovering $x$ is a regularised division.

| Solver | Update | Use it when |
|---|---|---|
| **Wiener** | $\hat{X} = \dfrac{\overline{H}}{\lvert H \rvert^2 + K}\, Y$ | You are still finding the right blur settings. One pass, near-instant. |
| **Richardson–Lucy** | $x_{k+1} = x_k \cdot \left( \tilde{h} * \dfrac{y}{h * x_k} \right)$ | The frame is clean and you want the most detail. Iterative and slower. |
| **Tikhonov** | $\hat{X} = \dfrac{\overline{H}}{\lvert H \rvert^2 + \lambda \lvert L \rvert^2}\, Y$ | The frame is noisy or heavily compressed. Penalises roughness. |

**Detection** reads the kernel from the spectrum: a straight smear leaves evenly spaced dark stripes whose direction and spacing give its angle and length, and a focus blur dims every direction alike. It is accurate on blur added by computer (median errors 0.5° and 0.7% on the 90-image test set) and unreliable on real camera blur.

## What it cannot do

- **Check anything that matters.** The network can produce a sharp result that is wrong, above all in small text, digits and faces. Do not identify a person or read a plate from the restored image alone.
- **Very long smears stay unreadable.** Past roughly 60 px the detail is gone, and no setting brings it back.
- **Missed focus is not motion blur.** The network was not trained for it. Use Classical, then Focus.
- **The classical solvers assume one uniform blur.** On curved shake or a single moving object they leave ringing and ghost edges.

## Performance

Measured in Chromium on an Apple M3 with other programs running, after the model has been downloaded. Preview times include measuring the blur.

| Neural engine | Preview | Full resolution |
|---|---|---|
| GPU, 670 × 760 | about 10 s | |
| GPU, 1280 × 720 | 13 to 35 s, depending on what else is running | |
| GPU, 1920 × 1227 | about 16 s | about 30 s |
| CPU, 670 × 760 | 30 to 60 s | |

Time grows with the number of pixels. Selecting a region is the quickest way to work on a large photo.

| Classical engine, 1920 × 1227 | Preview | Full resolution |
|---|---|---|
| Wiener, Tikhonov | under 0.2 s | about 0.5 to 1 s |
| Richardson–Lucy, 30 iterations | about 2 s | 15 to 25 s |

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
| `npm run test:e2e` | Run the browser tests against a production build |
| `npm run build` | Build the static site into `dist/` |

Pushing to `main` deploys `dist/` to GitHub Pages. The site is static files only. GitHub Pages cannot send the headers that multi-threaded WebAssembly needs, so the service worker adds them; a visitor without WebGPU sees one automatic reload on the first visit.

## Project layout

```
src/
  engine/        Pure typed-array maths: FFT, kernels, the classical solvers, the pipeline
    estimate/    Blur detection
  neural/        Neural engine: model loading, tiles, working scale, backends
  worker/        Web Worker hosts and the client the UI talks to
  app/           State store, studio session, and the context handed to features
  ui/            Router, viewer, controls, kernel dial, filmstrip, image loading
  features/
    region/      Region select
    batch/       Batch images and video frames, zip writer
    report/      Case report export and verification
  pwa/           Service worker: offline use and isolation headers
  styles/        Design tokens and stylesheets
tests/           Unit tests and reference fixtures
reference/python The NumPy implementation the classical engine is verified against
tools/           Builds the model files from the published weights
public/          Fonts, sample photographs and the model
```

The classical engine has no dependencies and no DOM access, so it runs unchanged in a worker and in Node. Its solvers are tested against outputs of the NumPy reference and agree to about one part in a million.

Each feature is a folder that exports a single `mount(app)` function and talks to the rest of the app only through the `AppContext` interface in `src/app/context.ts`.

## Credits

- **Network:** [NAFNet](https://github.com/megvii-research/NAFNet) by Chen et al., MIT. Weights by [UniMotionDeblur](https://arxiv.org/abs/2610.12941), converted by [dbis](https://arxiv.org/abs/2612.10878), Apache 2.0. Changes made here are listed in [`public/models/NOTICE.txt`](public/models/NOTICE.txt).
- **Runtime:** [ONNX Runtime](https://github.com/microsoft/onnxruntime), MIT.
- **Sample photographs:** from the GoPro and RealBlur datasets (CC BY 4.0) and Wikimedia Commons (CC0). Sources are in [`public/samples/CREDITS.txt`](public/samples/CREDITS.txt).
- **Type:** [Geist](https://vercel.com/font), SIL Open Font License.
