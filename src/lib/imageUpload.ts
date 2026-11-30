import { supabase } from "./supabase";

const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

/**
 * Resizes and center-crops an image file to at most `maxSize x maxSize` (default 256x256)
 * and compresses it client-side to WebP (with JPEG fallback).
 */
export async function resizeAndCompressAvatar(
  file: File,
  maxSize = 256
): Promise<{ blob: Blob; contentType: string; ext: string }> {
  if (!ALLOWED_TYPES.has(file.type)) {
    throw new Error("Bitte wähle ein JPG-, PNG- oder WebP-Bild aus.");
  }

  const bitmap = await createImageBitmap(file);
  try {
    const srcSize = Math.min(bitmap.width, bitmap.height);
    const sx = Math.floor((bitmap.width - srcSize) / 2);
    const sy = Math.floor((bitmap.height - srcSize) / 2);
    const targetSize = Math.min(maxSize, srcSize);

    const canvas = document.createElement("canvas");
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas-Kontext nicht verfügbar.");

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, sx, sy, srcSize, srcSize, 0, 0, targetSize, targetSize);

    const webpBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.84)
    );
    if (webpBlob && webpBlob.type === "image/webp") {
      return { blob: webpBlob, contentType: "image/webp", ext: "webp" };
    }

    const jpegBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85)
    );
    if (!jpegBlob) {
      throw new Error("Bild konnte nicht komprimiert werden.");
    }
    return { blob: jpegBlob, contentType: "image/jpeg", ext: "jpg" };
  } finally {
    bitmap.close();
  }
}

/**
 * Uploads an already cropped & compressed avatar Blob to the public Supabase Storage bucket `avatars`
 * and returns a cache-busted public URL.
 */
export async function uploadAvatarBlob(
  scope: "users" | "groups",
  entityId: string,
  blob: Blob,
  contentType: string,
  ext: string
): Promise<string> {
  const path = `${scope}/${entityId}/avatar.${ext}`;

  const { error: uploadErr } = await supabase.storage.from("avatars").upload(path, blob, {
    contentType,
    upsert: true,
    cacheControl: "3600",
  });

  if (uploadErr) {
    throw new Error(
      `Upload fehlgeschlagen (${uploadErr.message}). Bitte prüfe, ob supabase/storage_avatars.sql ausgeführt wurde.`
    );
  }

  const { data } = supabase.storage.from("avatars").getPublicUrl(path);
  return `${data.publicUrl}?v=${Date.now()}`;
}

/**
 * Uploads a compressed avatar to the public Supabase Storage bucket `avatars`
 * and returns a cache-busted public URL.
 */
export async function uploadAvatarImage(
  scope: "users" | "groups",
  entityId: string,
  file: File
): Promise<string> {
  const { blob, contentType, ext } = await resizeAndCompressAvatar(file, 256);
  return uploadAvatarBlob(scope, entityId, blob, contentType, ext);
}
