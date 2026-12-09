import type { Assignment, CapacityLevel, LeaveDay, Person, Project } from "@/lib/types";
import { toDateKey, workingDaysBetween } from "@/lib/domain/dates";
import { isFullDayLeave } from "@/lib/domain/leave";
import {
  expandAssignmentsInRange,
  occurrenceCoversDay,
  type AssignmentOccurrence,
} from "@/lib/domain/recurrence";
import {
  isPersonWorkWeekday,
  workWeekdayCount,
} from "@/lib/domain/work-weekdays";
import { isWeekend, parseISO } from "date-fns";

/** Resolve project end dates when expanding weekly series (matches Schedule). */
export type ProjectEndLookup = (
  projectId: string,
) => string | null | undefined;

export function projectEndLookupFromProjects(
  projects: Pick<Project, "id" | "end_date">[],
): ProjectEndLookup {
  const byId = new Map(projects.map((p) => [p.id, p.end_date] as const));
  return (projectId) => byId.get(projectId) ?? null;
}

export function dailyCapacityHours(person: Person): number {
  if (person.hide_from_schedule && person.hide_from_utilization) return 0;
  const days = workWeekdayCount(person);
  return person.capacity_hours_week / days;
}

export function isOnLeave(
  personId: string,
  dateKey: string,
  leaveDays: LeaveDay[],
): LeaveDay | undefined {
  return leaveDays.find(
    (l) =>
      l.person_id === personId &&
      l.date === dateKey &&
      l.status === "approved",
  );
}

/** True when approved full-day leave blocks the entire workday. */
export function isOnFullDayLeave(
  personId: string,
  dateKey: string,
  leaveDays: LeaveDay[],
): LeaveDay | undefined {
  const leave = isOnLeave(personId, dateKey, leaveDays);
  return leave && isFullDayLeave(leave) ? leave : undefined;
}

export function personBookedHoursOnDay(
  personId: string,
  dateKey: string,
  assignments: Assignment[],
  leaveDays: LeaveDay[],
  includeTentative = false,
  projectEndById: ProjectEndLookup | null = null,
  person?: Pick<Person, "work_weekdays"> | null,
): number {
  if (isWeekend(parseISO(dateKey))) return 0;
  if (person && !isPersonWorkWeekday(person, dateKey)) return 0;
  if (isOnFullDayLeave(personId, dateKey, leaveDays)) return 0;

  const leave = isOnLeave(personId, dateKey, leaveDays);
  const leaveHours =
    leave && !isFullDayLeave(leave) ? (leave.hours_per_day ?? 0) : 0;

  const occs = expandAssignmentsInRange(
    assignments,
    dateKey,
    dateKey,
    projectEndById ?? undefined,
  ).filter((o) => {
    if (o.person_id !== personId) return false;
    if (!includeTentative && o.status !== "confirmed") return false;
    return occurrenceCoversDay(o, dateKey);
  });

  return leaveHours + occs.reduce((sum, o) => sum + o.hours_per_day, 0);
}

/**
 * Booked hours for a person in [startKey, endKey].
 * Same rules as Schedule: expand with project end dates, then sum working days
 * (assignments + partial leave; skip weekends / full-day leave).
 */
export function personBookedHoursInRange(
  personId: string,
  startKey: string,
  endKey: string,
  assignments: Assignment[],
  leaveDays: LeaveDay[],
  includeTentative = false,
  projectEndById: ProjectEndLookup | null = null,
): number {
  const personAssignments = assignments.filter((a) => a.person_id === personId);
  const occurrences = expandAssignmentsInRange(
    personAssignments,
    startKey,
    endKey,
    projectEndById ?? undefined,
  );
  const dayMap = buildBookedHoursByPersonDay(
    occurrences,
    leaveDays,
    includeTentative,
  );
  return sumBookedHoursFromDayMap(
    dayMap.get(personId),
    startKey,
    endKey,
    personId,
    leaveDays,
  );
}

/**
 * One-pass booked hours per person per day from already-expanded occurrences.
 * Avoids re-calling expandAssignmentsInRange for every capacity band.
 */
export function buildBookedHoursByPersonDay(
  occurrences: AssignmentOccurrence[],
  leaveDays: LeaveDay[],
  includeTentative = false,
): Map<string, Map<string, number>> {
  const byPerson = new Map<string, Map<string, number>>();

  const add = (personId: string, dateKey: string, hours: number) => {
    if (hours <= 0) return;
    let days = byPerson.get(personId);
    if (!days) {
      days = new Map();
      byPerson.set(personId, days);
    }
    days.set(dateKey, (days.get(dateKey) ?? 0) + hours);
  };

  for (const leave of leaveDays) {
    if (leave.status !== "approved") continue;
    if (isFullDayLeave(leave)) continue;
    if (isWeekend(parseISO(leave.date))) continue;
    add(leave.person_id, leave.date, leave.hours_per_day ?? 0);
  }

  for (const occ of occurrences) {
    if (!includeTentative && occ.status !== "confirmed") continue;
    const days = workingDaysBetween(occ.start_date, occ.end_date);
    for (const day of days) {
      if (isWeekend(parseISO(day))) continue;
      if (isOnFullDayLeave(occ.person_id, day, leaveDays)) continue;
      if (!occurrenceCoversDay(occ, day)) continue;
      add(occ.person_id, day, occ.hours_per_day);
    }
  }

  return byPerson;
}

/**
 * Booked assignment hours per project over [startKey, endKey], excluding
 * weekends and full-day leave (same rules as personBookedHoursOnDay).
 * When `personIds` is set, only assignments for those people are counted.
 */
export function projectBookedHoursByProjectInRange(
  startKey: string,
  endKey: string,
  assignments: Assignment[],
  leaveDays: LeaveDay[],
  includeTentative = false,
  personIds?: ReadonlySet<string> | null,
  projectEndById: ProjectEndLookup | null = null,
): Map<string, number> {
  const byProject = new Map<string, number>();
  if (endKey < startKey) return byProject;

  const occs = expandAssignmentsInRange(
    assignments,
    startKey,
    endKey,
    projectEndById ?? undefined,
  );
  for (const occ of occs) {
    if (personIds && !personIds.has(occ.person_id)) continue;
    if (!includeTentative && occ.status !== "confirmed") continue;
    const rangeStart = occ.start_date > startKey ? occ.start_date : startKey;
    const rangeEnd = occ.end_date < endKey ? occ.end_date : endKey;
    if (rangeEnd < rangeStart) continue;
    for (const day of workingDaysBetween(rangeStart, rangeEnd)) {
      if (isWeekend(parseISO(day))) continue;
      if (isOnFullDayLeave(occ.person_id, day, leaveDays)) continue;
      if (!occurrenceCoversDay(occ, day)) continue;
      byProject.set(
        occ.project_id,
        (byProject.get(occ.project_id) ?? 0) + occ.hours_per_day,
      );
    }
  }
  return byProject;
}

export function sumBookedHoursFromDayMap(
  dayHours: Map<string, number> | undefined,
  startKey: string,
  endKey: string,
  personId: string,
  leaveDays: LeaveDay[],
): number {
  if (!dayHours || dayHours.size === 0) return 0;
  const days = workingDaysBetween(startKey, endKey);
  let sum = 0;
  for (const day of days) {
    if (isOnFullDayLeave(personId, day, leaveDays)) continue;
    sum += dayHours.get(day) ?? 0;
  }
  return sum;
}

/** Sum approved leave hours in a date range (full days use daily capacity). */
export function personLeaveHoursInRange(
  person: Person,
  startKey: string,
  endKey: string,
  leaveDays: LeaveDay[],
): number {
  const perDay = dailyCapacityHours(person);
  const days = workingDaysBetween(startKey, endKey);
  return days.reduce((sum, day) => {
    if (!isPersonWorkWeekday(person, day)) return sum;
    const leave = isOnLeave(person.id, day, leaveDays);
    if (!leave) return sum;
    if (isFullDayLeave(leave)) return sum + perDay;
    return sum + (leave.hours_per_day ?? 0);
  }, 0);
}

export function availableHoursInRange(
  person: Person,
  startKey: string,
  endKey: string,
  leaveDays: LeaveDay[],
): number {
  const days = workingDaysBetween(startKey, endKey);
  const perDay = dailyCapacityHours(person);
  return days.reduce((sum, day) => {
    if (!isPersonWorkWeekday(person, day)) return sum;
    if (isOnFullDayLeave(person.id, day, leaveDays)) return sum;
    return sum + perDay;
  }, 0);
}

export function utilizationPct(booked: number, available: number): number {
  if (available <= 0) return booked > 0 ? 999 : 0;
  return (booked / available) * 100;
}

export function capacityLevel(
  booked: number,
  available: number,
  onLeave: boolean,
  thresholds?: {
    lowMaxPct?: number;
    nearPct?: number;
    overPct?: number;
  },
): CapacityLevel {
  if (onLeave || available <= 0) return "unavailable";
  const pct = utilizationPct(booked, available);
  const lowMax = thresholds?.lowMaxPct ?? 60;
  const near = thresholds?.nearPct ?? 85;
  const over = thresholds?.overPct ?? 100;
  // over · near · healthy · low — breakpoints from org Admin settings
  if (pct >= over) return "over";
  if (pct >= near) return "near";
  if (pct >= lowMax) return "healthy";
  return "low";
}

/** CSS custom property for a capacity level — single source for charts/UI fills. */
export function capacityLevelCssVar(level: CapacityLevel): string {
  switch (level) {
    case "over":
      return "var(--status-over)";
    case "near":
      return "var(--status-near)";
    case "healthy":
      return "var(--status-healthy)";
    case "low":
    case "unavailable":
      return "var(--status-unavailable)";
  }
}

/** Tailwind text/fill class helpers keyed off capacityLevelCssVar tokens. */
export function capacityLevelTextClass(level: CapacityLevel): string {
  switch (level) {
    case "over":
      return "text-[var(--status-over)]";
    case "near":
      return "text-[var(--status-near)]";
    case "healthy":
      return "text-[var(--status-healthy)]";
    case "low":
    case "unavailable":
      return "text-[var(--text-muted)]";
  }
}

export function capacityLevelFillClass(level: CapacityLevel): string {
  switch (level) {
    case "over":
      return "bg-[var(--status-over)]";
    case "near":
      return "bg-[var(--status-near)]";
    case "healthy":
      return "bg-[var(--status-healthy)]";
    case "low":
    case "unavailable":
      return "bg-[var(--status-unavailable)]";
  }
}

export function capacityLevelWashClass(level: CapacityLevel): string {
  switch (level) {
    case "over":
      return "bg-[var(--status-over)]/25";
    case "near":
      return "bg-[var(--status-near)]/25";
    case "healthy":
      return "bg-[var(--status-healthy)]/25";
    case "low":
    case "unavailable":
      return "bg-[var(--status-unavailable)]/20";
  }
}

export function rangeKeysFromDates(dates: Date[]): {
  start: string;
  end: string;
} {
  if (dates.length === 0) {
    const today = toDateKey(new Date());
    return { start: today, end: today };
  }
  return {
    start: toDateKey(dates[0]),
    end: toDateKey(dates[dates.length - 1]),
  };
}
