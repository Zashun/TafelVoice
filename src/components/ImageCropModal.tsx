import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Crop, Loader2, Move, X, ZoomIn } from "lucide-react";

interface ImageCropModalProps {
  file: File | null;
  shape: "circle" | "rounded-square";
  title?: string;
  onCancel: () => void;
  onConfirm: (blob: Blob, contentType: string, ext: string) => void;
}

const VIEWPORT_SIZE = 264;
const EXPORT_SIZE = 256;

export function ImageCropModal({
  file,
  shape,
  title,
  onCancel,
  onConfirm,
}: ImageCropModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [imgEl, setImgEl] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [processing, setProcessing] = useState(false);
  const dragStartRef = useRef({ px: 0, py: 0, ox: 0, oy: 0 });

  useEffect(() => {
    if (!file) {
      setImgEl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setImgEl(img);
      setZoom(1);
      setOffset({ x: 0, y: 0 });
    };
    img.src = url;
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [file]);

  const clampOffset = useCallback(
    (ox: number, oy: number, nextZoom: number, img: HTMLImageElement | null) => {
      if (!img) return { x: 0, y: 0 };
      const baseScale = Math.max(VIEWPORT_SIZE / img.width, VIEWPORT_SIZE / img.height);
      const drawW = img.width * baseScale * nextZoom;
      const drawH = img.height * baseScale * nextZoom;
      const maxX = Math.max(0, (drawW - VIEWPORT_SIZE) / 2);
      const maxY = Math.max(0, (drawH - VIEWPORT_SIZE) / 2);
      return {
        x: Math.max(-maxX, Math.min(maxX, ox)),
        y: Math.max(-maxY, Math.min(maxY, oy)),
      };
    },
    []
  );

  // Redraw preview canvas whenever image, zoom, offset, or shape changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !imgEl) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, VIEWPORT_SIZE, VIEWPORT_SIZE);
    ctx.fillStyle = "#0d0f14";
    ctx.fillRect(0, 0, VIEWPORT_SIZE, VIEWPORT_SIZE);

    const baseScale = Math.max(VIEWPORT_SIZE / imgEl.width, VIEWPORT_SIZE / imgEl.height);
    const drawW = imgEl.width * baseScale * zoom;
    const drawH = imgEl.height * baseScale * zoom;
    const dx = (VIEWPORT_SIZE - drawW) / 2 + offset.x;
    const dy = (VIEWPORT_SIZE - drawH) / 2 + offset.y;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(imgEl, dx, dy, drawW, drawH);

    // Draw outer mask overlay
    ctx.save();
    ctx.fillStyle = "rgba(0, 0, 0, 0.58)";
    ctx.beginPath();
    ctx.rect(0, 0, VIEWPORT_SIZE, VIEWPORT_SIZE);
    const pad = 10;
    const innerSize = VIEWPORT_SIZE - pad * 2;
    if (shape === "circle") {
      ctx.arc(VIEWPORT_SIZE / 2, VIEWPORT_SIZE / 2, innerSize / 2, 0, Math.PI * 2, true);
    } else {
      const r = 34;
      const x = pad;
      const y = pad;
      const w = innerSize;
      const h = innerSize;
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    }
    ctx.fill("evenodd");

    // Draw crisp guide stroke
    ctx.strokeStyle = "rgba(255, 255, 255, 0.78)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    if (shape === "circle") {
      ctx.arc(VIEWPORT_SIZE / 2, VIEWPORT_SIZE / 2, innerSize / 2, 0, Math.PI * 2);
    } else {
      const r = 34;
      const x = pad;
      const y = pad;
      const w = innerSize;
      const h = innerSize;
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    }
    ctx.stroke();
    ctx.restore();
  }, [imgEl, zoom, offset, shape]);

  if (!file) return null;

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragStartRef.current = {
      px: e.clientX,
      py: e.clientY,
      ox: offset.x,
      oy: offset.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragging) return;
    const dx = e.clientX - dragStartRef.current.px;
    const dy = e.clientY - dragStartRef.current.py;
    setOffset(clampOffset(dragStartRef.current.ox + dx, dragStartRef.current.oy + dy, zoom, imgEl));
  };

  const handlePointerUp = () => {
    setDragging(false);
  };

  const handleZoomChange = (nextZoom: number) => {
    const clampedZoom = Math.max(1, Math.min(3, nextZoom));
    setZoom(clampedZoom);
    setOffset((prev) => clampOffset(prev.x, prev.y, clampedZoom, imgEl));
  };

  const handleConfirm = async () => {
    if (!imgEl || processing) return;
    setProcessing(true);
    try {
      const outCanvas = document.createElement("canvas");
      outCanvas.width = EXPORT_SIZE;
      outCanvas.height = EXPORT_SIZE;
      const ctx = outCanvas.getContext("2d");
      if (!ctx) return;

      const ratio = EXPORT_SIZE / VIEWPORT_SIZE;
      const baseScale = Math.max(VIEWPORT_SIZE / imgEl.width, VIEWPORT_SIZE / imgEl.height);
      const drawW = imgEl.width * baseScale * zoom * ratio;
      const drawH = imgEl.height * baseScale * zoom * ratio;
      const dx = ((VIEWPORT_SIZE - imgEl.width * baseScale * zoom) / 2 + offset.x) * ratio;
      const dy = ((VIEWPORT_SIZE - imgEl.height * baseScale * zoom) / 2 + offset.y) * ratio;

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(imgEl, dx, dy, drawW, drawH);

      const webp = await new Promise<Blob | null>((resolve) =>
        outCanvas.toBlob(resolve, "image/webp", 0.85)
      );
      if (webp && webp.type === "image/webp") {
        onConfirm(webp, "image/webp", "webp");
        return;
      }

      const jpeg = await new Promise<Blob | null>((resolve) =>
        outCanvas.toBlob(resolve, "image/jpeg", 0.86)
      );
      if (jpeg) {
        onConfirm(jpeg, "image/jpeg", "jpg");
      }
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#13161f] p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.07] pb-3">
          <div className="flex items-center gap-2">
            <Crop className="h-4 w-4 text-indigo-400" />
            <h3 className="text-sm font-semibold text-white">
              {title || (shape === "circle" ? "Profilbild zuschneiden" : "Gruppenbild zuschneiden")}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 flex flex-col items-center gap-3">
          <div className="relative overflow-hidden rounded-xl border border-white/15 shadow-inner">
            <canvas
              ref={canvasRef}
              width={VIEWPORT_SIZE}
              height={VIEWPORT_SIZE}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onWheel={(e) => {
                e.preventDefault();
                handleZoomChange(zoom + (e.deltaY < 0 ? 0.12 : -0.12));
              }}
              className={`block touch-none select-none ${
                dragging ? "cursor-grabbing" : "cursor-grab"
              }`}
            />
          </div>

          <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
            <Move className="h-3.5 w-3.5 text-zinc-500" />
            <span>Mit der Maus verschieben · Ausgabe 256×256 px</span>
          </div>

          <div className="w-full space-y-1">
            <div className="flex items-center justify-between text-xs text-zinc-300">
              <span className="flex items-center gap-1.5">
                <ZoomIn className="h-3.5 w-3.5 text-indigo-400" />
                <span>Zoom</span>
              </span>
              <span className="font-mono text-[11px] text-indigo-300">{zoom.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min={1}
              max={3}
              step={0.02}
              value={zoom}
              onChange={(e) => handleZoomChange(Number(e.target.value))}
              className="tv-slider w-full"
            />
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border border-white/10 px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-white/10"
          >
            Abbrechen
          </button>
          <button
            type="button"
            disabled={!imgEl || processing}
            onClick={handleConfirm}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-50"
          >
            {processing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Check className="h-3.5 w-3.5" />
            )}
            <span>Übernehmen & Hochladen</span>
          </button>
        </div>
      </div>
    </div>
  );
}
