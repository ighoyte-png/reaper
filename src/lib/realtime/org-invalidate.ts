/** Org-live broadcast: peers refetch instead of 17 postgres_changes watches. */

export const ORG_INVALIDATE_EVENT = "org-invalidate";

/** Debounce window for coalescing rapid invalidates on the client. */
export const ORG_INVALIDATE_DEBOUNCE_MS = 80;

/** Visible-tab soft poll interval (missed pings / non-Reaper SQL). */
export const ORG_INVALIDATE_SOFT_POLL_MS = 60_000;

export type OrgInvalidatePayload = {
  organizationId: string;
  tables: string[];
  projectIds?: string[];
  at: string;
};

export function buildOrgInvalidatePayload(input: {
  organizationId: string;
  tables: string[];
  projectIds?: string[];
  at?: string;
}): OrgInvalidatePayload {
  const tables = [...new Set(input.tables.map((t) => t.trim()).filter(Boolean))];
  const projectIds = input.projectIds
    ? [...new Set(input.projectIds.map((id) => id.trim()).filter(Boolean))]
    : undefined;
  return {
    organizationId: input.organizationId,
    tables,
    ...(projectIds && projectIds.length > 0 ? { projectIds } : {}),
    at: input.at ?? new Date().toISOString(),
  };
}

export function parseOrgInvalidatePayload(
  raw: unknown,
): OrgInvalidatePayload | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const organizationId =
    typeof o.organizationId === "string" ? o.organizationId.trim() : "";
  if (!organizationId) return null;
  const tables = Array.isArray(o.tables)
    ? o.tables
        .filter((t): t is string => typeof t === "string")
        .map((t) => t.trim())
        .filter(Boolean)
    : [];
  if (tables.length === 0) return null;
  const projectIds = Array.isArray(o.projectIds)
    ? o.projectIds
        .filter((t): t is string => typeof t === "string")
        .map((t) => t.trim())
        .filter(Boolean)
    : undefined;
  const at =
    typeof o.at === "string" && o.at.trim()
      ? o.at.trim()
      : new Date().toISOString();
  return {
    organizationId,
    tables: [...new Set(tables)],
    ...(projectIds && projectIds.length > 0
      ? { projectIds: [...new Set(projectIds)] }
      : {}),
    at,
  };
}

/** Tables that imply a schedule-range reload. */
export function orgInvalidateNeedsSchedule(tables: Iterable<string>): boolean {
  for (const t of tables) {
    if (
      t === "assignments" ||
      t === "assignment_bound_tasks" ||
      t === "leave_days"
    ) {
      return true;
    }
  }
  return false;
}

/** Tables that imply project board catch-up. */
export function orgInvalidateNeedsProjectCatchUp(
  tables: Iterable<string>,
): boolean {
  for (const t of tables) {
    if (
      t === "tasks" ||
      t === "task_comments" ||
      t === "task_comment_mentions" ||
      t === "task_comment_reactions" ||
      t === "task_lists" ||
      t === "milestones" ||
      t === "project_assets" ||
      t === "assignment_bound_tasks" ||
      t === "assignments"
    ) {
      return true;
    }
  }
  return false;
}

export function orgInvalidateNeedsNotifications(
  tables: Iterable<string>,
): boolean {
  for (const t of tables) {
    if (
      t === "notifications" ||
      t === "bulletin_unreads" ||
      t === "mention_unreads" ||
      t === "task_thread_unreads" ||
      t === "task_assigned_unreads"
    ) {
      return true;
    }
  }
  return false;
}

export function orgInvalidateNeedsBulletins(tables: Iterable<string>): boolean {
  for (const t of tables) {
    if (
      t === "bulletins" ||
      t === "bulletin_unreads" ||
      t === "bulletin_dismissals"
    ) {
      return true;
    }
  }
  return false;
}

export function orgInvalidateNeedsPods(tables: Iterable<string>): boolean {
  for (const t of tables) {
    if (t === "pods" || t === "pod_members") return true;
  }
  return false;
}

export function orgInvalidateNeedsEmojis(tables: Iterable<string>): boolean {
  for (const t of tables) {
    if (t === "organization_emojis") return true;
  }
  return false;
}

export function orgInvalidateNeedsMentions(tables: Iterable<string>): boolean {
  for (const t of tables) {
    if (
      t === "mention_unreads" ||
      t === "task_thread_unreads" ||
      t === "task_assigned_unreads"
    ) {
      return true;
    }
  }
  return false;
}
