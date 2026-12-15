import { notesHasContent, stripPendingInlineImages } from "@/lib/notes-html";

const PREFIX = "reaper-comment-draft:";

function storageKey(
  profileId: string,
  taskId: string,
  parentCommentId?: string | null,
) {
  const parent = parentCommentId?.trim() || "";
  return parent
    ? `${PREFIX}${profileId}:${taskId}:p:${parent}`
    : `${PREFIX}${profileId}:${taskId}`;
}

export function readCommentDraft(
  profileId: string | null | undefined,
  taskId: string,
  parentCommentId?: string | null,
): string {
  if (!profileId || typeof window === "undefined") return "";
  try {
    return localStorage.getItem(storageKey(profileId, taskId, parentCommentId)) ?? "";
  } catch {
    return "";
  }
}

/** Persist a reply draft; clears the key when the body is empty. */
export function writeCommentDraft(
  profileId: string | null | undefined,
  taskId: string,
  html: string,
  parentCommentId?: string | null,
): void {
  if (!profileId || typeof window === "undefined") return;
  try {
    const key = storageKey(profileId, taskId, parentCommentId);
    const persistable = stripPendingInlineImages(html);
    if (!notesHasContent(persistable)) {
      localStorage.removeItem(key);
      return;
    }
    localStorage.setItem(key, persistable);
  } catch {
    // Quota / private mode — ignore.
  }
}

export function clearCommentDraft(
  profileId: string | null | undefined,
  taskId: string,
  parentCommentId?: string | null,
): void {
  if (!profileId || typeof window === "undefined") return;
  try {
    localStorage.removeItem(storageKey(profileId, taskId, parentCommentId));
  } catch {
    // ignore
  }
}

/** Task ids that have a non-empty saved reply draft for this profile. */
export function taskIdsWithCommentDrafts(
  profileId: string | null | undefined,
): string[] {
  if (!profileId || typeof window === "undefined") return [];
  const needle = `${PREFIX}${profileId}:`;
  const ids = new Set<string>();
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key?.startsWith(needle)) continue;
      const rest = key.slice(needle.length);
      if (!rest) continue;
      // Root: `${taskId}` or reply: `${taskId}:p:${parentId}`
      const taskId = rest.includes(":p:")
        ? rest.slice(0, rest.indexOf(":p:"))
        : rest;
      if (!taskId) continue;
      const raw = localStorage.getItem(key);
      if (notesHasContent(raw)) ids.add(taskId);
    }
  } catch {
    return [];
  }
  return [...ids];
}
