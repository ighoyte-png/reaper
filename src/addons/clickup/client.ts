/** Minimal ClickUp REST client (PAT or OAuth Bearer). */

import type { ClickUpAuth } from "@/addons/clickup/types";

export class ClickUpApiError extends Error {
  status: number;
  body: string;
  /** ClickUp error code when present (e.g. OAUTH_171). */
  ecode: string | null;
  constructor(status: number, body: string) {
    super(`ClickUp API ${status}: ${body}`);
    this.status = status;
    this.body = body;
    this.ecode = parseClickUpEcode(body);
  }
}

function parseClickUpEcode(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as { ECODE?: unknown; ecode?: unknown };
    const code = parsed.ECODE ?? parsed.ecode;
    return typeof code === "string" && code.trim() ? code.trim() : null;
  } catch {
    const m = /"ECODE"\s*:\s*"([^"]+)"/i.exec(body);
    return m?.[1] ?? null;
  }
}

export type ClickUpTeam = { id: string; name: string };
export type ClickUpSpace = {
  id: string;
  name: string;
  statuses?: { status: string; type?: string }[];
};
export type ClickUpFolder = {
  id: string;
  name: string;
  /** Present when this folder is nested under another folder. */
  parent_folder?: string | null;
};
export type ClickUpList = {
  id: string;
  name: string;
  archived?: boolean;
  statuses?: { status: string }[];
  folder?: { id?: string; name?: string };
};
export type ClickUpTask = {
  id: string;
  name: string;
  description?: string;
  /** Returned when `include_markdown_description=true` is passed to GET /task. */
  markdown_description?: string;
  status?: { status: string };
  start_date?: string | null;
  due_date?: string | null;
  parent?: string | null;
  list?: { id: string };
  assignees?: { id: number; email?: string; username?: string }[];
  /**
   * Legacy field — still returned, but ClickUp no longer uses it for task
   * position (PUT orderindex ignored). GET list default order is `created`,
   * not manual UI order — do not treat array order as display order.
   */
  orderindex?: string | number | null;
};

export type ClickUpWebhook = {
  id: string;
  webhook_id?: string;
  endpoint?: string;
  client_id?: string;
  events?: string[];
  task_id?: string | null;
  list_id?: string | null;
  folder_id?: string | null;
  space_id?: string | null;
  /** ClickUp may report active / failings. */
  status?: string;
  health?: { status?: string; fail_count?: number };
  secret?: string;
};

export const CLICKUP_TASK_WEBHOOK_EVENTS = [
  "taskCreated",
  "taskUpdated",
  "taskStatusUpdated",
  "taskAssigneeUpdated",
  "taskDueDateUpdated",
  "taskCommentPosted",
  "taskCommentUpdated",
  "taskDeleted",
  "taskMoved",
] as const;

export type ClickUpUser = {
  id: number;
  username?: string;
  email?: string;
};

function authorizationValue(auth: ClickUpAuth): string {
  return auth.type === "oauth" ? `Bearer ${auth.token}` : auth.token;
}

function authHeaders(auth: ClickUpAuth): HeadersInit {
  return {
    Authorization: authorizationValue(auth),
    "Content-Type": "application/json",
  };
}

async function cuFetch<T>(
  auth: ClickUpAuth,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const maxAttempts = 5;
  let lastStatus = 0;
  let lastText = "";

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const res = await fetch(`https://api.clickup.com/api/v2${path}`, {
      ...init,
      headers: {
        ...authHeaders(auth),
        ...(init?.headers ?? {}),
      },
    });
    const text = await res.text();
    if (res.ok) {
      if (!text) return {} as T;
      return JSON.parse(text) as T;
    }

    lastStatus = res.status;
    lastText = text.slice(0, 500);

    const rateLimited =
      res.status === 429 || /rate limit|APP_002/i.test(lastText);
    if (!rateLimited || attempt === maxAttempts - 1) {
      throw new ClickUpApiError(res.status, lastText);
    }

    const retryAfter = Number(res.headers.get("retry-after"));
    const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
      ? Math.min(retryAfter * 1000, 20_000)
      : Math.min(1000 * 2 ** attempt, 12_000);
    await new Promise((r) => setTimeout(r, waitMs));
  }

  throw new ClickUpApiError(lastStatus, lastText);
}

export async function exchangeOAuthCode(args: {
  clientId: string;
  clientSecret: string;
  code: string;
}): Promise<{ access_token: string }> {
  const res = await fetch("https://api.clickup.com/api/v2/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: args.clientId,
      client_secret: args.clientSecret,
      code: args.code,
    }),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new ClickUpApiError(res.status, text.slice(0, 500));
  }
  const data = JSON.parse(text) as { access_token?: string };
  if (!data.access_token) {
    throw new Error("ClickUp OAuth response missing access_token");
  }
  return { access_token: data.access_token };
}

export async function getAuthorizedUser(auth: ClickUpAuth): Promise<ClickUpUser> {
  const data = await cuFetch<{ user: ClickUpUser }>(auth, "/user");
  if (!data.user?.id) throw new Error("ClickUp /user missing id");
  return data.user;
}

export async function getAuthorizedTeams(
  auth: ClickUpAuth,
): Promise<ClickUpTeam[]> {
  const data = await cuFetch<{ teams: ClickUpTeam[] }>(auth, "/team");
  return data.teams ?? [];
}

export async function getSpaces(
  auth: ClickUpAuth,
  teamId: string,
): Promise<ClickUpSpace[]> {
  const data = await cuFetch<{ spaces: ClickUpSpace[] }>(
    auth,
    `/team/${teamId}/space?archived=false`,
  );
  return data.spaces ?? [];
}

export async function createSpace(
  auth: ClickUpAuth,
  teamId: string,
  name: string,
): Promise<ClickUpSpace> {
  return cuFetch<ClickUpSpace>(auth, `/team/${teamId}/space`, {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export async function getFolders(
  auth: ClickUpAuth,
  spaceId: string,
): Promise<ClickUpFolder[]> {
  const data = await cuFetch<{
    folders?: {
      id?: string | number;
      name?: string;
      parent_folder?: string | number | null;
    }[];
  }>(auth, `/space/${spaceId}/folder?archived=false`);
  const out: ClickUpFolder[] = [];
  for (const f of data.folders ?? []) {
    const id = String(f.id ?? "").trim();
    if (!id) continue;
    const parent =
      f.parent_folder != null ? String(f.parent_folder).trim() : "";
    out.push({
      id,
      name: String(f.name ?? "").trim() || id,
      parent_folder: parent || null,
    });
  }
  return out;
}

/** Fetch one folder by id (works for nested folders; 404 if deleted). */
export async function getFolder(
  auth: ClickUpAuth,
  folderId: string,
  opts?: { includeSubfolders?: boolean },
): Promise<ClickUpFolder & { folders?: ClickUpFolder[] }> {
  const q = opts?.includeSubfolders ? "?include_subfolders=true" : "";
  return cuFetch<ClickUpFolder & { folders?: ClickUpFolder[] }>(
    auth,
    `/folder/${folderId}${q}`,
  );
}

export async function createFolder(
  auth: ClickUpAuth,
  spaceId: string,
  name: string,
  parentFolderId?: string,
): Promise<ClickUpFolder> {
  return cuFetch<ClickUpFolder>(auth, `/space/${spaceId}/folder`, {
    method: "POST",
    body: JSON.stringify({
      name,
      ...(parentFolderId ? { parent_folder_id: parentFolderId } : {}),
    }),
  });
}

export async function updateFolder(
  auth: ClickUpAuth,
  folderId: string,
  name: string,
): Promise<ClickUpFolder> {
  return cuFetch<ClickUpFolder>(auth, `/folder/${folderId}`, {
    method: "PUT",
    body: JSON.stringify({ name }),
  });
}

export async function getListsInFolder(
  auth: ClickUpAuth,
  folderId: string,
  opts?: { archived?: boolean },
): Promise<ClickUpList[]> {
  const archived = opts?.archived === true;
  const data = await cuFetch<{ lists: ClickUpList[] }>(
    auth,
    `/folder/${folderId}/list?archived=${archived ? "true" : "false"}`,
  );
  return data.lists ?? [];
}

/** Active + archived lists in a folder (ClickUp requires two requests). */
export async function getAllListsInFolder(
  auth: ClickUpAuth,
  folderId: string,
): Promise<ClickUpList[]> {
  const [active, archived] = await Promise.all([
    getListsInFolder(auth, folderId, { archived: false }),
    getListsInFolder(auth, folderId, { archived: true }),
  ]);
  const byId = new Map<string, ClickUpList>();
  for (const list of [...active, ...archived]) {
    byId.set(list.id, list);
  }
  return [...byId.values()];
}

export async function getList(
  auth: ClickUpAuth,
  listId: string,
): Promise<ClickUpList> {
  return cuFetch<ClickUpList>(auth, `/list/${encodeURIComponent(listId)}`);
}

export async function createList(
  auth: ClickUpAuth,
  folderId: string,
  name: string,
): Promise<ClickUpList> {
  return cuFetch<ClickUpList>(auth, `/folder/${folderId}/list`, {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export async function createListInSpace(
  auth: ClickUpAuth,
  spaceId: string,
  name: string,
): Promise<ClickUpList> {
  return cuFetch<ClickUpList>(auth, `/space/${spaceId}/list`, {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export async function updateList(
  auth: ClickUpAuth,
  listId: string,
  patch: { name?: string; archived?: boolean },
): Promise<ClickUpList> {
  return cuFetch<ClickUpList>(auth, `/list/${listId}`, {
    method: "PUT",
    body: JSON.stringify(patch),
  });
}

export async function getTasksInList(
  auth: ClickUpAuth,
  listId: string,
): Promise<ClickUpTask[]> {
  const all: ClickUpTask[] = [];
  for (let page = 0; page < 50; page += 1) {
    const data = await cuFetch<{ tasks: ClickUpTask[] }>(
      auth,
      `/list/${listId}/task?archived=false&subtasks=true&include_closed=true&page=${page}`,
    );
    const batch = data.tasks ?? [];
    all.push(...batch);
    // ClickUp page size is 100; stop when a short page arrives.
    if (batch.length < 100) break;
  }
  return all;
}

export type CreateTaskBody = {
  name: string;
  description?: string;
  status?: string;
  start_date?: number;
  due_date?: number;
  parent?: string;
  /** Flat ids — only accepted on create. */
  assignees?: number[];
  markdown_content?: string;
};

/** ClickUp update ignores flat assignee arrays; use add/rem. */
export type UpdateTaskBody = Omit<Partial<CreateTaskBody>, "assignees"> & {
  name?: string;
  assignees?: { add: number[]; rem: number[] };
};

export async function createTask(
  auth: ClickUpAuth,
  listId: string,
  body: CreateTaskBody,
): Promise<ClickUpTask> {
  return cuFetch<ClickUpTask>(auth, `/list/${listId}/task`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function updateTask(
  auth: ClickUpAuth,
  taskId: string,
  body: UpdateTaskBody,
): Promise<ClickUpTask> {
  return cuFetch<ClickUpTask>(auth, `/task/${taskId}`, {
    method: "PUT",
    body: JSON.stringify(body),
  });
}

export async function deleteTask(
  auth: ClickUpAuth,
  taskId: string,
): Promise<void> {
  await cuFetch<unknown>(auth, `/task/${encodeURIComponent(taskId)}`, {
    method: "DELETE",
  });
}

export function assigneeUpdateDiff(
  desiredIds: number[],
  currentIds: number[],
): { add: number[]; rem: number[] } {
  const want = new Set(desiredIds);
  const have = new Set(currentIds);
  return {
    add: desiredIds.filter((id) => !have.has(id)),
    rem: currentIds.filter((id) => !want.has(id)),
  };
}

export async function getTask(
  auth: ClickUpAuth,
  taskId: string,
): Promise<ClickUpTask> {
  return cuFetch<ClickUpTask>(
    auth,
    `/task/${encodeURIComponent(taskId)}?include_subtasks=true&include_markdown_description=true`,
  );
}

export type ClickUpListedComment = {
  id: string;
  reply_count?: number;
  comment_text?: string;
  text_content?: string;
  comment?: unknown[];
  date?: string | number;
  user?: { id?: number | string; email?: string; username?: string };
};

function mapListedComments(
  comments: {
    id?: string | number;
    reply_count?: number;
    comment_text?: string;
    text_content?: string;
    comment?: unknown[];
    date?: string | number;
    user?: { id?: number | string; email?: string; username?: string };
  }[],
): ClickUpListedComment[] {
  return comments
    .map((c) => {
      const id = String(c.id ?? "").trim();
      if (!id) return null;
      const replyCount =
        typeof c.reply_count === "number" && Number.isFinite(c.reply_count)
          ? c.reply_count
          : undefined;
      return {
        id,
        reply_count: replyCount,
        comment_text: c.comment_text,
        text_content: c.text_content,
        comment: Array.isArray(c.comment) ? c.comment : undefined,
        date: c.date,
        user: c.user,
      } satisfies ClickUpListedComment;
    })
    .filter((c): c is ClickUpListedComment => c != null);
}

export async function listTaskComments(
  auth: ClickUpAuth,
  taskId: string,
): Promise<ClickUpListedComment[]> {
  const data = await cuFetch<{
    comments?: {
      id?: string | number;
      reply_count?: number;
      comment_text?: string;
      text_content?: string;
      comment?: unknown[];
      date?: string | number;
      user?: { id?: number | string; email?: string; username?: string };
    }[];
  }>(auth, `/task/${encodeURIComponent(taskId)}/comment`);
  return mapListedComments(data.comments ?? []);
}

/** One-level replies under a ClickUp comment (`GET /comment/{id}/reply`). */
export async function listThreadedComments(
  auth: ClickUpAuth,
  commentId: string,
): Promise<ClickUpListedComment[]> {
  const data = await cuFetch<{
    comments?: {
      id?: string | number;
      reply_count?: number;
      comment_text?: string;
      text_content?: string;
      comment?: unknown[];
      date?: string | number;
      user?: { id?: number | string; email?: string; username?: string };
    }[];
  }>(auth, `/comment/${encodeURIComponent(commentId)}/reply`);
  return mapListedComments(data.comments ?? []);
}

export type ClickUpCommentAttributes = {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  code?: boolean;
  link?: string;
  list?: { list: "bullet" | "ordered" | "checked" | "unchecked" };
  indent?: number;
  "code-block"?: { "code-block": "plain" };
};

export type ClickUpCommentBlock = {
  text: string;
  attributes?: ClickUpCommentAttributes;
};

export type ClickUpCommentInput =
  | string
  | { commentText?: string; comment?: ClickUpCommentBlock[] };

function serializeCommentBody(input: ClickUpCommentInput): string {
  if (typeof input === "string") {
    return JSON.stringify({ comment_text: input });
  }
  // Never send both `comment` and `comment_text` — ClickUp appends comment_text.
  if (input.comment && input.comment.length > 0) {
    return JSON.stringify({ comment: input.comment });
  }
  return JSON.stringify({ comment_text: input.commentText ?? "" });
}

export async function createTaskComment(
  auth: ClickUpAuth,
  taskId: string,
  comment: ClickUpCommentInput,
): Promise<{ id: string }> {
  return cuFetch<{ id: string }>(auth, `/task/${taskId}/comment`, {
    method: "POST",
    body: serializeCommentBody(comment),
  });
}

/** Create a reply under a root ClickUp comment (`POST /comment/{id}/reply`). */
export async function createThreadedComment(
  auth: ClickUpAuth,
  parentCommentId: string,
  comment: ClickUpCommentInput,
): Promise<{ id: string }> {
  return cuFetch<{ id: string }>(
    auth,
    `/comment/${encodeURIComponent(parentCommentId)}/reply`,
    {
      method: "POST",
      body: serializeCommentBody(comment),
    },
  );
}

export async function updateTaskComment(
  auth: ClickUpAuth,
  commentId: string,
  comment: ClickUpCommentInput,
): Promise<{ id?: string }> {
  return cuFetch<{ id?: string }>(
    auth,
    `/comment/${encodeURIComponent(commentId)}`,
    {
      method: "PUT",
      body: serializeCommentBody(comment),
    },
  );
}

export async function deleteTaskComment(
  auth: ClickUpAuth,
  commentId: string,
): Promise<void> {
  await cuFetch<unknown>(
    auth,
    `/comment/${encodeURIComponent(commentId)}`,
    { method: "DELETE" },
  );
}

export async function createWebhook(
  auth: ClickUpAuth,
  teamId: string,
  body: {
    endpoint: string;
    events: string[];
    space_id?: string | number;
  },
): Promise<ClickUpWebhook> {
  const data = await cuFetch<{ webhook?: ClickUpWebhook } | ClickUpWebhook>(
    auth,
    `/team/${teamId}/webhook`,
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  );
  if (data && typeof data === "object" && "webhook" in data && data.webhook) {
    return data.webhook;
  }
  return data as ClickUpWebhook;
}

export async function deleteWebhook(
  auth: ClickUpAuth,
  webhookId: string,
): Promise<void> {
  await cuFetch<unknown>(auth, `/webhook/${encodeURIComponent(webhookId)}`, {
    method: "DELETE",
  });
}

/** List webhooks for a workspace (team). Prefer this over GET /webhook/{id}. */
export async function listTeamWebhooks(
  auth: ClickUpAuth,
  teamId: string,
): Promise<ClickUpWebhook[]> {
  const data = await cuFetch<{ webhooks?: ClickUpWebhook[] }>(
    auth,
    `/team/${encodeURIComponent(teamId)}/webhook`,
  );
  return data.webhooks ?? [];
}

/**
 * Resolve one webhook. ClickUp's GET /webhook/{id} returns 405 on many accounts,
 * so look it up via the team webhook list when teamId is provided.
 */
export async function getWebhook(
  auth: ClickUpAuth,
  webhookId: string,
  teamId?: string,
): Promise<ClickUpWebhook> {
  if (teamId?.trim()) {
    const hooks = await listTeamWebhooks(auth, teamId.trim());
    const found = hooks.find((h) => String(h.id) === String(webhookId));
    if (!found) {
      throw new ClickUpApiError(404, "Webhook not found in team list");
    }
    return found;
  }

  try {
    const data = await cuFetch<{ webhook?: ClickUpWebhook } | ClickUpWebhook>(
      auth,
      `/webhook/${encodeURIComponent(webhookId)}`,
    );
    if (data && typeof data === "object" && "webhook" in data && data.webhook) {
      return data.webhook;
    }
    return data as ClickUpWebhook;
  } catch (e) {
    if (e instanceof ClickUpApiError && e.status === 405) {
      throw new ClickUpApiError(
        405,
        "GET /webhook/{id} not allowed; pass teamId to use team list",
      );
    }
    throw e;
  }
}

export async function updateWebhook(
  auth: ClickUpAuth,
  webhookId: string,
  body: {
    endpoint?: string;
    events?: string[];
    status?: "active" | "paused";
    space_id?: string | number;
  },
): Promise<ClickUpWebhook> {
  const data = await cuFetch<{ webhook?: ClickUpWebhook } | ClickUpWebhook>(
    auth,
    `/webhook/${encodeURIComponent(webhookId)}`,
    {
      method: "PUT",
      body: JSON.stringify(body),
    },
  );
  if (data && typeof data === "object" && "webhook" in data && data.webhook) {
    return data.webhook;
  }
  return data as ClickUpWebhook;
}

export async function getTeamMembers(
  auth: ClickUpAuth,
  teamId: string,
): Promise<{ id: number; email?: string; username?: string }[]> {
  const data = await cuFetch<{
    team?: {
      members?: {
        user: { id: number; email?: string; username?: string };
      }[];
    };
  }>(auth, `/team/${teamId}`);
  return (data.team?.members ?? []).map((m) => m.user);
}

/** Date key YYYY-MM-DD → ClickUp ms epoch (UTC noon to reduce TZ shifts). */
export function dateKeyToClickUpMs(
  dateKey: string | null | undefined,
): number | undefined {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return undefined;
  return Date.parse(`${dateKey}T12:00:00.000Z`);
}

export function clickUpMsToDateKey(
  ms: string | number | null | undefined,
): string | null {
  if (ms == null || ms === "") return null;
  const n = typeof ms === "string" ? Number(ms) : ms;
  if (!Number.isFinite(n)) return null;
  return new Date(n).toISOString().slice(0, 10);
}
