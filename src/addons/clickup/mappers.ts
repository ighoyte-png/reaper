/** Field mappers Reaper ↔ ClickUp (Tier 1). */

import type { ClickUpStatusMap } from "@/addons/clickup/types";
import {
  dateKeyToClickUpMs,
  type CreateTaskBody,
} from "@/addons/clickup/client";
import { notesToMarkdown } from "@/addons/clickup/formatting";
import { decodeHtmlEntities } from "@/lib/notes-html";
import type { Task, TaskStatus } from "@/lib/types";

const HTML_TAG = /<[^>]+>/g;

export function notesToDescription(notes: string | null | undefined): string {
  if (!notes) return "";
  return decodeHtmlEntities(
    notes
      .replace(/<img\b[^>]*\bdata-type=["']custom-emoji["'][^>]*>/gi, (tag) => {
        const m = /\bdata-name=["']([^"']+)["']/i.exec(tag);
        return m?.[1] ? `:${m[1]}:` : "";
      })
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n")
      .replace(/<\/h[1-6]>/gi, "\n")
      .replace(/<\/li>/gi, "\n")
      .replace(/<\/(?:ul|ol|pre|div)>/gi, "\n")
      .replace(HTML_TAG, ""),
  )
    .replace(/\u00A0/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function normalizeDescription(text: string): string {
  return notesToDescription(text).replace(/\s+/g, " ").trim().toLowerCase();
}

export function mapReaperStatusToClickUp(
  status: TaskStatus,
  statusMap: ClickUpStatusMap,
): string {
  if (status === "upcoming") return statusMap.upcoming;
  if (status === "active") return statusMap.active;
  return statusMap.complete;
}

export function mapClickUpStatusToReaper(
  clickUpStatus: string | null | undefined,
  statusMap: ClickUpStatusMap,
): TaskStatus | null {
  if (!clickUpStatus?.trim()) return null;
  const s = clickUpStatus.trim().toLowerCase();
  if (statusMap.upcoming && statusMap.upcoming.toLowerCase() === s) {
    return "upcoming";
  }
  if (statusMap.active && statusMap.active.toLowerCase() === s) {
    return "active";
  }
  if (statusMap.complete && statusMap.complete.toLowerCase() === s) {
    return "complete";
  }
  return null;
}

/** Strip Reaper deep-link footer before applying CU description → notes. */
export function stripReaperLinkFooter(description: string | null | undefined): string {
  if (!description) return "";
  const marker = "\n—\nOpen in Reaper:";
  const idx = description.lastIndexOf(marker);
  if (idx >= 0) return description.slice(0, idx).trim();
  const alt = description.lastIndexOf("Open in Reaper:");
  if (alt >= 0) {
    const before = description.slice(0, alt).replace(/\n*—\s*$/, "");
    return before.trim();
  }
  return description.trim();
}

export function taskContentHash(fields: {
  title?: string | null;
  status?: string | null;
  start_date?: string | null;
  due_date?: string | null;
  notes?: string | null;
  assignee_person_id?: string | null;
}): string {
  const payload = [
    fields.title ?? "",
    fields.status ?? "",
    fields.start_date ?? "",
    fields.due_date ?? "",
    normalizeDescription(fields.notes ?? ""),
    fields.assignee_person_id ?? "",
  ].join("|");
  // Lightweight stable hash (not crypto) for echo compare
  let h = 0;
  for (let i = 0; i < payload.length; i += 1) {
    h = (Math.imul(31, h) + payload.charCodeAt(i)) | 0;
  }
  return `h${(h >>> 0).toString(16)}:${payload.length}`;
}

/**
 * When ClickUp inbound is newer than Reaper's last status change, outbound
 * PUTs must not overwrite CU status (field-level LWW).
 */
export function shouldOmitStatusOnPush(args: {
  lastInboundAt: string | null | undefined;
  statusChangedAt: string | null | undefined;
}): boolean {
  if (!args.lastInboundAt) return false;
  const inboundMs = Date.parse(args.lastInboundAt);
  if (!Number.isFinite(inboundMs)) return false;
  const statusMs = args.statusChangedAt
    ? Date.parse(args.statusChangedAt)
    : 0;
  if (!Number.isFinite(statusMs)) return true;
  return inboundMs > statusMs;
}

/** Status LWW clock: never fall back to edited_at (blocks CU status wrongly). */
export function reaperStatusClockMs(
  statusChangedAt: string | null | undefined,
): number {
  if (!statusChangedAt) return 0;
  const ms = Date.parse(statusChangedAt);
  return Number.isFinite(ms) ? ms : 0;
}

export function appendReaperLink(
  description: string,
  reaperUrl: string | null,
): string {
  if (!reaperUrl) return description;
  const footer = `\n\n—\nOpen in Reaper: ${reaperUrl}`;
  if (description.includes(reaperUrl)) return description;
  return `${description}${footer}`.trim();
}

export function taskToClickUpBody(
  task: Pick<
    Task,
    "title" | "status" | "start_date" | "due_date" | "notes" | "parent_id"
  >,
  statusMap: ClickUpStatusMap,
  opts?: {
    parentClickUpId?: string | null;
    reaperUrl?: string | null;
    assigneeClickUpIds?: number[];
  },
): CreateTaskBody {
  const markdown = appendReaperLink(
    notesToMarkdown(task.notes),
    opts?.reaperUrl ?? null,
  );
  const body: CreateTaskBody = {
    name: task.title || "Untitled",
    ...(markdown ? { markdown_content: markdown } : { description: "" }),
    status: mapReaperStatusToClickUp(task.status, statusMap),
  };
  const start = dateKeyToClickUpMs(task.start_date);
  const due = dateKeyToClickUpMs(task.due_date);
  if (start != null) body.start_date = start;
  if (due != null) body.due_date = due;
  if (opts?.parentClickUpId) body.parent = opts.parentClickUpId;
  if (opts?.assigneeClickUpIds?.length) {
    body.assignees = opts.assigneeClickUpIds;
  }
  return body;
}

export function taskFieldsMatchClickUp(
  task: Pick<Task, "title" | "status" | "start_date" | "due_date" | "notes">,
  cu: {
    name?: string;
    description?: string;
    status?: { status?: string } | string;
    start_date?: string | number | null;
    due_date?: string | number | null;
  },
  statusMap: ClickUpStatusMap,
): boolean {
  const cuStatus =
    typeof cu.status === "string" ? cu.status : (cu.status?.status ?? "");
  if ((task.title || "Untitled") !== (cu.name ?? "")) return false;
  if (
    mapReaperStatusToClickUp(task.status, statusMap).toLowerCase() !==
    cuStatus.toLowerCase()
  ) {
    return false;
  }
  const wantDesc = normalizeDescription(notesToDescription(task.notes));
  const gotDesc = normalizeDescription(cu.description ?? "");
  // Allow Reaper link footer on ClickUp side
  if (wantDesc && !gotDesc.includes(wantDesc) && wantDesc !== gotDesc) {
    return false;
  }
  return true;
}
