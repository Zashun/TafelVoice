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
 * Real-time local person segmentation & optional 9:16 Portrait Face-Tracking pipeline
 * using MediaPipe SelfieSegmenter on an HTML5 Canvas -> `canvas.captureStream(fps)`.
 */
export class WebcamBackgroundProcessor {
  private videoEl: HTMLVideoElement;
  private outCanvas: HTMLCanvasElement;
  private outCtx: CanvasRenderingContext2D;
  private compCanvas: HTMLCanvasElement;
  private compCtx: CanvasRenderingContext2D;
  private fgCanvas: HTMLCanvasElement;
  private fgCtx: CanvasRenderingContext2D;
  private maskCanvas: HTMLCanvasElement;
  private maskCtx: CanvasRenderingContext2D;

  private settings: WebcamBackgroundSettings;
  private portraitFaceTrack: boolean;
  private smoothedCenterX = 0.5;
  private bgImage: HTMLImageElement | null = null;
  private segmenter: ImageSegmenter | null = null;
  private rafId: number | null = null;
  private disposed = false;
  private lastVideoTime = -1;

  public readonly outputStream: MediaStream;

  constructor(
    rawStream: MediaStream,
    initialSettings: WebcamBackgroundSettings,
    targetFps = 30,
    portraitFaceTrack = false
  ) {
    this.settings = { ...initialSettings };
    this.portraitFaceTrack = portraitFaceTrack;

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

    const initOutW = portraitFaceTrack ? Math.max(240, Math.round((height * 9) / 16)) : width;
    this.outCanvas = document.createElement("canvas");
    this.outCanvas.width = initOutW;
    this.outCanvas.height = height;
    this.outCtx = this.outCanvas.getContext("2d", { willReadFrequently: false })!;

    this.compCanvas = document.createElement("canvas");
    this.compCanvas.width = width;
    this.compCanvas.height = height;
    this.compCtx = this.compCanvas.getContext("2d")!;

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

  setPortraitFaceTrack(enabled: boolean): void {
    this.portraitFaceTrack = enabled;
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

  private flushToOutput(source: HTMLVideoElement | HTMLCanvasElement, srcW: number, srcH: number): void {
    if (this.portraitFaceTrack) {
      const cropW = Math.min(srcW, Math.max(240, Math.round((srcH * 9) / 16)));
      if (this.outCanvas.width !== cropW || this.outCanvas.height !== srcH) {
        this.outCanvas.width = cropW;
        this.outCanvas.height = srcH;
      }
      const centerPx = this.smoothedCenterX * srcW;
      const sx = Math.max(0, Math.min(srcW - cropW, Math.round(centerPx - cropW / 2)));
      this.outCtx.drawImage(source, sx, 0, cropW, srcH, 0, 0, cropW, srcH);
    } else {
      if (this.outCanvas.width !== srcW || this.outCanvas.height !== srcH) {
        this.outCanvas.width = srcW;
        this.outCanvas.height = srcH;
      }
      this.outCtx.drawImage(source, 0, 0, srcW, srcH);
    }
  }

  private renderFrame(): void {
    const v = this.videoEl;
    if (v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) return;

    const w = v.videoWidth;
    const h = v.videoHeight;
    if (this.compCanvas.width !== w || this.compCanvas.height !== h) {
      this.compCanvas.width = w;
      this.compCanvas.height = h;
      this.fgCanvas.width = w;
      this.fgCanvas.height = h;
    }

    const needsSegmenter = this.settings.mode !== "off" || this.portraitFaceTrack;
    if (!needsSegmenter || !this.segmenter) {
      this.flushToOutput(v, w, h);
      return;
    }

    if (v.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = v.currentTime;

    try {
      const result = this.segmenter.segmentForVideo(v, performance.now());
      const mask = result.confidenceMasks?.[0];
      if (!mask) {
        result.close();
        this.flushToOutput(v, w, h);
        return;
      }

      const mw = mask.width;
      const mh = mask.height;
      const floatData = mask.getAsFloat32Array();

      // Compute smooth horizontal face/head centroid (weighted to upper 45% of detected person)
      if (this.portraitFaceTrack) {
        let minY = mh;
        let maxY = 0;
        for (let y = 0; y < mh; y += 2) {
          for (let x = 0; x < mw; x += 2) {
            if (floatData[y * mw + x] > 0.55) {
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
        if (maxY > minY) {
          const headCutoff = minY + (maxY - minY) * 0.45;
          let sumX = 0;
          let weightSum = 0;
          for (let y = minY; y <= headCutoff; y += 2) {
            for (let x = 0; x < mw; x += 2) {
              const c = floatData[y * mw + x];
              if (c > 0.55) {
                sumX += x * c;
                weightSum += c;
              }
            }
          }
          if (weightSum > 8) {
            const targetNormX = sumX / weightSum / mw;
            // Gentle exponential lerp for calm, cinematic auto-framing
            this.smoothedCenterX += (targetNormX - this.smoothedCenterX) * 0.08;
          }
        }
      }

      if (this.settings.mode === "off") {
        result.close();
        this.flushToOutput(v, w, h);
        return;
      }

      if (this.maskCanvas.width !== mw || this.maskCanvas.height !== mh) {
        this.maskCanvas.width = mw;
        this.maskCanvas.height = mh;
      }

      const maskImg = this.maskCtx.createImageData(mw, mh);
      const pixels = maskImg.data;
      for (let i = 0; i < floatData.length; i++) {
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

      // 1. Draw Background onto compCanvas
      this.compCtx.save();
      this.compCtx.clearRect(0, 0, w, h);
      if (this.settings.mode === "blur") {
        this.compCtx.filter = "blur(14px)";
        this.compCtx.drawImage(v, -16, -16, w + 32, h + 32);
        this.compCtx.filter = "none";
      } else if (this.settings.mode === "image" && this.bgImage) {
        this.drawCoverImage(this.compCtx, this.bgImage, w, h);
      } else if (this.settings.mode === "chroma") {
        this.compCtx.fillStyle = "#00FF00";
        this.compCtx.fillRect(0, 0, w, h);
      } else {
        this.compCtx.drawImage(v, 0, 0, w, h);
      }
      this.compCtx.restore();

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

      // 3. Composite foreground person over background & flush (with optional 9:16 crop)
      this.compCtx.drawImage(this.fgCanvas, 0, 0, w, h);
      this.flushToOutput(this.compCanvas, w, h);
    } catch {
      this.flushToOutput(v, w, h);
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
