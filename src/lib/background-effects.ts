// Background effects for the P2P classroom (owner order 20 Nov 08:55).
//
// HOW IT WORKS: the local camera frame is segmented on THIS device with
// the classic @mediapipe/selfie_segmentation library (Apache-2.0, free,
// no account, no card, no server) and composited on a canvas; the
// canvas stream's video track is what the peer sees (replaceTrack), so
// the effect works over plain P2P with no vendor and no minutes.
//
// WHY THE CLASSIC PACKAGE, NOT TASKS-VISION: the tasks-vision
// ImageSegmenter model URL was checked live on 20 Nov 2026 and 404s on
// every variant (selfie_segmenter / selfie_segmenter_landscape,
// float16/latest and /1). The classic package ships its model and wasm
// binaries INSIDE the npm package, and scripts/copy-mediapipe.mjs
// copies them into public/mediapipe/selfie_segmentation/ at install
// time — the browser loads them from OUR OWN domain, so no CDN or
// model URL can break the feature.
//
// HONEST LIMITS (say them plainly, in code and in the report):
// - The processed video is capped at 640x360 and segmentation runs at
//   most ~12 frames/s (the last mask is reused between segments) —
//   this keeps a classroom laptop/phone usable. The picture is a little
//   softer than the raw camera; that is the trade for on-device effects.
// - The effect is LOCAL only: it changes what the other side sees of
//   YOUR camera. It does not touch the other person's video, and it
//   does not apply to screen sharing (the shared screen replaces the
//   camera track while sharing; the effect resumes when sharing stops).
// - If the model fails to load (files missing, browser without
//   WebAssembly), start() returns null and the classroom falls back to
//   the raw camera — the call never breaks over background effects.
import type { Results, SelfieSegmentation } from "@mediapipe/selfie_segmentation";

export type BackgroundMode = "none" | "blur" | "studio";

export const BACKGROUND_MODES: { id: BackgroundMode; label: string }[] = [
  { id: "none", label: "Off" },
  { id: "blur", label: "Blur" },
  { id: "studio", label: "Studio" },
];

/** Runtime files copied from the npm package into public/ (see
 *  scripts/copy-mediapipe.mjs). Served from the portal's own domain. */
const ASSET_BASE = "/mediapipe/selfie_segmentation";

/** Processed video size — capped so the effect stays cheap on phones. */
const PROCESS_W = 640;
const PROCESS_H = 360;
/** Segment at most ~12 frames/s; the last mask is reused between runs. */
const SEGMENT_EVERY_MS = 80;

/** One segmenter per page session — loading the model twice (e.g.
 *  Blur → Studio → Blur) would re-download ~12 MB of wasm. */
let segmenterPromise: Promise<SelfieSegmentation | null> | null = null;

async function loadSegmenter(
  onMask: (mask: CanvasImageSource) => void,
): Promise<SelfieSegmentation | null> {
  if (!segmenterPromise) {
    segmenterPromise = (async () => {
      try {
        const { SelfieSegmentation } = await import("@mediapipe/selfie_segmentation");
        const seg = new SelfieSegmentation({
          locateFile: (file) => `${ASSET_BASE}/${file}`,
        });
        // modelSelection 1 = the landscape (16:9) model.
        seg.setOptions({ modelSelection: 1 });
        seg.onResults((results: Results) => {
          // The mask is a canvas OR an ImageBitmap (GPU path) — both
          // work with drawImage, which is all the compositor uses.
          onMask(results.segmentationMask as CanvasImageSource);
        });
        await seg.initialize();
        return seg;
      } catch (e) {
        console.error("[background-effects] could not load the segmenter", e);
        segmenterPromise = null;
        return null;
      }
    })();
  }
  return segmenterPromise;
}

export class BackgroundEffectProcessor {
  private seg: SelfieSegmentation | null = null;
  private video: HTMLVideoElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private personCanvas: HTMLCanvasElement | null = null;
  private mask: CanvasImageSource | null = null;
  private raf = 0;
  private running = false;
  private paused = false;
  private busy = false;
  private lastSendAt = 0;
  private lastVideoTime = -1;
  private outputStream: MediaStream | null = null;
  private mode: BackgroundMode = "blur";
  private stopped = false;

  onError?: (message: string) => void;
  onReady?: () => void;

  /** Start processing `source` (the raw camera stream) in `mode`.
   *  Returns the processed stream (video only — the caller adds the
   *  raw audio tracks), or null when the effect could not start. */
  async start(source: MediaStream, mode: BackgroundMode): Promise<MediaStream | null> {
    this.stopped = false;
    this.mode = mode;
    const videoTrack = source.getVideoTracks()[0];
    if (!videoTrack) return null;

    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = new MediaStream([videoTrack]);
    try {
      await video.play();
    } catch {
      return null;
    }
    this.video = video;

    const canvas = document.createElement("canvas");
    canvas.width = PROCESS_W;
    canvas.height = PROCESS_H;
    this.canvas = canvas;
    const personCanvas = document.createElement("canvas");
    personCanvas.width = PROCESS_W;
    personCanvas.height = PROCESS_H;
    this.personCanvas = personCanvas;

    const seg = await loadSegmenter((mask) => {
      this.mask = mask;
    });
    if (this.stopped) return null;
    if (!seg) {
      this.onError?.(
        "Background effects could not load on this device — showing your normal camera.",
      );
      return null;
    }
    this.seg = seg;

    this.outputStream = canvas.captureStream(30);
    this.running = true;
    this.raf = requestAnimationFrame(this.loop);
    this.onReady?.();
    return this.outputStream;
  }

  setMode(mode: BackgroundMode) {
    this.mode = mode;
  }

  /** Pause the loop (camera off / screen sharing) — keeps the last
   *  frame on the output track and stops burning CPU. */
  setPaused(paused: boolean) {
    this.paused = paused;
  }

  stop() {
    this.stopped = true;
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.outputStream?.getTracks().forEach((t) => t.stop());
    this.outputStream = null;
    if (this.video) {
      this.video.pause();
      this.video.srcObject = null;
      this.video = null;
    }
    this.mask = null;
    // The segmenter is deliberately NOT closed: it is shared per page
    // session, so turning the effect back on does not reload the model.
  }

  private loop = () => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.loop);
    if (this.paused) return;
    const video = this.video;
    const seg = this.seg;
    if (!video || !seg) return;
    const now = performance.now();
    if (video.readyState >= 2 && video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = video.currentTime;
      if (!this.busy && now - this.lastSendAt >= SEGMENT_EVERY_MS) {
        this.lastSendAt = now;
        this.busy = true;
        void seg
          .send({ image: video })
          .catch(() => {
            // One bad frame (e.g. the camera stopped) — the next frame
            // retries; only a dead segmenter stops the effect.
            this.onError?.(
              "Background effects stopped working — showing your normal camera.",
            );
          })
          .finally(() => {
            this.busy = false;
          });
      }
    }
    this.drawFrame();
  };

  private drawFrame() {
    const canvas = this.canvas;
    const personCanvas = this.personCanvas;
    const video = this.video;
    if (!canvas || !personCanvas || !video) return;
    const ctx = canvas.getContext("2d");
    const pctx = personCanvas.getContext("2d");
    if (!ctx || !pctx) return;
    const w = PROCESS_W;
    const h = PROCESS_H;

    // Background: blurred camera, or a simple studio gradient.
    if (this.mode === "studio") {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, "#065f46");
      grad.addColorStop(1, "#022c22");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "rgba(217, 180, 84, 0.25)";
      ctx.beginPath();
      ctx.arc(w * 0.85, h * 0.2, h * 0.45, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.filter = "blur(16px) saturate(1.1)";
      ctx.drawImage(video, 0, 0, w, h);
      ctx.filter = "none";
    }

    // Person: cut out of the raw frame with the latest mask.
    if (this.mask) {
      pctx.clearRect(0, 0, w, h);
      pctx.drawImage(video, 0, 0, w, h);
      pctx.globalCompositeOperation = "destination-in";
      pctx.drawImage(this.mask, 0, 0, w, h);
      pctx.globalCompositeOperation = "source-over";
      ctx.drawImage(personCanvas, 0, 0);
    } else {
      // No mask yet (first frames) — show the raw frame so the tile is
      // never blank.
      ctx.drawImage(video, 0, 0, w, h);
    }
  }
}
