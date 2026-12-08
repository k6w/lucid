/** Static markup for the Batch dialog. Elements the code needs carry data-ref. */

const svg = (d: string) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;

export const ICON = {
  close: svg('M6 6l12 12M18 6 6 18'),
  down: svg('M12 4v11M7 10l5 5 5-5M5 20h14'),
  open: svg('M14 4h6v6M20 4l-9 9M18 14v6H4V6h6'),
  retry: svg('M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4'),
  remove: svg('M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13'),
};

export const TEMPLATE = `
<header class="bt-head">
  <h2 id="bt-title">Batch</h2>
  <p class="bt-applies"><span>Applies</span><output data-ref="summary"></output></p>
  <button type="button" class="sb flat bt-x" data-ref="close" aria-label="Close batch">${ICON.close}</button>
</header>
<div class="bt-body">
  <section class="bt-src" aria-label="Source">
    <div class="seg" role="tablist" aria-label="Source type">
      <button type="button" role="tab" id="bt-tab-img" aria-controls="bt-pane-img" aria-selected="true" class="on">Images</button>
      <button type="button" role="tab" id="bt-tab-vid" aria-controls="bt-pane-vid" aria-selected="false" tabindex="-1">Video</button>
    </div>
    <div role="tabpanel" id="bt-pane-img" aria-labelledby="bt-tab-img" class="bt-pane">
      <div class="bt-drop" data-ref="dropImg">
        <p>Drop photos here</p>
        <button type="button" class="sb" data-ref="pickImg">Choose images…</button>
        <p class="bt-note">JPEG, PNG or WebP, any size. Each is rendered at full resolution and saved as PNG.</p>
      </div>
      <input type="file" accept="image/*" multiple hidden data-ref="fileImg">
    </div>
    <div role="tabpanel" id="bt-pane-vid" aria-labelledby="bt-tab-vid" class="bt-pane" hidden>
      <div class="bt-drop" data-ref="dropVid">
        <p>Drop a video here</p>
        <button type="button" class="sb" data-ref="pickVid">Choose a video…</button>
        <p class="bt-note">Any file this browser plays, usually MP4 (H.264) or WebM. Frames are taken by seeking, at the video’s full size.</p>
      </div>
      <input type="file" accept="video/*" hidden data-ref="fileVid">
      <div class="bt-vid" data-ref="vidBox" hidden>
        <video data-ref="video" controls muted playsinline preload="auto"></video>
        <p class="bt-vname" data-ref="vidName"></p>
        <div class="bt-grid">
          <div class="f"><label for="bt-start">Start, s <button type="button" class="bt-now" data-ref="startNow">Use player time</button></label>
            <input id="bt-start" type="number" min="0" step="0.1" inputmode="decimal" data-ref="start"></div>
          <div class="f"><label for="bt-end">End, s <button type="button" class="bt-now" data-ref="endNow">Use player time</button></label>
            <input id="bt-end" type="number" min="0" step="0.1" inputmode="decimal" data-ref="end"></div>
          <div class="f"><label for="bt-step">Take one every</label>
            <div class="bt-step"><input id="bt-step" type="number" min="1" step="1" inputmode="decimal" value="30" data-ref="step">
              <div class="seg" role="radiogroup" aria-label="Step unit" data-ref="unit">
                <button type="button" role="radio" aria-checked="true" class="on" data-unit="frames">frames</button>
                <button type="button" role="radio" aria-checked="false" data-unit="seconds">seconds</button>
              </div></div></div>
          <div class="f"><label for="bt-fps">Frame rate, fps <span class="bt-fpsnote" data-ref="fpsNote"></span></label>
            <input id="bt-fps" type="number" min="1" max="240" step="any" inputmode="decimal" value="30" data-ref="fps"></div>
        </div>
        <p class="bt-plan" data-ref="plan" role="status"></p>
        <button type="button" class="sb w" data-ref="addFrames">Add frames to queue</button>
      </div>
    </div>
  </section>
  <section class="bt-q" aria-labelledby="bt-q-h">
    <div class="bt-qhead"><h3 id="bt-q-h">Queue <span data-ref="count" class="bt-count"></span></h3>
      <button type="button" class="sb flat" data-ref="clear">Clear queue</button></div>
    <ol class="bt-list" data-ref="list"></ol>
    <p class="bt-empty" data-ref="empty">Nothing queued. Add photos or video frames; they run one at a time with the settings above, and you can download them as one zip.</p>
  </section>
</div>
<footer class="bt-foot">
  <p data-ref="status" role="status" aria-live="polite"></p>
  <button type="button" class="sb" data-ref="cancel" hidden>Cancel</button>
  <button type="button" class="sb" data-ref="zip">${ICON.down}Download all (.zip)</button>
  <button type="button" class="sb go" data-ref="run">Run batch</button>
</footer>
<div class="bt-readers" data-ref="readers" aria-hidden="true"></div>`;
