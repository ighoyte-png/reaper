import { addDays, getISODay, isWeekend, parseISO } from "date-fns";
import { toDateKey, workingDaysBetween } from "@/lib/domain/dates";

/** ISO weekday numbers Mon=1 … Fri=5 (matches Postgres extract(isodow)). */
export const DEFAULT_WORK_WEEKDAYS: readonly number[] = [1, 2, 3, 4, 5];

export const WORK_WEEKDAY_OPTIONS: readonly {
  value: number;
  label: string;
}[] = [
  { value: 1, label: "M" },
  { value: 2, label: "T" },
  { value: 3, label: "W" },
  { value: 4, label: "T" },
  { value: 5, label: "F" },
];

/**
 * Normalize stored / form work weekdays to a sorted unique Mon–Fri set.
 * Empty or invalid input falls back to all five days.
 */
export function normalizeWorkWeekdays(
  value: unknown,
): number[] {
  if (!Array.isArray(value)) return [...DEFAULT_WORK_WEEKDAYS];
  const set = new Set<number>();
  for (const raw of value) {
    const n = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 5) continue;
    set.add(n);
  }
  if (set.size === 0) return [...DEFAULT_WORK_WEEKDAYS];
  return [...set].sort((a, b) => a - b);
}

export function workWeekdayCount(
  person: Pick<{ work_weekdays?: number[] | null }, "work_weekdays"> | null | undefined,
): number {
  return normalizeWorkWeekdays(person?.work_weekdays).length;
}

/** True when `dateKey` is one of the person's permanent work weekdays. */
export function isPersonWorkWeekday(
  person: Pick<{ work_weekdays?: number[] | null }, "work_weekdays"> | null | undefined,
  dateKey: string,
): boolean {
  const iso = getISODay(parseISO(dateKey));
  return normalizeWorkWeekdays(person?.work_weekdays).includes(iso);
}

/** Weekdays in [start, end] that are not permanent work days for the person. */
export function nonWorkWeekdayDatesInRange(
  person: Pick<{ work_weekdays?: number[] | null }, "work_weekdays"> | null | undefined,
  startDate: string,
  endDate: string,
): string[] {
  const allowed = new Set(normalizeWorkWeekdays(person?.work_weekdays));
  return workingDaysBetween(startDate, endDate).filter((day) => {
    const iso = getISODay(parseISO(day));
    return !allowed.has(iso);
  });
}

/** Contiguous working-day ranges of permanent non-work weekdays. */
export function nonWorkWeekdayRangesInRange(
  person: Pick<{ work_weekdays?: number[] | null }, "work_weekdays"> | null | undefined,
  startDate: string,
  endDate: string,
): { start: string; end: string }[] {
  const days = nonWorkWeekdayDatesInRange(person, startDate, endDate);
  if (days.length === 0) return [];
  const ranges: { start: string; end: string }[] = [];
  let start = days[0]!;
  let end = days[0]!;
  for (let i = 1; i < days.length; i += 1) {
    const next = days[i]!;
    let cursor = addDays(parseISO(end), 1);
    while (isWeekend(cursor)) cursor = addDays(cursor, 1);
    if (toDateKey(cursor) === next) {
      end = next;
    } else {
      ranges.push({ start, end });
      start = next;
      end = next;
    }
  }
  ranges.push({ start, end });
  return ranges;
}

/** Toggle one Mon–Fri day; always keeps at least one selected. */
export function toggleWorkWeekday(
  current: number[] | null | undefined,
  day: number,
): number[] {
  if (!Number.isInteger(day) || day < 1 || day > 5) {
    return normalizeWorkWeekdays(current);
  }
  const set = new Set(normalizeWorkWeekdays(current));
  if (set.has(day)) {
    if (set.size <= 1) return [...set].sort((a, b) => a - b);
    set.delete(day);
  } else {
    set.add(day);
  }
  return [...set].sort((a, b) => a - b);
}
