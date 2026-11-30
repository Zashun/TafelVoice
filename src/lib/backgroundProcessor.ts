import { FilesetResolver, ImageSegmenter } from "@mediapipe/tasks-vision";
import { WebcamBackgroundSettings } from "../types/rtc";

const WASM_ROOT =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/wasm";
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite";

let segmenterPromise: Promise<ImageSegmenter> | null = null;

async function getSegmenter(): Promise<ImageSegmenter> {
  if (!segmenterPromise) {
    segmenterPromise = (async () => {
      const vision = await FilesetResolver.forVisionTasks(WASM_ROOT);
      try {
        return await ImageSegmenter.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: MODEL_URL,
            delegate: "GPU",
          },
          runningMode: "VIDEO",
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        });
      } catch {
        // Fallback to CPU delegate if WebGL/GPU delegate is unavailable
        return await ImageSegmenter.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: MODEL_URL,
            delegate: "CPU",
          },
          runningMode: "VIDEO",
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        });
      }
    })().catch((err) => {
      segmenterPromise = null;
      throw err;
    });
  }
  return segmenterPromise;
}

/**
 * Real-time local person segmentation pipeline using MediaPipe SelfieSegmenter
 * on an HTML5 Canvas -> `canvas.captureStream(fps)`.
 */
export class WebcamBackgroundProcessor {
  private videoEl: HTMLVideoElement;
  private outCanvas: HTMLCanvasElement;
  private outCtx: CanvasRenderingContext2D;
  private fgCanvas: HTMLCanvasElement;
  private fgCtx: CanvasRenderingContext2D;
  private maskCanvas: HTMLCanvasElement;
  private maskCtx: CanvasRenderingContext2D;

  private settings: WebcamBackgroundSettings;
  private bgImage: HTMLImageElement | null = null;
  private segmenter: ImageSegmenter | null = null;
  private rafId: number | null = null;
  private disposed = false;
  private lastVideoTime = -1;

  public readonly outputStream: MediaStream;

  constructor(
    rawStream: MediaStream,
    initialSettings: WebcamBackgroundSettings,
    targetFps = 30
  ) {
    this.settings = { ...initialSettings };

    const track = rawStream.getVideoTracks()[0];
    const trackSettings = track?.getSettings();
    const width = trackSettings?.width || 1280;
    const height = trackSettings?.height || 720;

    this.videoEl = document.createElement("video");
    this.videoEl.srcObject = rawStream;
    this.videoEl.muted = true;
    this.videoEl.playsInline = true;
    this.videoEl.width = width;
    this.videoEl.height = height;
    this.videoEl.play().catch(() => {});

    this.outCanvas = document.createElement("canvas");
    this.outCanvas.width = width;
    this.outCanvas.height = height;
    this.outCtx = this.outCanvas.getContext("2d", { willReadFrequently: false })!;

    this.fgCanvas = document.createElement("canvas");
    this.fgCanvas.width = width;
    this.fgCanvas.height = height;
    this.fgCtx = this.fgCanvas.getContext("2d")!;

    this.maskCanvas = document.createElement("canvas");
    this.maskCanvas.width = 256;
    this.maskCanvas.height = 256;
    this.maskCtx = this.maskCanvas.getContext("2d")!;

    this.loadBgImage(initialSettings.customImageDataUrl);

    this.outputStream = this.outCanvas.captureStream(targetFps);
    const outTrack = this.outputStream.getVideoTracks()[0];
    if (outTrack && "contentHint" in outTrack) {
      outTrack.contentHint = "motion";
    }

    getSegmenter()
      .then((seg) => {
        if (!this.disposed) {
          this.segmenter = seg;
        }
      })
      .catch((err) => {
        console.warn("[TafelVoice] MediaPipe SelfieSegmenter failed to load:", err);
      });

    this.loop();
  }

  private loadBgImage(dataUrl: string | null): void {
    if (!dataUrl) {
      this.bgImage = null;
      return;
    }
    const img = new Image();
    img.onload = () => {
      if (!this.disposed) this.bgImage = img;
    };
    img.src = dataUrl;
  }

  updateSettings(next: WebcamBackgroundSettings): void {
    const imgChanged = next.customImageDataUrl !== this.settings.customImageDataUrl;
    this.settings = { ...next };
    if (imgChanged) {
      this.loadBgImage(next.customImageDataUrl);
    }
  }

  private drawCoverImage(ctx: CanvasRenderingContext2D, img: HTMLImageElement, w: number, h: number): void {
    const imgRatio = img.width / img.height;
    const canvasRatio = w / h;
    let drawW = w;
    let drawH = h;
    let dx = 0;
    let dy = 0;
    if (imgRatio > canvasRatio) {
      drawW = h * imgRatio;
      dx = (w - drawW) / 2;
    } else {
      drawH = w / imgRatio;
      dy = (h - drawH) / 2;
    }
    ctx.drawImage(img, dx, dy, drawW, drawH);
  }

  private renderFrame(): void {
    const v = this.videoEl;
    if (v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) return;

    const w = v.videoWidth;
    const h = v.videoHeight;
    if (this.outCanvas.width !== w || this.outCanvas.height !== h) {
      this.outCanvas.width = w;
      this.outCanvas.height = h;
      this.fgCanvas.width = w;
      this.fgCanvas.height = h;
    }

    // If mode is off or segmenter still loading, pass through raw video cleanly
    if (this.settings.mode === "off" || !this.segmenter) {
      this.outCtx.drawImage(v, 0, 0, w, h);
      return;
    }

    if (v.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = v.currentTime;

    try {
      const result = this.segmenter.segmentForVideo(v, performance.now());
      const mask = result.confidenceMasks?.[0];
      if (!mask) {
        this.outCtx.drawImage(v, 0, 0, w, h);
        result.close();
        return;
      }

      const mw = mask.width;
      const mh = mask.height;
      if (this.maskCanvas.width !== mw || this.maskCanvas.height !== mh) {
        this.maskCanvas.width = mw;
        this.maskCanvas.height = mh;
      }

      const floatData = mask.getAsFloat32Array();
      const maskImg = this.maskCtx.createImageData(mw, mh);
      const pixels = maskImg.data;
      for (let i = 0; i < floatData.length; i++) {
        // Soft smoothstep around 0.45..0.65 for clean anti-aliased person edges
        const c = floatData[i];
        const alpha = c <= 0.35 ? 0 : c >= 0.65 ? 255 : Math.round(((c - 0.35) / 0.3) * 255);
        const idx = i * 4;
        pixels[idx] = 255;
        pixels[idx + 1] = 255;
        pixels[idx + 2] = 255;
        pixels[idx + 3] = alpha;
      }
      this.maskCtx.putImageData(maskImg, 0, 0);
      result.close();

      // 1. Draw Background onto outCanvas
      this.outCtx.save();
      this.outCtx.clearRect(0, 0, w, h);
      if (this.settings.mode === "blur") {
        this.outCtx.filter = "blur(14px)";
        this.outCtx.drawImage(v, -16, -16, w + 32, h + 32);
        this.outCtx.filter = "none";
      } else if (this.settings.mode === "image" && this.bgImage) {
        this.drawCoverImage(this.outCtx, this.bgImage, w, h);
      } else if (this.settings.mode === "chroma") {
        this.outCtx.fillStyle = "#00FF00";
        this.outCtx.fillRect(0, 0, w, h);
      } else {
        this.outCtx.drawImage(v, 0, 0, w, h);
      }
      this.outCtx.restore();

      // 2. Cut out person foreground on fgCanvas using mask
      this.fgCtx.save();
      this.fgCtx.clearRect(0, 0, w, h);
      this.fgCtx.globalCompositeOperation = "source-over";
      this.fgCtx.drawImage(v, 0, 0, w, h);
      this.fgCtx.globalCompositeOperation = "destination-in";
      this.fgCtx.filter = "blur(1.5px)";
      this.fgCtx.drawImage(this.maskCanvas, 0, 0, w, h);
      this.fgCtx.filter = "none";
      this.fgCtx.restore();

      // 3. Composite foreground person over background
      this.outCtx.drawImage(this.fgCanvas, 0, 0, w, h);
    } catch {
      this.outCtx.drawImage(v, 0, 0, w, h);
    }
  }

  private loop = (): void => {
    if (this.disposed) return;
    this.renderFrame();
    this.rafId = window.requestAnimationFrame(this.loop);
  };

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.videoEl.pause();
    this.videoEl.srcObject = null;
    this.outputStream.getTracks().forEach((t) => t.stop());
  }
}
