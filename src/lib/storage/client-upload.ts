import type {
  AttachmentEntityType,
  AttachmentPlacement,
  EntityFileAttachment,
} from "@/lib/storage/types";
import { compressImageForUpload } from "@/lib/storage/compress-image";
import {
  extractAttachmentIdsFromNotesHtml,
  notesToEditorHtml,
} from "@/lib/notes-html";

async function readMagicBase64(file: File): Promise<string | undefined> {
  const slice = file.slice(0, 32);
  const buf = new Uint8Array(await slice.arrayBuffer());
  if (buf.length === 0) return undefined;
  let binary = "";
  for (let i = 0; i < buf.length; i++) binary += String.fromCharCode(buf[i]!);
  return btoa(binary);
}

export type ClientUploadResult = {
  attachmentId: string;
  mimeType: string;
  originalFilename: string;
  sizeBytes: number;
};

/** Presign → PUT to R2 → complete. Browser-only. */
export async function uploadFileToR2(input: {
  file: File;
  entityType: AttachmentEntityType;
  entityId: string;
  imagesOnly?: boolean;
  placement?: AttachmentPlacement;
  onProgress?: (pct: number) => void;
}): Promise<ClientUploadResult> {
  const file = await compressImageForUpload(input.file);
  const magicBase64 = await readMagicBase64(file);
  const filename = file.name || "upload";
  const presignRes = await fetch("/api/storage/presign-upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      entityType: input.entityType,
      entityId: input.entityId,
      filename,
      mimeType: file.type || "application/octet-stream",
      sizeBytes: file.size,
      magicBase64,
      imagesOnly: input.imagesOnly,
      placement: input.placement ?? "inline",
    }),
  });
  const presign = (await presignRes.json()) as {
    error?: string;
    attachmentId?: string;
    uploadUrl?: string;
    headers?: Record<string, string>;
    mimeType?: string;
  };
  if (!presignRes.ok || !presign.uploadUrl || !presign.attachmentId) {
    throw new Error(presign.error || "Failed to prepare upload");
  }

  input.onProgress?.(10);

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", presign.uploadUrl!);
    const headers = presign.headers ?? {};
    for (const [k, v] of Object.entries(headers)) {
      xhr.setRequestHeader(k, v);
    }
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      const pct = 10 + Math.round((e.loaded / e.total) * 80);
      input.onProgress?.(pct);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("Upload network error"));
    xhr.send(file);
  });

  input.onProgress?.(95);

  const completeRes = await fetch("/api/storage/complete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ attachmentId: presign.attachmentId }),
  });
  const complete = (await completeRes.json()) as { error?: string };
  if (!completeRes.ok) {
    throw new Error(complete.error || "Failed to finalize upload");
  }
  input.onProgress?.(100);

  // Attached-file lists must refetch; inline images are not in that list.
  if ((input.placement ?? "inline") === "attached") {
    invalidateEntityFileAttachmentsList(input.entityType, input.entityId);
  }

  return {
    attachmentId: presign.attachmentId,
    mimeType: presign.mimeType || file.type,
    originalFilename: filename,
    sizeBytes: file.size,
  };
}

/** Client cache for attached-file lists — stops remount storms from re-hitting the API. */
export const ENTITY_FILE_LIST_CACHE_MS = 2 * 60 * 1000;

const listCache = new Map<
  string,
  { items: EntityFileAttachment[]; expiresAt: number }
>();
const listInflight = new Map<string, Promise<EntityFileAttachment[]>>();

function entityFileListKey(
  entityType: AttachmentEntityType,
  entityId: string,
): string {
  return `${entityType}:${entityId}`;
}

/** Drop a cached list so the next read refetches (after upload/delete/cleanup). */
export function invalidateEntityFileAttachmentsList(
  entityType: AttachmentEntityType,
  entityId: string,
): void {
  const key = entityFileListKey(entityType, entityId);
  listCache.delete(key);
  listInflight.delete(key);
}

/** Drop any cached lists that include this attachment id. */
export function invalidateEntityFileAttachmentsListsContaining(
  attachmentId: string,
): void {
  const id = attachmentId.trim();
  if (!id) return;
  for (const [key, entry] of listCache) {
    if (entry.items.some((a) => a.id === id)) {
      listCache.delete(key);
      listInflight.delete(key);
    }
  }
}

/** Seed from known local state (e.g. editor after upload) so sibling mounts skip refetch. */
export function seedEntityFileAttachmentsList(
  entityType: AttachmentEntityType,
  entityId: string,
  items: EntityFileAttachment[],
  ttlMs: number = ENTITY_FILE_LIST_CACHE_MS,
): void {
  const key = entityFileListKey(entityType, entityId);
  listCache.set(key, {
    items: [...items],
    expiresAt: Date.now() + ttlMs,
  });
}

export async function listEntityFileAttachments(input: {
  entityType: AttachmentEntityType;
  entityId: string;
  /** Bypass cache (rare — prefer invalidate + list). */
  force?: boolean;
}): Promise<EntityFileAttachment[]> {
  const key = entityFileListKey(input.entityType, input.entityId);
  if (!input.force) {
    const cached = listCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.items;
    const existing = listInflight.get(key);
    if (existing) return existing;
  } else {
    listCache.delete(key);
    listInflight.delete(key);
  }

  const promise = (async () => {
    const params = new URLSearchParams({
      entityType: input.entityType,
      entityId: input.entityId,
      placement: "attached",
    });
    const res = await fetch(`/api/storage/list-entity?${params.toString()}`);
    if (!res.ok) return [];
    const data = (await res.json()) as { attachments?: EntityFileAttachment[] };
    const items = data.attachments ?? [];
    // Only cache successful responses (empty list is valid).
    listCache.set(key, {
      items,
      expiresAt: Date.now() + ENTITY_FILE_LIST_CACHE_MS,
    });
    return items;
  })();

  listInflight.set(key, promise);
  return promise.finally(() => {
    if (listInflight.get(key) === promise) listInflight.delete(key);
  });
}

export async function deleteAttachment(attachmentId: string): Promise<void> {
  const res = await fetch(`/api/storage/${attachmentId}`, { method: "DELETE" });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || "Failed to remove attachment");
  }
  invalidateEntityFileAttachmentsListsContaining(attachmentId);
  invalidateAttachmentDisplayUrl(attachmentId);
}

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const urlCache = new Map<string, { url: string; expiresAt: number }>();
const urlInflight = new Map<string, Promise<string | null>>();

/** Client cache window — refresh before the typical 1h R2 signed-URL TTL. */
export const ATTACHMENT_URL_CACHE_MS = 45 * 60 * 1000;

/** Drop cached signed URL so the next resolve fetches a fresh one. */
export function invalidateAttachmentDisplayUrl(attachmentId: string) {
  urlCache.delete(attachmentId);
  urlInflight.delete(attachmentId);
}

/**
 * Prefer an already-known signed URL (e.g. bootstrap avatar_url) so remounts
 * and sibling avatars do not mint a new URL / trigger another R2 GetObject.
 * Does not shorten an existing fresher cache entry.
 */
export function seedAttachmentDisplayUrl(
  attachmentId: string,
  url: string,
  ttlMs: number = ATTACHMENT_URL_CACHE_MS,
): void {
  if (!attachmentId || !url) return;
  const existing = urlCache.get(attachmentId);
  const now = Date.now();
  if (existing && existing.expiresAt > now && existing.url === url) return;
  if (existing && existing.expiresAt > now + 60_000 && existing.url !== url) {
    // Keep a still-fresh cached URL; avoid rotating to a sibling signature.
    return;
  }
  urlCache.set(attachmentId, {
    url,
    expiresAt: now + ttlMs,
  });
}

/** Remaining ms until the cached signed URL should be refreshed; 0 if missing/expired. */
export function attachmentDisplayUrlTtlRemaining(attachmentId: string): number {
  const cached = urlCache.get(attachmentId);
  if (!cached) return 0;
  return Math.max(0, cached.expiresAt - Date.now());
}

export async function resolveAttachmentDisplayUrl(
  attachmentId: string,
): Promise<string | null> {
  const cached = urlCache.get(attachmentId);
  if (cached && cached.expiresAt > Date.now()) return cached.url;

  const existing = urlInflight.get(attachmentId);
  if (existing) return existing;

  const promise = (async () => {
    const res = await fetch(`/api/storage/${attachmentId}/url`);
    if (!res.ok) return null;
    const data = (await res.json()) as { url?: string };
    if (!data.url) return null;
    urlCache.set(attachmentId, {
      url: data.url,
      expiresAt: Date.now() + ATTACHMENT_URL_CACHE_MS,
    });
    return data.url;
  })().finally(() => {
    urlInflight.delete(attachmentId);
  });

  urlInflight.set(attachmentId, promise);
  return promise;
}

/** Signed URL with Content-Disposition: attachment (forces download). */
export async function resolveAttachmentDownloadUrl(
  attachmentId: string,
): Promise<{ url: string; filename: string } | null> {
  const res = await fetch(`/api/storage/${attachmentId}/url?download=1`);
  if (!res.ok) return null;
  const data = (await res.json()) as { url?: string; filename?: string };
  if (!data.url) return null;
  return {
    url: data.url,
    filename: data.filename || "download",
  };
}

export function extractAttachmentIdsFromHtml(html: string): string[] {
  const ids = new Set<string>();
  const re = /data-attachment-id=["']([0-9a-f-]{36})["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    ids.add(m[1]!.toLowerCase());
  }
  return [...ids];
}

/**
 * Resolve fresh signed URLs into attachment <img>/<a> tags for TipTap editing.
 * Stored HTML may have no src or an expired signed URL.
 */
export async function hydrateNotesHtmlForEditor(html: string): Promise<string> {
  const base = notesToEditorHtml(html ?? "");
  if (!base) return "";
  const ids = extractAttachmentIdsFromNotesHtml(base);
  if (ids.length === 0) return base;

  const resolved = await Promise.all(
    ids.map(async (id) => [id, await resolveAttachmentDisplayUrl(id)] as const),
  );

  let next = base;
  for (const [id, url] of resolved) {
    if (!url) continue;
    const safeUrl = url.replace(/"/g, "&quot;");
    const imgRe = new RegExp(
      `<img\\b([^>]*\\bdata-attachment-id=["']${id}["'][^>]*)>`,
      "gi",
    );
    next = next.replace(imgRe, (_match, attrs: string) => {
      const cleaned = String(attrs).replace(/\s*src=["'][^"']*["']/i, "");
      return `<img${cleaned} src="${safeUrl}">`;
    });
    const linkRe = new RegExp(
      `(<a[^>]*data-attachment-id=["']${id}["'][^>]*href=["'])[^"']*(["'])`,
      "gi",
    );
    next = next.replace(linkRe, `$1${safeUrl}$2`);
  }
  return next;
}

/** Compare note HTML ignoring ephemeral attachment src/href values. */
export function notesHtmlAttachmentKey(html: string): string {
  return (html ?? "")
    .replace(
      /(<img\b[^>]*data-attachment-id=["'][0-9a-f-]{36}["'][^>]*?)\s*src=["'][^"']*["']/gi,
      "$1",
    )
    .replace(
      /(<a\b[^>]*data-attachment-id=["'][0-9a-f-]{36}["'][^>]*href=["'])[^"']*(["'])/gi,
      "$1$2",
    );
}

/** After save: drop inline R2 objects no longer referenced in HTML. */
export async function syncInlineAttachmentsFromHtml(input: {
  entityType: AttachmentEntityType;
  entityId: string;
  html: string;
}): Promise<{ deleted: number } | null> {
  const keepAttachmentIds = extractAttachmentIdsFromHtml(input.html ?? "");
  const res = await fetch("/api/storage/sync-inline", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      entityType: input.entityType,
      entityId: input.entityId,
      keepAttachmentIds,
    }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    console.warn(
      "Inline attachment sync failed",
      data.error || res.statusText,
    );
    return null;
  }
  const data = (await res.json()) as { deleted?: number };
  return { deleted: data.deleted ?? 0 };
}

/** Discard every file for a draft entity (cancel comment, etc.). */
export async function cleanupEntityAttachmentsClient(input: {
  entityType: AttachmentEntityType;
  entityId: string;
}): Promise<void> {
  const res = await fetch("/api/storage/cleanup-entity", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  invalidateEntityFileAttachmentsList(input.entityType, input.entityId);
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    console.warn(
      "Entity attachment cleanup failed",
      data.error || res.statusText,
    );
  }
}
