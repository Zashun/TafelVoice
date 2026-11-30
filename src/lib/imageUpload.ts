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
 * and returns a public URL (using a unique timestamped filename for groups to prevent CDN caching).
 */
export async function uploadAvatarBlob(
  scope: "users" | "groups",
  entityId: string,
  blob: Blob,
  contentType: string,
  ext: string
): Promise<string> {
  const ts = Date.now();
  const path =
    scope === "groups"
      ? `groups/${entityId}/avatar_${ts}.${ext}`
      : `users/${entityId}/avatar_${ts}.${ext}`;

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
  return `${data.publicUrl}?v=${ts}`;
}

/**
 * Resizes and uploads a wide Group Banner image (max 800x240) to Supabase Storage `avatars`.
 */
export async function uploadGroupBannerImage(groupId: string, file: File): Promise<string> {
  if (!ALLOWED_TYPES.has(file.type)) {
    throw new Error("Bitte wähle ein JPG-, PNG- oder WebP-Bild aus.");
  }

  const bitmap = await createImageBitmap(file);
  let blob: Blob;
  let contentType = "image/webp";
  let ext = "webp";

  try {
    const targetW = Math.min(800, bitmap.width);
    const targetH = Math.min(240, Math.round(targetW * (240 / 800)));

    const srcRatio = bitmap.width / bitmap.height;
    const dstRatio = targetW / targetH;
    let sx = 0;
    let sy = 0;
    let sw = bitmap.width;
    let sh = bitmap.height;

    if (srcRatio > dstRatio) {
      sw = Math.round(bitmap.height * dstRatio);
      sx = Math.floor((bitmap.width - sw) / 2);
    } else {
      sh = Math.round(bitmap.width / dstRatio);
      sy = Math.floor((bitmap.height - sh) / 2);
    }

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas-Kontext nicht verfügbar.");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, targetW, targetH);

    const webp = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.84)
    );
    if (webp && webp.type === "image/webp") {
      blob = webp;
    } else {
      const jpg = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.85)
      );
      if (!jpg) throw new Error("Banner konnte nicht komprimiert werden.");
      blob = jpg;
      contentType = "image/jpeg";
      ext = "jpg";
    }
  } finally {
    bitmap.close();
  }

  const ts = Date.now();
  const path = `groups/${groupId}/banner_${ts}.${ext}`;
  const { error: uploadErr } = await supabase.storage.from("avatars").upload(path, blob, {
    contentType,
    upsert: true,
    cacheControl: "3600",
  });

  if (uploadErr) {
    throw new Error(
      `Banner-Upload fehlgeschlagen (${uploadErr.message}). Bitte prüfe supabase/storage_avatars.sql.`
    );
  }

  const { data } = supabase.storage.from("avatars").getPublicUrl(path);
  return `${data.publicUrl}?v=${ts}`;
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
