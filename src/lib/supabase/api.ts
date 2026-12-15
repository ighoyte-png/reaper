import type { SupabaseClient } from "@supabase/supabase-js";
import { createDemoSeed } from "@/lib/demo/seed";
import { parseAssetKind } from "@/lib/domain/milestones";
import { orderTasksParentsFirst } from "@/lib/domain/tasks";
import { normalizeWorkWeekdays } from "@/lib/domain/work-weekdays";
import { resolveAvatarUrl } from "@/lib/supabase/avatar";
import { isR2Configured } from "@/lib/storage";
import { avatarContentPath } from "@/lib/storage/avatar-url";
import type {
  Assignment,
  AssignmentBoundTask,
  Bulletin,
  Client,
  DemoState,
  HolidayCalendar,
  HolidayCalendarDay,
  LeaveDay,
  MentionTarget,
  Milestone,
  Organization,
  OrganizationMembership,
  OrganizationSettings,
  Person,
  Profile,
  Project,
  ProjectAsset,
  ProjectFavorite,
  ProjectMember,
  ProjectContractorExpense,
  Pod,
  PodMember,
  OrganizationEmoji,
  ProjectTemplate,
  Task,
  TaskComment,
  TaskList,
  TaskStatus,
  TemplateMilestone,
  TemplateTask,
  TemplateTaskList,
} from "@/lib/types";
import { requestClickUpOutboxDrain } from "@/addons/clickup/request-drain";

/** After DB triggers may enqueue ClickUp outbox — best-effort client drain. */
function afterClickUpEnqueue() {
  requestClickUpOutboxDrain();
}
import type { SearchHit } from "@/lib/search";
import { mentionUnreadSyncPlan } from "@/lib/mentions";
import {
  DEFAULT_ORG_BUDGET_SETTINGS,
  normalizeOrgBudgetSettings,
} from "@/lib/domain/org-settings";

function num(value: unknown, fallback = 0): number {
  if (typeof value === "number") return value;
  if (value == null || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function mapProject(row: Record<string, unknown>): Project {
  const rawHours =
    row.budget_hours == null || row.budget_hours === ""
      ? null
      : num(row.budget_hours);
  const rawAmount =
    row.budget_amount == null || row.budget_amount === ""
      ? null
      : num(row.budget_amount);
  const rawMode = String(row.budget_mode ?? "");
  const budget_mode: Project["budget_mode"] =
    rawMode === "none" || rawMode === "hours" || rawMode === "amount"
      ? rawMode
      : rawMode === "both"
        ? (rawHours ?? 0) > 0
          ? "hours"
          : rawAmount != null && rawAmount > 0
            ? "amount"
            : "none"
        : (rawHours ?? 0) > 0
          ? "hours"
          : rawAmount != null
            ? "amount"
            : "hours";

  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    client_id: row.client_id ? String(row.client_id) : null,
    name: String(row.name ?? ""),
    slug:
      (row.slug ? String(row.slug) : "") ||
      String(row.name ?? "project")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") ||
      String(row.id).slice(0, 8),
    status: row.status as Project["status"],
    priority: num(row.priority, 3),
    color: String(row.color ?? "#3B82F6"),
    start_date: row.start_date ? String(row.start_date) : null,
    end_date: row.end_date ? String(row.end_date) : null,
    budget_hours: budget_mode === "hours" ? (rawHours ?? 0) : null,
    budget_amount: budget_mode === "amount" ? rawAmount : null,
    budget_mode,
    bill_rate:
      budget_mode === "hours"
        ? row.bill_rate == null || row.bill_rate === ""
          ? null
          : num(row.bill_rate)
        : null,
    budget_monthly_reset: Boolean(row.budget_monthly_reset),
    assignment_time_reporting: Boolean(row.assignment_time_reporting),
    notes: String(row.notes ?? ""),
    manager_person_id: row.manager_person_id
      ? String(row.manager_person_id)
      : null,
    share_enabled: Boolean(row.share_enabled),
    share_token: row.share_token ? String(row.share_token) : null,
    hide_from_public_share: Boolean(row.hide_from_public_share),
    sandbox_mode: Boolean(row.sandbox_mode),
    currency:
      row.currency === "usd" || row.currency === "cad" ? row.currency : null,
  };
}

function mapClient(row: Record<string, unknown>): Client {
  const status = row.status === "archived" ? "archived" : "active";
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    name: String(row.name ?? ""),
    slug:
      (row.slug ? String(row.slug) : "") ||
      String(row.name ?? "client")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") ||
      String(row.id).slice(0, 8),
    notes: String(row.notes ?? ""),
    color: String(row.color ?? "#64748B"),
    status,
    hide_from_public_share: Boolean(row.hide_from_public_share),
    contact_first_name: String(row.contact_first_name ?? ""),
    contact_last_name: String(row.contact_last_name ?? ""),
    contact_email: String(row.contact_email ?? ""),
    contact_phone: String(row.contact_phone ?? ""),
    company_website: String(row.company_website ?? ""),
  };
}

export function mapMilestone(row: Record<string, unknown>): Milestone {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    project_id: String(row.project_id),
    name: String(row.name ?? ""),
    start_date: row.start_date ? String(row.start_date) : null,
    due_date: row.due_date ? String(row.due_date) : null,
    status: row.status as Milestone["status"],
    client_approved: Boolean(row.client_approved),
    sort_order: num(row.sort_order),
    approval_enabled: Boolean(row.approval_enabled),
    approval_name: String(row.approval_name ?? ""),
    approval_email: String(row.approval_email ?? ""),
    essential_kind: parseAssetKind(row.essential_kind),
    essential_label: String(row.essential_label ?? ""),
    essential_url: String(row.essential_url ?? ""),
    approved_by_name: row.approved_by_name
      ? String(row.approved_by_name)
      : null,
    approved_at: row.approved_at ? String(row.approved_at) : null,
    approved_by_client: Boolean(row.approved_by_client),
  };
}

export function mapProjectAsset(row: Record<string, unknown>): ProjectAsset {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    project_id: String(row.project_id),
    kind: (row.kind as ProjectAsset["kind"]) ?? "custom",
    label: String(row.label ?? ""),
    url: String(row.url ?? ""),
    body: String(row.body ?? ""),
    sort_order: num(row.sort_order),
    hide_from_client: Boolean(row.hide_from_client),
  };
}

export function mapTaskList(row: Record<string, unknown>): TaskList {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    project_id: String(row.project_id),
    milestone_id: row.milestone_id ? String(row.milestone_id) : null,
    name: String(row.name ?? ""),
    color: row.color ? String(row.color) : null,
    sort_order: num(row.sort_order),
    archived: Boolean(row.archived),
    hide_from_client: Boolean(row.hide_from_client),
    gantt_enabled: Boolean(row.gantt_enabled),
    start_date: row.start_date ? String(row.start_date) : null,
    end_date: row.end_date ? String(row.end_date) : null,
  };
}

export function mapTask(row: Record<string, unknown>): Task {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    project_id: String(row.project_id),
    list_id: String(row.list_id),
    parent_id: row.parent_id ? String(row.parent_id) : null,
    assignee_person_id: row.assignee_person_id
      ? String(row.assignee_person_id)
      : null,
    title: String(row.title ?? ""),
    is_divider: Boolean(row.is_divider),
    is_client_review: Boolean(row.is_client_review),
    status: (row.status as Task["status"]) ?? "upcoming",
    start_date: row.start_date ? String(row.start_date) : null,
    due_date: row.due_date ? String(row.due_date) : null,
    notes: String(row.notes ?? ""),
    sort_order: num(row.sort_order),
    created_at: String(row.created_at ?? new Date().toISOString()),
    created_by_profile_id: row.created_by_profile_id
      ? String(row.created_by_profile_id)
      : null,
    edited_at: row.edited_at ? String(row.edited_at) : null,
    edited_by_profile_id: row.edited_by_profile_id
      ? String(row.edited_by_profile_id)
      : null,
    status_changed_at: row.status_changed_at
      ? String(row.status_changed_at)
      : null,
    status_changed_by_profile_id: row.status_changed_by_profile_id
      ? String(row.status_changed_by_profile_id)
      : null,
    assignee_notified_at: row.assignee_notified_at
      ? String(row.assignee_notified_at)
      : null,
  };
}

export function mapTaskComment(row: Record<string, unknown>): TaskComment {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    task_id: String(row.task_id),
    parent_comment_id: row.parent_comment_id
      ? String(row.parent_comment_id)
      : null,
    author_profile_id: row.author_profile_id
      ? String(row.author_profile_id)
      : null,
    body: String(row.body ?? ""),
    created_at: String(row.created_at ?? ""),
    updated_at: row.updated_at ? String(row.updated_at) : null,
    mentioned_person_ids: [],
    reactions: [],
  };
}

export function mapBulletin(row: Record<string, unknown>): Bulletin {
  const audienceRaw = String(row.audience ?? "all");
  const audience = audienceRaw === "people" ? "people" : "all";
  const ids = Array.isArray(row.audience_person_ids)
    ? (row.audience_person_ids as unknown[]).map(String)
    : [];
  const podIds = Array.isArray(row.audience_pod_ids)
    ? (row.audience_pod_ids as unknown[]).map(String)
    : [];
  const toneRaw = String(row.tone ?? "default");
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    project_id: row.project_id ? String(row.project_id) : null,
    task_id: row.task_id ? String(row.task_id) : null,
    milestone_id: row.milestone_id ? String(row.milestone_id) : null,
    title: String(row.title ?? ""),
    body: String(row.body ?? ""),
    pinned: Boolean(row.pinned),
    audience,
    audience_person_ids: ids,
    audience_pod_ids: podIds,
    tone: toneRaw === "success" ? "success" : "default",
    created_by_profile_id: row.created_by_profile_id
      ? String(row.created_by_profile_id)
      : null,
    created_at: String(row.created_at ?? ""),
  };
}

export function mapProjectFavorite(row: Record<string, unknown>): ProjectFavorite {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    profile_id: String(row.profile_id),
    project_id: String(row.project_id),
    sort_order: num(row.sort_order),
    created_at: String(row.created_at ?? ""),
  };
}

export function mapPod(row: Record<string, unknown>): Pod {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    name: String(row.name ?? ""),
    manager_person_id: row.manager_person_id
      ? String(row.manager_person_id)
      : null,
    sort_order: num(row.sort_order),
  };
}

export function mapOrganizationEmoji(
  row: Record<string, unknown>,
): OrganizationEmoji {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    name: String(row.name ?? ""),
    attachment_id: String(row.attachment_id ?? ""),
    created_by_profile_id: row.created_by_profile_id
      ? String(row.created_by_profile_id)
      : null,
    created_at: String(row.created_at ?? ""),
  };
}

export function mapPodMember(row: Record<string, unknown>): PodMember {
  return {
    pod_id: String(row.pod_id),
    person_id: String(row.person_id),
    organization_id: String(row.organization_id),
  };
}

function mapProjectTemplate(row: Record<string, unknown>): ProjectTemplate {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    name: String(row.name ?? ""),
    description: String(row.description ?? ""),
    anchor_start_date: row.anchor_start_date
      ? String(row.anchor_start_date)
      : null,
  };
}

function mapTemplateMilestone(row: Record<string, unknown>): TemplateMilestone {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    template_id: String(row.template_id),
    name: String(row.name ?? ""),
    offset_days: num(row.offset_days),
    sort_order: num(row.sort_order),
    start_date: row.start_date ? String(row.start_date) : null,
    due_date: row.due_date ? String(row.due_date) : null,
  };
}

function mapTemplateTaskList(row: Record<string, unknown>): TemplateTaskList {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    template_id: String(row.template_id),
    template_milestone_id: row.template_milestone_id
      ? String(row.template_milestone_id)
      : null,
    name: String(row.name ?? ""),
    sort_order: num(row.sort_order),
    gantt_enabled: Boolean(row.gantt_enabled),
    start_date: row.start_date ? String(row.start_date) : null,
    end_date: row.end_date ? String(row.end_date) : null,
  };
}

function mapTemplateTask(row: Record<string, unknown>): TemplateTask {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    template_id: String(row.template_id),
    list_id: String(row.list_id),
    parent_id: row.parent_id ? String(row.parent_id) : null,
    title: String(row.title ?? ""),
    notes: String(row.notes ?? ""),
    offset_days: row.offset_days == null ? null : num(row.offset_days),
    sort_order: num(row.sort_order),
    start_date: row.start_date ? String(row.start_date) : null,
    due_date: row.due_date ? String(row.due_date) : null,
    assignee_person_id: row.assignee_person_id
      ? String(row.assignee_person_id)
      : null,
    is_client_review: Boolean(row.is_client_review),
    is_divider: Boolean(row.is_divider),
  };
}

function mapPerson(row: Record<string, unknown>): Person {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    profile_id: row.profile_id ? String(row.profile_id) : null,
    name: String(row.name ?? ""),
    email: String(row.email ?? ""),
    role_title: String(row.role_title ?? ""),
    department: String(row.department ?? ""),
    office: String(row.office ?? ""),
    capacity_hours_week: num(row.capacity_hours_week, 40),
    work_weekdays: normalizeWorkWeekdays(row.work_weekdays),
    cost_rate: num(row.cost_rate),
    timezone: String(row.timezone ?? "UTC"),
    holiday_calendar_id: row.holiday_calendar_id
      ? String(row.holiday_calendar_id)
      : null,
    avatar_url: row.avatar_url ? String(row.avatar_url) : null,
    avatar_attachment_id: row.avatar_attachment_id
      ? String(row.avatar_attachment_id)
      : null,
    hide_from_schedule: Boolean(row.hide_from_schedule),
    hide_from_utilization: Boolean(
      row.hide_from_utilization ?? row.hide_from_schedule,
    ),
    is_contractor: Boolean(row.is_contractor),
    avatar_color: row.avatar_color ? String(row.avatar_color) : null,
    deleted_at: row.deleted_at ? String(row.deleted_at) : null,
    currency:
      row.currency === "usd" || row.currency === "cad" ? row.currency : null,
  };
}

function mapProjectMember(row: Record<string, unknown>): ProjectMember {
  const mode = row.contractor_mode;
  const contractor_mode =
    mode === "fixed_fee" || mode === "hours" || mode === "scheduled"
      ? mode
      : null;
  return {
    project_id: String(row.project_id),
    person_id: String(row.person_id),
    organization_id: String(row.organization_id),
    contractor_mode,
    contractor_fixed_fee:
      row.contractor_fixed_fee == null ? null : num(row.contractor_fixed_fee),
    contractor_hours:
      row.contractor_hours == null ? null : num(row.contractor_hours),
  };
}

export function mapProjectContractorExpense(
  row: Record<string, unknown>,
): ProjectContractorExpense {
  const rawMonth = String(row.month_key ?? "").slice(0, 10);
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    project_id: String(row.project_id),
    person_id: String(row.person_id),
    month_key: rawMonth.length >= 7 ? `${rawMonth.slice(0, 7)}-01` : rawMonth,
    amount: num(row.amount),
    hours: num(row.hours),
    notes: String(row.notes ?? ""),
    repeat_monthly: Boolean(row.repeat_monthly),
    repeat_end_month: row.repeat_end_month
      ? String(row.repeat_end_month).slice(0, 10)
      : null,
    created_at: String(row.created_at ?? ""),
    updated_at: String(row.updated_at ?? ""),
    created_by_profile_id: row.created_by_profile_id
      ? String(row.created_by_profile_id)
      : null,
  };
}

export function mapAssignment(row: Record<string, unknown>): Assignment {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    person_id: String(row.person_id),
    project_id: String(row.project_id),
    start_date: String(row.start_date),
    end_date: String(row.end_date),
    hours_per_day: num(row.hours_per_day),
    allocation_pct:
      row.allocation_pct == null ? null : num(row.allocation_pct),
    status: (row.status as Assignment["status"]) ?? "confirmed",
    notes: String(row.notes ?? ""),
    recurrence:
      row.recurrence === "weekly" ? "weekly" : "none",
    recurrence_end_date: row.recurrence_end_date
      ? String(row.recurrence_end_date)
      : null,
    recurrence_exceptions: Array.isArray(row.recurrence_exceptions)
      ? (row.recurrence_exceptions as unknown[]).map(String)
      : [],
    created_at: String(row.created_at ?? ""),
    edited_at: row.edited_at ? String(row.edited_at) : null,
    edited_by_profile_id: row.edited_by_profile_id
      ? String(row.edited_by_profile_id)
      : null,
  };
}

export function mapAssignmentBoundTask(
  row: Record<string, unknown>,
): AssignmentBoundTask {
  return {
    assignment_id: String(row.assignment_id),
    task_id: String(row.task_id),
    organization_id: String(row.organization_id),
    sort_order: num(row.sort_order),
    bound_source: row.bound_source === "project" ? "project" : "schedule",
    out_of_sync: Boolean(row.out_of_sync),
  };
}

function missingAssignmentBoundTasksTable(message: string, code?: string) {
  return (
    /relation .*assignment_bound_tasks.* does not exist/i.test(message) ||
    code === "42P01"
  );
}

export type SetAssignmentBoundTaskRowInput = {
  task_id: string;
  bound_source?: "project" | "schedule";
  out_of_sync?: boolean;
};

/** Replace bound tasks for an assignment (manager write). */
export async function setAssignmentBoundTaskRows(
  supabase: SupabaseClient,
  assignmentId: string,
  organizationId: string,
  taskIds: string[] | SetAssignmentBoundTaskRowInput[],
) {
  const { data: existingRows, error: existingErr } = await supabase
    .from("assignment_bound_tasks")
    .select("task_id, bound_source, out_of_sync")
    .eq("assignment_id", assignmentId);
  if (existingErr) {
    if (missingAssignmentBoundTasksTable(existingErr.message, existingErr.code)) {
      console.warn(
        "assignment_bound_tasks missing — apply supabase/migrations/104_assignment_bound_tasks.sql",
      );
      return;
    }
    throw existingErr;
  }
  const existingByTask = new Map(
    (existingRows ?? []).map((r) => [
      String((r as { task_id: string }).task_id),
      {
        bound_source:
          (r as { bound_source?: string }).bound_source === "project"
            ? ("project" as const)
            : ("schedule" as const),
        out_of_sync: Boolean((r as { out_of_sync?: boolean }).out_of_sync),
      },
    ]),
  );

  const { error: delErr } = await supabase
    .from("assignment_bound_tasks")
    .delete()
    .eq("assignment_id", assignmentId);
  if (delErr) {
    if (missingAssignmentBoundTasksTable(delErr.message, delErr.code)) {
      console.warn(
        "assignment_bound_tasks missing — apply supabase/migrations/104_assignment_bound_tasks.sql",
      );
      return;
    }
    throw delErr;
  }

  const inputs: SetAssignmentBoundTaskRowInput[] = taskIds.map((entry) =>
    typeof entry === "string" ? { task_id: entry } : entry,
  );
  const seen = new Set<string>();
  const unique = inputs.filter((row) => {
    if (!row.task_id || seen.has(row.task_id)) return false;
    seen.add(row.task_id);
    return true;
  });
  if (unique.length === 0) return;
  const { error } = await supabase.from("assignment_bound_tasks").insert(
    unique.map((row, sort_order) => {
      const prev = existingByTask.get(row.task_id);
      return {
        assignment_id: assignmentId,
        task_id: row.task_id,
        organization_id: organizationId,
        sort_order,
        bound_source: row.bound_source ?? prev?.bound_source ?? "schedule",
        out_of_sync: row.out_of_sync ?? prev?.out_of_sync ?? false,
      };
    }),
  );
  if (error) {
    if (missingAssignmentBoundTasksTable(error.message, error.code)) {
      console.warn(
        "assignment_bound_tasks missing — apply supabase/migrations/104_assignment_bound_tasks.sql",
      );
      return;
    }
    throw error;
  }
}

export async function clearAssignmentBoundTaskRows(
  supabase: SupabaseClient,
  assignmentId: string,
) {
  const { error } = await supabase
    .from("assignment_bound_tasks")
    .delete()
    .eq("assignment_id", assignmentId);
  if (error) {
    if (missingAssignmentBoundTasksTable(error.message, error.code)) {
      console.warn(
        "assignment_bound_tasks missing — apply supabase/migrations/104_assignment_bound_tasks.sql",
      );
      return;
    }
    throw error;
  }
}

export function mapLeaveDay(row: Record<string, unknown>): LeaveDay {
  return {
    id: String(row.id),
    organization_id: String(row.organization_id),
    person_id: String(row.person_id),
    date: String(row.date),
    kind: row.kind as LeaveDay["kind"],
    status: row.status as LeaveDay["status"],
    hours_per_day:
      row.hours_per_day == null || row.hours_per_day === ""
        ? null
        : Number(row.hours_per_day),
    notes: String(row.notes ?? ""),
  };
}

function emptyWorkspace(): DemoState {
  return {
    organization: { id: "", name: "", slug: "" },
    organization_settings: {
      ...DEFAULT_ORG_BUDGET_SETTINGS,
      organization_id: "",
    },
    memberships: [],
    profiles: [],
    clients: [],
    projects: [],
    milestones: [],
    people: [],
    assignments: [],
    assignment_bound_tasks: [],
    project_members: [],
    project_contractor_expenses: [],
    leave_days: [],
    holiday_calendars: [],
    holiday_calendar_days: [],
    project_assets: [],
    task_lists: [],
    tasks: [],
    task_comments: [],
    bulletins: [],
    unread_bulletin_ids: [],
    dismissed_bulletin_ids: [],
    unread_mentions: [],
    unread_task_threads: [],
    unread_assigned_tasks: [],
    notifications: [],
    project_favorites: [],
    pods: [],
    pod_members: [],
    organization_emojis: [],
    project_templates: [],
    template_milestones: [],
    template_task_lists: [],
    template_tasks: [],
    sessionProfileId: null,
  };
}

function mapMembershipRow(
  row: Record<string, unknown>,
): OrganizationMembership | null {
  const organizationId = String(row.organization_id ?? "");
  if (!organizationId) return null;
  const orgRaw = row.organizations ?? row.org;
  const org =
    orgRaw && typeof orgRaw === "object"
      ? (orgRaw as Record<string, unknown>)
      : null;
  const id = String(org?.id ?? organizationId);
  const name = String(org?.name ?? "");
  const slug = String(org?.slug ?? "");
  if (!slug) return null;
  return {
    organization_id: organizationId,
    role: row.role as Profile["role"],
    org: { id, name, slug },
  };
}

export async function fetchMemberships(
  supabase: SupabaseClient,
  userId: string,
): Promise<OrganizationMembership[]> {
  const { data, error } = await supabase
    .from("organization_memberships")
    .select("organization_id, role, organizations(id, name, slug)")
    .eq("user_id", userId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? [])
    .map((row) => mapMembershipRow(row as Record<string, unknown>))
    .filter((m): m is OrganizationMembership => Boolean(m));
}

export async function switchOrganizationRpc(
  supabase: SupabaseClient,
  organizationId: string,
): Promise<Organization> {
  const { data, error } = await supabase.rpc("switch_organization", {
    p_organization_id: organizationId,
  });
  if (error) throw error;
  const org = data as Organization;
  return {
    id: String(org.id),
    name: String(org.name ?? ""),
    slug: String(org.slug ?? ""),
    disabled_at: (org as { disabled_at?: string | null }).disabled_at ?? null,
    approval_status:
      ((org as { approval_status?: string | null }).approval_status as
        | "pending"
        | "approved"
        | "rejected"
        | null
        | undefined) ?? "approved",
    approved_at:
      (org as { approved_at?: string | null }).approved_at ?? null,
    rejection_reason:
      (org as { rejection_reason?: string | null }).rejection_reason ?? null,
    share_enabled: Boolean(
      (org as { share_enabled?: boolean }).share_enabled,
    ),
  };
}

/**
 * Create org/profile only for public registration (user_metadata.org_name).
 * Invited members must not land here — claim pending invites instead.
 */
export async function ensureProfileForUser(
  supabase: SupabaseClient,
  user: { id: string; email?: string | null; user_metadata?: Record<string, unknown> },
): Promise<boolean> {
  const { data: membership, error: memError } = await supabase
    .from("organization_memberships")
    .select("organization_id")
    .eq("user_id", user.id)
    .limit(1)
    .maybeSingle();
  if (memError) throw memError;
  if (membership) return false;

  const meta = user.user_metadata ?? {};
  const orgName =
    typeof meta.org_name === "string" ? meta.org_name.trim() : "";
  // No org_name ⇒ invited / recovery user — do not invent a pending workspace.
  if (!orgName) return false;

  const fullName =
    (typeof meta.full_name === "string" && meta.full_name.trim()) ||
    user.email?.split("@")[0] ||
    "Owner";

  await bootstrapOrganization(supabase, orgName, fullName);
  return true;
}

export type ProjectDataBundle = {
  milestones: Milestone[];
  task_lists: TaskList[];
  tasks: Task[];
  task_comments: TaskComment[];
  project_assets: ProjectAsset[];
  assignments: Assignment[];
  assignment_bound_tasks: AssignmentBoundTask[];
};

export type LoadOrgTasksOptions = {
  /** When set, only tasks assigned to this person. */
  assigneePersonId?: string | null;
  /**
   * When set with assigneePersonId, also include In Review tasks created by
   * this profile (assigner overdue / review plate).
   */
  assignerProfileId?: string | null;
  /** When true, exclude completed tasks. */
  openOnly?: boolean;
};

export type MentionCommentsBundle = {
  tasks: Task[];
  task_comments: TaskComment[];
};

export type OrgTaskStats = {
  open_count: number;
  complete_count: number;
  overdue_count: number;
  no_due_count: number;
  upcoming_count: number;
  in_progress_count: number;
};

export type OrgForecastRow = {
  project_id: string;
  planned_hours: number;
  revenue: number;
  cost: number;
  margin: number;
  margin_pct: number;
  hours_used_to_date: number;
  hours_future_planned: number;
  hours_remaining: number;
  budget_margin: number;
  budget_margin_pct: number;
  over_budget: boolean;
};

type CommentExtrasQueryResult = {
  data: unknown[] | null;
  error: { message: string; code?: string } | null;
};

function attachCommentExtras(
  commentsRaw: TaskComment[],
  mentionsRes: CommentExtrasQueryResult,
  reactionsRes: CommentExtrasQueryResult,
): TaskComment[] {
  const mentionByComment = new Map<string, string[]>();
  if (!mentionsRes.error) {
    for (const row of mentionsRes.data ?? []) {
      const cid = String((row as { comment_id: unknown }).comment_id);
      const pid = String((row as { person_id: unknown }).person_id);
      const list = mentionByComment.get(cid) ?? [];
      list.push(pid);
      mentionByComment.set(cid, list);
    }
  }
  const reactionsByComment = new Map<
    string,
    { emoji: string; profile_id: string }[]
  >();
  if (!reactionsRes.error) {
    for (const row of reactionsRes.data ?? []) {
      const cid = String((row as { comment_id: unknown }).comment_id);
      const emoji = String((row as { emoji: unknown }).emoji ?? "");
      const profile_id = String((row as { profile_id: unknown }).profile_id);
      if (!emoji || !profile_id) continue;
      const list = reactionsByComment.get(cid) ?? [];
      list.push({ emoji, profile_id });
      reactionsByComment.set(cid, list);
    }
  } else if (
    /relation .*task_comment_reactions.* does not exist/i.test(
      reactionsRes.error.message,
    ) ||
    reactionsRes.error.code === "42P01"
  ) {
    console.warn(
      "task_comment_reactions missing — apply supabase/migrations/036_task_comment_reactions.sql",
    );
  }
  return commentsRaw.map((c) => ({
    ...c,
    mentioned_person_ids: mentionByComment.get(c.id) ?? [],
    reactions: reactionsByComment.get(c.id) ?? [],
  }));
}

/** Mentions/reactions for a known comment id set (never org-wide). */
async function fetchCommentExtrasForIds(
  supabase: SupabaseClient,
  orgId: string,
  commentIds: string[],
): Promise<{
  mentionsRes: CommentExtrasQueryResult;
  reactionsRes: CommentExtrasQueryResult;
}> {
  const ids = [...new Set(commentIds.filter(Boolean))];
  if (ids.length === 0) {
    return {
      mentionsRes: { data: [], error: null },
      reactionsRes: { data: [], error: null },
    };
  }
  const [mentionsRes, reactionsRes] = await Promise.all([
    supabase
      .from("task_comment_mentions")
      .select("comment_id, person_id")
      .eq("organization_id", orgId)
      .in("comment_id", ids),
    supabase
      .from("task_comment_reactions")
      .select("comment_id, emoji, profile_id")
      .eq("organization_id", orgId)
      .in("comment_id", ids),
  ]);
  return { mentionsRes, reactionsRes };
}

/** Field lists for public share / portal (omit notes & unused inbox tables). */
const SHARE_ORG_COLS: string = "id, name, slug, disabled_at, share_enabled";
const SHARE_ORG_SETTINGS_COLS: string =
  "organization_id, default_cost_rate, default_bill_rate, hours_warning_pct, hours_over_pct, target_profit_margin_pct, amount_warning_pct, amount_over_pct, capacity_low_max_pct, capacity_near_pct, capacity_over_pct, currency_enabled, usd_to_cad_rate, client_portal_enabled, client_portal_company_name, client_portal_logo_light_attachment_id, client_portal_logo_dark_attachment_id";
const SHARE_CLIENT_COLS: string =
  "id, organization_id, name, slug, color, status, hide_from_public_share";
const SHARE_PROJECT_COLS: string =
  "id, organization_id, client_id, name, slug, status, priority, color, start_date, end_date, budget_hours, budget_amount, budget_mode, bill_rate, budget_monthly_reset, assignment_time_reporting, manager_person_id, share_enabled, share_token, hide_from_public_share, sandbox_mode, currency";
const SHARE_PERSON_COLS: string =
  "id, organization_id, profile_id, name, email, role_title, department, office, capacity_hours_week, work_weekdays, cost_rate, timezone, holiday_calendar_id, avatar_url, avatar_attachment_id, hide_from_schedule, hide_from_utilization, is_contractor, avatar_color, deleted_at, currency";
const SHARE_MEMBER_COLS: string =
  "project_id, person_id, organization_id, contractor_mode, contractor_fixed_fee, contractor_hours";
const SHARE_EXPENSE_COLS: string =
  "id, organization_id, project_id, person_id, month_key, amount, hours, notes, repeat_monthly, repeat_end_month, created_at, updated_at, created_by_profile_id";
const SHARE_MILESTONE_COLS: string =
  "id, organization_id, project_id, name, start_date, due_date, status, client_approved, sort_order, approval_enabled, approval_name, approval_email, essential_kind, essential_label, essential_url, approved_by_name, approved_at, approved_by_client";
const SHARE_ASSET_COLS: string =
  "id, organization_id, project_id, kind, label, url, body, sort_order, hide_from_client";
const SHARE_TASK_LIST_COLS: string =
  "id, organization_id, project_id, milestone_id, name, color, sort_order, archived, hide_from_client, gantt_enabled, start_date, end_date";
const SHARE_TASK_COLS: string =
  "id, organization_id, project_id, list_id, parent_id, assignee_person_id, title, is_divider, is_client_review, status, start_date, due_date, sort_order, created_at, created_by_profile_id, edited_at, edited_by_profile_id, status_changed_at, status_changed_by_profile_id, assignee_notified_at";
const SHARE_ASSIGNMENT_COLS: string =
  "id, organization_id, person_id, project_id, start_date, end_date, hours_per_day, allocation_pct, status, recurrence, recurrence_end_date, recurrence_exceptions, created_at, edited_at, edited_by_profile_id";
const SHARE_BOUND_TASK_COLS: string =
  "assignment_id, task_id, organization_id, sort_order, bound_source, out_of_sync";
const SHARE_BULLETIN_COLS: string =
  "id, organization_id, project_id, task_id, milestone_id, title, body, pinned, audience, audience_person_ids, audience_pod_ids, tone, created_by_profile_id, created_at";
const SHARE_HOLIDAY_CAL_COLS: string = "id, organization_id, name, region";
const SHARE_HOLIDAY_DAY_COLS: string =
  "id, organization_id, calendar_id, date, name";
const SHARE_LEAVE_COLS: string =
  "id, organization_id, person_id, date, kind, status, hours_per_day, notes";

/** Runtime field list; typed as "*" to bypass supabase-js select-string parser. */
function cols(list: string): "*" {
  return list as "*";
}

export async function fetchWorkspace(
  supabase: SupabaseClient,
  userId: string,
  options?: { organizationId?: string; slug?: string },
): Promise<DemoState> {
  let { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();

  if (profileError) throw profileError;

  const memberships = await fetchMemberships(supabase, userId);

  // Rebuild wiped profiles and relink people.profile_id (member schedule uses myPerson).
  if (memberships.length > 0) {
    const { data: restored, error: restoreError } = await supabase.rpc(
      "ensure_profile_from_memberships",
    );
    if (restoreError) {
      console.warn(
        "[fetchWorkspace] ensure_profile_from_memberships failed",
        restoreError.message,
      );
    } else if (restored && !profile) {
      profile = restored as typeof profile;
    }
    if (!profile) {
      const reloaded = await supabase
        .from("profiles")
        .select("*")
        .eq("id", userId)
        .maybeSingle();
      if (reloaded.error) throw reloaded.error;
      profile = reloaded.data;
    }
  }

  if (!profile) {
    return { ...emptyWorkspace(), sessionProfileId: null };
  }

  if (memberships.length === 0) {
    return {
      ...emptyWorkspace(),
      sessionProfileId: userId,
      profiles: [
        {
          id: String(profile.id),
          organization_id: String(profile.organization_id ?? ""),
          email: String(profile.email ?? ""),
          full_name: String(profile.full_name ?? ""),
          role: profile.role as Profile["role"],
        },
      ],
      memberships: [],
    };
  }

  let targetOrgId = options?.organizationId ?? null;
  if (!targetOrgId && options?.slug) {
    const bySlug = memberships.find((m) => m.org.slug === options.slug);
    targetOrgId = bySlug?.organization_id ?? null;
  }
  if (!targetOrgId) {
    const { data: activeOrgId } = await supabase.rpc("current_org_id");
    if (activeOrgId && memberships.some((m) => m.organization_id === activeOrgId)) {
      targetOrgId = String(activeOrgId);
    }
  }
  if (!targetOrgId) {
    targetOrgId = memberships[0]!.organization_id;
  }

  const membership = memberships.find((m) => m.organization_id === targetOrgId);
  if (!membership) {
    targetOrgId = memberships[0]!.organization_id;
  }

  // Activate URL/home org so RLS current_org_id() matches bootstrap scope.
  const { data: activeBefore } = await supabase.rpc("current_org_id");
  if (String(activeBefore ?? "") !== targetOrgId) {
    await switchOrganizationRpc(supabase, targetOrgId!);
  }

  const workspace = await loadOrgBootstrap(supabase, targetOrgId!, userId);
  return { ...workspace, memberships };
}

/** Thin shell: org, people, clients, projects — no tasks/assignments/templates. */
export async function loadOrgBootstrap(
  supabase: SupabaseClient,
  orgId: string,
  sessionProfileId: string | null,
): Promise<DemoState> {
  const [
    orgRes,
    orgSettingsRes,
    membershipsRes,
    clientsRes,
    projectsRes,
    peopleRes,
    projectMembersRes,
    contractorExpensesRes,
    calendarsRes,
    calendarDaysRes,
    bulletinsRes,
    bulletinUnreadsRes,
    bulletinDismissalsRes,
    mentionUnreadsRes,
    projectFavoritesRes,
    podsRes,
    podMembersRes,
    organizationEmojisRes,
  ] = await Promise.all([
    supabase.from("organizations").select("*").eq("id", orgId).single(),
    supabase
      .from("organization_settings")
      .select("*")
      .eq("organization_id", orgId)
      .maybeSingle(),
    supabase
      .from("organization_memberships")
      .select("user_id, role, organization_id")
      .eq("organization_id", orgId),
    supabase.from("clients").select("*").eq("organization_id", orgId),
    supabase.from("projects").select("*").eq("organization_id", orgId),
    supabase
      .from("people")
      .select("*")
      .eq("organization_id", orgId)
      .is("deleted_at", null),
    supabase.from("project_members").select("*").eq("organization_id", orgId),
    supabase
      .from("project_contractor_expenses")
      .select("*")
      .eq("organization_id", orgId),
    supabase.from("holiday_calendars").select("*").eq("organization_id", orgId),
    supabase
      .from("holiday_calendar_days")
      .select("*")
      .eq("organization_id", orgId),
    supabase.from("bulletins").select("*").eq("organization_id", orgId),
    sessionProfileId
      ? supabase
          .from("bulletin_unreads")
          .select("bulletin_id")
          .eq("organization_id", orgId)
          .eq("profile_id", sessionProfileId)
      : Promise.resolve({ data: [] as { bulletin_id: unknown }[], error: null }),
    sessionProfileId
      ? supabase
          .from("bulletin_dismissals")
          .select("bulletin_id")
          .eq("organization_id", orgId)
          .eq("profile_id", sessionProfileId)
      : Promise.resolve({ data: [] as { bulletin_id: unknown }[], error: null }),
    supabase
      .from("mention_unreads")
      .select("comment_id, task_id, assignment_id, person_id, read_at, created_at")
      .eq("organization_id", orgId),
    sessionProfileId
      ? supabase
          .from("project_favorites")
          .select("*")
          .eq("organization_id", orgId)
          .eq("profile_id", sessionProfileId)
          .order("sort_order", { ascending: true })
      : Promise.resolve({
          data: [] as Record<string, unknown>[],
          error: null,
        }),
    supabase.from("pods").select("*").eq("organization_id", orgId),
    supabase.from("pod_members").select("*").eq("organization_id", orgId),
    supabase
      .from("organization_emojis")
      .select("*")
      .eq("organization_id", orgId)
      .order("name", { ascending: true }),
  ]);

  for (const res of [orgRes, membershipsRes, clientsRes, projectsRes, peopleRes]) {
    if (res.error) throw res.error;
  }

  const memberRows = (membershipsRes.data ?? []) as {
    user_id: string;
    role: Profile["role"];
    organization_id: string;
  }[];
  const memberIds = memberRows.map((m) => String(m.user_id));
  const roleByUser = new Map(
    memberRows.map((m) => [String(m.user_id), m.role] as const),
  );
  const profilesRes =
    memberIds.length > 0
      ? await supabase.from("profiles").select("*").in("id", memberIds)
      : { data: [] as Record<string, unknown>[], error: null };
  if (profilesRes.error) throw profilesRes.error;

  const holiday_calendars: HolidayCalendar[] = calendarsRes.error
    ? []
    : (calendarsRes.data ?? []).map((row) => ({
        id: String(row.id),
        organization_id: String(row.organization_id),
        name: String(row.name ?? ""),
        region: String(row.region ?? ""),
      }));
  const holiday_calendar_days: HolidayCalendarDay[] = calendarDaysRes.error
    ? []
    : (calendarDaysRes.data ?? []).map((row) => ({
        id: String(row.id),
        organization_id: String(row.organization_id),
        calendar_id: String(row.calendar_id),
        date: String(row.date),
        name: String(row.name ?? ""),
      }));

  const project_members: ProjectMember[] = projectMembersRes.error
    ? []
    : (projectMembersRes.data ?? []).map((row) =>
        mapProjectMember(row as Record<string, unknown>),
      );

  // Templates + assignment_bound_tasks load on demand (see loadOrgTemplatesBundle /
  // loadOrgAssignmentBoundTasks) — not on every session boot.
  const assignment_bound_tasks: AssignmentBoundTask[] = [];
  const project_templates: ProjectTemplate[] = [];
  const template_milestones: TemplateMilestone[] = [];
  const template_task_lists: TemplateTaskList[] = [];
  const template_tasks: TemplateTask[] = [];

  let project_contractor_expenses: ProjectContractorExpense[] = [];
  if (contractorExpensesRes.error) {
    if (
      /relation .*project_contractor_expenses.* does not exist/i.test(
        contractorExpensesRes.error.message,
      ) ||
      contractorExpensesRes.error.code === "42P01"
    ) {
      console.warn(
        "project_contractor_expenses missing — apply supabase/migrations/093_monthly_amount_reset_contractor_expenses.sql",
      );
    } else {
      throw contractorExpensesRes.error;
    }
  } else {
    project_contractor_expenses = (contractorExpensesRes.data ?? []).map((row) =>
      mapProjectContractorExpense(row as Record<string, unknown>),
    );
  }

  const bulletins: Bulletin[] = bulletinsRes.error
    ? []
    : (bulletinsRes.data ?? []).map((row) =>
        mapBulletin(row as Record<string, unknown>),
      );
  let unread_bulletin_ids: string[] = [];
  if (bulletinUnreadsRes.error) {
    if (
      /relation .*bulletin_unreads.* does not exist/i.test(
        bulletinUnreadsRes.error.message,
      ) ||
      bulletinUnreadsRes.error.code === "42P01"
    ) {
      console.warn(
        "bulletin_unreads missing — apply supabase/migrations/044_notification_unreads.sql",
      );
    }
  } else {
    unread_bulletin_ids = (bulletinUnreadsRes.data ?? [])
      .map((row) => String((row as { bulletin_id: unknown }).bulletin_id))
      .filter(Boolean);
  }
  let dismissed_bulletin_ids: string[] = [];
  if (bulletinDismissalsRes.error) {
    if (
      /relation .*bulletin_dismissals.* does not exist/i.test(
        bulletinDismissalsRes.error.message,
      ) ||
      bulletinDismissalsRes.error.code === "42P01"
    ) {
      console.warn(
        "bulletin_dismissals missing — apply supabase/migrations/067_bulletin_dismissals.sql",
      );
    }
  } else {
    dismissed_bulletin_ids = (bulletinDismissalsRes.data ?? [])
      .map((row) => String((row as { bulletin_id: unknown }).bulletin_id))
      .filter(Boolean);
  }
  let unread_mentions: {
    comment_id: string | null;
    task_id: string | null;
    assignment_id: string | null;
    person_id: string;
    read_at: string | null;
    created_at?: string;
  }[] = [];
  if (mentionUnreadsRes.error) {
    if (
      /relation .*mention_unreads.* does not exist/i.test(
        mentionUnreadsRes.error.message,
      ) ||
      mentionUnreadsRes.error.code === "42P01"
    ) {
      console.warn(
        "mention_unreads missing — apply supabase/migrations/044_notification_unreads.sql",
      );
    } else if (
      /Could not find the '(task_id|assignment_id|created_at)' column/i.test(
        mentionUnreadsRes.error.message,
      ) ||
      (mentionUnreadsRes.error.code === "PGRST204" &&
        /(task_id|assignment_id|created_at)/i.test(
          mentionUnreadsRes.error.message,
        ))
    ) {
      console.warn(
        "mention_unreads task/assignment sources missing — apply supabase/migrations/095_mention_unreads_note_sources.sql",
      );
      const legacy = await supabase
        .from("mention_unreads")
        .select("comment_id, person_id, read_at")
        .eq("organization_id", orgId);
      if (!legacy.error) {
        unread_mentions = (legacy.data ?? [])
          .map((row) => {
            const r = row as {
              comment_id: unknown;
              person_id: unknown;
              read_at?: unknown;
            };
            return {
              comment_id: r.comment_id != null ? String(r.comment_id) : null,
              task_id: null,
              assignment_id: null,
              person_id: String(r.person_id),
              read_at: r.read_at != null ? String(r.read_at) : null,
            };
          })
          .filter((r) => r.comment_id && r.person_id && !r.read_at);
      }
    }
  } else {
    unread_mentions = (mentionUnreadsRes.data ?? [])
      .map((row) => {
        const r = row as {
          comment_id: unknown;
          task_id?: unknown;
          assignment_id?: unknown;
          person_id: unknown;
          read_at?: unknown;
          created_at?: unknown;
        };
        return {
          comment_id: r.comment_id != null ? String(r.comment_id) : null,
          task_id: r.task_id != null ? String(r.task_id) : null,
          assignment_id:
            r.assignment_id != null ? String(r.assignment_id) : null,
          person_id: String(r.person_id),
          read_at: r.read_at != null ? String(r.read_at) : null,
          created_at: r.created_at != null ? String(r.created_at) : undefined,
        };
      })
      .filter(
        (r) =>
          r.person_id &&
          !r.read_at &&
          ((r.comment_id ? 1 : 0) +
            (r.task_id ? 1 : 0) +
            (r.assignment_id ? 1 : 0) ===
            1),
      );
  }
  const people = await resolvePeopleAvatars(
    supabase,
    (peopleRes.data ?? []).map((row) =>
      mapPerson(row as Record<string, unknown>),
    ),
  );
  let unread_task_threads: { task_id: string; person_id: string }[] = [];
  const sessionPersonId = sessionProfileId
    ? (people.find((p) => p.profile_id === sessionProfileId)?.id ?? null)
    : null;
  if (sessionPersonId) {
    const threadUnreadsRes = await supabase
      .from("task_thread_unreads")
      .select("task_id, person_id")
      .eq("organization_id", orgId)
      .eq("person_id", sessionPersonId);
    if (threadUnreadsRes.error) {
      if (
        !/relation .*task_thread_unreads.* does not exist/i.test(
          threadUnreadsRes.error.message,
        ) &&
        threadUnreadsRes.error.code !== "42P01"
      ) {
        throw threadUnreadsRes.error;
      }
      console.warn(
        "task_thread_unreads missing — apply supabase/migrations/064_task_thread_unreads.sql",
      );
    } else {
      unread_task_threads = (threadUnreadsRes.data ?? [])
        .map((row) => ({
          task_id: String((row as { task_id: unknown }).task_id),
          person_id: String((row as { person_id: unknown }).person_id),
        }))
        .filter((r) => r.task_id && r.person_id);
    }
  }
  let unread_assigned_tasks: { task_id: string; person_id: string }[] = [];
  if (sessionPersonId) {
    const assignedUnreadsRes = await supabase
      .from("task_assigned_unreads")
      .select("task_id, person_id")
      .eq("organization_id", orgId)
      .eq("person_id", sessionPersonId);
    if (assignedUnreadsRes.error) {
      if (
        !/relation .*task_assigned_unreads.* does not exist/i.test(
          assignedUnreadsRes.error.message,
        ) &&
        assignedUnreadsRes.error.code !== "42P01"
      ) {
        throw assignedUnreadsRes.error;
      }
      console.warn(
        "task_assigned_unreads missing — apply supabase/migrations/105_task_assigned_notify.sql",
      );
    } else {
      unread_assigned_tasks = (assignedUnreadsRes.data ?? [])
        .map((row) => ({
          task_id: String((row as { task_id: unknown }).task_id),
          person_id: String((row as { person_id: unknown }).person_id),
        }))
        .filter((r) => r.task_id && r.person_id);
    }
  }
  let notifications: import("@/lib/domain/notifications").NotificationRow[] = [];
  if (sessionProfileId) {
    const notifRes = await supabase
      .from("notifications")
      .select(
        "id, organization_id, recipient_profile_id, kind, title, body, href, entity_type, entity_id, actor_person_id, read_at, created_at",
      )
      .eq("organization_id", orgId)
      .eq("recipient_profile_id", sessionProfileId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (notifRes.error) {
      if (
        !/relation .*notifications.* does not exist/i.test(
          notifRes.error.message,
        ) &&
        notifRes.error.code !== "42P01"
      ) {
        console.warn("notifications load failed", notifRes.error.message);
      }
    } else {
      notifications = (notifRes.data ?? []).map((row) => {
        const r = row as Record<string, unknown>;
        return {
          id: String(r.id),
          organization_id: String(r.organization_id),
          recipient_profile_id: String(r.recipient_profile_id),
          kind: r.kind as import("@/lib/domain/notifications").NotificationKind,
          title: String(r.title ?? ""),
          body: String(r.body ?? ""),
          href: String(r.href ?? "/"),
          entity_type: r.entity_type != null ? String(r.entity_type) : null,
          entity_id: r.entity_id != null ? String(r.entity_id) : null,
          actor_person_id:
            r.actor_person_id != null ? String(r.actor_person_id) : null,
          read_at: r.read_at != null ? String(r.read_at) : null,
          created_at: String(r.created_at ?? new Date().toISOString()),
        };
      });
    }
  }
  let project_favorites: ProjectFavorite[] = [];
  if (projectFavoritesRes.error) {
    if (
      /relation .*project_favorites.* does not exist/i.test(
        projectFavoritesRes.error.message,
      ) ||
      projectFavoritesRes.error.code === "42P01"
    ) {
      console.warn(
        "project_favorites missing — apply supabase/migrations/049_project_favorites.sql",
      );
    }
  } else {
    project_favorites = (projectFavoritesRes.data ?? []).map((row) =>
      mapProjectFavorite(row as Record<string, unknown>),
    );
  }
  let pods: Pod[] = [];
  if (podsRes.error) {
    if (
      /relation .*pods.* does not exist/i.test(podsRes.error.message) ||
      podsRes.error.code === "42P01"
    ) {
      console.warn(
        "pods missing — apply supabase/migrations/052_pods.sql",
      );
    }
  } else {
    pods = (podsRes.data ?? []).map((row) =>
      mapPod(row as Record<string, unknown>),
    );
  }
  let pod_members: PodMember[] = [];
  if (podMembersRes.error) {
    if (
      /relation .*pod_members.* does not exist/i.test(
        podMembersRes.error.message,
      ) ||
      podMembersRes.error.code === "42P01"
    ) {
      console.warn(
        "pod_members missing — apply supabase/migrations/052_pods.sql",
      );
    }
  } else {
    pod_members = (podMembersRes.data ?? []).map((row) =>
      mapPodMember(row as Record<string, unknown>),
    );
  }
  let organization_emojis: OrganizationEmoji[] = [];
  if (organizationEmojisRes.error) {
    if (
      /relation .*organization_emojis.* does not exist/i.test(
        organizationEmojisRes.error.message,
      ) ||
      organizationEmojisRes.error.code === "42P01"
    ) {
      console.warn(
        "organization_emojis missing — apply supabase/migrations/110_organization_emojis.sql",
      );
    }
  } else {
    organization_emojis = (organizationEmojisRes.data ?? []).map((row) =>
      mapOrganizationEmoji(row as Record<string, unknown>),
    );
  }

  const organization = orgRes.data as Organization;
  const organization_settings = normalizeOrgBudgetSettings(
    orgSettingsRes.error || !orgSettingsRes.data
      ? { organization_id: orgId }
      : (orgSettingsRes.data as Partial<OrganizationSettings>),
    orgId,
  );

  return {
    organization: {
      id: organization.id,
      name: organization.name,
      slug:
        String((organization as { slug?: string }).slug ?? "") ||
        String(organization.name ?? "workspace")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "") ||
        String(organization.id).slice(0, 8),
      disabled_at:
        (organization as { disabled_at?: string | null }).disabled_at ?? null,
      approval_status:
        ((organization as { approval_status?: string | null })
          .approval_status as
          | "pending"
          | "approved"
          | "rejected"
          | null
          | undefined) ?? "approved",
      approved_at:
        (organization as { approved_at?: string | null }).approved_at ?? null,
      rejection_reason:
        (organization as { rejection_reason?: string | null })
          .rejection_reason ?? null,
      share_enabled: Boolean(
        (organization as { share_enabled?: boolean }).share_enabled,
      ),
    },
    organization_settings,
    profiles: (profilesRes.data ?? []).map((row) => {
      const id = String(row.id);
      return {
        id,
        organization_id: orgId,
        email: String(row.email ?? ""),
        full_name: String(row.full_name ?? ""),
        role: (roleByUser.get(id) ?? row.role) as Profile["role"],
      };
    }),
    clients: (clientsRes.data ?? []).map((row) =>
      mapClient(row as Record<string, unknown>),
    ),
    projects: (projectsRes.data ?? []).map((row) =>
      mapProject(row as Record<string, unknown>),
    ),
    milestones: [],
    people,
    assignments: [],
    assignment_bound_tasks,
    project_members,
    project_contractor_expenses,
    leave_days: [],
    holiday_calendars,
    holiday_calendar_days,
    project_assets: [],
    task_lists: [],
    tasks: [],
    task_comments: [],
    bulletins,
    unread_bulletin_ids,
    dismissed_bulletin_ids,
    unread_mentions,
    unread_task_threads,
    unread_assigned_tasks,
    notifications,
    project_favorites,
    pods,
    pod_members,
    organization_emojis,
    project_templates,
    template_milestones,
    template_task_lists,
    template_tasks,
    sessionProfileId,
    memberships: [],
  };
}

/** Lazy-load project templates (+ children) when Templates UI needs them. */
export async function loadOrgTemplatesBundle(
  supabase: SupabaseClient,
  orgId: string,
): Promise<{
  project_templates: ProjectTemplate[];
  template_milestones: TemplateMilestone[];
  template_task_lists: TemplateTaskList[];
  template_tasks: TemplateTask[];
}> {
  const [
    projectTemplatesRes,
    templateMilestonesRes,
    templateTaskListsRes,
    templateTasksRes,
  ] = await Promise.all([
    supabase.from("project_templates").select("*").eq("organization_id", orgId),
    supabase
      .from("template_milestones")
      .select("*")
      .eq("organization_id", orgId),
    supabase
      .from("template_task_lists")
      .select("*")
      .eq("organization_id", orgId),
    supabase.from("template_tasks").select("*").eq("organization_id", orgId),
  ]);

  return {
    project_templates: projectTemplatesRes.error
      ? []
      : (projectTemplatesRes.data ?? []).map((row) =>
          mapProjectTemplate(row as Record<string, unknown>),
        ),
    template_milestones: templateMilestonesRes.error
      ? []
      : (templateMilestonesRes.data ?? []).map((row) =>
          mapTemplateMilestone(row as Record<string, unknown>),
        ),
    template_task_lists: templateTaskListsRes.error
      ? []
      : (templateTaskListsRes.data ?? []).map((row) =>
          mapTemplateTaskList(row as Record<string, unknown>),
        ),
    template_tasks: templateTasksRes.error
      ? []
      : (templateTasksRes.data ?? []).map((row) =>
          mapTemplateTask(row as Record<string, unknown>),
        ),
  };
}

/** Lazy-load assignment↔task binds when Schedule needs them. */
export async function loadOrgAssignmentBoundTasks(
  supabase: SupabaseClient,
  orgId: string,
): Promise<AssignmentBoundTask[]> {
  const { data, error } = await supabase
    .from("assignment_bound_tasks")
    .select("*")
    .eq("organization_id", orgId)
    .order("sort_order", { ascending: true });
  if (error) {
    if (missingAssignmentBoundTasksTable(error.message, error.code)) {
      console.warn(
        "assignment_bound_tasks missing — apply supabase/migrations/104_assignment_bound_tasks.sql",
      );
      return [];
    }
    throw error;
  }
  return (data ?? []).map((row) =>
    mapAssignmentBoundTask(row as Record<string, unknown>),
  );
}

/** Org tasks for dashboard pulse / tasks report (optional person / open filters). */
export async function loadOrgTasks(
  supabase: SupabaseClient,
  orgId: string,
  options: LoadOrgTasksOptions = {},
): Promise<Task[]> {
  let query = supabase.from("tasks").select("*").eq("organization_id", orgId);
  const assigneeId = options.assigneePersonId ?? null;
  const assignerProfileId = options.assignerProfileId ?? null;
  if (assigneeId && assignerProfileId) {
    // Assignee plate + In Review tasks waiting on this creator.
    query = query.or(
      `assignee_person_id.eq.${assigneeId},and(status.eq.active,created_by_profile_id.eq.${assignerProfileId})`,
    );
  } else if (assigneeId) {
    query = query.eq("assignee_person_id", assigneeId);
  }
  if (options.openOnly) {
    query = query.neq("status", "complete");
  }
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map((row) => mapTask(row as Record<string, unknown>));
}

/** Org milestones for Project Timelines report. */
export async function loadOrgMilestones(
  supabase: SupabaseClient,
  orgId: string,
): Promise<Milestone[]> {
  const { data, error } = await supabase
    .from("milestones")
    .select("*")
    .eq("organization_id", orgId);
  if (error) throw error;
  return (data ?? []).map((row) =>
    mapMilestone(row as Record<string, unknown>),
  );
}

/** Fetch unread mention comments (+ parent tasks) by comment id. */
export async function loadMentionComments(
  supabase: SupabaseClient,
  orgId: string,
  commentIds: string[],
): Promise<MentionCommentsBundle> {
  const ids = [...new Set(commentIds.filter(Boolean))];
  if (ids.length === 0) {
    return { tasks: [], task_comments: [] };
  }

  const commentsRes = await supabase
    .from("task_comments")
    .select("*")
    .eq("organization_id", orgId)
    .in("id", ids);

  if (commentsRes.error) throw commentsRes.error;

  const task_commentsRaw = (commentsRes.data ?? []).map((row) =>
    mapTaskComment(row as Record<string, unknown>),
  );
  const { mentionsRes, reactionsRes } = await fetchCommentExtrasForIds(
    supabase,
    orgId,
    task_commentsRaw.map((c) => c.id),
  );
  const task_comments = attachCommentExtras(
    task_commentsRaw,
    mentionsRes,
    reactionsRes,
  );
  const taskIds = [
    ...new Set(task_comments.map((c) => c.task_id).filter(Boolean)),
  ];
  if (taskIds.length === 0) {
    return { tasks: [], task_comments };
  }

  const tasksRes = await supabase
    .from("tasks")
    .select("*")
    .eq("organization_id", orgId)
    .in("id", taskIds);
  if (tasksRes.error) throw tasksRes.error;

  return {
    tasks: (tasksRes.data ?? []).map((row) =>
      mapTask(row as Record<string, unknown>),
    ),
    task_comments,
  };
}

/** Fetch tasks by id for task-description mention inbox rows. */
export async function loadMentionTasks(
  supabase: SupabaseClient,
  orgId: string,
  taskIds: string[],
): Promise<Task[]> {
  const ids = [...new Set(taskIds.filter(Boolean))];
  if (ids.length === 0) return [];
  const { data, error } = await supabase
    .from("tasks")
    .select("*")
    .eq("organization_id", orgId)
    .in("id", ids);
  if (error) throw error;
  return (data ?? []).map((row) => mapTask(row as Record<string, unknown>));
}

/** Comments (with extras) for unread task-thread inbox hydration. */
export async function loadCommentsForTaskIds(
  supabase: SupabaseClient,
  orgId: string,
  taskIds: string[],
): Promise<{ tasks: Task[]; task_comments: TaskComment[] }> {
  const ids = [...new Set(taskIds.filter(Boolean))];
  if (ids.length === 0) {
    return { tasks: [], task_comments: [] };
  }

  const [commentsRes, tasksRes] = await Promise.all([
    supabase
      .from("task_comments")
      .select("*")
      .eq("organization_id", orgId)
      .in("task_id", ids),
    supabase.from("tasks").select("*").eq("organization_id", orgId).in("id", ids),
  ]);

  if (commentsRes.error) throw commentsRes.error;
  if (tasksRes.error) throw tasksRes.error;

  const task_commentsRaw = (commentsRes.data ?? []).map((row) =>
    mapTaskComment(row as Record<string, unknown>),
  );
  const { mentionsRes, reactionsRes } = await fetchCommentExtrasForIds(
    supabase,
    orgId,
    task_commentsRaw.map((c) => c.id),
  );
  const task_comments = attachCommentExtras(
    task_commentsRaw,
    mentionsRes,
    reactionsRes,
  );
  return {
    tasks: (tasksRes.data ?? []).map((row) =>
      mapTask(row as Record<string, unknown>),
    ),
    task_comments,
  };
}

/** Fetch assignments by id for assignment-note mention inbox rows. */
export async function loadMentionAssignments(
  supabase: SupabaseClient,
  orgId: string,
  assignmentIds: string[],
): Promise<Assignment[]> {
  const ids = [...new Set(assignmentIds.filter(Boolean))];
  if (ids.length === 0) return [];
  const { data, error } = await supabase
    .from("assignments")
    .select("*")
    .eq("organization_id", orgId)
    .in("id", ids);
  if (error) throw error;
  return (data ?? []).map((row) =>
    mapAssignment(row as Record<string, unknown>),
  );
}

/** Project hub / schedule tasks sidebar bundle. */
export async function loadProjectData(
  supabase: SupabaseClient,
  orgId: string,
  projectId: string,
  options: { includeComments?: boolean; slimSelects?: boolean } = {},
): Promise<ProjectDataBundle> {
  const includeComments = options.includeComments !== false;
  const slim = options.slimSelects === true;
  const milestoneCols: string = slim ? SHARE_MILESTONE_COLS : "*";
  const taskListCols: string = slim ? SHARE_TASK_LIST_COLS : "*";
  const taskCols: string = slim ? SHARE_TASK_COLS : "*";
  const assetCols: string = slim ? SHARE_ASSET_COLS : "*";
  const assignmentCols: string = slim ? SHARE_ASSIGNMENT_COLS : "*";
  const [
    milestonesRes,
    taskListsRes,
    tasksRes,
    projectAssetsRes,
    assignmentsRes,
  ] = await Promise.all([
    supabase
      .from("milestones")
      .select(cols(milestoneCols))
      .eq("organization_id", orgId)
      .eq("project_id", projectId),
    supabase
      .from("task_lists")
      .select(cols(taskListCols))
      .eq("organization_id", orgId)
      .eq("project_id", projectId),
    supabase
      .from("tasks")
      .select(cols(taskCols))
      .eq("organization_id", orgId)
      .eq("project_id", projectId),
    supabase
      .from("project_assets")
      .select(cols(assetCols))
      .eq("organization_id", orgId)
      .eq("project_id", projectId),
    supabase
      .from("assignments")
      .select(cols(assignmentCols))
      .eq("organization_id", orgId)
      .eq("project_id", projectId),
  ]);

  for (const res of [milestonesRes, assignmentsRes]) {
    if (res.error) throw res.error;
  }

  const tasks: Task[] = tasksRes.error
    ? []
    : (tasksRes.data ?? []).map((row) =>
        mapTask(row as Record<string, unknown>),
      );
  const taskIds = tasks.map((t) => t.id);
  const assignments = (assignmentsRes.data ?? []).map((row) =>
    mapAssignment(row as Record<string, unknown>),
  );

  let assignment_bound_tasks: AssignmentBoundTask[] = [];
  const assignmentIds = assignments.map((a) => a.id);
  if (assignmentIds.length > 0) {
    const boundCols: string = slim ? SHARE_BOUND_TASK_COLS : "*";
    const boundRes = await supabase
      .from("assignment_bound_tasks")
      .select(cols(boundCols))
      .eq("organization_id", orgId)
      .in("assignment_id", assignmentIds)
      .order("sort_order", { ascending: true });
    if (boundRes.error) {
      if (
        !missingAssignmentBoundTasksTable(
          boundRes.error.message,
          boundRes.error.code,
        )
      ) {
        throw boundRes.error;
      }
    } else {
      assignment_bound_tasks = (boundRes.data ?? []).map((row) =>
        mapAssignmentBoundTask(row as Record<string, unknown>),
      );
    }
  }

  let task_comments: TaskComment[] = [];
  if (includeComments && taskIds.length > 0) {
    const taskCommentsRes = await supabase
      .from("task_comments")
      .select("*")
      .eq("organization_id", orgId)
      .in("task_id", taskIds);
    const task_commentsRaw: TaskComment[] = taskCommentsRes.error
      ? []
      : (taskCommentsRes.data ?? []).map((row) =>
          mapTaskComment(row as Record<string, unknown>),
        );
    const idSet = new Set(taskIds);
    const scoped = task_commentsRaw.filter((c) => idSet.has(c.task_id));
    const { mentionsRes, reactionsRes } = await fetchCommentExtrasForIds(
      supabase,
      orgId,
      scoped.map((c) => c.id),
    );
    task_comments = attachCommentExtras(scoped, mentionsRes, reactionsRes);
  }

  return {
    milestones: (milestonesRes.data ?? []).map((row) =>
      mapMilestone(row as Record<string, unknown>),
    ),
    task_lists: taskListsRes.error
      ? []
      : (taskListsRes.data ?? []).map((row) =>
          mapTaskList(row as Record<string, unknown>),
        ),
    tasks,
    task_comments,
    project_assets: projectAssetsRes.error
      ? []
      : (projectAssetsRes.data ?? []).map((row) =>
          mapProjectAsset(row as Record<string, unknown>),
        ),
    assignments,
    assignment_bound_tasks,
  };
}

/** Schedule viewport: assignments that overlap or may expand into the range. */
export async function loadAssignmentsForRange(
  supabase: SupabaseClient,
  orgId: string,
  rangeStart: string,
  rangeEnd: string,
  projectId?: string | null,
): Promise<Assignment[]> {
  let query = supabase
    .from("assignments")
    .select("*")
    .eq("organization_id", orgId)
    .or(
      [
        `and(recurrence.eq.none,start_date.lte.${rangeEnd},end_date.gte.${rangeStart})`,
        `and(recurrence.eq.weekly,start_date.lte.${rangeEnd},or(recurrence_end_date.is.null,recurrence_end_date.gte.${rangeStart}))`,
        // Legacy / null recurrence treated like none
        `and(recurrence.is.null,start_date.lte.${rangeEnd},end_date.gte.${rangeStart})`,
      ].join(","),
    );
  if (projectId) {
    query = query.eq("project_id", projectId);
  }
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map((row) => mapAssignment(row as Record<string, unknown>));
}

export async function loadLeaveForRange(
  supabase: SupabaseClient,
  orgId: string,
  rangeStart: string,
  rangeEnd: string,
): Promise<LeaveDay[]> {
  const { data, error } = await supabase
    .from("leave_days")
    .select("*")
    .eq("organization_id", orgId)
    .gte("date", rangeStart)
    .lte("date", rangeEnd);
  if (error) throw error;
  return (data ?? []).map((row) => mapLeaveDay(row as Record<string, unknown>));
}

/**
 * Public org share payload body (no full org assignments/comments forever).
 * Schedule window should cover share schedule + dashboard KPI horizons.
 */
export async function loadPublicOrgShareData(
  supabase: SupabaseClient,
  orgId: string,
  rangeStart: string,
  rangeEnd: string,
): Promise<{
  milestones: Milestone[];
  task_lists: TaskList[];
  project_assets: ProjectAsset[];
  tasks: Task[];
  assignments: Assignment[];
  leave_days: LeaveDay[];
  task_comments: TaskComment[];
}> {
  const assignmentsQuery = supabase
    .from("assignments")
    .select(cols(SHARE_ASSIGNMENT_COLS))
    .eq("organization_id", orgId)
    .or(
      [
        `and(recurrence.eq.none,start_date.lte.${rangeEnd},end_date.gte.${rangeStart})`,
        `and(recurrence.eq.weekly,start_date.lte.${rangeEnd},or(recurrence_end_date.is.null,recurrence_end_date.gte.${rangeStart}))`,
        `and(recurrence.is.null,start_date.lte.${rangeEnd},end_date.gte.${rangeStart})`,
      ].join(","),
    );

  const [
    milestonesRes,
    taskListsRes,
    projectAssetsRes,
    tasksRes,
    assignmentsRes,
    leaveRes,
  ] = await Promise.all([
    supabase
      .from("milestones")
      .select(cols(SHARE_MILESTONE_COLS))
      .eq("organization_id", orgId),
    supabase
      .from("task_lists")
      .select(cols(SHARE_TASK_LIST_COLS))
      .eq("organization_id", orgId),
    supabase
      .from("project_assets")
      .select(cols(SHARE_ASSET_COLS))
      .eq("organization_id", orgId),
    supabase.from("tasks").select(cols(SHARE_TASK_COLS)).eq("organization_id", orgId),
    assignmentsQuery,
    supabase
      .from("leave_days")
      .select(cols(SHARE_LEAVE_COLS))
      .eq("organization_id", orgId)
      .gte("date", rangeStart)
      .lte("date", rangeEnd),
  ]);

  if (milestonesRes.error) throw milestonesRes.error;
  if (assignmentsRes.error) throw assignmentsRes.error;
  if (leaveRes.error) throw leaveRes.error;
  if (tasksRes.error) throw tasksRes.error;

  return {
    milestones: (milestonesRes.data ?? []).map((row) =>
      mapMilestone(row as Record<string, unknown>),
    ),
    task_lists: taskListsRes.error
      ? []
      : (taskListsRes.data ?? []).map((row) =>
          mapTaskList(row as Record<string, unknown>),
        ),
    project_assets: projectAssetsRes.error
      ? []
      : (projectAssetsRes.data ?? []).map((row) =>
          mapProjectAsset(row as Record<string, unknown>),
        ),
    tasks: (tasksRes.data ?? []).map((row) =>
      mapTask(row as Record<string, unknown>),
    ),
    assignments: (assignmentsRes.data ?? []).map((row) =>
      mapAssignment(row as Record<string, unknown>),
    ),
    leave_days: (leaveRes.data ?? []).map((row) =>
      mapLeaveDay(row as Record<string, unknown>),
    ),
    task_comments: [],
  };
}

export type ProjectBudgetBurnRow = {
  project_id: string;
  used_hours: number;
  future_hours: number;
  planned_hours: number;
  used_amount: number;
  future_amount: number;
  planned_amount: number;
  total_hours: number;
  total_amount: number | null;
  mode: "none" | "hours" | "amount";
  pct: number;
  over_by: number;
  remaining_hours: number;
  remaining_amount: number | null;
  amount_over_by: number;
  contractor_hours: number;
  contractor_amount: number;
  contractor_used_hours: number;
  contractor_future_hours: number;
  contractor_used_amount: number;
  contractor_future_amount: number;
};

export type PersonUtilizationWeekRow = {
  person_id: string;
  week_start: string;
  booked_hours: number;
  available_hours: number;
};

export async function rpcProjectBudgetBurns(
  supabase: SupabaseClient,
  asOf?: string,
): Promise<ProjectBudgetBurnRow[]> {
  const { data, error } = await supabase.rpc("rpc_project_budget_burns", {
    p_as_of: asOf ?? undefined,
  });
  if (error) throw error;
  return (data ?? []).map((row: Record<string, unknown>) => ({
    project_id: String(row.project_id),
    used_hours: num(row.used_hours),
    future_hours: num(row.future_hours),
    planned_hours: num(row.planned_hours),
    used_amount: num(row.used_amount),
    future_amount: num(row.future_amount),
    planned_amount: num(row.planned_amount),
    total_hours: num(row.total_hours),
    total_amount:
      row.total_amount == null || row.total_amount === ""
        ? null
        : num(row.total_amount),
    mode: String(row.mode ?? "none") as ProjectBudgetBurnRow["mode"],
    pct: num(row.pct),
    over_by: num(row.over_by),
    remaining_hours: num(row.remaining_hours),
    remaining_amount:
      row.remaining_amount == null || row.remaining_amount === ""
        ? null
        : num(row.remaining_amount),
    amount_over_by: num(row.amount_over_by),
    contractor_hours: num(row.contractor_hours),
    contractor_amount: num(row.contractor_amount),
    contractor_used_hours: num(row.contractor_used_hours),
    contractor_future_hours: num(row.contractor_future_hours),
    contractor_used_amount: num(row.contractor_used_amount),
    contractor_future_amount: num(row.contractor_future_amount),
  }));
}

export type MonthlyRetainerYearBarRow = {
  project_id: string;
  month_index: number;
  used_hours: number;
  future_hours: number;
  used_amount: number;
  future_amount: number;
  contractor_used_hours: number;
  contractor_future_hours: number;
  contractor_used_amount: number;
  contractor_future_amount: number;
};

export async function rpcMonthlyRetainerYearBars(
  supabase: SupabaseClient,
  year?: number,
  asOf?: string,
): Promise<MonthlyRetainerYearBarRow[]> {
  const { data, error } = await supabase.rpc("rpc_monthly_retainer_year_bars", {
    p_year: year ?? undefined,
    p_as_of: asOf ?? undefined,
  });
  if (error) throw error;
  return (data ?? []).map((row: Record<string, unknown>) => ({
    project_id: String(row.project_id),
    month_index: Math.trunc(num(row.month_index)),
    used_hours: num(row.used_hours),
    future_hours: num(row.future_hours),
    used_amount: num(row.used_amount),
    future_amount: num(row.future_amount),
    contractor_used_hours: num(row.contractor_used_hours),
    contractor_future_hours: num(row.contractor_future_hours),
    contractor_used_amount: num(row.contractor_used_amount),
    contractor_future_amount: num(row.contractor_future_amount),
  }));
}

export async function rpcPersonUtilizationWeeks(
  supabase: SupabaseClient,
  weekStart: string,
  weeks: number,
  personIds?: string[] | null,
): Promise<PersonUtilizationWeekRow[]> {
  const { data, error } = await supabase.rpc("rpc_person_utilization_weeks", {
    p_week_start: weekStart,
    p_weeks: weeks,
    p_person_ids: personIds?.length ? personIds : null,
  });
  if (error) throw error;
  return (data ?? []).map((row: Record<string, unknown>) => ({
    person_id: String(row.person_id),
    week_start: String(row.week_start),
    booked_hours: num(row.booked_hours),
    available_hours: num(row.available_hours),
  }));
}

export async function rpcOrgForecast(
  supabase: SupabaseClient,
  asOf?: string,
): Promise<OrgForecastRow[]> {
  const { data, error } = await supabase.rpc("rpc_org_forecast", {
    p_as_of: asOf ?? undefined,
  });
  if (error) throw error;
  return (data ?? []).map((row: Record<string, unknown>) => ({
    project_id: String(row.project_id),
    planned_hours: num(row.planned_hours),
    revenue: num(row.revenue),
    cost: num(row.cost),
    margin: num(row.margin),
    margin_pct: num(row.margin_pct),
    hours_used_to_date: num(row.hours_used_to_date),
    hours_future_planned: num(row.hours_future_planned),
    hours_remaining: num(row.hours_remaining),
    budget_margin: num(row.budget_margin),
    budget_margin_pct: num(row.budget_margin_pct),
    over_budget: Boolean(row.over_budget),
  }));
}

export async function rpcOrgTaskStats(
  supabase: SupabaseClient,
  asOf?: string,
): Promise<OrgTaskStats> {
  const { data, error } = await supabase.rpc("rpc_org_task_stats", {
    p_as_of: asOf ?? undefined,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") {
    return {
      open_count: 0,
      complete_count: 0,
      overdue_count: 0,
      no_due_count: 0,
      upcoming_count: 0,
      in_progress_count: 0,
    };
  }
  const r = row as Record<string, unknown>;
  return {
    open_count: num(r.open_count),
    complete_count: num(r.complete_count),
    overdue_count: num(r.overdue_count),
    no_due_count: num(r.no_due_count),
    upcoming_count: num(r.upcoming_count),
    in_progress_count: num(r.in_progress_count),
  };
}

async function resolvePeopleAvatars(
  supabase: SupabaseClient,
  people: Person[],
): Promise<Person[]> {
  // R2 avatars: stable same-origin path (immutable until attachment id changes).
  // Legacy Supabase Storage paths still need short-lived signed URLs.
  return Promise.all(
    people.map(async (person) => {
      if (person.avatar_attachment_id && isR2Configured()) {
        return {
          ...person,
          avatar_url: avatarContentPath(person.avatar_attachment_id),
        };
      }
      return {
        ...person,
        avatar_url: await resolveAvatarUrl(supabase, person.avatar_url),
      };
    }),
  );
}

/**
 * Lightweight org shell for public share / client portal.
 * Skips templates, pods, emojis, favorites, and session inbox tables.
 */
export async function loadShareOrgShell(
  supabase: SupabaseClient,
  orgId: string,
  options: { projectId?: string; includeBulletins?: boolean } = {},
): Promise<DemoState> {
  const projectId = options.projectId ?? null;
  const includeBulletins = options.includeBulletins === true;

  let membersQuery = supabase
    .from("project_members")
    .select(cols(SHARE_MEMBER_COLS))
    .eq("organization_id", orgId);
  let expensesQuery = supabase
    .from("project_contractor_expenses")
    .select(cols(SHARE_EXPENSE_COLS))
    .eq("organization_id", orgId);
  if (projectId) {
    membersQuery = membersQuery.eq("project_id", projectId);
    expensesQuery = expensesQuery.eq("project_id", projectId);
  }

  const [
    orgRes,
    orgSettingsRes,
    clientsRes,
    projectsRes,
    peopleRes,
    projectMembersRes,
    contractorExpensesRes,
    calendarsRes,
    calendarDaysRes,
    bulletinsRes,
    assignmentBoundTasksRes,
  ] = await Promise.all([
    supabase.from("organizations").select(cols(SHARE_ORG_COLS)).eq("id", orgId).single(),
    supabase
      .from("organization_settings")
      .select(cols(SHARE_ORG_SETTINGS_COLS))
      .eq("organization_id", orgId)
      .maybeSingle(),
    supabase.from("clients").select(cols(SHARE_CLIENT_COLS)).eq("organization_id", orgId),
    supabase
      .from("projects")
      .select(cols(SHARE_PROJECT_COLS))
      .eq("organization_id", orgId),
    supabase
      .from("people")
      .select(cols(SHARE_PERSON_COLS))
      .eq("organization_id", orgId)
      .is("deleted_at", null),
    membersQuery,
    expensesQuery,
    supabase
      .from("holiday_calendars")
      .select(cols(SHARE_HOLIDAY_CAL_COLS))
      .eq("organization_id", orgId),
    supabase
      .from("holiday_calendar_days")
      .select(cols(SHARE_HOLIDAY_DAY_COLS))
      .eq("organization_id", orgId),
    includeBulletins
      ? supabase
          .from("bulletins")
          .select(cols(SHARE_BULLETIN_COLS))
          .eq("organization_id", orgId)
      : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
    projectId
      ? Promise.resolve({ data: [] as Record<string, unknown>[], error: null })
      : supabase
          .from("assignment_bound_tasks")
          .select(cols(SHARE_BOUND_TASK_COLS))
          .eq("organization_id", orgId)
          .order("sort_order", { ascending: true }),
  ]);

  for (const res of [orgRes, clientsRes, projectsRes, peopleRes]) {
    if (res.error) throw res.error;
  }

  const organization = orgRes.data as Organization;
  const organization_settings = normalizeOrgBudgetSettings(
    orgSettingsRes.error || !orgSettingsRes.data
      ? { organization_id: orgId }
      : (orgSettingsRes.data as Partial<OrganizationSettings>),
    orgId,
  );

  const holiday_calendars: HolidayCalendar[] = calendarsRes.error
    ? []
    : (calendarsRes.data ?? []).map((row) => ({
        id: String(row.id),
        organization_id: String(row.organization_id),
        name: String(row.name ?? ""),
        region: String(row.region ?? ""),
      }));
  const holiday_calendar_days: HolidayCalendarDay[] = calendarDaysRes.error
    ? []
    : (calendarDaysRes.data ?? []).map((row) => ({
        id: String(row.id),
        organization_id: String(row.organization_id),
        calendar_id: String(row.calendar_id),
        date: String(row.date),
        name: String(row.name ?? ""),
      }));

  const project_members: ProjectMember[] = projectMembersRes.error
    ? []
    : (projectMembersRes.data ?? []).map((row) =>
        mapProjectMember(row as Record<string, unknown>),
      );

  let assignment_bound_tasks: AssignmentBoundTask[] = [];
  if (assignmentBoundTasksRes.error) {
    if (
      missingAssignmentBoundTasksTable(
        assignmentBoundTasksRes.error.message,
        assignmentBoundTasksRes.error.code,
      )
    ) {
      console.warn(
        "assignment_bound_tasks missing — apply supabase/migrations/104_assignment_bound_tasks.sql",
      );
    } else {
      throw assignmentBoundTasksRes.error;
    }
  } else {
    assignment_bound_tasks = (assignmentBoundTasksRes.data ?? []).map((row) =>
      mapAssignmentBoundTask(row as Record<string, unknown>),
    );
  }

  let project_contractor_expenses: ProjectContractorExpense[] = [];
  if (contractorExpensesRes.error) {
    if (
      /relation .*project_contractor_expenses.* does not exist/i.test(
        contractorExpensesRes.error.message,
      ) ||
      contractorExpensesRes.error.code === "42P01"
    ) {
      console.warn(
        "project_contractor_expenses missing — apply supabase/migrations/093_monthly_amount_reset_contractor_expenses.sql",
      );
    } else {
      throw contractorExpensesRes.error;
    }
  } else {
    project_contractor_expenses = (contractorExpensesRes.data ?? []).map((row) =>
      mapProjectContractorExpense(row as Record<string, unknown>),
    );
  }

  const bulletins: Bulletin[] = bulletinsRes.error
    ? []
    : (bulletinsRes.data ?? []).map((row) =>
        mapBulletin(row as Record<string, unknown>),
      );

  return {
    ...emptyWorkspace(),
    organization: {
      id: organization.id,
      name: organization.name,
      slug:
        String((organization as { slug?: string }).slug ?? "") ||
        String(organization.name ?? "workspace")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "") ||
        String(organization.id).slice(0, 8),
      disabled_at:
        (organization as { disabled_at?: string | null }).disabled_at ?? null,
      approval_status:
        ((organization as { approval_status?: string | null })
          .approval_status as
          | "pending"
          | "approved"
          | "rejected"
          | null
          | undefined) ?? "approved",
      approved_at:
        (organization as { approved_at?: string | null }).approved_at ?? null,
      rejection_reason:
        (organization as { rejection_reason?: string | null })
          .rejection_reason ?? null,
      share_enabled: Boolean(
        (organization as { share_enabled?: boolean }).share_enabled,
      ),
    },
    organization_settings,
    clients: (clientsRes.data ?? []).map((row) =>
      mapClient(row as Record<string, unknown>),
    ),
    projects: (projectsRes.data ?? []).map((row) =>
      mapProject(row as Record<string, unknown>),
    ),
    people: (peopleRes.data ?? []).map((row) =>
      mapPerson(row as Record<string, unknown>),
    ),
    project_members,
    project_contractor_expenses,
    assignment_bound_tasks,
    holiday_calendars,
    holiday_calendar_days,
    bulletins,
    sessionProfileId: null,
  };
}

/** Org public share: slim shell + scoped share body (not full historical assignments). */
export async function loadOrgWorkspace(
  supabase: SupabaseClient,
  orgId: string,
  sessionProfileId: string | null,
  rangeStart?: string,
  rangeEnd?: string,
): Promise<DemoState> {
  const start =
    rangeStart ??
    (() => {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - 4 * 7);
      return d.toISOString().slice(0, 10);
    })();
  const end =
    rangeEnd ??
    (() => {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() + 12 * 7);
      return d.toISOString().slice(0, 10);
    })();

  const [boot, share] = await Promise.all([
    loadShareOrgShell(supabase, orgId, { includeBulletins: true }),
    loadPublicOrgShareData(supabase, orgId, start, end),
  ]);
  return {
    ...boot,
    ...share,
    sessionProfileId,
  };
}

/** Project portal: slim shell + one project bundle (no comments / org-wide extras). */
export async function loadProjectPortalWorkspace(
  supabase: SupabaseClient,
  orgId: string,
  projectId: string,
): Promise<DemoState> {
  const [boot, bundle] = await Promise.all([
    loadShareOrgShell(supabase, orgId, {
      projectId,
      includeBulletins: false,
    }),
    loadProjectData(supabase, orgId, projectId, {
      includeComments: false,
      slimSelects: true,
    }),
  ]);

  return {
    ...boot,
    milestones: bundle.milestones,
    task_lists: bundle.task_lists,
    tasks: bundle.tasks,
    task_comments: [],
    project_assets: bundle.project_assets,
    assignments: bundle.assignments,
    assignment_bound_tasks: bundle.assignment_bound_tasks,
    leave_days: [],
    sessionProfileId: null,
  };
}

export async function bootstrapOrganization(
  supabase: SupabaseClient,
  orgName: string,
  fullName: string,
) {
  const { error } = await supabase.rpc("bootstrap_organization", {
    org_name: orgName,
    user_full_name: fullName,
  });
  if (error) throw error;
}

/** Create another workspace for an already-signed-in user (admin membership). */
export async function createAdditionalOrganization(
  supabase: SupabaseClient,
  orgName: string,
  fullName?: string,
): Promise<string> {
  // Client preflight; DB RPC still enforces allow_workspace_signup.
  try {
    const res = await fetch("/api/platform/settings");
    if (res.ok) {
      const body = (await res.json()) as { allow_workspace_signup?: boolean };
      if (body.allow_workspace_signup === false) {
        throw new Error("Workspace creation is disabled");
      }
    }
  } catch (err) {
    if (
      err instanceof Error &&
      err.message === "Workspace creation is disabled"
    ) {
      throw err;
    }
  }

  const { data, error } = await supabase.rpc("create_additional_organization", {
    org_name: orgName,
    user_full_name: fullName ?? null,
  });
  if (error) {
    throw new Error(error.message || "Could not create workspace");
  }
  if (!data) {
    throw new Error("Could not create workspace");
  }
  return String(data);
}

export async function updateOrganizationNameRow(
  supabase: SupabaseClient,
  orgId: string,
  name: string,
) {
  const { error } = await supabase
    .from("organizations")
    .update({ name })
    .eq("id", orgId);
  if (error) throw error;
}

export async function upsertOrganizationSettingsRow(
  supabase: SupabaseClient,
  settings: OrganizationSettings,
) {
  const payload = {
    organization_id: settings.organization_id,
    default_cost_rate: settings.default_cost_rate,
    default_bill_rate: settings.default_bill_rate,
    hours_warning_pct: settings.hours_warning_pct,
    hours_over_pct: settings.hours_over_pct,
    target_profit_margin_pct: settings.target_profit_margin_pct,
    amount_warning_pct: settings.amount_warning_pct,
    amount_over_pct: settings.amount_over_pct,
    capacity_low_max_pct: settings.capacity_low_max_pct,
    capacity_near_pct: settings.capacity_near_pct,
    capacity_over_pct: settings.capacity_over_pct,
    currency_enabled: Boolean(settings.currency_enabled),
    usd_to_cad_rate: settings.usd_to_cad_rate,
    client_portal_enabled: Boolean(settings.client_portal_enabled),
    client_portal_company_name: settings.client_portal_company_name,
    client_portal_logo_light_attachment_id:
      settings.client_portal_logo_light_attachment_id,
    client_portal_logo_dark_attachment_id:
      settings.client_portal_logo_dark_attachment_id,
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabase
    .from("organization_settings")
    .upsert(payload, { onConflict: "organization_id" });
  if (!error) return;
  const missingCurrency =
    /Could not find the '(currency_enabled|usd_to_cad_rate)' column/i.test(
      error.message,
    ) ||
    (error.code === "PGRST204" &&
      /(currency_enabled|usd_to_cad_rate)/i.test(error.message));
  if (missingCurrency) {
    const {
      currency_enabled: _e,
      usd_to_cad_rate: _r,
      ...rest
    } = payload;
    const retry = await supabase
      .from("organization_settings")
      .upsert(rest, { onConflict: "organization_id" });
    if (retry.error) throw retry.error;
    return;
  }
  const missingPortal =
    /Could not find the 'client_portal_/i.test(error.message) ||
    (error.code === "PGRST204" && /client_portal_/i.test(error.message));
  if (missingPortal) {
    const {
      client_portal_enabled: _pe,
      client_portal_company_name: _pn,
      client_portal_logo_light_attachment_id: _pl,
      client_portal_logo_dark_attachment_id: _pd,
      ...rest
    } = payload;
    const retry = await supabase
      .from("organization_settings")
      .upsert(rest, { onConflict: "organization_id" });
    if (retry.error) throw retry.error;
    return;
  }
  throw error;
}

export async function enableOrgMultiCurrencyRow(
  supabase: SupabaseClient,
  usdToCadRate?: number,
) {
  const { error } = await supabase.rpc("enable_org_multi_currency", {
    p_usd_to_cad_rate: usdToCadRate ?? null,
  });
  if (error) throw error;
}

export async function disableOrgMultiCurrencyRow(
  supabase: SupabaseClient,
  saveAs: "usd" | "cad",
) {
  const { error } = await supabase.rpc("disable_org_multi_currency", {
    p_save_as: saveAs,
  });
  if (error) throw error;
}

export async function convertPersonRelatedMoneyRow(
  supabase: SupabaseClient,
  personId: string,
  from: "usd" | "cad",
  to: "usd" | "cad",
) {
  const { error } = await supabase.rpc("convert_person_related_money", {
    p_person_id: personId,
    p_from: from,
    p_to: to,
  });
  if (error) throw error;
}

export async function updateOrganizationSlugRow(
  supabase: SupabaseClient,
  orgId: string,
  slug: string,
) {
  const { error } = await supabase
    .from("organizations")
    .update({ slug })
    .eq("id", orgId);
  if (error) throw error;
}

export async function updateProfileRoleRow(
  supabase: SupabaseClient,
  profileId: string,
  role: Profile["role"],
  organizationId: string,
) {
  const { error } = await supabase.rpc("set_membership_role", {
    p_user_id: profileId,
    p_organization_id: organizationId,
    p_role: role,
  });
  if (error) throw error;
}

export async function upsertClientRow(
  supabase: SupabaseClient,
  client: Client,
) {
  const base = {
    id: client.id,
    organization_id: client.organization_id,
    name: client.name,
    notes: client.notes,
    color: client.color,
  };
  const withSlug = { ...base, slug: client.slug };
  const withStatus = { ...withSlug, status: client.status ?? "active" };
  const withHide = {
    ...withStatus,
    hide_from_public_share: Boolean(client.hide_from_public_share),
  };
  const withContact = {
    ...withHide,
    contact_first_name: client.contact_first_name ?? "",
    contact_last_name: client.contact_last_name ?? "",
    contact_email: client.contact_email ?? "",
    contact_phone: client.contact_phone ?? "",
    company_website: client.company_website ?? "",
  };

  let { error } = await supabase.from("clients").upsert(withContact);
  if (!error) {
    afterClickUpEnqueue();
    return;
  }

  const missingContact =
    /Could not find the 'contact_/i.test(error.message) ||
    /Could not find the 'company_website' column/i.test(error.message) ||
    (error.code === "PGRST204" &&
      (/contact_/i.test(error.message) ||
        /company_website/i.test(error.message)));
  const missingHide =
    /Could not find the 'hide_from_public_share' column/i.test(error.message) ||
    (error.code === "PGRST204" && /hide_from_public_share/i.test(error.message));
  const missingSlug =
    /Could not find the 'slug' column/i.test(error.message) ||
    (error.code === "PGRST204" && /slug/i.test(error.message));
  const missingStatus =
    /Could not find the 'status' column/i.test(error.message) ||
    (error.code === "PGRST204" && /status/i.test(error.message));

  if (missingContact) {
    console.warn(
      "clients contact columns missing — apply supabase/migrations/048_client_contact.sql",
    );
    ({ error } = await supabase.from("clients").upsert(withHide));
    if (!error) {
      afterClickUpEnqueue();
      return;
    }
  }

  if (missingHide) {
    console.warn(
      "clients.hide_from_public_share missing — apply supabase/migrations/043_client_hide_from_public_share.sql",
    );
    ({ error } = await supabase.from("clients").upsert(withStatus));
    if (!error) {
      afterClickUpEnqueue();
      return;
    }
  }

  if (missingSlug || missingStatus) {
    console.warn(
      missingSlug
        ? "clients.slug missing — apply supabase/migrations/037_slugs.sql"
        : "clients.status missing — apply supabase/migrations/015_pm_execution.sql",
    );
    const payload = missingSlug
      ? missingStatus
        ? base
        : { ...base, status: client.status ?? "active" }
      : withSlug;
    ({ error } = await supabase.from("clients").upsert(payload));
    if (!error) {
      afterClickUpEnqueue();
      return;
    }
  }
  throw error;
}

export async function deleteClientRow(supabase: SupabaseClient, id: string) {
  const { error } = await supabase.from("clients").delete().eq("id", id);
  if (error) throw error;
  afterClickUpEnqueue();
}

export async function upsertProjectRow(
  supabase: SupabaseClient,
  project: Project,
) {
  const mode =
    project.budget_mode === "none" ||
    project.budget_mode === "hours" ||
    project.budget_mode === "amount"
      ? project.budget_mode
      : "hours";

  const payload = {
    id: project.id,
    organization_id: project.organization_id,
    client_id: project.client_id,
    name: project.name,
    slug: project.slug,
    status: project.status,
    priority: project.priority,
    color: project.color,
    start_date: project.start_date,
    end_date: project.end_date,
    budget_hours:
      mode === "hours" ? (project.budget_hours ?? 0) : null,
    budget_amount: mode === "amount" ? project.budget_amount : null,
    budget_mode: mode,
    bill_rate: mode === "hours" ? (project.bill_rate ?? null) : null,
    budget_monthly_reset: mode === "hours" || mode === "amount"
      ? Boolean(project.budget_monthly_reset)
      : false,
    assignment_time_reporting:
      mode === "hours" && Boolean(project.budget_monthly_reset)
        ? Boolean(project.assignment_time_reporting)
        : false,
    notes: project.notes,
    manager_person_id: project.manager_person_id ?? null,
    share_enabled: Boolean(project.share_enabled),
    share_token: project.share_token ?? null,
    hide_from_public_share: Boolean(project.hide_from_public_share),
    sandbox_mode: Boolean(project.sandbox_mode),
    currency: project.currency === "usd" || project.currency === "cad"
      ? project.currency
      : null,
  };

  const missingMonthly = (message: string, code?: string) =>
    /Could not find the 'budget_monthly_reset' column/i.test(message) ||
    (code === "PGRST204" && /budget_monthly_reset/i.test(message));

  const missingShare = (message: string, code?: string) =>
    /Could not find the 'share_(enabled|token)' column/i.test(message) ||
    (code === "PGRST204" && /share_(enabled|token)/i.test(message));

  const missingHideFromShare = (message: string, code?: string) =>
    /Could not find the 'hide_from_public_share' column/i.test(message) ||
    (code === "PGRST204" && /hide_from_public_share/i.test(message));

  const missingSandbox = (message: string, code?: string) =>
    /Could not find the 'sandbox_mode' column/i.test(message) ||
    (code === "PGRST204" && /sandbox_mode/i.test(message));

  const missingAssignmentTime = (message: string, code?: string) =>
    /Could not find the 'assignment_time_reporting' column/i.test(message) ||
    (code === "PGRST204" && /assignment_time_reporting/i.test(message));

  const missingSlug = (message: string, code?: string) =>
    /Could not find the 'slug' column/i.test(message) ||
    (code === "PGRST204" && /slug/i.test(message));

  const missingManager = (message: string, code?: string) =>
    /Could not find the 'manager_person_id' column/i.test(message) ||
    (code === "PGRST204" && /manager_person_id/i.test(message));

  const invalidNoneEnum = (message: string, code?: string) =>
    (code === "22P02" || /invalid input value for enum/i.test(message)) &&
    /budget_mode/i.test(message) &&
    /none/i.test(message);

  const nullHoursNotAllowed = (message: string) =>
    /budget_hours/i.test(message) &&
    (/null value/i.test(message) || /not-null|not null/i.test(message));

  let { error } = await supabase.from("projects").upsert(payload);

  // Retry without assignment_time_reporting if migration 113 is not applied yet.
  if (error && missingAssignmentTime(error.message, error.code)) {
    const { assignment_time_reporting: _a, ...rest } = payload;
    const retry = await supabase.from("projects").upsert(rest);
    if (!retry.error) {
      console.warn(
        "projects.assignment_time_reporting missing — apply supabase/migrations/113_assignment_time_reporting.sql",
      );
      afterClickUpEnqueue();
      return;
    }
    error = retry.error;
  }

  // Retry without sandbox_mode if migration 071 is not applied yet.
  if (error && missingSandbox(error.message, error.code)) {
    const { sandbox_mode: _s, ...rest } = payload;
    const retry = await supabase.from("projects").upsert(rest);
    if (!retry.error) {
      console.warn(
        "projects.sandbox_mode missing — apply supabase/migrations/071_project_sandbox_mode.sql",
      );
      afterClickUpEnqueue();
      return;
    }
    error = retry.error;
  }

  // Retry without hide_from_public_share if migration 042 is not applied yet.
  if (error && missingHideFromShare(error.message, error.code)) {
    const { hide_from_public_share: _h, sandbox_mode: _s, ...rest } = payload;
    const retry = await supabase.from("projects").upsert(rest);
    if (!retry.error) {
      console.warn(
        "projects.hide_from_public_share missing — apply supabase/migrations/042_project_hide_from_public_share.sql",
      );
      afterClickUpEnqueue();
      return;
    }
    error = retry.error;
  }

  // Retry without slug if migration 037 is not applied yet.
  if (error && missingSlug(error.message, error.code)) {
    const { slug: _s, ...rest } = payload;
    const retry = await supabase.from("projects").upsert(rest);
    if (!retry.error) {
      console.warn(
        "projects.slug missing — apply supabase/migrations/037_slugs.sql",
      );
      afterClickUpEnqueue();
      return;
    }
    error = retry.error;
  }

  // Retry without manager_person_id if migration 034 is not applied yet.
  if (error && missingManager(error.message, error.code)) {
    const { manager_person_id: _m, ...rest } = payload;
    const retry = await supabase.from("projects").upsert(rest);
    if (!retry.error) {
      console.warn(
        "projects.manager_person_id missing — apply supabase/migrations/034_project_manager.sql",
      );
      afterClickUpEnqueue();
      return;
    }
    error = retry.error;
  }

  // Retry without share_enabled/share_token if migration 015 is not applied yet.
  if (error && missingShare(error.message, error.code)) {
    const { share_enabled: _se, share_token: _st, ...rest } = payload;
    const retry = await supabase.from("projects").upsert(rest);
    if (!retry.error) {
      console.warn(
        "projects.share_enabled/share_token missing — apply supabase/migrations/015_pm_execution.sql",
      );
      afterClickUpEnqueue();
      return;
    }
    error = retry.error;
  }

  // Retry without budget_monthly_reset if the column is not migrated yet.
  // Never soft-succeed when the user is turning monthly reset ON — that would
  // leave true only in local state and get wiped by a later failed save refresh.
  if (error && missingMonthly(error.message, error.code)) {
    if (payload.budget_monthly_reset) {
      throw new Error(
        "Missing DB column `budget_monthly_reset`. In Supabase SQL Editor run supabase/migrations/010_budget_monthly_reset_fix.sql, then try again.",
      );
    }
    const { budget_monthly_reset: _m, ...rest } = payload;
    const retry = await supabase.from("projects").upsert(rest);
    if (!retry.error) {
      console.warn(
        "projects.budget_monthly_reset missing — apply supabase/migrations/010_budget_monthly_reset_fix.sql",
      );
      afterClickUpEnqueue();
      return;
    }
    error = retry.error;
  }

  // Pre-migration DBs still have budget_hours NOT NULL — store 0 for none/amount.
  if (error && nullHoursNotAllowed(error.message) && mode !== "hours") {
    const retryPayload = {
      ...payload,
      budget_hours: 0,
    };
    if (!payload.budget_monthly_reset) {
      const { budget_monthly_reset: _m, ...rest } = retryPayload;
      const retry = await supabase.from("projects").upsert(rest);
      if (!retry.error) { afterClickUpEnqueue(); return; }
      error = retry.error;
    } else {
      const retry = await supabase.from("projects").upsert(retryPayload);
      if (!retry.error) { afterClickUpEnqueue(); return; }
      error = retry.error;
    }
  }

  // Combined: strip monthly + zero hours for none/amount on older schemas.
  if (
    error &&
    (missingMonthly(error.message, error.code) ||
      nullHoursNotAllowed(error.message)) &&
    mode !== "hours" &&
    !payload.budget_monthly_reset
  ) {
    const retry = await supabase.from("projects").upsert({
      id: payload.id,
      organization_id: payload.organization_id,
      client_id: payload.client_id,
      name: payload.name,
      status: payload.status,
      priority: payload.priority,
      color: payload.color,
      start_date: payload.start_date,
      end_date: payload.end_date,
      budget_hours: 0,
      budget_amount: payload.budget_amount,
      budget_mode: payload.budget_mode,
      notes: payload.notes,
    });
    if (!retry.error) {
      console.warn(
        "projects budget columns partially migrated — apply supabase/migrations/010_budget_monthly_reset_fix.sql",
      );
      afterClickUpEnqueue();
      return;
    }
    error = retry.error;
  }

  if (error && invalidNoneEnum(error.message, error.code)) {
    throw new Error(
      'Budget type "None" needs a DB update. In Supabase SQL Editor run supabase/migrations/010_budget_monthly_reset_fix.sql, then try again.',
    );
  }

  if (error) throw error;
  afterClickUpEnqueue();
}

export async function deleteProjectRow(supabase: SupabaseClient, id: string) {
  const { error } = await supabase.from("projects").delete().eq("id", id);
  if (error) throw error;
  afterClickUpEnqueue();
}

export async function upsertProjectFavoriteRow(
  supabase: SupabaseClient,
  favorite: ProjectFavorite,
) {
  const payload = {
    id: favorite.id,
    organization_id: favorite.organization_id,
    profile_id: favorite.profile_id,
    project_id: favorite.project_id,
    sort_order: favorite.sort_order,
    created_at: favorite.created_at || undefined,
  };
  const { error } = await supabase.from("project_favorites").upsert(payload);
  if (error) {
    if (
      /relation .*project_favorites.* does not exist/i.test(error.message) ||
      error.code === "42P01"
    ) {
      console.warn(
        "project_favorites missing — apply supabase/migrations/049_project_favorites.sql",
      );
      return;
    }
    throw error;
  }
}

export async function deleteProjectFavoriteRow(
  supabase: SupabaseClient,
  id: string,
) {
  const { error } = await supabase
    .from("project_favorites")
    .delete()
    .eq("id", id);
  if (error) {
    if (
      /relation .*project_favorites.* does not exist/i.test(error.message) ||
      error.code === "42P01"
    ) {
      console.warn(
        "project_favorites missing — apply supabase/migrations/049_project_favorites.sql",
      );
      return;
    }
    throw error;
  }
}

/** Persist nav-tab order for the current profile's favorites. */
export async function reorderProjectFavoriteRows(
  supabase: SupabaseClient,
  favorites: ProjectFavorite[],
) {
  for (const favorite of favorites) {
    const { error } = await supabase
      .from("project_favorites")
      .update({ sort_order: favorite.sort_order })
      .eq("id", favorite.id)
      .eq("profile_id", favorite.profile_id);
    if (error) {
      if (
        /relation .*project_favorites.* does not exist/i.test(error.message) ||
        error.code === "42P01"
      ) {
        console.warn(
          "project_favorites missing — apply supabase/migrations/049_project_favorites.sql",
        );
        return;
      }
      throw error;
    }
  }
}

function missingPodsTable(message: string, code?: string): boolean {
  return (
    /relation .*pods.* does not exist/i.test(message) ||
    /relation .*pod_members.* does not exist/i.test(message) ||
    code === "42P01"
  );
}

export async function upsertPodRow(supabase: SupabaseClient, pod: Pod) {
  const { error } = await supabase.from("pods").upsert({
    id: pod.id,
    organization_id: pod.organization_id,
    name: pod.name,
    manager_person_id: pod.manager_person_id,
    sort_order: pod.sort_order,
    updated_at: new Date().toISOString(),
  });
  if (error) {
    if (missingPodsTable(error.message, error.code)) {
      console.warn("pods missing — apply supabase/migrations/052_pods.sql");
      return;
    }
    throw error;
  }
}

export async function deletePodRow(supabase: SupabaseClient, id: string) {
  const { error } = await supabase.from("pods").delete().eq("id", id);
  if (error) {
    if (missingPodsTable(error.message, error.code)) {
      console.warn("pods missing — apply supabase/migrations/052_pods.sql");
      return;
    }
    throw error;
  }
}

function missingOrganizationEmojisTable(message: string, code?: string) {
  return (
    /relation .*organization_emojis.* does not exist/i.test(message) ||
    code === "42P01"
  );
}

export async function upsertOrganizationEmojiRow(
  supabase: SupabaseClient,
  emoji: OrganizationEmoji,
) {
  const { error } = await supabase.from("organization_emojis").upsert({
    id: emoji.id,
    organization_id: emoji.organization_id,
    name: emoji.name,
    attachment_id: emoji.attachment_id,
    created_by_profile_id: emoji.created_by_profile_id,
    created_at: emoji.created_at || new Date().toISOString(),
  });
  if (error) {
    if (missingOrganizationEmojisTable(error.message, error.code)) {
      console.warn(
        "organization_emojis missing — apply supabase/migrations/110_organization_emojis.sql",
      );
      return;
    }
    throw error;
  }
}

export async function deleteOrganizationEmojiRow(
  supabase: SupabaseClient,
  id: string,
) {
  const { error } = await supabase
    .from("organization_emojis")
    .delete()
    .eq("id", id);
  if (error) {
    if (missingOrganizationEmojisTable(error.message, error.code)) {
      console.warn(
        "organization_emojis missing — apply supabase/migrations/110_organization_emojis.sql",
      );
      return;
    }
    throw error;
  }
}

/** Replace membership for a pod (always includes manager when set). */
export async function setPodMembersRows(
  supabase: SupabaseClient,
  podId: string,
  organizationId: string,
  personIds: string[],
) {
  const { error: delErr } = await supabase
    .from("pod_members")
    .delete()
    .eq("pod_id", podId);
  if (delErr) {
    if (missingPodsTable(delErr.message, delErr.code)) {
      console.warn("pods missing — apply supabase/migrations/052_pods.sql");
      return;
    }
    throw delErr;
  }
  const unique = [...new Set(personIds.filter(Boolean))];
  if (unique.length === 0) return;
  const { error } = await supabase.from("pod_members").insert(
    unique.map((person_id) => ({
      pod_id: podId,
      person_id,
      organization_id: organizationId,
    })),
  );
  if (error) {
    if (missingPodsTable(error.message, error.code)) {
      console.warn("pods missing — apply supabase/migrations/052_pods.sql");
      return;
    }
    throw error;
  }
}

/** Upsert a monthly contractor expense line. */
export async function upsertProjectContractorExpenseRow(
  supabase: SupabaseClient,
  row: ProjectContractorExpense,
) {
  const payload = {
    id: row.id,
    organization_id: row.organization_id,
    project_id: row.project_id,
    person_id: row.person_id,
    month_key: row.month_key.slice(0, 10),
    amount: row.amount,
    hours: row.hours ?? 0,
    notes: row.notes ?? "",
    repeat_monthly: Boolean(row.repeat_monthly),
    repeat_end_month: row.repeat_end_month
      ? row.repeat_end_month.slice(0, 10)
      : null,
    created_at: row.created_at || new Date().toISOString(),
    updated_at: new Date().toISOString(),
    created_by_profile_id: row.created_by_profile_id,
  };
  const { error } = await supabase
    .from("project_contractor_expenses")
    .upsert(payload, { onConflict: "id" });
  if (error) {
    if (
      /relation .*project_contractor_expenses.* does not exist/i.test(
        error.message,
      ) ||
      error.code === "42P01"
    ) {
      throw new Error(
        "Missing table project_contractor_expenses. Apply supabase/migrations/093_monthly_amount_reset_contractor_expenses.sql",
      );
    }
    throw error;
  }
}

export async function deleteProjectContractorExpenseRow(
  supabase: SupabaseClient,
  id: string,
) {
  const { error } = await supabase
    .from("project_contractor_expenses")
    .delete()
    .eq("id", id);
  if (error) {
    if (
      /relation .*project_contractor_expenses.* does not exist/i.test(
        error.message,
      ) ||
      error.code === "42P01"
    ) {
      return;
    }
    throw error;
  }
}

/** Replace the explicit team roster for a project (including contractor terms). */
export async function setProjectMembersRows(
  supabase: SupabaseClient,
  projectId: string,
  organizationId: string,
  members: Array<
    Pick<
      ProjectMember,
      | "person_id"
      | "contractor_mode"
      | "contractor_fixed_fee"
      | "contractor_hours"
    >
  > | string[],
) {
  const { error: delErr } = await supabase
    .from("project_members")
    .delete()
    .eq("project_id", projectId);
  if (delErr) {
    if (
      /relation .*project_members.* does not exist/i.test(delErr.message) ||
      delErr.code === "42P01"
    ) {
      console.warn(
        "project_members missing — apply supabase/migrations/026_project_members.sql",
      );
      return;
    }
    throw delErr;
  }

  const normalized = members.map((m) =>
    typeof m === "string"
      ? {
          person_id: m,
          contractor_mode: null as ProjectMember["contractor_mode"],
          contractor_fixed_fee: null as number | null,
          contractor_hours: null as number | null,
        }
      : m,
  );
  const seen = new Set<string>();
  const rows = normalized.filter((m) => {
    if (seen.has(m.person_id)) return false;
    seen.add(m.person_id);
    return true;
  });
  if (rows.length === 0) return;

  const { error: insErr } = await supabase.from("project_members").insert(
    rows.map((m) => ({
      project_id: projectId,
      person_id: m.person_id,
      organization_id: organizationId,
      contractor_mode: m.contractor_mode,
      contractor_fixed_fee: m.contractor_fixed_fee,
      contractor_hours: m.contractor_hours,
    })),
  );
  if (insErr) {
    // Older schemas without contractor columns — retry bare roster.
    if (
      /contractor_/i.test(insErr.message) ||
      (insErr.code === "PGRST204" && /contractor_/i.test(insErr.message))
    ) {
      console.warn(
        "project_members contractor columns missing — apply supabase/migrations/072_contractor_people_and_terms.sql",
      );
      const retry = await supabase.from("project_members").insert(
        rows.map((m) => ({
          project_id: projectId,
          person_id: m.person_id,
          organization_id: organizationId,
        })),
      );
      if (retry.error) throw retry.error;
      return;
    }
    throw insErr;
  }
}

export async function upsertPersonRow(
  supabase: SupabaseClient,
  person: Person,
) {
  const payload = {
    id: person.id,
    organization_id: person.organization_id,
    profile_id: person.profile_id,
    name: person.name,
    email: person.email || null,
    role_title: person.role_title,
    department: person.department,
    office: person.office,
    capacity_hours_week: person.capacity_hours_week,
    work_weekdays: normalizeWorkWeekdays(person.work_weekdays),
    cost_rate: person.cost_rate,
    timezone: person.timezone,
    holiday_calendar_id: person.holiday_calendar_id,
    avatar_url: person.avatar_url,
    avatar_attachment_id: person.avatar_attachment_id,
    hide_from_schedule: Boolean(person.hide_from_schedule),
    hide_from_utilization: Boolean(person.hide_from_utilization),
    is_contractor: Boolean(person.is_contractor),
    avatar_color: person.avatar_color || null,
    currency:
      person.currency === "usd" || person.currency === "cad"
        ? person.currency
        : null,
  };
  // R2 avatars: attachment id is source of truth; don't write ephemeral signed URLs.
  if (payload.avatar_attachment_id) {
    payload.avatar_url = null;
  }
  const { error } = await supabase.from("people").upsert(payload);
  if (!error) return;

  const missingEmailCol =
    /Could not find the 'email' column/i.test(error.message) ||
    (error.code === "PGRST204" && /email/i.test(error.message));
  const missingCalCol =
    /Could not find the 'holiday_calendar_id' column/i.test(error.message) ||
    (error.code === "PGRST204" && /holiday_calendar_id/i.test(error.message));
  const missingAvatarCol =
    /Could not find the 'avatar_url' column/i.test(error.message) ||
    (error.code === "PGRST204" && /avatar_url/i.test(error.message));
  const missingHideCol =
    /Could not find the 'hide_from_schedule' column/i.test(error.message) ||
    (error.code === "PGRST204" && /hide_from_schedule/i.test(error.message));
  const missingColorCol =
    /Could not find the 'avatar_color' column/i.test(error.message) ||
    (error.code === "PGRST204" && /avatar_color/i.test(error.message));
  const missingContractorCols =
    /Could not find the '(is_contractor|hide_from_utilization)' column/i.test(
      error.message,
    ) ||
    (error.code === "PGRST204" &&
      /(is_contractor|hide_from_utilization)/i.test(error.message));
  const missingWorkWeekdaysCol =
    /Could not find the 'work_weekdays' column/i.test(error.message) ||
    (error.code === "PGRST204" && /work_weekdays/i.test(error.message));

  if (
    missingEmailCol ||
    missingCalCol ||
    missingAvatarCol ||
    missingHideCol ||
    missingColorCol ||
    missingContractorCols ||
    missingWorkWeekdaysCol
  ) {
    const {
      email: _e,
      holiday_calendar_id: _c,
      avatar_url: _a,
      hide_from_schedule: _h,
      hide_from_utilization: _hu,
      is_contractor: _ic,
      avatar_color: _ac,
      work_weekdays: _ww,
      ...rest
    } = payload;
    const retryPayload = {
      ...rest,
      ...(missingEmailCol ? {} : { email: payload.email }),
      ...(missingCalCol
        ? {}
        : { holiday_calendar_id: payload.holiday_calendar_id }),
      ...(missingAvatarCol ? {} : { avatar_url: payload.avatar_url }),
      ...(missingHideCol
        ? {}
        : { hide_from_schedule: payload.hide_from_schedule }),
      ...(missingContractorCols
        ? {}
        : {
            hide_from_utilization: payload.hide_from_utilization,
            is_contractor: payload.is_contractor,
          }),
      ...(missingColorCol ? {} : { avatar_color: payload.avatar_color }),
      ...(missingWorkWeekdaysCol
        ? {}
        : { work_weekdays: payload.work_weekdays }),
    };
    const retry = await supabase.from("people").upsert(retryPayload);
    if (retry.error) throw retry.error;
    if (missingCalCol) {
      console.warn(
        "people.holiday_calendar_id missing — apply supabase/migrations/008_holiday_calendars.sql",
      );
    }
    if (missingEmailCol) {
      console.warn(
        "people.email column missing — ran upsert without it. Apply supabase/migrations/004_people_email.sql",
      );
    }
    if (missingAvatarCol) {
      console.warn(
        "people.avatar_url missing — apply supabase/migrations/019_people_avatar_url.sql",
      );
    }
    if (missingHideCol || missingColorCol) {
      console.warn(
        "people hide_from_schedule/avatar_color missing — apply supabase/migrations/053_people_schedule_avatar_pm_edit.sql",
      );
    }
    if (missingContractorCols) {
      console.warn(
        "people contractor columns missing — apply supabase/migrations/072_contractor_people_and_terms.sql",
      );
    }
    return;
  }

  throw error;
}

export async function deletePersonRow(supabase: SupabaseClient, id: string) {
  const { error } = await supabase
    .from("people")
    .update({
      deleted_at: new Date().toISOString(),
      profile_id: null,
      name: "Deleted user",
      email: "",
      avatar_url: null,
      avatar_attachment_id: null,
      hide_from_schedule: true,
      hide_from_utilization: true,
    })
    .eq("id", id);
  if (error) throw error;
}

/** Avatar-only update — members can use this via people_update_self RLS. */
export async function updatePersonAvatarRow(
  supabase: SupabaseClient,
  personId: string,
  avatarUrl: string | null,
  avatarAttachmentId?: string | null,
) {
  const payload: {
    avatar_url: string | null;
    avatar_attachment_id?: string | null;
  } = {
    // Never persist short-lived R2 signed URLs; display code re-signs from attachment id.
    avatar_url: avatarAttachmentId ? null : avatarUrl,
  };
  if (avatarAttachmentId !== undefined) {
    payload.avatar_attachment_id = avatarAttachmentId;
  }
  const { error } = await supabase
    .from("people")
    .update(payload)
    .eq("id", personId);
  if (error) throw error;
}

export async function upsertAssignmentRow(
  supabase: SupabaseClient,
  assignment: Assignment,
) {
  const payload = {
    id: assignment.id,
    organization_id: assignment.organization_id,
    person_id: assignment.person_id,
    project_id: assignment.project_id,
    start_date: assignment.start_date,
    end_date: assignment.end_date,
    hours_per_day: assignment.hours_per_day,
    allocation_pct: assignment.allocation_pct,
    status: assignment.status,
    notes: assignment.notes,
    recurrence: assignment.recurrence ?? "none",
    recurrence_end_date: assignment.recurrence_end_date,
    recurrence_exceptions: assignment.recurrence_exceptions ?? [],
    created_at: assignment.created_at || undefined,
    edited_at: assignment.edited_at,
    edited_by_profile_id: assignment.edited_by_profile_id,
  };
  const { error } = await supabase.from("assignments").upsert(payload);
  if (!error) return;

  const missingCols =
    /Could not find the '(edited_at|edited_by_profile_id)' column/i.test(
      error.message,
    ) ||
    (error.code === "PGRST204" &&
      /(edited_at|edited_by_profile_id)/i.test(error.message));
  if (missingCols) {
    const {
      edited_at: _e,
      edited_by_profile_id: _b,
      ...rest
    } = payload;
    const retry = await supabase.from("assignments").upsert(rest);
    if (retry.error) throw retry.error;
    console.warn(
      "assignments.edited_at/edited_by_profile_id missing — apply supabase/migrations/056_assignment_edit_audit.sql",
    );
    return;
  }
  throw error;
}

export async function deleteAssignmentRow(
  supabase: SupabaseClient,
  id: string,
) {
  const { error } = await supabase.from("assignments").delete().eq("id", id);
  if (error) throw error;
}

/** Clear reporting-tracked project data when enabling sandbox (milestones). Schedule assignments are kept. */
export async function clearProjectSandboxTrackedDataRows(
  supabase: SupabaseClient,
  projectId: string,
) {
  const { error: msErr } = await supabase
    .from("milestones")
    .delete()
    .eq("project_id", projectId);
  if (msErr) throw msErr;
}

export async function upsertMilestoneRow(
  supabase: SupabaseClient,
  milestone: Milestone,
) {
  const payload = {
    id: milestone.id,
    organization_id: milestone.organization_id,
    project_id: milestone.project_id,
    name: milestone.name,
    start_date: milestone.start_date,
    due_date: milestone.due_date,
    status: milestone.status,
    client_approved: Boolean(milestone.client_approved),
    sort_order: milestone.sort_order,
    approval_enabled: Boolean(milestone.approval_enabled),
    approval_name: milestone.approval_name ?? "",
    approval_email: milestone.approval_email ?? "",
    essential_kind: milestone.essential_kind,
    essential_label: milestone.essential_label ?? "",
    essential_url: milestone.essential_url ?? "",
    approved_by_name: milestone.approved_by_name,
    approved_at: milestone.approved_at,
    approved_by_client: Boolean(milestone.approved_by_client),
  };
  const { error } = await supabase.from("milestones").upsert(payload);
  if (!error) { afterClickUpEnqueue(); return; }

  const missingApproved =
    /Could not find the 'client_approved' column/i.test(error.message) ||
    (error.code === "PGRST204" && /client_approved/i.test(error.message));
  const missingSort =
    /Could not find the 'sort_order' column/i.test(error.message) ||
    (error.code === "PGRST204" && /sort_order/i.test(error.message));
  const missingStart =
    /Could not find the 'start_date' column/i.test(error.message) ||
    (error.code === "PGRST204" && /start_date/i.test(error.message));
  const missingApproval =
    /Could not find the 'approval_enabled' column/i.test(error.message) ||
    /approval_name|approval_email|essential_kind|approved_by/i.test(
      error.message,
    ) ||
    (error.code === "PGRST204" &&
      /approval_|essential_|approved_by/i.test(error.message));

  if (missingApproved || missingSort || missingStart || missingApproval) {
    const rest = { ...payload } as Record<string, unknown>;
    if (missingApproved) delete rest.client_approved;
    if (missingSort) delete rest.sort_order;
    if (missingStart) delete rest.start_date;
    if (missingApproval) {
      delete rest.approval_enabled;
      delete rest.approval_name;
      delete rest.approval_email;
      delete rest.essential_kind;
      delete rest.essential_label;
      delete rest.essential_url;
      delete rest.approved_by_name;
      delete rest.approved_at;
      delete rest.approved_by_client;
    }
    const retry = await supabase.from("milestones").upsert(rest);
    if (!retry.error) {
      if (missingApproved) {
        console.warn(
          "milestones.client_approved missing — apply supabase/migrations/015_pm_execution.sql",
        );
      }
      if (missingSort) {
        console.warn(
          "milestones.sort_order missing — apply supabase/migrations/018_milestone_sort_order.sql",
        );
      }
      if (missingStart) {
        console.warn(
          "milestones.start_date missing — apply supabase/migrations/025_assets_milestones_mentions.sql",
        );
      }
      if (missingApproval) {
        console.warn(
          "milestones approval columns missing — apply supabase/migrations/062_milestone_client_approval.sql",
        );
      }
      afterClickUpEnqueue();
      return;
    }
    throw retry.error;
  }
  throw error;
}

export async function deleteMilestoneRow(
  supabase: SupabaseClient,
  id: string,
) {
  const { error } = await supabase.from("milestones").delete().eq("id", id);
  if (error) throw error;
  afterClickUpEnqueue();
}

export async function upsertLeaveRow(
  supabase: SupabaseClient,
  leave: LeaveDay,
) {
  const payload = {
    id: leave.id,
    organization_id: leave.organization_id,
    person_id: leave.person_id,
    date: leave.date,
    kind: leave.kind,
    status: leave.status,
    hours_per_day: leave.hours_per_day,
    notes: leave.notes ?? "",
  };
  const { error } = await supabase.from("leave_days").upsert(payload);
  if (!error) return;

  const missingCols =
    /Could not find the '(hours_per_day|notes)' column/i.test(error.message) ||
    (error.code === "PGRST204" &&
      /(hours_per_day|notes)/i.test(error.message));
  if (missingCols) {
    const { hours_per_day: _h, notes: _n, ...rest } = payload;
    const retry = await supabase.from("leave_days").upsert(rest);
    if (retry.error) throw retry.error;
    console.warn(
      "leave_days.hours_per_day/notes missing — apply supabase/migrations/012_leave_hours_notes.sql",
    );
    return;
  }
  throw error;
}

export async function deleteLeaveRow(supabase: SupabaseClient, id: string) {
  const { error } = await supabase.from("leave_days").delete().eq("id", id);
  if (error) throw error;
}

export async function upsertHolidayCalendarRow(
  supabase: SupabaseClient,
  calendar: HolidayCalendar,
) {
  const { error } = await supabase.from("holiday_calendars").upsert({
    id: calendar.id,
    organization_id: calendar.organization_id,
    name: calendar.name,
    region: calendar.region,
  });
  if (error) throw error;
}

export async function deleteHolidayCalendarRow(
  supabase: SupabaseClient,
  id: string,
) {
  const { error } = await supabase.from("holiday_calendars").delete().eq("id", id);
  if (error) throw error;
}

export async function upsertHolidayCalendarDayRow(
  supabase: SupabaseClient,
  day: HolidayCalendarDay,
) {
  const { error } = await supabase.from("holiday_calendar_days").upsert({
    id: day.id,
    organization_id: day.organization_id,
    calendar_id: day.calendar_id,
    date: day.date,
    name: day.name,
  });
  if (error) throw error;
}

export async function deleteHolidayCalendarDayRow(
  supabase: SupabaseClient,
  id: string,
) {
  const { error } = await supabase
    .from("holiday_calendar_days")
    .delete()
    .eq("id", id);
  if (error) throw error;
}

/** Upsert statutory leave days for people assigned to a calendar. */
export async function applyHolidayCalendarLeave(
  supabase: SupabaseClient,
  args: {
    organizationId: string;
    calendarId: string;
    personIds: string[];
    days: { date: string; name: string }[];
    newLeaveId: () => string;
  },
): Promise<LeaveDay[]> {
  const rows: LeaveDay[] = [];
  for (const personId of args.personIds) {
    for (const day of args.days) {
      rows.push({
        id: args.newLeaveId(),
        organization_id: args.organizationId,
        person_id: personId,
        date: day.date,
        kind: "holiday",
        status: "approved",
        hours_per_day: null,
        notes: day.name || "",
      });
    }
  }
  if (rows.length === 0) return [];

  // Upsert by (person_id, date) — fetch existing then merge ids.
  const { data: existing, error: existingError } = await supabase
    .from("leave_days")
    .select("id, person_id, date")
    .eq("organization_id", args.organizationId)
    .in("person_id", args.personIds);
  if (existingError) throw existingError;

  const byKey = new Map(
    (existing ?? []).map((r) => [`${r.person_id}|${r.date}`, String(r.id)]),
  );
  const payload = rows.map((r) => {
    const key = `${r.person_id}|${r.date}`;
    const id = byKey.get(key) ?? r.id;
    return {
      id,
      organization_id: r.organization_id,
      person_id: r.person_id,
      date: r.date,
      kind: "holiday" as const,
      status: "approved" as const,
      hours_per_day: r.hours_per_day,
      notes: r.notes,
    };
  });

  const { error } = await supabase.from("leave_days").upsert(payload);
  if (error) throw error;
  return payload.map((p) => ({
    id: p.id,
    organization_id: p.organization_id,
    person_id: p.person_id,
    date: p.date,
    kind: p.kind,
    status: p.status,
    hours_per_day: p.hours_per_day,
    notes: p.notes,
  }));
}

export async function upsertProjectAssetRow(
  supabase: SupabaseClient,
  asset: ProjectAsset,
) {
  const { error } = await supabase.from("project_assets").upsert({
    id: asset.id,
    organization_id: asset.organization_id,
    project_id: asset.project_id,
    kind: asset.kind,
    label: asset.label,
    url: asset.url,
    body: asset.body,
    sort_order: asset.sort_order,
    hide_from_client: Boolean(asset.hide_from_client),
  });
  if (!error) return;

  const missingHide =
    /Could not find the 'hide_from_client' column/i.test(error.message) ||
    (error.code === "PGRST204" && /hide_from_client/i.test(error.message));
  if (missingHide) {
    const { hide_from_client: _, ...rest } = {
      id: asset.id,
      organization_id: asset.organization_id,
      project_id: asset.project_id,
      kind: asset.kind,
      label: asset.label,
      url: asset.url,
      body: asset.body,
      sort_order: asset.sort_order,
      hide_from_client: Boolean(asset.hide_from_client),
    };
    void _;
    const retry = await supabase.from("project_assets").upsert(rest);
    if (!retry.error) {
      console.warn(
        "project_assets.hide_from_client missing — apply supabase/migrations/025_assets_milestones_mentions.sql",
      );
      return;
    }
    throw retry.error;
  }
  throw error;
}

export async function deleteProjectAssetRow(
  supabase: SupabaseClient,
  id: string,
) {
  const { error } = await supabase.from("project_assets").delete().eq("id", id);
  if (error) throw error;
}

export async function upsertTaskListRow(
  supabase: SupabaseClient,
  list: TaskList,
) {
  const payload = {
    id: list.id,
    organization_id: list.organization_id,
    project_id: list.project_id,
    milestone_id: list.milestone_id,
    name: list.name,
    color: list.color,
    sort_order: list.sort_order,
    archived: list.archived,
    hide_from_client: Boolean(list.hide_from_client),
    gantt_enabled: Boolean(list.gantt_enabled),
    start_date: list.start_date,
    end_date: list.end_date,
  };
  let { error } = await supabase.from("task_lists").upsert(payload);
  if (
    error &&
    (/gantt_enabled|start_date|end_date/i.test(error.message) ||
      (error.code === "PGRST204" &&
        /gantt_enabled|start_date|end_date/i.test(error.message)))
  ) {
    const {
      gantt_enabled: _g,
      start_date: _s,
      end_date: _e,
      ...withoutGantt
    } = payload;
    ({ error } = await supabase.from("task_lists").upsert(withoutGantt));
    if (!error) {
      console.warn(
        "task_lists gantt columns missing — apply supabase/migrations/073_task_list_gantt.sql",
      );
    }
  }
  if (
    error &&
    (/hide_from_client/i.test(error.message) ||
      (error.code === "PGRST204" && /hide_from_client/i.test(error.message)))
  ) {
    const { hide_from_client: _dropHide, ...withoutHide } = payload;
    ({ error } = await supabase.from("task_lists").upsert(withoutHide));
    if (!error) {
      console.warn(
        "task_lists.hide_from_client missing — apply supabase/migrations/062_milestone_client_approval.sql",
      );
    }
  }
  if (error && /archived/i.test(error.message)) {
    const {
      archived: _drop,
      hide_from_client: _dropHide,
      gantt_enabled: _g,
      start_date: _s,
      end_date: _e,
      ...legacy
    } = payload;
    ({ error } = await supabase.from("task_lists").upsert(legacy));
    if (!error) {
      console.warn(
        "task_lists.archived missing — apply supabase/migrations/040_task_list_archived.sql",
      );
    }
  }
  if (error) throw error;
  afterClickUpEnqueue();
}

export async function deleteTaskListRow(supabase: SupabaseClient, id: string) {
  const { error } = await supabase.from("task_lists").delete().eq("id", id);
  if (error) throw error;
  afterClickUpEnqueue();
}

export async function moveTaskListRow(
  supabase: SupabaseClient,
  listId: string,
  targetProjectId: string,
): Promise<void> {
  const { error } = await supabase.rpc("move_task_list", {
    p_list_id: listId,
    p_target_project_id: targetProjectId,
  });
  if (!error) {
    afterClickUpEnqueue();
    return;
  }
  if (
    /function .*move_task_list.* does not exist/i.test(error.message) ||
    error.code === "42883"
  ) {
    console.warn(
      "move_task_list missing — apply supabase/migrations/101_move_task_list.sql",
    );
    return;
  }
  throw error;
}

export async function upsertTaskRow(supabase: SupabaseClient, task: Task) {
  // Prefer UPDATE first: members only have UPDATE RLS (assigned tasks), and
  // PostgREST upsert requires INSERT which members lack — that caused status
  // to flip locally then bounce back after refreshSupabase on error.
  const payload = {
    id: task.id,
    organization_id: task.organization_id,
    project_id: task.project_id,
    list_id: task.list_id,
    parent_id: task.parent_id,
    assignee_person_id: task.assignee_person_id,
    title: task.title,
    is_divider: Boolean(task.is_divider),
    is_client_review: Boolean(task.is_client_review),
    status: task.status,
    start_date: task.start_date,
    due_date: task.due_date,
    notes: task.notes,
    sort_order: task.sort_order,
    created_at: task.created_at,
    created_by_profile_id: task.created_by_profile_id,
    edited_at: task.edited_at,
    edited_by_profile_id: task.edited_by_profile_id,
    status_changed_at: task.status_changed_at,
    status_changed_by_profile_id: task.status_changed_by_profile_id,
    assignee_notified_at: task.assignee_notified_at,
  };
  const { data, error: updateError } = await supabase
    .from("tasks")
    .update(payload)
    .eq("id", task.id)
    .select("id");
  if (
    updateError &&
    (/is_client_review/i.test(updateError.message) ||
      (updateError.code === "PGRST204" &&
        /is_client_review/i.test(updateError.message)))
  ) {
    const { is_client_review: _cr, ...withoutCr } = payload;
    const retry = await supabase
      .from("tasks")
      .update(withoutCr)
      .eq("id", task.id)
      .select("id");
    if (!retry.error && retry.data && retry.data.length > 0) {
      console.warn(
        "tasks.is_client_review missing — apply supabase/migrations/074_task_client_review.sql",
      );
      afterClickUpEnqueue();
      return;
    }
    if (retry.error) throw retry.error;
  } else if (
    updateError &&
    /assignee_notified_at/i.test(updateError.message)
  ) {
    const { assignee_notified_at: _n, ...withoutNotified } = payload;
    const retry = await supabase
      .from("tasks")
      .update(withoutNotified)
      .eq("id", task.id)
      .select("id");
    if (!retry.error && retry.data && retry.data.length > 0) {
      console.warn(
        "tasks.assignee_notified_at missing — apply supabase/migrations/105_task_assigned_notify.sql",
      );
      afterClickUpEnqueue();
      return;
    }
    if (retry.error) throw retry.error;
  } else if (updateError) {
    throw updateError;
  } else if (data && data.length > 0) {
    afterClickUpEnqueue();
    return;
  }

  let { error } = await supabase.from("tasks").insert(payload);
  if (
    error &&
    (/is_client_review/i.test(error.message) ||
      (error.code === "PGRST204" && /is_client_review/i.test(error.message)))
  ) {
    const { is_client_review: _cr, ...withoutCr } = payload;
    ({ error } = await supabase.from("tasks").insert(withoutCr));
    if (!error) {
      console.warn(
        "tasks.is_client_review missing — apply supabase/migrations/074_task_client_review.sql",
      );
    }
  }
  if (
    error &&
    (/is_divider/i.test(error.message) ||
      (error.code === "PGRST204" && /is_divider/i.test(error.message)))
  ) {
    const { is_divider: _d, is_client_review: _cr, ...legacy } = payload;
    ({ error } = await supabase.from("tasks").insert(legacy));
    if (!error) {
      console.warn(
        "tasks.is_divider missing — apply supabase/migrations/066_task_dividers.sql",
      );
    }
  }
  if (
    error &&
    /assignee_notified_at/i.test(error.message)
  ) {
    const { assignee_notified_at: _n, ...withoutNotified } = payload;
    ({ error } = await supabase.from("tasks").insert(withoutNotified));
    if (!error) {
      console.warn(
        "tasks.assignee_notified_at missing — apply supabase/migrations/105_task_assigned_notify.sql",
      );
    }
  }
  if (error) throw error;
  afterClickUpEnqueue();
}

export async function deleteTaskRow(supabase: SupabaseClient, id: string) {
  const { error } = await supabase.from("tasks").delete().eq("id", id);
  if (error) throw error;
  afterClickUpEnqueue();
}

export async function upsertTaskCommentRow(
  supabase: SupabaseClient,
  comment: TaskComment,
) {
  const parentId = comment.parent_comment_id?.trim() || null;
  if (parentId) {
    const { data: parentRow, error: parentError } = await supabase
      .from("task_comments")
      .select("id, task_id, organization_id, parent_comment_id")
      .eq("id", parentId)
      .maybeSingle();
    if (parentError) throw parentError;
    if (!parentRow) {
      throw new Error("Parent comment not found");
    }
    if (
      String(parentRow.task_id) !== comment.task_id ||
      String(parentRow.organization_id) !== comment.organization_id
    ) {
      throw new Error("Parent comment must belong to the same task");
    }
    if (parentRow.parent_comment_id) {
      throw new Error("Cannot reply to a reply (one-level threads only)");
    }
  }

  const payload = {
    id: comment.id,
    organization_id: comment.organization_id,
    task_id: comment.task_id,
    parent_comment_id: parentId,
    author_profile_id: comment.author_profile_id,
    body: comment.body,
    created_at: comment.created_at,
    updated_at: comment.updated_at,
  };
  let { error } = await supabase.from("task_comments").upsert(payload);
  if (error && /updated_at/i.test(error.message)) {
    const { updated_at: _drop, ...legacy } = payload;
    ({ error } = await supabase.from("task_comments").upsert(legacy));
    if (!error) {
      console.warn(
        "task_comments.updated_at missing — apply supabase/migrations/029_task_comment_update.sql",
      );
    }
  }
  if (error && /parent_comment_id/i.test(error.message)) {
    const { parent_comment_id: _dropParent, ...withoutParent } = payload;
    ({ error } = await supabase.from("task_comments").upsert(withoutParent));
    if (!error) {
      console.warn(
        "task_comments.parent_comment_id missing — apply supabase/migrations/129_task_comment_parent.sql",
      );
    }
  }
  if (error) throw error;

  const ids = [...new Set(comment.mentioned_person_ids ?? [])];
  const idSet = new Set(ids);

  const existingMentionsRes = await supabase
    .from("task_comment_mentions")
    .select("person_id")
    .eq("comment_id", comment.id);
  if (existingMentionsRes.error) {
    if (
      /relation .*task_comment_mentions.* does not exist/i.test(
        existingMentionsRes.error.message,
      ) ||
      existingMentionsRes.error.code === "42P01"
    ) {
      console.warn(
        "task_comment_mentions missing — apply supabase/migrations/025_assets_milestones_mentions.sql",
      );
      return;
    }
    throw existingMentionsRes.error;
  }

  const existingMentioned = new Set(
    (existingMentionsRes.data ?? []).map((r) => String(r.person_id)),
  );
  const mentionsToRemove = [...existingMentioned].filter((id) => !idSet.has(id));
  const mentionsToAdd = ids.filter((id) => !existingMentioned.has(id));

  if (mentionsToRemove.length > 0) {
    const { error: delErr } = await supabase
      .from("task_comment_mentions")
      .delete()
      .eq("comment_id", comment.id)
      .in("person_id", mentionsToRemove);
    if (delErr) throw delErr;
  }
  if (mentionsToAdd.length > 0) {
    const { error: insErr } = await supabase
      .from("task_comment_mentions")
      .insert(
        mentionsToAdd.map((person_id) => ({
          comment_id: comment.id,
          person_id,
          organization_id: comment.organization_id,
        })),
      );
    if (insErr) throw insErr;
  }

  if (ids.length === 0) {
    await supabase
      .from("mention_unreads")
      .delete()
      .eq("comment_id", comment.id);
    afterClickUpEnqueue();
    return;
  }

  const existingRes = await supabase
    .from("mention_unreads")
    .select("person_id")
    .eq("comment_id", comment.id);
  if (
    existingRes.error &&
    (/relation .*mention_unreads.* does not exist/i.test(
      existingRes.error.message,
    ) ||
      existingRes.error.code === "42P01")
  ) {
    console.warn(
      "mention_unreads missing — apply supabase/migrations/044_notification_unreads.sql",
    );
    afterClickUpEnqueue();
    return;
  }
  if (existingRes.error) throw existingRes.error;

  const existing = new Set(
    (existingRes.data ?? []).map((r) => String(r.person_id)),
  );
  const { toAdd, toRemove } = mentionUnreadSyncPlan({
    currentPersonIds: ids,
    existingUnreadPersonIds: existing,
    newlyMentionedPersonIds: mentionsToAdd,
  });

  if (toRemove.length > 0) {
    const { error: delUnreadErr } = await supabase
      .from("mention_unreads")
      .delete()
      .eq("comment_id", comment.id)
      .in("person_id", toRemove);
    if (delUnreadErr) throw delUnreadErr;
  }
  if (toAdd.length > 0) {
    const { error: addUnreadErr } = await supabase
      .from("mention_unreads")
      .insert(
        toAdd.map((person_id) => ({
          comment_id: comment.id,
          person_id,
          organization_id: comment.organization_id,
        })),
      );
    if (addUnreadErr) throw addUnreadErr;
  }
  afterClickUpEnqueue();
}

export async function deleteTaskCommentRow(
  supabase: SupabaseClient,
  id: string,
) {
  const { error } = await supabase.from("task_comments").delete().eq("id", id);
  if (error) throw error;
  afterClickUpEnqueue();
}

export async function toggleTaskCommentReactionRow(
  supabase: SupabaseClient,
  input: {
    comment_id: string;
    organization_id: string;
    profile_id: string;
    emoji: string;
    active: boolean;
  },
) {
  if (input.active) {
    const { error } = await supabase.from("task_comment_reactions").upsert({
      comment_id: input.comment_id,
      organization_id: input.organization_id,
      profile_id: input.profile_id,
      emoji: input.emoji,
    });
    if (error) {
      if (
        /relation .*task_comment_reactions.* does not exist/i.test(error.message) ||
        error.code === "42P01"
      ) {
        console.warn(
          "task_comment_reactions missing — apply supabase/migrations/036_task_comment_reactions.sql",
        );
        return;
      }
      throw error;
    }
    return;
  }
  const { error } = await supabase
    .from("task_comment_reactions")
    .delete()
    .eq("comment_id", input.comment_id)
    .eq("profile_id", input.profile_id)
    .eq("emoji", input.emoji);
  if (error) {
    if (
      /relation .*task_comment_reactions.* does not exist/i.test(error.message) ||
      error.code === "42P01"
    ) {
      console.warn(
        "task_comment_reactions missing — apply supabase/migrations/036_task_comment_reactions.sql",
      );
      return;
    }
    throw error;
  }
}

export async function upsertBulletinRow(
  supabase: SupabaseClient,
  bulletin: Bulletin,
) {
  const payload = {
    id: bulletin.id,
    organization_id: bulletin.organization_id,
    project_id: bulletin.project_id,
    task_id: bulletin.task_id,
    milestone_id: bulletin.milestone_id,
    title: bulletin.title,
    body: bulletin.body,
    pinned: bulletin.pinned,
    audience: bulletin.audience,
    audience_person_ids: bulletin.audience_person_ids,
    audience_pod_ids: bulletin.audience_pod_ids,
    tone: bulletin.tone === "success" ? "success" : "default",
    created_by_profile_id: bulletin.created_by_profile_id,
    created_at: bulletin.created_at,
  };
  const { error } = await supabase.from("bulletins").upsert(payload);
  if (!error) return;

  const missingLinkCols =
    /Could not find the '(task_id|milestone_id)' column/i.test(error.message) ||
    (error.code === "PGRST204" &&
      /(task_id|milestone_id)/i.test(error.message));
  if (missingLinkCols) {
    const { task_id: _t, milestone_id: _m, ...withoutLinks } = payload;
    const retryLinks = await supabase.from("bulletins").upsert(withoutLinks);
    if (!retryLinks.error) {
      console.warn(
        "bulletins.task_id/milestone_id missing — apply supabase/migrations/078_bulletin_link_targets.sql",
      );
      return;
    }
  }

  const missingTone =
    /Could not find the 'tone' column/i.test(error.message) ||
    (error.code === "PGRST204" && /tone/i.test(error.message));
  if (missingTone) {
    const { tone: _tone, task_id: _t, milestone_id: _m, ...withoutTone } =
      payload;
    const retryTone = await supabase.from("bulletins").upsert(withoutTone);
    if (!retryTone.error) {
      console.warn(
        "bulletins.tone missing — apply supabase/migrations/062_milestone_client_approval.sql",
      );
      return;
    }
  }

  const missingPods =
    /Could not find the 'audience_pod_ids'/i.test(error.message) ||
    (error.code === "PGRST204" && /audience_pod_ids/i.test(error.message));
  if (missingPods) {
    const { audience_pod_ids: _pods, tone: _tone, task_id: _t, milestone_id: _m, ...withoutPods } =
      payload;
    const retryPods = await supabase.from("bulletins").upsert(withoutPods);
    if (!retryPods.error) {
      console.warn(
        "bulletins.audience_pod_ids missing — apply supabase/migrations/059_bulletin_audience_pods.sql",
      );
      return;
    }
  }

  const missingAudience =
    /Could not find the 'audience'/i.test(error.message) ||
    /audience_person_ids/i.test(error.message) ||
    /audience_pod_ids/i.test(error.message) ||
    (error.code === "PGRST204" && /audience/i.test(error.message));
  if (missingAudience) {
    const {
      audience: _a,
      audience_person_ids: _ids,
      audience_pod_ids: _pods,
      tone: _tone,
      ...rest
    } = payload;
    const retry = await supabase.from("bulletins").upsert(rest);
    if (retry.error) throw retry.error;
    console.warn(
      "bulletins.audience missing — apply supabase/migrations/020_bulletin_audience.sql",
    );
    return;
  }

  throw error;
}

export async function deleteBulletinRow(supabase: SupabaseClient, id: string) {
  const { error } = await supabase.from("bulletins").delete().eq("id", id);
  if (error) throw error;
}

/** Seed unread inbox rows for bulletin recipients (create only). */
export async function seedBulletinUnreadRows(
  supabase: SupabaseClient,
  rows: {
    bulletin_id: string;
    profile_id: string;
    organization_id: string;
  }[],
): Promise<boolean> {
  if (rows.length === 0) return true;
  const { error } = await supabase.from("bulletin_unreads").upsert(rows, {
    onConflict: "bulletin_id,profile_id",
    ignoreDuplicates: true,
  });
  if (!error) return true;
  if (
    /relation .*bulletin_unreads.* does not exist/i.test(error.message) ||
    error.code === "42P01"
  ) {
    console.warn(
      "bulletin_unreads missing — apply supabase/migrations/044_notification_unreads.sql",
    );
    return false;
  }
  throw error;
}

/** Hide a bulletin from this profile's board (and clear unread). */
export async function upsertBulletinDismissalRow(
  supabase: SupabaseClient,
  row: {
    bulletin_id: string;
    profile_id: string;
    organization_id: string;
  },
): Promise<boolean> {
  const { error } = await supabase.from("bulletin_dismissals").upsert(row, {
    onConflict: "bulletin_id,profile_id",
  });
  if (!error) return true;
  if (
    /relation .*bulletin_dismissals.* does not exist/i.test(error.message) ||
    error.code === "42P01"
  ) {
    console.warn(
      "bulletin_dismissals missing — apply supabase/migrations/067_bulletin_dismissals.sql",
    );
    return false;
  }
  throw error;
}

/** Dismiss = delete from unread inbox. */
export async function deleteBulletinUnreadRow(
  supabase: SupabaseClient,
  row: {
    bulletin_id: string;
    profile_id: string;
  },
): Promise<boolean> {
  const { error } = await supabase
    .from("bulletin_unreads")
    .delete()
    .eq("bulletin_id", row.bulletin_id)
    .eq("profile_id", row.profile_id);
  if (!error) return true;
  if (
    /relation .*bulletin_unreads.* does not exist/i.test(error.message) ||
    error.code === "42P01"
  ) {
    console.warn(
      "bulletin_unreads missing — apply supabase/migrations/044_notification_unreads.sql",
    );
    return false;
  }
  throw error;
}

/** Dismiss unread assigner ↔ assignee thread for a task. */
export async function deleteTaskThreadUnreadRow(
  supabase: SupabaseClient,
  row: {
    task_id: string;
    person_id: string;
  },
): Promise<boolean> {
  const { error } = await supabase
    .from("task_thread_unreads")
    .delete()
    .eq("task_id", row.task_id)
    .eq("person_id", row.person_id);
  if (!error) return true;
  if (
    /relation .*task_thread_unreads.* does not exist/i.test(error.message) ||
    error.code === "42P01"
  ) {
    console.warn(
      "task_thread_unreads missing — apply supabase/migrations/064_task_thread_unreads.sql",
    );
    return false;
  }
  throw error;
}

function missingAssignedUnreadsTable(message: string, code?: string) {
  return (
    /relation .*task_assigned_unreads.* does not exist/i.test(message) ||
    code === "42P01"
  );
}

export async function upsertTaskAssignedUnreadRow(
  supabase: SupabaseClient,
  row: {
    task_id: string;
    person_id: string;
    organization_id: string;
  },
): Promise<boolean> {
  const { error } = await supabase.from("task_assigned_unreads").upsert(
    {
      task_id: row.task_id,
      person_id: row.person_id,
      organization_id: row.organization_id,
    },
    { onConflict: "task_id,person_id", ignoreDuplicates: true },
  );
  if (!error) return true;
  if (missingAssignedUnreadsTable(error.message, error.code)) {
    console.warn(
      "task_assigned_unreads missing — apply supabase/migrations/105_task_assigned_notify.sql",
    );
    return false;
  }
  throw error;
}

export async function deleteTaskAssignedUnreadRow(
  supabase: SupabaseClient,
  row: {
    task_id: string;
    person_id: string;
  },
): Promise<boolean> {
  const { error } = await supabase
    .from("task_assigned_unreads")
    .delete()
    .eq("task_id", row.task_id)
    .eq("person_id", row.person_id);
  if (!error) return true;
  if (missingAssignedUnreadsTable(error.message, error.code)) {
    console.warn(
      "task_assigned_unreads missing — apply supabase/migrations/105_task_assigned_notify.sql",
    );
    return false;
  }
  throw error;
}

/** Upsert a task-thread unread row (e.g. emoji reaction → comment author). */
export async function upsertTaskThreadUnreadRow(
  supabase: SupabaseClient,
  row: {
    task_id: string;
    person_id: string;
    organization_id: string;
  },
): Promise<boolean> {
  const { error } = await supabase.from("task_thread_unreads").upsert(
    {
      task_id: row.task_id,
      person_id: row.person_id,
      organization_id: row.organization_id,
    },
    { onConflict: "task_id,person_id", ignoreDuplicates: true },
  );
  if (!error) return true;
  if (
    /relation .*task_thread_unreads.* does not exist/i.test(error.message) ||
    error.code === "42P01"
  ) {
    console.warn(
      "task_thread_unreads missing — apply supabase/migrations/064_task_thread_unreads.sql",
    );
    return false;
  }
  throw error;
}

/** Dismiss a mention notice for a person. */
export async function deleteMentionUnreadRow(
  supabase: SupabaseClient,
  row: {
    target: MentionTarget;
    person_id: string;
  },
): Promise<boolean> {
  let q = supabase
    .from("mention_unreads")
    .delete()
    .eq("person_id", row.person_id);
  if (row.target.kind === "comment") {
    q = q.eq("comment_id", row.target.id);
  } else if (row.target.kind === "task") {
    q = q.eq("task_id", row.target.id);
  } else {
    q = q.eq("assignment_id", row.target.id);
  }
  const { error } = await q;
  if (!error) return true;
  if (
    /relation .*mention_unreads.* does not exist/i.test(error.message) ||
    error.code === "42P01"
  ) {
    console.warn(
      "mention_unreads missing — apply supabase/migrations/044_notification_unreads.sql",
    );
    return false;
  }
  throw error;
}

/** Delete the mention unread row (subtractive inbox). */
export async function markMentionReadRow(
  supabase: SupabaseClient,
  row: {
    target: MentionTarget;
    person_id: string;
  },
): Promise<boolean> {
  return deleteMentionUnreadRow(supabase, row);
}

/** One-time: drop mention unreads that were dismissed in legacy localStorage. */
export async function deleteMentionUnreadRows(
  supabase: SupabaseClient,
  personId: string,
  commentIds: string[],
): Promise<boolean> {
  if (commentIds.length === 0) return true;
  const { error } = await supabase
    .from("mention_unreads")
    .delete()
    .eq("person_id", personId)
    .in("comment_id", commentIds);
  if (!error) return true;
  if (
    /relation .*mention_unreads.* does not exist/i.test(error.message) ||
    error.code === "42P01"
  ) {
    return false;
  }
  throw error;
}

async function syncSourceMentionUnreads(
  supabase: SupabaseClient,
  args: {
    organization_id: string;
    person_ids: string[];
    newly_person_ids: string[];
    column: "task_id" | "assignment_id";
    sourceId: string;
  },
): Promise<void> {
  const ids = [...new Set(args.person_ids.filter(Boolean))];

  const existingRes = await supabase
    .from("mention_unreads")
    .select("person_id")
    .eq(args.column, args.sourceId);
  if (
    existingRes.error &&
    (/relation .*mention_unreads.* does not exist/i.test(
      existingRes.error.message,
    ) ||
      existingRes.error.code === "42P01" ||
      /Could not find the '(task_id|assignment_id)' column/i.test(
        existingRes.error.message,
      ) ||
      (existingRes.error.code === "PGRST204" &&
        /(task_id|assignment_id)/i.test(existingRes.error.message)))
  ) {
    console.warn(
      "mention_unreads task/assignment sources missing — apply supabase/migrations/095_mention_unreads_note_sources.sql",
    );
    return;
  }
  if (existingRes.error) throw existingRes.error;

  const existing = (existingRes.data ?? []).map((r) => String(r.person_id));
  const { toAdd, toRemove } = mentionUnreadSyncPlan({
    currentPersonIds: ids,
    existingUnreadPersonIds: existing,
    newlyMentionedPersonIds: args.newly_person_ids,
  });

  if (toRemove.length > 0) {
    const { error: delErr } = await supabase
      .from("mention_unreads")
      .delete()
      .eq(args.column, args.sourceId)
      .in("person_id", toRemove);
    if (delErr) throw delErr;
  }

  if (toAdd.length > 0) {
    const { error: addErr } = await supabase.from("mention_unreads").insert(
      toAdd.map((person_id) => ({
        comment_id: null,
        task_id: args.column === "task_id" ? args.sourceId : null,
        assignment_id: args.column === "assignment_id" ? args.sourceId : null,
        person_id,
        organization_id: args.organization_id,
      })),
    );
    if (addErr) throw addErr;
  }
}

export async function syncTaskNoteMentionUnreads(
  supabase: SupabaseClient,
  args: {
    task_id: string;
    organization_id: string;
    person_ids: string[];
    newly_person_ids: string[];
  },
): Promise<void> {
  await syncSourceMentionUnreads(supabase, {
    organization_id: args.organization_id,
    person_ids: args.person_ids,
    newly_person_ids: args.newly_person_ids,
    column: "task_id",
    sourceId: args.task_id,
  });
}

export async function syncAssignmentNoteMentionUnreads(
  supabase: SupabaseClient,
  args: {
    assignment_id: string;
    organization_id: string;
    person_ids: string[];
    newly_person_ids: string[];
  },
): Promise<void> {
  await syncSourceMentionUnreads(supabase, {
    organization_id: args.organization_id,
    person_ids: args.person_ids,
    newly_person_ids: args.newly_person_ids,
    column: "assignment_id",
    sourceId: args.assignment_id,
  });
}

export async function upsertProjectTemplateRow(
  supabase: SupabaseClient,
  template: ProjectTemplate,
) {
  const { error } = await supabase.from("project_templates").upsert({
    id: template.id,
    organization_id: template.organization_id,
    name: template.name,
    description: template.description,
    anchor_start_date: template.anchor_start_date,
  });
  if (error) throw error;
}

export async function deleteProjectTemplateRow(
  supabase: SupabaseClient,
  id: string,
) {
  const { error } = await supabase
    .from("project_templates")
    .delete()
    .eq("id", id);
  if (error) throw error;
}

export async function upsertTemplateMilestoneRow(
  supabase: SupabaseClient,
  milestone: TemplateMilestone,
) {
  const { error } = await supabase.from("template_milestones").upsert({
    id: milestone.id,
    organization_id: milestone.organization_id,
    template_id: milestone.template_id,
    name: milestone.name,
    offset_days: milestone.offset_days,
    sort_order: milestone.sort_order,
    start_date: milestone.start_date,
    due_date: milestone.due_date,
  });
  if (error) throw error;
}

export async function deleteTemplateMilestoneRow(
  supabase: SupabaseClient,
  id: string,
) {
  const { error } = await supabase
    .from("template_milestones")
    .delete()
    .eq("id", id);
  if (error) throw error;
}

export async function upsertTemplateTaskListRow(
  supabase: SupabaseClient,
  list: TemplateTaskList,
) {
  const { error } = await supabase.from("template_task_lists").upsert({
    id: list.id,
    organization_id: list.organization_id,
    template_id: list.template_id,
    template_milestone_id: list.template_milestone_id,
    name: list.name,
    sort_order: list.sort_order,
    gantt_enabled: list.gantt_enabled,
    start_date: list.start_date,
    end_date: list.end_date,
  });
  if (error) throw error;
}

export async function deleteTemplateTaskListRow(
  supabase: SupabaseClient,
  id: string,
) {
  const { error } = await supabase
    .from("template_task_lists")
    .delete()
    .eq("id", id);
  if (error) throw error;
}

export async function upsertTemplateTaskRow(
  supabase: SupabaseClient,
  task: TemplateTask,
) {
  const { error } = await supabase.from("template_tasks").upsert({
    id: task.id,
    organization_id: task.organization_id,
    template_id: task.template_id,
    list_id: task.list_id,
    parent_id: task.parent_id,
    title: task.title,
    notes: task.notes,
    offset_days: task.offset_days,
    sort_order: task.sort_order,
    start_date: task.start_date,
    due_date: task.due_date,
    assignee_person_id: task.assignee_person_id,
    is_client_review: task.is_client_review,
    is_divider: task.is_divider,
  });
  if (error) throw error;
}

export async function deleteTemplateTaskRow(
  supabase: SupabaseClient,
  id: string,
) {
  const { error } = await supabase
    .from("template_tasks")
    .delete()
    .eq("id", id);
  if (error) throw error;
}

/**
 * Apply a project template: create milestones/task lists/tasks on a project.
 */
export async function applyProjectTemplateRows(
  supabase: SupabaseClient,
  args: {
    organizationId: string;
    projectId: string;
    milestones: {
      id: string;
      name: string;
      due_date: string | null;
      start_date: string | null;
      status: "upcoming";
      sort_order: number;
    }[];
    taskLists: {
      id: string;
      milestone_id: string | null;
      name: string;
      color: string | null;
      sort_order: number;
      gantt_enabled: boolean;
      start_date: string | null;
      end_date: string | null;
    }[];
    tasks: {
      id: string;
      list_id: string;
      parent_id: string | null;
      title: string;
      notes: string;
      start_date: string | null;
      due_date: string | null;
      sort_order: number;
      assignee_person_id: string | null;
      is_client_review: boolean;
      is_divider: boolean;
      created_by_profile_id?: string | null;
    }[];
  },
) {
  const milestoneRows = args.milestones.map((m) => ({
    id: m.id,
    organization_id: args.organizationId,
    project_id: args.projectId,
    name: m.name,
    start_date: m.start_date,
    due_date: m.due_date,
    status: m.status,
    client_approved: false,
    sort_order: m.sort_order,
    approval_enabled: false,
    approval_name: "",
    approval_email: "",
    essential_kind: null as null,
    essential_label: "",
    essential_url: "",
    approved_by_name: null as null,
    approved_at: null as null,
    approved_by_client: false,
  }));
  const taskListRows = args.taskLists.map((l) => ({
    id: l.id,
    organization_id: args.organizationId,
    project_id: args.projectId,
    milestone_id: l.milestone_id,
    name: l.name,
    color: l.color ?? null,
    sort_order: l.sort_order,
    archived: false,
    hide_from_client: false,
    gantt_enabled: l.gantt_enabled,
    start_date: l.start_date,
    end_date: l.end_date,
  }));
  const now = new Date().toISOString();
  const taskRows = orderTasksParentsFirst(
    args.tasks.map((t) => ({
      id: t.id,
      organization_id: args.organizationId,
      project_id: args.projectId,
      list_id: t.list_id,
      parent_id: t.parent_id,
      assignee_person_id: t.assignee_person_id,
      title: t.title,
      is_divider: t.is_divider,
      is_client_review: t.is_client_review,
      status: "upcoming" as const,
      start_date: t.start_date,
      due_date: t.due_date,
      notes: t.notes,
      sort_order: t.sort_order,
      created_at: now,
      created_by_profile_id: t.created_by_profile_id ?? null,
      edited_at: null as string | null,
      edited_by_profile_id: null as string | null,
      status_changed_at: null as string | null,
      status_changed_by_profile_id: null as string | null,
      assignee_notified_at: null as string | null,
    })),
  );

  if (milestoneRows.length > 0) {
    const { error } = await supabase.from("milestones").insert(milestoneRows);
    if (error) throw error;
  }
  if (taskListRows.length > 0) {
    const { error } = await supabase.from("task_lists").insert(taskListRows);
    if (error) throw error;
  }
  if (taskRows.length > 0) {
    const { error } = await supabase.from("tasks").insert(taskRows);
    if (error) throw error;
  }
}

function remapId(cache: Map<string, string>, oldId: string): string {
  if (!cache.has(oldId)) cache.set(oldId, crypto.randomUUID());
  return cache.get(oldId)!;
}

/** Wipe org planning data and insert the narrative demo seed with fresh UUIDs. */
export async function seedDemoWorkspace(
  supabase: SupabaseClient,
  organizationId: string,
) {
  const { error: clearError } = await supabase.rpc("clear_organization_data");
  if (clearError) throw clearError;

  const seed = createDemoSeed();
  const ids = new Map<string, string>();

  const clients = seed.clients.map((c) => ({
    id: remapId(ids, c.id),
    organization_id: organizationId,
    name: c.name,
    notes: c.notes,
    color: c.color,
    status: c.status,
    hide_from_public_share: Boolean(c.hide_from_public_share),
    contact_first_name: c.contact_first_name ?? "",
    contact_last_name: c.contact_last_name ?? "",
    contact_email: c.contact_email ?? "",
    contact_phone: c.contact_phone ?? "",
    company_website: c.company_website ?? "",
  }));

  const projects = seed.projects.map((p) => ({
    id: remapId(ids, p.id),
    organization_id: organizationId,
    client_id: p.client_id ? remapId(ids, p.client_id) : null,
    name: p.name,
    status: p.status,
    priority: p.priority,
    color: p.color,
    start_date: p.start_date,
    end_date: p.end_date,
    budget_hours: p.budget_hours,
    budget_amount: p.budget_amount,
    budget_mode: p.budget_mode,
    bill_rate: p.budget_mode === "hours" ? (p.bill_rate ?? null) : null,
    budget_monthly_reset: p.budget_monthly_reset,
    notes: p.notes,
    manager_person_id: p.manager_person_id
      ? remapId(ids, p.manager_person_id)
      : null,
    share_enabled: false,
    share_token: null as string | null,
    hide_from_public_share: Boolean(p.hide_from_public_share),
    sandbox_mode: Boolean(p.sandbox_mode),
  }));

  const people = seed.people.map((p) => ({
    id: remapId(ids, p.id),
    organization_id: organizationId,
    profile_id: null as string | null,
    name: p.name,
    email: p.email || null,
    role_title: p.role_title,
    department: p.department,
    office: p.office,
    capacity_hours_week: p.capacity_hours_week,
    work_weekdays: normalizeWorkWeekdays(p.work_weekdays),
    cost_rate: p.cost_rate,
    timezone: p.timezone,
    holiday_calendar_id: p.holiday_calendar_id
      ? remapId(ids, p.holiday_calendar_id)
      : null,
    avatar_url: p.avatar_url,
    avatar_attachment_id: p.avatar_attachment_id ?? null,
    hide_from_schedule: Boolean(p.hide_from_schedule),
    hide_from_utilization: Boolean(p.hide_from_utilization),
    is_contractor: Boolean(p.is_contractor),
    avatar_color: p.avatar_color,
  }));

  const calendars = seed.holiday_calendars.map((c) => ({
    id: remapId(ids, c.id),
    organization_id: organizationId,
    name: c.name,
    region: c.region,
  }));

  const calendarDays = seed.holiday_calendar_days.map((d) => ({
    id: remapId(ids, d.id),
    organization_id: organizationId,
    calendar_id: remapId(ids, d.calendar_id),
    date: d.date,
    name: d.name,
  }));

  const milestones = seed.milestones.map((m) => ({
    id: remapId(ids, m.id),
    organization_id: organizationId,
    project_id: remapId(ids, m.project_id),
    name: m.name,
    due_date: m.due_date,
    status: m.status,
    client_approved: m.client_approved,
    sort_order: m.sort_order,
    approval_enabled: Boolean(m.approval_enabled),
    approval_name: m.approval_name ?? "",
    approval_email: m.approval_email ?? "",
    essential_kind: m.essential_kind,
    essential_label: m.essential_label ?? "",
    essential_url: m.essential_url ?? "",
    approved_by_name: m.approved_by_name,
    approved_at: m.approved_at,
    approved_by_client: Boolean(m.approved_by_client),
  }));

  const projectAssets = seed.project_assets.map((a) => ({
    id: remapId(ids, a.id),
    organization_id: organizationId,
    project_id: remapId(ids, a.project_id),
    kind: a.kind,
    label: a.label,
    url: a.url,
    body: a.body,
    sort_order: a.sort_order,
  }));

  const taskLists = seed.task_lists.map((l) => ({
    id: remapId(ids, l.id),
    organization_id: organizationId,
    project_id: remapId(ids, l.project_id),
    milestone_id: l.milestone_id ? remapId(ids, l.milestone_id) : null,
    name: l.name,
    color: l.color,
    sort_order: l.sort_order,
    archived: Boolean(l.archived),
    hide_from_client: Boolean(l.hide_from_client),
    gantt_enabled: Boolean(l.gantt_enabled),
    start_date: l.start_date,
    end_date: l.end_date,
  }));

  const tasks = seed.tasks.map((t) => ({
    id: remapId(ids, t.id),
    organization_id: organizationId,
    project_id: remapId(ids, t.project_id),
    list_id: remapId(ids, t.list_id),
    parent_id: t.parent_id ? remapId(ids, t.parent_id) : null,
    assignee_person_id: t.assignee_person_id
      ? remapId(ids, t.assignee_person_id)
      : null,
    title: t.title,
    status: t.status,
    start_date: t.start_date,
    due_date: t.due_date,
    notes: t.notes,
    sort_order: t.sort_order,
  }));

  const bulletins = seed.bulletins.map((b) => ({
    id: remapId(ids, b.id),
    organization_id: organizationId,
    project_id: b.project_id ? remapId(ids, b.project_id) : null,
    task_id: b.task_id ? remapId(ids, b.task_id) : null,
    milestone_id: b.milestone_id ? remapId(ids, b.milestone_id) : null,
    title: b.title,
    body: b.body,
    pinned: b.pinned,
    audience: b.audience ?? "all",
    audience_person_ids: (b.audience_person_ids ?? []).map((pid) =>
      remapId(ids, pid),
    ),
    audience_pod_ids: (b.audience_pod_ids ?? []).map((pid) =>
      remapId(ids, pid),
    ),
    tone: b.tone === "success" ? "success" : "default",
    // Demo authors are not real profiles in a fresh org — omit attribution.
    created_by_profile_id: null as string | null,
    created_at: b.created_at,
  }));

  const projectTemplates = seed.project_templates.map((t) => ({
    id: remapId(ids, t.id),
    organization_id: organizationId,
    name: t.name,
    description: t.description,
    anchor_start_date: t.anchor_start_date ?? null,
  }));

  const templateMilestones = seed.template_milestones.map((m) => ({
    id: remapId(ids, m.id),
    organization_id: organizationId,
    template_id: remapId(ids, m.template_id),
    name: m.name,
    offset_days: m.offset_days,
    sort_order: m.sort_order,
    start_date: m.start_date ?? null,
    due_date: m.due_date ?? null,
  }));

  const templateTaskLists = seed.template_task_lists.map((l) => ({
    id: remapId(ids, l.id),
    organization_id: organizationId,
    template_id: remapId(ids, l.template_id),
    template_milestone_id: l.template_milestone_id
      ? remapId(ids, l.template_milestone_id)
      : null,
    name: l.name,
    sort_order: l.sort_order,
    gantt_enabled: Boolean(l.gantt_enabled),
    start_date: l.start_date ?? null,
    end_date: l.end_date ?? null,
  }));

  const templateTasks = seed.template_tasks.map((t) => ({
    id: remapId(ids, t.id),
    organization_id: organizationId,
    template_id: remapId(ids, t.template_id),
    list_id: remapId(ids, t.list_id),
    parent_id: t.parent_id ? remapId(ids, t.parent_id) : null,
    title: t.title,
    notes: t.notes,
    offset_days: t.offset_days,
    sort_order: t.sort_order,
    start_date: t.start_date ?? null,
    due_date: t.due_date ?? null,
    assignee_person_id: t.assignee_person_id
      ? remapId(ids, t.assignee_person_id)
      : null,
    is_client_review: Boolean(t.is_client_review),
    is_divider: Boolean(t.is_divider),
  }));

  const assignments = seed.assignments.map((a) => ({
    id: remapId(ids, a.id),
    organization_id: organizationId,
    person_id: remapId(ids, a.person_id),
    project_id: remapId(ids, a.project_id),
    start_date: a.start_date,
    end_date: a.end_date,
    hours_per_day: a.hours_per_day,
    allocation_pct: a.allocation_pct,
    status: a.status,
    notes: a.notes,
    recurrence: a.recurrence ?? "none",
    recurrence_end_date: a.recurrence_end_date ?? null,
    recurrence_exceptions: a.recurrence_exceptions ?? [],
    created_at: a.created_at || new Date().toISOString(),
    edited_at: a.edited_at ?? null,
    edited_by_profile_id: a.edited_by_profile_id ?? null,
  }));

  const leaveDays = seed.leave_days.map((l) => ({
    id: remapId(ids, l.id),
    organization_id: organizationId,
    person_id: remapId(ids, l.person_id),
    date: l.date,
    kind: l.kind,
    status: l.status,
    hours_per_day: l.hours_per_day,
    notes: l.notes ?? "",
  }));

  // Calendars first so people FK resolves.
  const calInsert = await supabase.from("holiday_calendars").insert(calendars);
  if (calInsert.error) {
    console.warn(
      "holiday_calendars insert skipped:",
      calInsert.error.message,
      "— apply 008_holiday_calendars.sql",
    );
  } else {
    const daysInsert = await supabase
      .from("holiday_calendar_days")
      .insert(calendarDays);
    if (daysInsert.error) throw daysInsert.error;
  }

  const inserts = [
    supabase.from("clients").insert(clients),
    supabase.from("people").insert(
      calInsert.error
        ? people.map(({ holiday_calendar_id: _h, ...rest }) => rest)
        : people,
    ),
  ];
  for (const req of inserts) {
    const { error } = await req;
    if (error) throw error;
  }

  let projectsInsert = await supabase.from("projects").insert(projects);
  if (
    projectsInsert.error &&
    (/manager_person_id/i.test(projectsInsert.error.message) ||
      projectsInsert.error.code === "PGRST204")
  ) {
    const withoutManager = projects.map(
      ({ manager_person_id: _m, ...rest }) => rest,
    );
    projectsInsert = await supabase.from("projects").insert(withoutManager);
    if (!projectsInsert.error) {
      console.warn(
        "projects.manager_person_id missing — apply supabase/migrations/034_project_manager.sql",
      );
    }
  }
  if (projectsInsert.error) throw projectsInsert.error;

  const second = [
    supabase.from("milestones").insert(milestones),
    supabase.from("assignments").insert(assignments),
    supabase.from("leave_days").insert(leaveDays),
  ];
  for (const req of second) {
    const { error } = await req;
    if (error) throw error;
  }

  // PM execution tables are optional until migration 015 is applied.
  const assetsInsert = await supabase
    .from("project_assets")
    .insert(projectAssets);
  const listsInsert = await supabase.from("task_lists").insert(taskLists);
  if (assetsInsert.error || listsInsert.error) {
    console.warn(
      "project_assets/task_lists insert skipped — apply supabase/migrations/015_pm_execution.sql",
    );
  } else {
    const tasksInsert = await supabase.from("tasks").insert(tasks);
    if (tasksInsert.error) throw tasksInsert.error;
  }

  const templatesInsert = await supabase
    .from("project_templates")
    .insert(projectTemplates);
  if (templatesInsert.error) {
    console.warn(
      "project_templates insert skipped — apply supabase/migrations/015_pm_execution.sql",
    );
  } else {
    const tmInsert = await supabase
      .from("template_milestones")
      .insert(templateMilestones);
    const ttlInsert = await supabase
      .from("template_task_lists")
      .insert(templateTaskLists);
    if (tmInsert.error) throw tmInsert.error;
    if (ttlInsert.error) throw ttlInsert.error;
    const ttInsert = await supabase
      .from("template_tasks")
      .insert(templateTasks);
    if (ttInsert.error) throw ttInsert.error;
  }

  const bulletinsInsert = await supabase.from("bulletins").insert(bulletins);
  if (bulletinsInsert.error) {
    console.warn(
      "bulletins insert skipped — apply supabase/migrations/015_pm_execution.sql",
    );
  }
}

/** Task id → status for search hits when RPC omits task_status. */
export async function fetchTaskStatuses(
  supabase: SupabaseClient,
  orgId: string,
  taskIds: string[],
): Promise<Map<string, TaskStatus>> {
  const ids = [...new Set(taskIds.filter(Boolean))];
  if (!orgId || ids.length === 0) return new Map();

  const { data, error } = await supabase
    .from("tasks")
    .select("id, status")
    .eq("organization_id", orgId)
    .in("id", ids);
  if (error) throw error;

  const out = new Map<string, TaskStatus>();
  for (const row of data ?? []) {
    const status = (row as { status?: unknown }).status;
    if (
      status === "upcoming" ||
      status === "active" ||
      status === "complete"
    ) {
      out.set(String((row as { id: unknown }).id), status);
    }
  }
  return out;
}

/** Org-wide deep search (requires migration 058). */
export async function searchOrg(
  supabase: SupabaseClient,
  query: string,
  limit = 40,
): Promise<SearchHit[]> {
  const q = query.trim();
  if (q.length < 2) return [];

  const { data, error } = await supabase.rpc("search_org", {
    p_query: q,
    p_limit: limit,
  });

  if (error) {
    if (
      /Could not find the function/i.test(error.message) ||
      /schema cache/i.test(error.message) ||
      error.code === "PGRST202"
    ) {
      console.warn(
        "search_org missing — apply supabase/migrations/058_org_search.sql",
      );
      return [];
    }
    throw error;
  }

  return (data ?? []).map((row: Record<string, unknown>) => ({
    kind: String(row.kind) as SearchHit["kind"],
    id: String(row.id),
    title: String(row.title ?? ""),
    subtitle: String(row.subtitle ?? ""),
    snippet: String(row.snippet ?? ""),
    project_id: row.project_id ? String(row.project_id) : null,
    task_id: row.task_id ? String(row.task_id) : null,
    client_id: row.client_id ? String(row.client_id) : null,
    task_status:
      row.task_status === "upcoming" ||
      row.task_status === "active" ||
      row.task_status === "complete"
        ? (String(row.task_status) as SearchHit["task_status"])
        : null,
    hit_rank: Number(row.hit_rank ?? 0),
  }));
}
