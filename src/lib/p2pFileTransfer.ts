import Peer, { DataConnection } from "peerjs";
import { convertFileSrc } from "@tauri-apps/api/core";
import { appDataDir, join } from "@tauri-apps/api/path";
import { BaseDirectory, mkdir, readFile, writeFile } from "@tauri-apps/plugin-fs";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { Profile } from "../types/social";
import { soundManager } from "./soundManager";
import { RTC_CONFIG } from "./webrtc";

const IMAGE_EXT_REGEX = /\.(png|jpe?g|webp|gif|bmp)$/i;

export function isImageTransferFile(fileName: string, mimeType?: string): boolean {
  if (mimeType && mimeType.toLowerCase().startsWith("image/")) return true;
  return IMAGE_EXT_REGEX.test(fileName.trim());
}

export function guessImageMime(fileName: string, mimeType?: string): string {
  if (mimeType && mimeType.toLowerCase().startsWith("image/")) return mimeType;
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".bmp")) return "image/bmp";
  return "image/jpeg";
}

export async function loadLocalImageAsBlobUrl(
  localFullPath?: string,
  fileName = "image.png",
  mimeType?: string
): Promise<string | null> {
  if (!localFullPath || !isTauriRuntime()) return null;
  try {
    const bytes = await readFile(localFullPath);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: guessImageMime(fileName, mimeType) });
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

export const MAX_P2P_FILE_BYTES = 500 * 1024 * 1024; // 500 MB
const CHUNK_SIZE = 64 * 1024; // 64 KB
const TRANSFERS_STORAGE_KEY = "tafelvoice:transfers:v1";

export interface P2PFileTransferItem {
  id: string;
  chatKey: string; // "dm:<otherUserId>" or "group:<groupId>"
  direction: "sent" | "received";
  senderId: string;
  senderName: string;
  senderColor: string;
  senderAvatarUrl?: string | null;
  fileName: string;
  fileSize: number;
  mimeType: string;
  status: "transferring" | "completed" | "error";
  progressPct: number;
  errorMessage?: string;
  localFullPath?: string;
  previewUrl?: string;
  createdAt: string;
}

interface TransferStartPacket {
  type: "file-start";
  transferId: string;
  chatKey: string; // For group: "group:<id>"; for DM receiver will remap to "dm:<senderId>"
  isGroup: boolean;
  groupId?: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  totalChunks: number;
  senderId: string;
  senderName: string;
  senderColor: string;
  senderAvatarUrl?: string | null;
}

interface TransferChunkPacket {
  type: "file-chunk";
  transferId: string;
  index: number;
  data: ArrayBuffer | Uint8Array;
}

interface TransferEndPacket {
  type: "file-end";
  transferId: string;
}

type FilePacket = TransferStartPacket | TransferChunkPacket | TransferEndPacket;

interface IncomingBuffer {
  meta: TransferStartPacket;
  chatKey: string;
  chunks: Array<Uint8Array | null>;
  receivedCount: number;
}

type Listener = (items: P2PFileTransferItem[]) => void;

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function sanitizeFileName(name: string): string {
  return name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 120) || "datei";
}

function randomId(): string {
  const arr = new Uint8Array(8);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

function loadStoredTransfers(): P2PFileTransferItem[] {
  try {
    const raw = localStorage.getItem(TRANSFERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as P2PFileTransferItem[];
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => {
      // Rebuild convertFileSrc preview URL for locally saved images/GIFs in Tauri
      if (
        item.localFullPath &&
        isImageTransferFile(item.fileName, item.mimeType) &&
        isTauriRuntime()
      ) {
        return { ...item, previewUrl: convertFileSrc(item.localFullPath) };
      }
      return item;
    });
  } catch {
    return [];
  }
}

function persistTransfers(items: P2PFileTransferItem[]): void {
  try {
    // Only persist completed items (cap at 300 most recent to keep localStorage fast)
    const toSave = items
      .filter((i) => i.status === "completed")
      .slice(-300)
      .map((i) => ({
        ...i,
        // Never persist ephemeral blob: URLs
        previewUrl: i.previewUrl?.startsWith("blob:") ? undefined : i.previewUrl,
      }));
    localStorage.setItem(TRANSFERS_STORAGE_KEY, JSON.stringify(toSave));
  } catch {
    // ignore quota errors
  }
}

async function saveBytesLocally(
  transferId: string,
  fileName: string,
  bytes: Uint8Array,
  mimeType: string
): Promise<{ localFullPath?: string; previewUrl?: string }> {
  const safeName = `${transferId.slice(0, 8)}_${sanitizeFileName(fileName)}`;
  const isImg = isImageTransferFile(fileName, mimeType);
  const resolvedMime = isImg ? guessImageMime(fileName, mimeType) : mimeType;

  // Create immediate session Blob URL so images & animated GIFs always render instantly
  let blobUrl: string | undefined;
  if (isImg) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    blobUrl = URL.createObjectURL(new Blob([copy], { type: resolvedMime }));
  }

  if (isTauriRuntime()) {
    try {
      await mkdir("transfers", { baseDir: BaseDirectory.AppData, recursive: true });
      const relPath = `transfers/${safeName}`;
      await writeFile(relPath, bytes, { baseDir: BaseDirectory.AppData });
      const baseDir = await appDataDir();
      const fullPath = await join(baseDir, "transfers", safeName);
      const previewUrl = isImg ? blobUrl || convertFileSrc(fullPath) : undefined;
      return { localFullPath: fullPath, previewUrl };
    } catch (err) {
      console.warn("[TafelVoice] Failed to write transfer to AppData:", err);
    }
  }

  return { previewUrl: blobUrl };
}

export async function openTransferInFolder(localFullPath?: string): Promise<void> {
  if (!localFullPath || !isTauriRuntime()) return;
  try {
    await revealItemInDir(localFullPath);
  } catch (err) {
    console.warn("[TafelVoice] revealItemInDir failed:", err);
  }
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export class P2PFileTransferManager {
  private peer: Peer | null = null;
  private selfUserId: string | null = null;
  private items: P2PFileTransferItem[] = loadStoredTransfers();
  private incomingBuffers = new Map<string, IncomingBuffer>();
  private listeners = new Set<Listener>();
  private reconnectTimer: number | null = null;

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener([...this.items]);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const copy = [...this.items];
    this.listeners.forEach((fn) => fn(copy));
  }

  private upsertItem(next: P2PFileTransferItem): void {
    const idx = this.items.findIndex((i) => i.id === next.id);
    if (idx === -1) {
      this.items = [...this.items, next];
    } else {
      const updated = [...this.items];
      updated[idx] = next;
      this.items = updated;
    }
    if (next.status === "completed") {
      persistTransfers(this.items);
    }
    this.emit();
  }

  start(userId: string): void {
    if (this.selfUserId === userId && this.peer && !this.peer.destroyed) return;
    this.stop();
    this.selfUserId = userId;

    const peerId = `tafelvoice-ft-${userId}`;
    const peer = new Peer(peerId, {
      debug: 0,
      config: RTC_CONFIG,
    });
    this.peer = peer;

    peer.on("connection", (conn) => {
      this.attachReceiver(conn);
    });

    peer.on("disconnected", () => {
      if (this.peer === peer && !peer.destroyed) {
        this.reconnectTimer = window.setTimeout(() => {
          if (this.peer === peer && !peer.destroyed && peer.disconnected) {
            peer.reconnect();
          }
        }, 3000);
      }
    });

    peer.on("error", () => {
      // PeerJS signaling hiccups are non-fatal
    });
  }

  stop(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.incomingBuffers.clear();
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
    this.selfUserId = null;
  }

  private attachReceiver(conn: DataConnection): void {
    conn.on("data", (raw) => {
      const pkt = raw as FilePacket;
      if (!pkt || typeof pkt !== "object" || !("type" in pkt)) return;

      if (pkt.type === "file-start") {
        const chatKey = pkt.isGroup && pkt.groupId ? `group:${pkt.groupId}` : `dm:${pkt.senderId}`;
        this.incomingBuffers.set(pkt.transferId, {
          meta: pkt,
          chatKey,
          chunks: new Array(pkt.totalChunks).fill(null),
          receivedCount: 0,
        });
        this.upsertItem({
          id: pkt.transferId,
          chatKey,
          direction: "received",
          senderId: pkt.senderId,
          senderName: pkt.senderName,
          senderColor: pkt.senderColor,
          senderAvatarUrl: pkt.senderAvatarUrl,
          fileName: pkt.fileName,
          fileSize: pkt.fileSize,
          mimeType: pkt.mimeType,
          status: "transferring",
          progressPct: 0,
          createdAt: new Date().toISOString(),
        });
      } else if (pkt.type === "file-chunk") {
        const buf = this.incomingBuffers.get(pkt.transferId);
        if (!buf) return;
        const u8 =
          pkt.data instanceof Uint8Array
            ? pkt.data
            : new Uint8Array(pkt.data as ArrayBuffer);
        if (buf.chunks[pkt.index] === null) {
          buf.receivedCount++;
        }
        buf.chunks[pkt.index] = u8;

        const pct = Math.min(
          99,
          Math.round((buf.receivedCount / Math.max(1, buf.meta.totalChunks)) * 100)
        );
        const existing = this.items.find((i) => i.id === pkt.transferId);
        if (existing && (pct - existing.progressPct >= 4 || buf.receivedCount === buf.meta.totalChunks)) {
          this.upsertItem({ ...existing, progressPct: pct });
        }
      } else if (pkt.type === "file-end") {
        this.finalizeIncoming(pkt.transferId).catch(() => {});
      }
    });
  }

  private async finalizeIncoming(transferId: string): Promise<void> {
    const buf = this.incomingBuffers.get(transferId);
    if (!buf) return;
    this.incomingBuffers.delete(transferId);

    const existing = this.items.find((i) => i.id === transferId);
    if (!existing) return;

    try {
      let totalLen = 0;
      for (const chunk of buf.chunks) {
        if (chunk) totalLen += chunk.byteLength;
      }
      const merged = new Uint8Array(totalLen);
      let offset = 0;
      for (const chunk of buf.chunks) {
        if (chunk) {
          merged.set(chunk, offset);
          offset += chunk.byteLength;
        }
      }

      const saved = await saveBytesLocally(
        transferId,
        buf.meta.fileName,
        merged,
        buf.meta.mimeType
      );

      this.upsertItem({
        ...existing,
        status: "completed",
        progressPct: 100,
        localFullPath: saved.localFullPath,
        previewUrl: saved.previewUrl,
      });

      soundManager.playMessageReceived();
    } catch (err) {
      this.upsertItem({
        ...existing,
        status: "error",
        errorMessage: err instanceof Error ? err.message : "Speichern fehlgeschlagen",
      });
    }
  }

  async sendFileToUsers(params: {
    file: File;
    chatKey: string;
    isGroup: boolean;
    groupId?: string;
    sender: Profile;
    targetUserIds: string[];
  }): Promise<void> {
    const { file, chatKey, isGroup, groupId, sender, targetUserIds } = params;

    if (file.size > MAX_P2P_FILE_BYTES) {
      throw new Error("Datei ist größer als das 500-MB-Limit.");
    }
    if (targetUserIds.length === 0) {
      throw new Error(
        "P2P-Dateien können nur an Online-Nutzer gesendet werden. Aktuell ist kein Empfänger online."
      );
    }
    if (!this.peer || this.peer.destroyed) {
      throw new Error("P2P-Transferdienst ist noch nicht verbunden.");
    }

    const transferId = randomId();
    const mimeType = file.type || "application/octet-stream";
    const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));

    // Read file once & save locally for sender's persistent chat history
    const arrayBuffer = await file.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    const savedLocal = await saveBytesLocally(transferId, file.name, bytes, mimeType);

    const itemBase: P2PFileTransferItem = {
      id: transferId,
      chatKey,
      direction: "sent",
      senderId: sender.id,
      senderName: sender.username,
      senderColor: sender.avatar_color,
      senderAvatarUrl: sender.avatar_url,
      fileName: file.name,
      fileSize: file.size,
      mimeType,
      status: "transferring",
      progressPct: 0,
      localFullPath: savedLocal.localFullPath,
      previewUrl: savedLocal.previewUrl,
      createdAt: new Date().toISOString(),
    };
    this.upsertItem(itemBase);

    const startPacket: TransferStartPacket = {
      type: "file-start",
      transferId,
      chatKey,
      isGroup,
      groupId,
      fileName: file.name,
      fileSize: file.size,
      mimeType,
      totalChunks,
      senderId: sender.id,
      senderName: sender.username,
      senderColor: sender.avatar_color,
      senderAvatarUrl: sender.avatar_url,
    };

    // Open DataConnections to all online target peers
    const connections: DataConnection[] = [];
    await Promise.all(
      targetUserIds.map(
        (uid) =>
          new Promise<void>((resolve) => {
            if (!this.peer) return resolve();
            const conn = this.peer.connect(`tafelvoice-ft-${uid}`, {
              reliable: true,
              serialization: "binary",
            });
            const timer = window.setTimeout(() => {
              try {
                conn.close();
              } catch {
                // ignore
              }
              resolve();
            }, 7000);
            conn.once("open", () => {
              window.clearTimeout(timer);
              connections.push(conn);
              resolve();
            });
            conn.once("error", () => {
              window.clearTimeout(timer);
              resolve();
            });
          })
      )
    );

    if (connections.length === 0) {
      this.upsertItem({
        ...itemBase,
        status: "error",
        errorMessage: "Empfänger nicht über P2P erreichbar (offline).",
      });
      return;
    }

    try {
      for (const conn of connections) {
        conn.send(startPacket);
      }

      for (let i = 0; i < totalChunks; i++) {
        const start = i * CHUNK_SIZE;
        const end = Math.min(bytes.byteLength, start + CHUNK_SIZE);
        const chunk = bytes.slice(start, end);

        for (const conn of connections) {
          if (!conn.open) continue;
          // Backpressure guard for large files (up to 500 MB)
          const dc = conn.dataChannel;
          if (dc && dc.bufferedAmount > 4 * 1024 * 1024) {
            await new Promise((r) => window.setTimeout(r, 35));
          }
          conn.send({
            type: "file-chunk",
            transferId,
            index: i,
            data: chunk,
          } satisfies TransferChunkPacket);
        }

        const pct = Math.min(99, Math.round(((i + 1) / totalChunks) * 100));
        if (i % 6 === 0 || i === totalChunks - 1) {
          this.upsertItem({ ...itemBase, progressPct: pct });
        }
      }

      for (const conn of connections) {
        if (conn.open) {
          conn.send({ type: "file-end", transferId } satisfies TransferEndPacket);
        }
      }

      this.upsertItem({
        ...itemBase,
        status: "completed",
        progressPct: 100,
      });

      window.setTimeout(() => {
        for (const conn of connections) {
          try {
            conn.close();
          } catch {
            // ignore
          }
        }
      }, 1500);
    } catch (err) {
      this.upsertItem({
        ...itemBase,
        status: "error",
        errorMessage: err instanceof Error ? err.message : "Transfer abgebrochen",
      });
    }
  }
}
