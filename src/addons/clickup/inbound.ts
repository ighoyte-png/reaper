/**
 * ClickUp → Reaper inbound apply (webhooks, LWW, echo suppress).
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import * as cu from "@/addons/clickup/client";
import {
  isNotFoundClickUpError,
  resolveOrgClickUpAuth,
} from "@/addons/clickup/auth";
import {
  deleteLink,
  getLink,
  getLinkByClickUpId,
  loadSettings,
  setLink,
  suppressOutbound,
  touchLinkPushMeta,
  tryClaimLink,
  upsertSettings,
  webhookEndpointUri,
} from "@/addons/clickup/db";
import {
  mapClickUpStatusToReaper,
  reaperStatusClockMs,
  stripReaperLinkFooter,
  taskContentHash,
  notesToDescription,
  normalizeDescription,
} from "@/addons/clickup/mappers";
import {
  clickUpCommentBlocksToNotesHtml,
  markdownToNotesHtml,
  type ClickUpInboundCommentPart,
} from "@/addons/clickup/formatting";
import type {
  AddonClickupSettingsRow,
  ClickUpAuth,
  ClickUpStatusMap,
} from "@/addons/clickup/types";
import { normalizeStatusMap } from "@/addons/clickup/types";
import { isAddonAllowed } from "@/lib/accounts/addons";
import { broadcastOrgInvalidate } from "@/lib/server/org-invalidate";

const ECHO_WINDOW_MS = 60_000;

export type ClickUpWebhookHistoryItem = {
  id?: string;
  date?: string | number;
  field?: string;
  type?: number;
  parent_id?: string | number;
  user?: { id?: number; email?: string; username?: string };
  before?: unknown;
  after?: unknown;
  comment?: {
    id?: string | number;
    text?: string;
    comment_text?: string;
    /** Official ClickUp webhook field for plain comment body. */
    text_content?: string;
    /** Rich-text segments (Quill-style ops) with inline/list/code attributes. */
    comment?: ClickUpInboundCommentPart[];
    user?: { id?: number; email?: string; username?: string };
    _version_vector?: {
      vector?: Array<{ deleted?: boolean; version?: number; master_id?: number }>;
    };
  };
};

export type ClickUpWebhookPayload = {
  webhook_id?: string;
  event?: string;
  task_id?: string;
  history_items?: ClickUpWebhookHistoryItem[];
};

const IMPORTABLE_EVENTS = new Set([
  "taskCreated",
  "taskUpdated",
  "taskStatusUpdated",
  "taskAssigneeUpdated",
  "taskDueDateUpdated",
]);

export function verifyClickUpWebhookSignature(
  rawBody: string,
  signature: string | null,
  secret: string,
): boolean {
  if (!signature || !secret) return false;
  const digest = createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest("hex");
  try {
    const a = Buffer.from(digest, "hex");
    const b = Buffer.from(signature.trim(), "hex");
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return digest === signature.trim();
  }
}

function historyEventMs(item: ClickUpWebhookHistoryItem | undefined): number {
  if (!item?.date) return Date.now();
  const n = typeof item.date === "string" ? Number(item.date) : item.date;
  return Number.isFinite(n) ? n : Date.now();
}

function maxHistoryMs(items: ClickUpWebhookHistoryItem[] | undefined): number {
  if (!items?.length) return Date.now();
  return Math.max(...items.map(historyEventMs));
}

function isEcho(
  lastPushedAt: string | null | undefined,
  contentHash: string | null | undefined,
  nextHash: string,
  eventMs: number,
): boolean {
  if (!lastPushedAt) return false;
  const pushedMs = Date.parse(lastPushedAt);
  if (!Number.isFinite(pushedMs)) return false;
  if (Math.abs(eventMs - pushedMs) > ECHO_WINDOW_MS) return false;
  return Boolean(contentHash && contentHash === nextHash);
}

async function resolveProfileFromClickUpUser(
  admin: SupabaseClient,
  orgId: string,
  clickUpUserId: number | string | null | undefined,
  email?: string | null,
): Promise<string | null> {
  if (clickUpUserId != null && clickUpUserId !== "") {
    const id = String(clickUpUserId);
    const { data: oauth } = await admin
      .from("addon_clickup_oauth_tokens")
      .select("profile_id")
      .eq("organization_id", orgId)
      .eq("clickup_user_id", id)
      .maybeSingle();
    if (oauth?.profile_id) return oauth.profile_id as string;

    const { data: mapped } = await admin
      .from("addon_clickup_user_map")
      .select("person_id")
      .eq("organization_id", orgId)
      .eq("clickup_user_id", id)
      .limit(1)
      .maybeSingle();
    if (mapped?.person_id) {
      const { data: person } = await admin
        .from("people")
        .select("profile_id")
        .eq("id", mapped.person_id)
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .maybeSingle();
      if (person?.profile_id) return person.profile_id as string;
    }
  }

  const emailKey = email?.trim().toLowerCase();
  if (emailKey) {
    const { data: people } = await admin
      .from("people")
      .select("profile_id, email")
      .eq("organization_id", orgId)
      .is("deleted_at", null)
      .not("profile_id", "is", null)
      .limit(500);
    const match = (people ?? []).find(
      (p) =>
        typeof p.email === "string" &&
        p.email.trim().toLowerCase() === emailKey &&
        p.profile_id,
    );
    if (match?.profile_id) return match.profile_id as string;
  }

  return null;
}

async function resolvePersonFromClickUpUser(
  admin: SupabaseClient,
  orgId: string,
  clickUpUserId: number | string | null | undefined,
  email?: string | null,
): Promise<string | null> {
  try {
    if (clickUpUserId != null && clickUpUserId !== "") {
      const id = String(clickUpUserId);
      const { data: mapped } = await admin
        .from("addon_clickup_user_map")
        .select("person_id")
        .eq("organization_id", orgId)
        .eq("clickup_user_id", id)
        .limit(1)
        .maybeSingle();
      if (mapped?.person_id) return mapped.person_id as string;

      const profileId = await resolveProfileFromClickUpUser(admin, orgId, id);
      if (profileId) {
        const { data: person } = await admin
          .from("people")
          .select("id")
          .eq("organization_id", orgId)
          .eq("profile_id", profileId)
          .is("deleted_at", null)
          .limit(1)
          .maybeSingle();
        if (person?.id) return person.id as string;
      }
    }

    const emailKey = email?.trim().toLowerCase();
    if (emailKey) {
      const { data: people } = await admin
        .from("people")
        .select("id, email")
        .eq("organization_id", orgId)
        .is("deleted_at", null)
        .limit(500);
      const match = (people ?? []).find(
        (p) =>
          typeof p.email === "string" &&
          p.email.trim().toLowerCase() === emailKey,
      );
      if (match?.id) return match.id as string;
    }
  } catch {
    /* assignee mapping is best-effort — never block task import */
  }
  return null;
}

async function projectSyncEnabled(
  admin: SupabaseClient,
  orgId: string,
  projectId: string,
): Promise<boolean> {
  const { data } = await admin
    .from("addon_clickup_project_sync")
    .select("enabled, reconciling")
    .eq("organization_id", orgId)
    .eq("project_id", projectId)
    .maybeSingle();
  return Boolean(data?.enabled) && !data?.reconciling;
}

/** Gantt lists are Reaper-authoritative — inbound must not rewrite schedule/structure. */
async function listIsGanttProtected(
  admin: SupabaseClient,
  orgId: string,
  listId: string,
): Promise<boolean> {
  const { data } = await admin
    .from("task_lists")
    .select("gantt_enabled")
    .eq("id", listId)
    .eq("organization_id", orgId)
    .maybeSingle();
  return Boolean(data?.gantt_enabled);
}

function hasRichClickUpCommentParts(
  parts: ReadonlyArray<ClickUpInboundCommentPart>,
): boolean {
  return parts.some((part) => {
    if (typeof part === "string") return false;
    if (part.type === "tag" || part.type === "emoticon") return true;
    return Boolean(part.attributes && Object.keys(part.attributes).length > 0);
  });
}

function commentTextFromHistory(
  item: ClickUpWebhookHistoryItem | undefined,
): string {
  const c = item?.comment;
  if (!c) {
    // `after` on comment events is the comment id, not the body.
    return "";
  }
  if (Array.isArray(c.comment) && hasRichClickUpCommentParts(c.comment)) {
    const html = clickUpCommentBlocksToNotesHtml(c.comment);
    if (html.trim()) return html;
  }
  const direct = String(
    c.text_content ?? c.comment_text ?? c.text ?? "",
  ).trim();
  if (direct) return direct;
  if (Array.isArray(c.comment)) {
    return c.comment
      .map((part) =>
        typeof part === "string" ? part : String(part?.text ?? ""),
      )
      .join("")
      .trim();
  }
  return "";
}

function notesFromClickUpTask(cuTask: cu.ClickUpTask): string {
  const md = stripReaperLinkFooter(cuTask.markdown_description);
  if (md) {
    const html = markdownToNotesHtml(md);
    if (html) return html;
  }
  return stripReaperLinkFooter(cuTask.description);
}

function commentIdFromHistory(
  item: ClickUpWebhookHistoryItem | undefined,
): string | null {
  const fromComment = item?.comment?.id;
  if (fromComment != null && String(fromComment).trim()) {
    return String(fromComment).trim();
  }
  // ClickUp sets history_items[].after to the new comment id.
  if (
    (typeof item?.after === "string" || typeof item?.after === "number") &&
    String(item.after).trim()
  ) {
    return String(item.after).trim();
  }
  return null;
}

/** Convert a listed ClickUp comment (task or threaded) into Reaper HTML/body. */
export function notesHtmlFromListedClickUpComment(
  listed: Pick<
    cu.ClickUpListedComment,
    "comment" | "comment_text" | "text_content"
  >,
): string {
  const parts = listed.comment;
  if (Array.isArray(parts) && parts.length > 0) {
    const typed = parts as ClickUpInboundCommentPart[];
    if (hasRichClickUpCommentParts(typed)) {
      const html = clickUpCommentBlocksToNotesHtml(typed);
      if (html.trim()) return html;
    }
    const joined = typed
      .map((part) =>
        typeof part === "string" ? part : String(part?.text ?? ""),
      )
      .join("")
      .trim();
    if (joined) return joined;
  }
  return String(listed.text_content ?? listed.comment_text ?? "").trim();
}

/**
 * Pure mapping used by inbound hydration tests: a threaded ClickUp reply
 * becomes a Reaper comment with `parent_comment_id` set to the Reaper root.
 */
export function mapThreadedReplyToReaperFields(args: {
  listed: cu.ClickUpListedComment;
  reaperTaskId: string;
  reaperParentCommentId: string;
  organizationId: string;
  authorProfileId: string | null;
  commentId?: string;
}): {
  id: string;
  organization_id: string;
  task_id: string;
  parent_comment_id: string;
  author_profile_id: string | null;
  body: string;
  created_at: string;
} {
  const body = notesHtmlFromListedClickUpComment(args.listed);
  const dateMs =
    args.listed.date != null ? Number(args.listed.date) : Number.NaN;
  const created_at = Number.isFinite(dateMs)
    ? new Date(dateMs).toISOString()
    : new Date().toISOString();
  return {
    id: args.commentId ?? crypto.randomUUID(),
    organization_id: args.organizationId,
    task_id: args.reaperTaskId,
    parent_comment_id: args.reaperParentCommentId,
    author_profile_id: args.authorProfileId,
    body,
    created_at,
  };
}

/** Whether outbound create should use `/comment/{id}/reply` vs task `/comment`. */
export function shouldCreateThreadedClickUpComment(
  parentCommentId: string | null | undefined,
): boolean {
  return Boolean(parentCommentId?.trim());
}

/** Normalize webhook endpoint for equality checks (trailing slash). */
export function normalizeWebhookEndpoint(url: string): string {
  return String(url ?? "").trim().replace(/\/$/, "");
}

/**
 * ClickUp only allows one Space webhook config per app+space. When our stored
 * webhook_id drifts (deleted elsewhere, recreate failed mid-flight), an orphan
 * still blocks POST create with OAUTH_171. Match by space, or by our endpoint
 * when space_id is missing from the list payload.
 */
export function findConflictingSpaceWebhooks(
  hooks: cu.ClickUpWebhook[],
  args: {
    spaceId: string;
    endpoint: string;
    /** Stored id — always included so we delete before recreate. */
    knownId?: string | null;
  },
): cu.ClickUpWebhook[] {
  const spaceId = String(args.spaceId ?? "").trim();
  const expected = normalizeWebhookEndpoint(args.endpoint);
  const knownId = args.knownId ? String(args.knownId).trim() : "";
  const out: cu.ClickUpWebhook[] = [];
  const seen = new Set<string>();

  for (const hook of hooks) {
    const id = String(hook.id ?? hook.webhook_id ?? "").trim();
    if (!id || seen.has(id)) continue;
    const hookSpace = String(hook.space_id ?? "").trim();
    const hookEndpoint = normalizeWebhookEndpoint(String(hook.endpoint ?? ""));
    const isKnown = knownId !== "" && id === knownId;
    const spaceMatch = spaceId !== "" && hookSpace !== "" && hookSpace === spaceId;
    const endpointMatch =
      expected !== "" && hookEndpoint !== "" && hookEndpoint === expected;
    // Prefer space match. Endpoint-only match covers orphans with blank space_id.
    if (isKnown || spaceMatch || (endpointMatch && (!hookSpace || hookSpace === spaceId))) {
      seen.add(id);
      out.push(hook);
    }
  }
  return out;
}

async function deleteWebhookIdsQuietly(
  auth: Awaited<ReturnType<typeof resolveOrgClickUpAuth>>,
  ids: Iterable<string>,
): Promise<void> {
  for (const id of ids) {
    const trimmed = String(id ?? "").trim();
    if (!trimmed) continue;
    try {
      await cu.deleteWebhook(auth, trimmed);
    } catch {
      /* recreate path continues */
    }
  }
}

export async function ensureSpaceWebhook(args: {
  admin: SupabaseClient;
  orgId: string;
  origin: string;
}): Promise<AddonClickupSettingsRow> {
  const { admin, orgId, origin } = args;
  const settings = await loadSettings(admin, orgId);
  if (!settings?.enabled) throw new Error("ClickUp addon is disabled");
  if (!settings.clickup_team_id?.trim()) {
    throw new Error("ClickUp workspace is not configured");
  }
  if (!settings.space_id?.trim()) {
    throw new Error("ClickUp Space is not configured");
  }

  const auth = await resolveOrgClickUpAuth(admin, orgId);
  const endpoint = webhookEndpointUri(origin);
  const teamId = settings.clickup_team_id.trim();
  const spaceId = settings.space_id.trim();
  const spaceIdBody = /^\d+$/.test(spaceId) ? Number(spaceId) : spaceId;

  // Clear stored + any same-space / same-endpoint orphans before create.
  // Otherwise ClickUp returns OAUTH_171 ("Webhook configuration already exists")
  // when our remembered webhook_id no longer matches the live Space hook.
  try {
    const listed = await cu.listTeamWebhooks(auth, teamId);
    const conflicts = findConflictingSpaceWebhooks(listed, {
      spaceId,
      endpoint,
      knownId: settings.webhook_id,
    });
    await deleteWebhookIdsQuietly(
      auth,
      conflicts.map((h) => String(h.id ?? h.webhook_id ?? "")),
    );
  } catch {
    if (settings.webhook_id) {
      await deleteWebhookIdsQuietly(auth, [settings.webhook_id]);
    }
  }

  let created: cu.ClickUpWebhook;
  try {
    created = await cu.createWebhook(auth, teamId, {
      endpoint,
      events: [...cu.CLICKUP_TASK_WEBHOOK_EVENTS],
      space_id: spaceIdBody,
    });
  } catch (e) {
    const isAlreadyExists =
      e instanceof cu.ClickUpApiError &&
      (e.ecode === "OAUTH_171" ||
        /Webhook configuration already exists/i.test(e.body));
    if (!isAlreadyExists) throw e;

    // Race / partial list: wipe conflicts again then retry once.
    const listed = await cu.listTeamWebhooks(auth, teamId);
    const conflicts = findConflictingSpaceWebhooks(listed, {
      spaceId,
      endpoint,
      knownId: settings.webhook_id,
    });
    await deleteWebhookIdsQuietly(
      auth,
      conflicts.map((h) => String(h.id ?? h.webhook_id ?? "")),
    );
    // Last resort: any webhook on our exact endpoint for this team.
    const endpointOrphans = listed.filter((h) => {
      const id = String(h.id ?? h.webhook_id ?? "").trim();
      if (!id) return false;
      if (conflicts.some((c) => String(c.id ?? c.webhook_id) === id)) {
        return false;
      }
      return (
        normalizeWebhookEndpoint(String(h.endpoint ?? "")) ===
        normalizeWebhookEndpoint(endpoint)
      );
    });
    await deleteWebhookIdsQuietly(
      auth,
      endpointOrphans.map((h) => String(h.id ?? h.webhook_id ?? "")),
    );

    created = await cu.createWebhook(auth, teamId, {
      endpoint,
      events: [...cu.CLICKUP_TASK_WEBHOOK_EVENTS],
      space_id: spaceIdBody,
    });
  }

  const webhookId = created.id || created.webhook_id;
  if (!webhookId) throw new Error("ClickUp webhook response missing id");
  if (!created.secret) {
    throw new Error("ClickUp webhook response missing secret");
  }

  return upsertSettings(admin, orgId, {
    webhook_enabled: true,
    webhook_id: String(webhookId),
    webhook_secret: created.secret,
    last_webhook_error: null,
  });
}

export async function disableSpaceWebhook(args: {
  admin: SupabaseClient;
  orgId: string;
}): Promise<AddonClickupSettingsRow> {
  const { admin, orgId } = args;
  const settings = await loadSettings(admin, orgId);
  if (settings?.webhook_id) {
    try {
      const auth = await resolveOrgClickUpAuth(admin, orgId);
      await cu.deleteWebhook(auth, settings.webhook_id);
    } catch {
      /* clear local anyway */
    }
  }
  return upsertSettings(admin, orgId, {
    webhook_enabled: false,
    webhook_id: null,
    webhook_secret: null,
    last_webhook_error: null,
  });
}

/**
 * Cheap webhook health for the drain cron: at most one ClickUp LIST per due org,
 * at most a few orgs per run. Reactivates suspended hooks; recreates when missing,
 * failing, or pointed at the wrong endpoint — not when the Space is merely quiet.
 */
export async function healStaleSpaceWebhooks(args: {
  admin: SupabaseClient;
  origin: string;
  /** Max orgs to probe with a ClickUp LIST this run. */
  maxChecks?: number;
}): Promise<{
  checked: number;
  recreated: number;
  reactivated: number;
  errors: string[];
}> {
  const { admin, origin } = args;
  const maxChecks = Math.max(1, Math.min(args.maxChecks ?? 2, 5));
  const now = Date.now();
  /** Only probe when we haven't checked recently (cron may be frequent). */
  const CHECK_COOLDOWN_MS = 6 * 60 * 60 * 1000;
  /** Prefer probing orgs with no recent deliveries, but still verify quietly. */
  const STALE_DELIVERY_MS = 12 * 60 * 60 * 1000;
  const expectedEndpoint = webhookEndpointUri(origin);

  const { data: rows, error } = await admin
    .from("addon_clickup_settings")
    .select(
      "organization_id, webhook_enabled, webhook_id, space_id, clickup_team_id, last_webhook_at, last_webhook_check_at, last_webhook_error",
    )
    .eq("enabled", true)
    .eq("webhook_enabled", true)
    .not("webhook_id", "is", null)
    .limit(100);
  if (error) throw new Error(error.message);

  const due = (rows ?? [])
    .filter((row) => {
      const id = String(row.webhook_id ?? "").trim();
      if (!id) return false;
      if (!String(row.space_id ?? "").trim()) return false;
      if (!String(row.clickup_team_id ?? "").trim()) return false;
      const checkedAt = row.last_webhook_check_at
        ? Date.parse(String(row.last_webhook_check_at))
        : 0;
      if (Number.isFinite(checkedAt) && now - checkedAt < CHECK_COOLDOWN_MS) {
        return false;
      }
      return true;
    })
    .map((row) => {
      const deliveryAt = row.last_webhook_at
        ? Date.parse(String(row.last_webhook_at))
        : 0;
      const deliveryStale =
        !row.last_webhook_at ||
        !Number.isFinite(deliveryAt) ||
        now - deliveryAt >= STALE_DELIVERY_MS;
      const hasError = Boolean(String(row.last_webhook_error ?? "").trim());
      const checkedAt = row.last_webhook_check_at
        ? Date.parse(String(row.last_webhook_check_at))
        : 0;
      return {
        row,
        deliveryAt: deliveryAt || 0,
        deliveryStale,
        hasError,
        checkedAt: Number.isFinite(checkedAt) ? checkedAt : 0,
      };
    })
    .sort((a, b) => {
      // Prefer known errors, then delivery-stale, then oldest check.
      if (a.hasError !== b.hasError) return a.hasError ? -1 : 1;
      if (a.deliveryStale !== b.deliveryStale) {
        return a.deliveryStale ? -1 : 1;
      }
      if (a.checkedAt !== b.checkedAt) return a.checkedAt - b.checkedAt;
      return a.deliveryAt - b.deliveryAt;
    })
    .slice(0, maxChecks)
    .map((x) => x.row);

  let checked = 0;
  let recreated = 0;
  let reactivated = 0;
  const errors: string[] = [];

  for (const row of due) {
    const orgId = String(row.organization_id);
    const webhookId = String(row.webhook_id);
    const teamId = String(row.clickup_team_id ?? "").trim();
    const spaceId = String(row.space_id ?? "").trim();
    checked += 1;
    try {
      const auth = await resolveOrgClickUpAuth(admin, orgId);
      let needsRecreate = false;
      let reason = "";
      try {
        // GET /webhook/{id} returns 405 — always resolve via team list.
        const hook = await cu.getWebhook(auth, webhookId, teamId);
        const endpoint = String(hook.endpoint ?? "").replace(/\/$/, "");
        const expected = expectedEndpoint.replace(/\/$/, "");
        const failCount = Number(hook.health?.fail_count ?? 0);
        const healthStatus = String(hook.health?.status ?? "").toLowerCase();
        const status = String(hook.status ?? "").toLowerCase();
        const suspended =
          healthStatus === "suspended" || status === "suspended";
        const endpointMismatch = Boolean(
          endpoint && expected && endpoint !== expected,
        );
        // Hard fail: recreate only. Reactivate against a dead host or a
        // fail_count=100 hook just gets re-suspended by ClickUp.
        const hardFail = failCount >= 100 || endpointMismatch;

        if (hardFail) {
          needsRecreate = true;
          reason = endpointMismatch
            ? "endpoint_mismatch"
            : `fail_count_${failCount}`;
        } else if (suspended) {
          // Soft suspend: try PUT status=active, then verify via re-list.
          try {
            await cu.updateWebhook(auth, webhookId, {
              endpoint: expectedEndpoint,
              events: [...cu.CLICKUP_TASK_WEBHOOK_EVENTS],
              status: "active",
              space_id: /^\d+$/.test(spaceId) ? Number(spaceId) : spaceId,
            });
            const after = await cu.getWebhook(auth, webhookId, teamId);
            const afterEndpoint = String(after.endpoint ?? "").replace(
              /\/$/,
              "",
            );
            const afterHealth = String(
              after.health?.status ?? "",
            ).toLowerCase();
            const afterStatus = String(after.status ?? "").toLowerCase();
            const stillBad =
              afterHealth === "suspended" ||
              afterStatus === "suspended" ||
              (afterEndpoint && afterEndpoint !== expected);
            if (stillBad) {
              needsRecreate = true;
              reason = `reactivate_still_${afterHealth || afterStatus || "bad"}`;
            } else {
              await upsertSettings(admin, orgId, {
                last_webhook_check_at: new Date().toISOString(),
                last_webhook_error: null,
              });
              reactivated += 1;
              console.info(
                `[clickup] reactivated suspended webhook for org ${orgId} (fail_count=${failCount})`,
              );
              continue;
            }
          } catch {
            needsRecreate = true;
            reason = `reactivate_failed_fail_count_${failCount}`;
          }
        } else if (status === "paused" || status === "failing") {
          needsRecreate = true;
          reason = `status_${status}`;
        } else if (healthStatus.includes("fail")) {
          needsRecreate = true;
          reason = `health_${healthStatus || "fail"}`;
        } else if (failCount >= 3) {
          needsRecreate = true;
          reason = `fail_count_${failCount}`;
        }
      } catch (e) {
        if (e instanceof cu.ClickUpApiError && e.status === 404) {
          needsRecreate = true;
          reason = "missing";
        } else {
          throw e;
        }
      }

      if (needsRecreate) {
        await ensureSpaceWebhook({ admin, orgId, origin });
        await upsertSettings(admin, orgId, {
          last_webhook_check_at: new Date().toISOString(),
          last_webhook_error: null,
        });
        recreated += 1;
        console.info(
          `[clickup] recreated stale webhook for org ${orgId} (${reason})`,
        );
      } else {
        await upsertSettings(admin, orgId, {
          last_webhook_check_at: new Date().toISOString(),
        });
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`${orgId}: ${msg}`);
      try {
        await upsertSettings(admin, orgId, {
          last_webhook_check_at: new Date().toISOString(),
          last_webhook_error: msg.slice(0, 500),
        });
      } catch {
        /* ignore secondary write errors */
      }
    }
  }

  return { checked, recreated, reactivated, errors };
}

export function idempotencyKeysForPayload(
  payload: ClickUpWebhookPayload,
): string[] {
  const webhookId = payload.webhook_id ?? "unknown";
  const event = payload.event ?? "unknown";
  const items = payload.history_items ?? [];
  if (items.length > 0 && items[0]?.id) {
    // Include event — ClickUp sends taskCommentPosted and taskUpdated with the
    // same history_item id; omitting event dropped the comment half of the pair.
    return [`${webhookId}:${event}:${items[0].id}`];
  }
  return [`${webhookId}:${event}:${payload.task_id ?? "none"}`];
}

export async function enqueueInboundFromWebhook(args: {
  admin: SupabaseClient;
  orgId: string;
  payload: ClickUpWebhookPayload;
}): Promise<{ inserted: number; skipped: number }> {
  const { admin, orgId, payload } = args;
  const keys = idempotencyKeysForPayload(payload);
  let inserted = 0;
  let skipped = 0;
  const event = payload.event ?? "unknown";

  for (const key of keys) {
    const { error } = await admin.from("addon_clickup_inbound_events").insert({
      organization_id: orgId,
      webhook_id: payload.webhook_id ?? null,
      idempotency_key: key,
      event_name: event,
      payload,
      status: "pending",
    });
    if (error) {
      if (error.code === "23505") {
        skipped += 1;
        continue;
      }
      throw new Error(error.message);
    }
    inserted += 1;
  }

  await upsertSettings(admin, orgId, {
    last_webhook_at: new Date().toISOString(),
    last_webhook_error: null,
  });

  return { inserted, skipped };
}

async function markInbound(
  admin: SupabaseClient,
  id: string,
  status: "processed" | "ignored" | "error",
  lastError?: string | null,
): Promise<void> {
  // Ignored = no-op for Reaper; drop immediately so webhook noise can't bloat DB.
  if (status === "ignored") {
    await admin.from("addon_clickup_inbound_events").delete().eq("id", id);
    return;
  }
  await admin
    .from("addon_clickup_inbound_events")
    .update({
      status,
      last_error: lastError ?? null,
      processed_at: new Date().toISOString(),
      locked_at: null,
    })
    .eq("id", id);
}

/** Keep processed/error ~7d for dedupe/debug; ignored should already be gone. */
const INBOUND_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export async function pruneInboundEventRetention(
  admin: SupabaseClient,
): Promise<{ deleted_ignored: number; deleted_old: number }> {
  const cutoff = new Date(Date.now() - INBOUND_RETENTION_MS).toISOString();

  // Safety net for any leftover ignored rows from before immediate-delete.
  const { count: ignoredCount, error: ignoredErr } = await admin
    .from("addon_clickup_inbound_events")
    .delete({ count: "exact" })
    .eq("status", "ignored");
  if (ignoredErr) throw new Error(ignoredErr.message);

  const { count: oldCount, error: oldErr } = await admin
    .from("addon_clickup_inbound_events")
    .delete({ count: "exact" })
    .in("status", ["processed", "error"])
    .lt("created_at", cutoff);
  if (oldErr) throw new Error(oldErr.message);

  return {
    deleted_ignored: ignoredCount ?? 0,
    deleted_old: oldCount ?? 0,
  };
}

async function applyTaskSnapshot(args: {
  admin: SupabaseClient;
  orgId: string;
  settings: AddonClickupSettingsRow;
  statusMap: ClickUpStatusMap;
  reaperTaskId: string;
  cuTask: cu.ClickUpTask;
  eventMs: number;
  actorProfileId: string | null;
  fields?: {
    title?: boolean;
    status?: boolean;
    dates?: boolean;
    description?: boolean;
    assignees?: boolean;
  };
}): Promise<"applied" | "echo" | "stale"> {
  const {
    admin,
    orgId,
    statusMap,
    reaperTaskId,
    cuTask,
    eventMs,
    actorProfileId,
    fields,
  } = args;

  const { data: task } = await admin
    .from("tasks")
    .select("*")
    .eq("id", reaperTaskId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!task) return "stale";

  if (!(await projectSyncEnabled(admin, orgId, task.project_id as string))) {
    return "stale";
  }

  const link = await getLinkByClickUpId(admin, orgId, "task", cuTask.id);
  const notes = notesFromClickUpTask(cuTask);
  const mappedStatus = mapClickUpStatusToReaper(
    cuTask.status?.status,
    statusMap,
  );
  const start = cu.clickUpMsToDateKey(cuTask.start_date);
  const due = cu.clickUpMsToDateKey(cuTask.due_date);
  const assigneePersonId =
    fields?.assignees === false
      ? (task.assignee_person_id as string | null)
      : await resolvePersonFromClickUpUser(
          admin,
          orgId,
          cuTask.assignees?.[0]?.id,
          cuTask.assignees?.[0]?.email,
        );

  // Echo: CU snapshot vs last push. Storage after apply uses post-patch fields
  // only so a skipped status cannot poison later taskStatusUpdated events.
  const incomingHash = taskContentHash({
    title: cuTask.name,
    status: mappedStatus ?? (task.status as string),
    start_date: start,
    due_date: due,
    notes,
    assignee_person_id:
      assigneePersonId ?? (task.assignee_person_id as string | null),
  });

  if (isEcho(link?.last_pushed_at, link?.content_hash, incomingHash, eventMs)) {
    return "echo";
  }

  const patch: Record<string, unknown> = {
    edited_at: new Date(eventMs).toISOString(),
    edited_by_profile_id: actorProfileId,
  };

  const applyAll = !fields;
  const reaperEditedMs = task.edited_at
    ? Date.parse(task.edited_at as string)
    : 0;
  const reaperStatusMs = reaperStatusClockMs(
    task.status_changed_at as string | null,
  );

  if ((applyAll || fields?.title) && eventMs >= reaperEditedMs) {
    patch.title = cuTask.name || task.title;
  }
  if ((applyAll || fields?.description) && eventMs >= reaperEditedMs) {
    const existingNotes = (task.notes as string | null) ?? "";
    const sameText =
      normalizeDescription(notes) === normalizeDescription(existingNotes);
    const pushedMs = link?.last_pushed_at ? Date.parse(link.last_pushed_at) : NaN;
    const withinPushEcho =
      Number.isFinite(pushedMs) && Math.abs(eventMs - pushedMs) <= ECHO_WINDOW_MS;
    const incomingIsPlain = !/<[a-z][^>]*>/i.test(notes);
    const existingHasHtml = /<[a-z][^>]*>/i.test(existingNotes);
    // Never downgrade formatted Reaper HTML to plain text or clobber it on a
    // push echo when the normalized description text didn't actually change.
    if (!(sameText && (withinPushEcho || (incomingIsPlain && existingHasHtml)))) {
      patch.notes = notes;
    }
  }
  // Gantt lists: Reaper owns start/due dates — never overwrite from ClickUp.
  const ganttProtected = await listIsGanttProtected(
    admin,
    orgId,
    task.list_id as string,
  );
  if (
    !ganttProtected &&
    (applyAll || fields?.dates) &&
    eventMs >= reaperEditedMs
  ) {
    patch.start_date = start;
    patch.due_date = due;
  }
  if ((applyAll || fields?.assignees) && eventMs >= reaperEditedMs) {
    patch.assignee_person_id = assigneePersonId;
  }
  if (
    (applyAll || fields?.status) &&
    mappedStatus &&
    eventMs >= reaperStatusMs &&
    mappedStatus !== task.status
  ) {
    patch.status = mappedStatus;
    patch.status_changed_at = new Date(eventMs).toISOString();
    patch.status_changed_by_profile_id = actorProfileId;
  }

  const meaningful = Object.keys(patch).some(
    (k) => !["edited_at", "edited_by_profile_id"].includes(k),
  );
  if (!meaningful) return "stale";

  await suppressOutbound(admin, orgId, "task", reaperTaskId, 45);
  const { error } = await admin
    .from("tasks")
    .update(patch)
    .eq("id", reaperTaskId)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);

  // Hash from post-patch Reaper fields only (status included only if applied).
  const appliedHash = taskContentHash({
    title: (patch.title as string | undefined) ?? (task.title as string),
    status: (patch.status as string | undefined) ?? (task.status as string),
    start_date:
      patch.start_date !== undefined
        ? (patch.start_date as string | null)
        : ((task.start_date as string | null) ?? null),
    due_date:
      patch.due_date !== undefined
        ? (patch.due_date as string | null)
        : ((task.due_date as string | null) ?? null),
    notes:
      patch.notes !== undefined
        ? (patch.notes as string | null)
        : ((task.notes as string | null) ?? null),
    assignee_person_id:
      patch.assignee_person_id !== undefined
        ? (patch.assignee_person_id as string | null)
        : ((task.assignee_person_id as string | null) ?? null),
  });

  await setLink(admin, orgId, "task", reaperTaskId, cuTask.id, {
    content_hash: appliedHash,
    last_inbound_at: new Date().toISOString(),
  });
  return "applied";
}

async function importClickUpTask(args: {
  admin: SupabaseClient;
  orgId: string;
  statusMap: ClickUpStatusMap;
  cuTask: cu.ClickUpTask;
  eventMs: number;
  actorProfileId: string | null;
  listIdHint?: string | null;
}): Promise<"created" | "ignored"> {
  const { admin, orgId, statusMap, cuTask, eventMs, actorProfileId } = args;
  const listId = String(
    cuTask.list?.id ?? args.listIdHint ?? "",
  ).trim();
  if (!listId) return "ignored";

  const listLink = await getLinkByClickUpId(admin, orgId, "task_list", listId);
  if (!listLink) return "ignored";

  const { data: taskList } = await admin
    .from("task_lists")
    .select("id, project_id, archived")
    .eq("id", listLink.reaper_id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!taskList || taskList.archived) return "ignored";
  if (!(await projectSyncEnabled(admin, orgId, taskList.project_id as string))) {
    return "ignored";
  }
  // Do not import ClickUp-created tasks into Gantt lists — Reaper owns that schedule.
  if (await listIsGanttProtected(admin, orgId, taskList.id as string)) {
    return "ignored";
  }

  const existing = await getLinkByClickUpId(
    admin,
    orgId,
    "task",
    String(cuTask.id),
  );
  if (existing) return "ignored";

  const mappedStatus =
    mapClickUpStatusToReaper(cuTask.status?.status, statusMap) ?? "upcoming";
  const notes = notesFromClickUpTask(cuTask);
  let assigneePersonId = await resolvePersonFromClickUpUser(
    admin,
    orgId,
    cuTask.assignees?.[0]?.id,
    cuTask.assignees?.[0]?.email,
  );

  const { data: maxSort } = await admin
    .from("tasks")
    .select("sort_order")
    .eq("list_id", taskList.id)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();

  const taskId = crypto.randomUUID();
  const hash = taskContentHash({
    title: cuTask.name || "Untitled",
    status: mappedStatus,
    start_date: cu.clickUpMsToDateKey(cuTask.start_date),
    due_date: cu.clickUpMsToDateKey(cuTask.due_date),
    notes,
    assignee_person_id: assigneePersonId,
  });

  // Claim ClickUp id before insert so concurrent webhooks cannot double-create.
  const claim = await tryClaimLink(
    admin,
    orgId,
    "task",
    taskId,
    String(cuTask.id),
    {
      content_hash: hash,
      last_inbound_at: new Date().toISOString(),
      last_pushed_at: new Date().toISOString(),
    },
  );
  if (claim === "exists") return "ignored";

  const row = {
    id: taskId,
    organization_id: orgId,
    project_id: taskList.project_id,
    list_id: taskList.id,
    parent_id: null as string | null,
    title: cuTask.name || "Untitled",
    status: mappedStatus,
    start_date: cu.clickUpMsToDateKey(cuTask.start_date),
    due_date: cu.clickUpMsToDateKey(cuTask.due_date),
    notes,
    assignee_person_id: assigneePersonId,
    sort_order: ((maxSort?.sort_order as number | undefined) ?? 0) + 1,
    created_by_profile_id: actorProfileId,
    edited_at: new Date(eventMs).toISOString(),
    edited_by_profile_id: actorProfileId,
    is_divider: false,
    is_client_review: false,
  };

  // Parent mapping if CU parent is linked
  if (cuTask.parent) {
    const parentLink = await getLinkByClickUpId(
      admin,
      orgId,
      "task",
      String(cuTask.parent),
    );
    if (parentLink) row.parent_id = parentLink.reaper_id;
  }

  await suppressOutbound(admin, orgId, "task", taskId, 45);

  let { error } = await admin.from("tasks").insert(row);
  // If assignee FK/org checks fail, still create the task unassigned.
  if (error && assigneePersonId) {
    assigneePersonId = null;
    row.assignee_person_id = null;
    ({ error } = await admin.from("tasks").insert(row));
  }
  if (error) {
    await deleteLink(admin, orgId, "task", taskId);
    throw new Error(error.message);
  }
  return "created";
}

function commentMarkedDeleted(
  item: ClickUpWebhookHistoryItem | undefined,
): boolean {
  const vector = item?.comment?._version_vector?.vector;
  if (!Array.isArray(vector)) return false;
  return vector.some(
    (entry) =>
      entry &&
      typeof entry === "object" &&
      (entry as { deleted?: unknown }).deleted === true,
  );
}

/**
 * Collect live ClickUp comment ids for a task, including threaded replies.
 * Task comment list omits nested bodies; replies come from GET /comment/{id}/reply.
 */
export async function collectLiveClickUpCommentIds(args: {
  auth: ClickUpAuth;
  clickUpTaskId: string;
}): Promise<Set<string>> {
  const live = await cu.listTaskComments(args.auth, args.clickUpTaskId);
  const liveIds = new Set(live.map((c) => c.id));
  for (const root of live) {
    const replyCount = root.reply_count ?? 0;
    if (replyCount <= 0) continue;
    try {
      const replies = await cu.listThreadedComments(args.auth, root.id);
      for (const reply of replies) {
        liveIds.add(reply.id);
      }
    } catch (e) {
      if (isNotFoundClickUpError(e)) continue;
      throw e;
    }
  }
  return liveIds;
}

/**
 * ClickUp has no taskCommentDeleted webhook. Remove Reaper comments whose
 * ClickUp ids are no longer on the task (opportunistic reconcile).
 */
export async function pruneCommentsDeletedInClickUp(args: {
  admin: SupabaseClient;
  orgId: string;
  clickUpTaskId: string;
  auth?: ClickUpAuth;
}): Promise<number> {
  const { admin, orgId, clickUpTaskId } = args;
  const taskLink = await getLinkByClickUpId(admin, orgId, "task", clickUpTaskId);
  if (!taskLink) return 0;

  const auth = args.auth ?? (await resolveOrgClickUpAuth(admin, orgId));
  let liveIds: Set<string>;
  try {
    liveIds = await collectLiveClickUpCommentIds({ auth, clickUpTaskId });
  } catch (e) {
    if (isNotFoundClickUpError(e)) return 0;
    throw e;
  }

  const { data: comments } = await admin
    .from("task_comments")
    .select("id")
    .eq("organization_id", orgId)
    .eq("task_id", taskLink.reaper_id);
  if (!comments?.length) return 0;

  const reaperIds = comments.map((c) => c.id as string);
  const { data: links } = await admin
    .from("addon_clickup_links")
    .select("reaper_id, clickup_id")
    .eq("organization_id", orgId)
    .eq("entity_type", "comment")
    .in("reaper_id", reaperIds);

  let removed = 0;
  for (const link of links ?? []) {
    const cuId = String(link.clickup_id ?? "").trim();
    if (!cuId || liveIds.has(cuId)) continue;
    const reaperId = String(link.reaper_id);
    await suppressOutbound(admin, orgId, "comment", reaperId, 45);
    const { error } = await admin
      .from("task_comments")
      .delete()
      .eq("id", reaperId)
      .eq("organization_id", orgId);
    if (error) throw new Error(error.message);
    await deleteLink(admin, orgId, "comment", reaperId);
    removed += 1;
  }
  if (removed > 0) {
    const { data: taskRow } = await admin
      .from("tasks")
      .select("project_id")
      .eq("id", taskLink.reaper_id)
      .maybeSingle();
    const projectId =
      taskRow && typeof (taskRow as { project_id?: unknown }).project_id === "string"
        ? String((taskRow as { project_id: string }).project_id)
        : null;
    void broadcastOrgInvalidate(
      orgId,
      ["task_comments", "task_thread_unreads", "notifications"],
      projectId ? { projectIds: [projectId] } : undefined,
    );
  }
  return removed;
}

export async function pruneCommentsDeletedInClickUpForReaperTask(args: {
  admin: SupabaseClient;
  orgId: string;
  reaperTaskId: string;
}): Promise<number> {
  const clickUpTaskId = await getLink(
    args.admin,
    args.orgId,
    "task",
    args.reaperTaskId,
  );
  if (!clickUpTaskId) return 0;
  return pruneCommentsDeletedInClickUp({
    admin: args.admin,
    orgId: args.orgId,
    clickUpTaskId,
  });
}

/**
 * After top-level comment sync, pull one-level replies for each linked root
 * and upsert them with `parent_comment_id` pointing at the Reaper root.
 */
export async function hydrateThreadedRepliesForTask(args: {
  admin: SupabaseClient;
  orgId: string;
  clickUpTaskId: string;
  auth?: ClickUpAuth;
}): Promise<number> {
  const { admin, orgId, clickUpTaskId } = args;
  const taskLink = await getLinkByClickUpId(admin, orgId, "task", clickUpTaskId);
  if (!taskLink) return 0;

  const { data: task } = await admin
    .from("tasks")
    .select("id, project_id")
    .eq("id", taskLink.reaper_id)
    .maybeSingle();
  if (!task) return 0;
  if (!(await projectSyncEnabled(admin, orgId, task.project_id as string))) {
    return 0;
  }

  const auth = args.auth ?? (await resolveOrgClickUpAuth(admin, orgId));
  let roots: cu.ClickUpListedComment[];
  try {
    roots = await cu.listTaskComments(auth, clickUpTaskId);
  } catch (e) {
    if (isNotFoundClickUpError(e)) return 0;
    throw e;
  }

  let applied = 0;
  for (const root of roots) {
    const replyCount = root.reply_count ?? 0;
    if (replyCount <= 0) continue;

    const rootLink = await getLinkByClickUpId(
      admin,
      orgId,
      "comment",
      root.id,
    );
    if (!rootLink) continue;

    let replies: cu.ClickUpListedComment[];
    try {
      replies = await cu.listThreadedComments(auth, root.id);
    } catch (e) {
      if (isNotFoundClickUpError(e)) continue;
      throw e;
    }

    for (const reply of replies) {
      const body = notesHtmlFromListedClickUpComment(reply);
      if (!body.trim()) continue;

      const existing = await getLinkByClickUpId(
        admin,
        orgId,
        "comment",
        reply.id,
      );
      const authorProfileId = await resolveProfileFromClickUpUser(
        admin,
        orgId,
        reply.user?.id,
        reply.user?.email,
      );
      const dateMs = reply.date != null ? Number(reply.date) : Number.NaN;
      const createdAt = Number.isFinite(dateMs)
        ? new Date(dateMs).toISOString()
        : new Date().toISOString();

      if (existing) {
        const { data: comment } = await admin
          .from("task_comments")
          .select("id, body, parent_comment_id, author_profile_id")
          .eq("id", existing.reaper_id)
          .maybeSingle();
        if (!comment) continue;
        const sameBody =
          normalizeDescription(notesToDescription(comment.body as string)) ===
          normalizeDescription(body);
        const parentOk =
          String(comment.parent_comment_id ?? "") === rootLink.reaper_id;
        if (sameBody && parentOk) {
          if (!comment.author_profile_id && authorProfileId) {
            await admin
              .from("task_comments")
              .update({ author_profile_id: authorProfileId })
              .eq("id", comment.id);
          }
          continue;
        }
        await suppressOutbound(admin, orgId, "comment", existing.reaper_id, 45);
        const { error } = await admin
          .from("task_comments")
          .update({
            body,
            parent_comment_id: rootLink.reaper_id,
            updated_at: new Date().toISOString(),
            ...(!comment.author_profile_id && authorProfileId
              ? { author_profile_id: authorProfileId }
              : {}),
          })
          .eq("id", existing.reaper_id);
        if (error) throw new Error(error.message);
        await setLink(admin, orgId, "comment", existing.reaper_id, reply.id, {
          last_inbound_at: new Date().toISOString(),
        });
        applied += 1;
        continue;
      }

      const commentId = crypto.randomUUID();
      const claim = await tryClaimLink(
        admin,
        orgId,
        "comment",
        commentId,
        reply.id,
        {
          last_inbound_at: new Date().toISOString(),
          last_pushed_at: new Date().toISOString(),
        },
      );
      if (claim === "exists") continue;

      await suppressOutbound(admin, orgId, "comment", commentId, 45);
      const { error } = await admin.from("task_comments").insert({
        id: commentId,
        organization_id: orgId,
        task_id: task.id,
        parent_comment_id: rootLink.reaper_id,
        author_profile_id: authorProfileId,
        body,
        created_at: createdAt,
      });
      if (error) {
        await deleteLink(admin, orgId, "comment", commentId);
        throw new Error(error.message);
      }
      applied += 1;
    }
  }

  if (applied > 0) {
    const projectId =
      task && typeof task.project_id === "string" ? task.project_id : null;
    void broadcastOrgInvalidate(
      orgId,
      ["task_comments", "task_thread_unreads", "notifications"],
      projectId ? { projectIds: [projectId] } : undefined,
    );
  }
  return applied;
}

async function applyCommentInbound(args: {
  admin: SupabaseClient;
  orgId: string;
  clickUpTaskId: string;
  historyItem: ClickUpWebhookHistoryItem;
  isUpdate: boolean;
}): Promise<"applied" | "ignored" | "echo"> {
  const { admin, orgId, clickUpTaskId, historyItem, isUpdate } = args;
  const taskLink = await getLinkByClickUpId(admin, orgId, "task", clickUpTaskId);
  if (!taskLink) return "ignored";

  const { data: task } = await admin
    .from("tasks")
    .select("id, project_id")
    .eq("id", taskLink.reaper_id)
    .maybeSingle();
  if (!task) return "ignored";
  if (!(await projectSyncEnabled(admin, orgId, task.project_id as string))) {
    return "ignored";
  }

  const cuCommentId = commentIdFromHistory(historyItem);
  if (cuCommentId == null) return "ignored";

  // ClickUp may surface deletes as taskCommentUpdated with deleted=true.
  if (commentMarkedDeleted(historyItem)) {
    const existing = await getLinkByClickUpId(
      admin,
      orgId,
      "comment",
      String(cuCommentId),
    );
    if (!existing) return "ignored";
    await suppressOutbound(admin, orgId, "comment", existing.reaper_id, 45);
    const { error } = await admin
      .from("task_comments")
      .delete()
      .eq("id", existing.reaper_id)
      .eq("organization_id", orgId);
    if (error) throw new Error(error.message);
    await deleteLink(admin, orgId, "comment", existing.reaper_id);
    return "applied";
  }

  const body = commentTextFromHistory(historyItem);
  if (!body.trim()) return "ignored";
  const eventMs = historyEventMs(historyItem);
  const authorUser = historyItem.user ?? historyItem.comment?.user;
  const authorProfileId = await resolveProfileFromClickUpUser(
    admin,
    orgId,
    authorUser?.id,
    authorUser?.email,
  );

  const existing = await getLinkByClickUpId(
    admin,
    orgId,
    "comment",
    String(cuCommentId),
  );

  if (existing) {
    const { data: comment } = await admin
      .from("task_comments")
      .select("id, body, updated_at, created_at, author_profile_id")
      .eq("id", existing.reaper_id)
      .maybeSingle();
    if (!comment) return "ignored";
    const localMs = comment.updated_at
      ? Date.parse(comment.updated_at as string)
      : Date.parse(comment.created_at as string);
    if (Number.isFinite(localMs) && eventMs < localMs) return "ignored";
    if (
      normalizeDescription(notesToDescription(comment.body as string)) ===
      normalizeDescription(body)
    ) {
      if (!comment.author_profile_id && authorProfileId) {
        await admin
          .from("task_comments")
          .update({ author_profile_id: authorProfileId })
          .eq("id", comment.id);
      }
      return "echo";
    }
    await suppressOutbound(admin, orgId, "comment", comment.id as string, 45);
    const { error } = await admin
      .from("task_comments")
      .update({
        body,
        updated_at: new Date(eventMs).toISOString(),
        ...(!comment.author_profile_id && authorProfileId
          ? { author_profile_id: authorProfileId }
          : {}),
      })
      .eq("id", comment.id);
    if (error) throw new Error(error.message);
    await setLink(admin, orgId, "comment", comment.id as string, String(cuCommentId), {
      last_inbound_at: new Date().toISOString(),
    });
    return "applied";
  }

  if (isUpdate) return "ignored";

  const commentId = crypto.randomUUID();
  // Claim before insert so concurrent taskCommentPosted + taskUpdated cannot double-create.
  const claim = await tryClaimLink(
    admin,
    orgId,
    "comment",
    commentId,
    String(cuCommentId),
    {
      last_inbound_at: new Date().toISOString(),
      last_pushed_at: new Date().toISOString(),
    },
  );
  if (claim === "exists") return "echo";

  await suppressOutbound(admin, orgId, "comment", commentId, 45);
  const { error } = await admin.from("task_comments").insert({
    id: commentId,
    organization_id: orgId,
    task_id: task.id,
    author_profile_id: authorProfileId,
    body,
    created_at: new Date(eventMs).toISOString(),
  });
  if (error) {
    await deleteLink(admin, orgId, "comment", commentId);
    throw new Error(error.message);
  }
  return "applied";
}

async function applyDeleted(args: {
  admin: SupabaseClient;
  orgId: string;
  clickUpTaskId: string;
}): Promise<"applied" | "ignored"> {
  const { admin, orgId, clickUpTaskId } = args;
  const link = await getLinkByClickUpId(admin, orgId, "task", clickUpTaskId);
  if (!link) return "ignored";

  const { data: task } = await admin
    .from("tasks")
    .select("id, project_id, list_id")
    .eq("id", link.reaper_id)
    .eq("organization_id", orgId)
    .maybeSingle();

  if (task) {
    if (!(await projectSyncEnabled(admin, orgId, task.project_id as string))) {
      return "ignored";
    }

    const { data: comments } = await admin
      .from("task_comments")
      .select("id")
      .eq("organization_id", orgId)
      .eq("task_id", link.reaper_id);
    for (const c of comments ?? []) {
      await deleteLink(admin, orgId, "comment", c.id as string);
    }

    // Gantt lists: Reaper keeps the task; only drop the ClickUp link.
    if (await listIsGanttProtected(admin, orgId, task.list_id as string)) {
      await deleteLink(admin, orgId, "task", link.reaper_id);
      return "applied";
    }

    await suppressOutbound(admin, orgId, "task", link.reaper_id, 45);
    for (const c of comments ?? []) {
      await suppressOutbound(admin, orgId, "comment", c.id as string, 45);
    }
    const { error } = await admin
      .from("tasks")
      .delete()
      .eq("id", link.reaper_id)
      .eq("organization_id", orgId);
    if (error) throw new Error(error.message);
  }

  await deleteLink(admin, orgId, "task", link.reaper_id);
  return "applied";
}

async function applyMoved(args: {
  admin: SupabaseClient;
  orgId: string;
  clickUpTaskId: string;
  auth: Awaited<ReturnType<typeof resolveOrgClickUpAuth>>;
  eventMs: number;
}): Promise<"applied" | "ignored"> {
  const { admin, orgId, clickUpTaskId, auth, eventMs } = args;
  const link = await getLinkByClickUpId(admin, orgId, "task", clickUpTaskId);
  if (!link) return "ignored";
  const cuTask = await cu.getTask(auth, clickUpTaskId);
  const listId = cuTask.list?.id;
  if (!listId) return "ignored";
  const listLink = await getLinkByClickUpId(admin, orgId, "task_list", listId);
  if (!listLink) return "ignored";

  const { data: taskList } = await admin
    .from("task_lists")
    .select("id, project_id")
    .eq("id", listLink.reaper_id)
    .maybeSingle();
  if (!taskList) return "ignored";
  if (!(await projectSyncEnabled(admin, orgId, taskList.project_id as string))) {
    return "ignored";
  }

  const { data: current } = await admin
    .from("tasks")
    .select("list_id")
    .eq("id", link.reaper_id)
    .maybeSingle();
  if (
    (current?.list_id &&
      (await listIsGanttProtected(admin, orgId, current.list_id as string))) ||
    (await listIsGanttProtected(admin, orgId, taskList.id as string))
  ) {
    return "ignored";
  }

  await suppressOutbound(admin, orgId, "task", link.reaper_id, 45);
  const { error } = await admin
    .from("tasks")
    .update({
      list_id: taskList.id,
      project_id: taskList.project_id,
      edited_at: new Date(eventMs).toISOString(),
    })
    .eq("id", link.reaper_id)
    .eq("organization_id", orgId);
  if (error) throw new Error(error.message);
  return "applied";
}

export async function applyInboundEvent(args: {
  admin: SupabaseClient;
  orgId: string;
  eventName: string;
  payload: ClickUpWebhookPayload;
}): Promise<"processed" | "ignored"> {
  const { admin, orgId, eventName, payload } = args;
  const settings = await loadSettings(admin, orgId);
  if (!settings?.enabled || !settings.webhook_enabled) return "ignored";
  if (!(await isAddonAllowed(admin, orgId, "clickup"))) return "ignored";
  const statusMap = normalizeStatusMap(settings.status_map);
  const auth = await resolveOrgClickUpAuth(admin, orgId);
  const taskId = payload.task_id;
  const history = payload.history_items ?? [];
  const eventMs = maxHistoryMs(history);
  const actorUserId = history[0]?.user?.id;
  const actorProfileId = await resolveProfileFromClickUpUser(
    admin,
    orgId,
    actorUserId,
    history[0]?.user?.email,
  );

  if (eventName === "taskDeleted") {
    if (!taskId) return "ignored";
    return (await applyDeleted({ admin, orgId, clickUpTaskId: taskId })) ===
      "applied"
      ? "processed"
      : "ignored";
  }

  if (eventName === "taskCommentPosted" || eventName === "taskCommentUpdated") {
    if (!taskId || history.length === 0) return "ignored";
    let any = false;
    for (const item of history) {
      const r = await applyCommentInbound({
        admin,
        orgId,
        clickUpTaskId: taskId,
        historyItem: item,
        isUpdate: eventName === "taskCommentUpdated",
      });
      if (r === "applied") any = true;
    }
    // Nested replies are not embedded in task comment list / webhooks — hydrate.
    try {
      const hydrated = await hydrateThreadedRepliesForTask({
        admin,
        orgId,
        clickUpTaskId: taskId,
        auth,
      });
      if (hydrated > 0) any = true;
    } catch {
      /* non-fatal — next open/event will retry */
    }
    // ClickUp has no comment-deleted event; reconcile against live comments.
    try {
      const pruned = await pruneCommentsDeletedInClickUp({
        admin,
        orgId,
        clickUpTaskId: taskId,
        auth,
      });
      if (pruned > 0) any = true;
    } catch {
      /* non-fatal — next open/event will retry */
    }
    return any ? "processed" : "ignored";
  }

  if (!taskId) return "ignored";

  if (eventName === "taskMoved") {
    const r = await applyMoved({
      admin,
      orgId,
      clickUpTaskId: taskId,
      auth,
      eventMs,
    });
    return r === "applied" ? "processed" : "ignored";
  }

  const link = await getLinkByClickUpId(admin, orgId, "task", taskId);

  // Import when unlinked. Claim lock prevents duplicates across ClickUp's
  // burst of create/status/assignee webhooks.
  if (!link && IMPORTABLE_EVENTS.has(eventName)) {
    const listIdHint =
      history.find((h) => h.parent_id != null)?.parent_id != null
        ? String(history.find((h) => h.parent_id != null)!.parent_id)
        : null;
    try {
      const cuTask = await cu.getTask(auth, taskId);
      const r = await importClickUpTask({
        admin,
        orgId,
        statusMap,
        cuTask,
        eventMs,
        actorProfileId,
        listIdHint,
      });
      return r === "created" ? "processed" : "ignored";
    } catch (e) {
      // Deleted before we could import — don't retry (poison queue).
      if (isNotFoundClickUpError(e)) return "ignored";
      // taskCreated can race ahead of ClickUp's task GET right after assign.
      if (eventName === "taskCreated") throw e;
      return "ignored";
    }
  }

  if (!link) return "ignored";

  // Skip taskUpdated payloads that are only comment history — comments are
  // handled by taskCommentPosted / taskCommentUpdated (avoids duplicate rows).
  // Still prune: ClickUp may not send a dedicated delete event.
  if (
    eventName === "taskUpdated" &&
    history.length > 0 &&
    history.every((h) => h.field === "comment" || h.comment != null)
  ) {
    try {
      const pruned = await pruneCommentsDeletedInClickUp({
        admin,
        orgId,
        clickUpTaskId: taskId,
        auth,
      });
      return pruned > 0 ? "processed" : "ignored";
    } catch {
      return "ignored";
    }
  }

  let cuTask: Awaited<ReturnType<typeof cu.getTask>>;
  try {
    cuTask = await cu.getTask(auth, taskId);
  } catch (e) {
    // Task gone in ClickUp — drop the Reaper link / task instead of retrying.
    if (isNotFoundClickUpError(e)) {
      return (await applyDeleted({ admin, orgId, clickUpTaskId: taskId })) ===
        "applied"
        ? "processed"
        : "ignored";
    }
    throw e;
  }
  const fieldHints: {
    title?: boolean;
    status?: boolean;
    dates?: boolean;
    description?: boolean;
    assignees?: boolean;
  } = {};

  if (eventName === "taskStatusUpdated") fieldHints.status = true;
  else if (eventName === "taskAssigneeUpdated") fieldHints.assignees = true;
  else if (eventName === "taskDueDateUpdated") fieldHints.dates = true;
  else {
    fieldHints.title = true;
    fieldHints.status = true;
    fieldHints.dates = true;
    fieldHints.description = true;
    fieldHints.assignees = true;
  }

  const result = await applyTaskSnapshot({
    admin,
    orgId,
    settings,
    statusMap,
    reaperTaskId: link.reaper_id,
    cuTask,
    eventMs,
    actorProfileId,
    fields: fieldHints,
  });
  // REAPER ORDER = SOURCE OF TRUTH (list + Gantt). Never refresh sort_order
  // from GET /list/task (created ≠ manual UI). CU cannot set position.
  return result === "applied" ? "processed" : "ignored";
}

export async function processInbound(
  admin: SupabaseClient,
  orgId: string,
  limit = 25,
): Promise<{ processed: number; ignored: number; errors: string[] }> {
  const errors: string[] = [];
  let processed = 0;
  let ignored = 0;

  // Serverless kills mid-apply leave rows locked; free quickly so the next
  // webhook / kick / cron can retry (Hobby cold kills are common).
  const STALE_LOCK_MS = 60 * 1000;
  await admin
    .from("addon_clickup_inbound_events")
    .update({ locked_at: null })
    .eq("organization_id", orgId)
    .eq("status", "pending")
    .not("locked_at", "is", null)
    .lt("locked_at", new Date(Date.now() - STALE_LOCK_MS).toISOString());

  const { data: rows } = await admin
    .from("addon_clickup_inbound_events")
    .select("*")
    .eq("organization_id", orgId)
    .eq("status", "pending")
    .is("locked_at", null)
    .lte("available_at", new Date().toISOString())
    .order("created_at", { ascending: true })
    .limit(limit);

  for (const row of rows ?? []) {
    const now = new Date().toISOString();
    const { data: locked } = await admin
      .from("addon_clickup_inbound_events")
      .update({ locked_at: now })
      .eq("id", row.id)
      .eq("status", "pending")
      .is("locked_at", null)
      .select("id")
      .maybeSingle();
    if (!locked) continue;

    try {
      const result = await applyInboundEvent({
        admin,
        orgId,
        eventName: row.event_name as string,
        payload: (row.payload ?? {}) as ClickUpWebhookPayload,
      });
      if (result === "processed") {
        await markInbound(admin, row.id as string, "processed");
        processed += 1;
      } else {
        await markInbound(admin, row.id as string, "ignored");
        ignored += 1;
      }
    } catch (e) {
      // Gone in ClickUp — never worth retrying; clears the queue without CPU burn.
      if (isNotFoundClickUpError(e)) {
        await markInbound(admin, row.id as string, "ignored");
        ignored += 1;
        continue;
      }
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(msg);
      const attempts = (row.attempts ?? 0) + 1;
      const delayMs = Math.min(60_000, 2_000 * 2 ** Math.min(attempts, 5));
      await admin
        .from("addon_clickup_inbound_events")
        .update({
          locked_at: null,
          attempts,
          last_error: msg.slice(0, 500),
          available_at: new Date(Date.now() + delayMs).toISOString(),
          status: attempts >= 8 ? "error" : "pending",
        })
        .eq("id", row.id);
      await upsertSettings(admin, orgId, {
        last_webhook_error: msg.slice(0, 500),
      });
    }
  }

  if (processed + ignored > 0 && errors.length === 0) {
    await upsertSettings(admin, orgId, { last_webhook_error: null });
  }

  if (processed > 0) {
    void broadcastOrgInvalidate(orgId, [
      "tasks",
      "task_comments",
      "task_thread_unreads",
      "notifications",
      "bulletins",
      "bulletin_unreads",
    ]);
  }

  return { processed, ignored, errors };
}

/** Re-export for outbound echo metadata after successful push. */
export { touchLinkPushMeta };
