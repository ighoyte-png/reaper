/** Server + client shared notification kinds (matches DB check constraint). */
export type NotificationKind =
  | "mention"
  | "message"
  | "assigned"
  | "bulletin"
  | "in_review"
  | "milestone_approved"
  | "reaction";

export type NotificationEntityType =
  | "task"
  | "comment"
  | "bulletin"
  | "assignment"
  | "milestone"
  | null;

export type NotificationRow = {
  id: string;
  organization_id: string;
  recipient_profile_id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  href: string;
  entity_type: string | null;
  entity_id: string | null;
  actor_person_id: string | null;
  read_at: string | null;
  created_at: string;
};

export type EmitNotificationInput = {
  organizationId: string;
  recipientProfileIds: string[];
  kind: NotificationKind;
  title: string;
  body?: string;
  href?: string;
  entityType?: NotificationEntityType | string | null;
  entityId?: string | null;
  actorPersonId?: string | null;
};

export function dedupeProfileIds(
  ids: Array<string | null | undefined>,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Stable OS / SW notification tag for coalescing. */
export function notificationTag(
  row: Pick<NotificationRow, "kind" | "entity_id" | "id">,
): string {
  if (row.entity_id) return `${row.kind}-${row.entity_id}`;
  return `notification-${row.id}`;
}

export function mapNotificationRowToCard(row: NotificationRow): {
  id: string;
  kind: NotificationKind;
  href: string;
  title: string;
  subtitle: string;
  enqueuedAt: number;
  visible: boolean;
  read: boolean;
  bulletinId?: string;
  taskId?: string;
  commentId?: string;
} {
  const card: {
    id: string;
    kind: NotificationKind;
    href: string;
    title: string;
    subtitle: string;
    enqueuedAt: number;
    visible: boolean;
    read: boolean;
    bulletinId?: string;
    taskId?: string;
    commentId?: string;
  } = {
    id: `feed:${row.id}`,
    kind: row.kind,
    href: row.href || "/",
    title: row.title,
    subtitle: row.body,
    enqueuedAt: Date.parse(row.created_at) || Date.now(),
    visible: true,
    read: Boolean(row.read_at),
  };
  if (row.entity_type === "bulletin" && row.entity_id) {
    card.bulletinId = row.entity_id;
  }
  if (row.entity_type === "task" && row.entity_id) {
    card.taskId = row.entity_id;
  }
  if (row.entity_type === "comment" && row.entity_id) {
    card.commentId = row.entity_id;
  }
  return card;
}

export type NotificationClientLookup = {
  clients?: ReadonlyArray<{ id: string; name: string; color?: string | null }>;
  projects?: ReadonlyArray<{
    id: string;
    slug?: string | null;
    client_id?: string | null;
  }>;
  tasks?: ReadonlyArray<{ id: string; project_id?: string | null }>;
  task_comments?: ReadonlyArray<{ id: string; task_id?: string | null }>;
  bulletins?: ReadonlyArray<{ id: string; project_id?: string | null }>;
  assignments?: ReadonlyArray<{ id: string; project_id?: string | null }>;
  milestones?: ReadonlyArray<{ id: string; project_id?: string | null }>;
};

/**
 * Resolve client name + color for a durable notification row from its entity
 * reference or href (`/projects/<id-or-slug>` / `?task=<id>`).
 */
export function resolveNotificationClient(
  row: Pick<NotificationRow, "entity_type" | "entity_id" | "href">,
  lookup: NotificationClientLookup,
): { clientName: string | null; clientColor: string | null } {
  const projects = lookup.projects ?? [];
  const clients = lookup.clients ?? [];
  if (projects.length === 0 || clients.length === 0) {
    return { clientName: null, clientColor: null };
  }

  let projectId: string | null | undefined = null;
  const entityId = row.entity_id?.trim() || null;

  if (entityId) {
    if (row.entity_type === "task") {
      projectId = lookup.tasks?.find((t) => t.id === entityId)?.project_id;
    } else if (row.entity_type === "comment") {
      const taskId = lookup.task_comments?.find(
        (c) => c.id === entityId,
      )?.task_id;
      if (taskId) {
        projectId = lookup.tasks?.find((t) => t.id === taskId)?.project_id;
      }
    } else if (row.entity_type === "bulletin") {
      projectId = lookup.bulletins?.find((b) => b.id === entityId)?.project_id;
    } else if (row.entity_type === "assignment") {
      projectId = lookup.assignments?.find(
        (a) => a.id === entityId,
      )?.project_id;
    } else if (row.entity_type === "milestone") {
      projectId = lookup.milestones?.find((m) => m.id === entityId)?.project_id;
    }
  }

  let project = projectId
    ? projects.find((p) => p.id === projectId)
    : undefined;

  if (!project && row.href) {
    const projectMatch = /\/projects\/([^/?#]+)/i.exec(row.href);
    if (projectMatch?.[1]) {
      const seg = decodeURIComponent(projectMatch[1]);
      project = projects.find((p) => p.id === seg || p.slug === seg);
    }
    if (!project) {
      const taskMatch = /[?&]task=([^&#]+)/i.exec(row.href);
      if (taskMatch?.[1]) {
        const tid = decodeURIComponent(taskMatch[1]);
        const pid = lookup.tasks?.find((t) => t.id === tid)?.project_id;
        if (pid) project = projects.find((p) => p.id === pid);
      }
    }
  }

  if (!project?.client_id) {
    return { clientName: null, clientColor: null };
  }
  const client = clients.find((c) => c.id === project.client_id);
  return {
    clientName: client?.name ?? null,
    clientColor: client?.color ?? null,
  };
}
