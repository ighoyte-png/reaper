import { describe, expect, it } from "vitest";
import {
  isPersonWorkWeekday,
  nonWorkWeekdayDatesInRange,
  nonWorkWeekdayRangesInRange,
  normalizeWorkWeekdays,
  toggleWorkWeekday,
} from "@/lib/domain/work-weekdays";

describe("normalizeWorkWeekdays", () => {
  it("defaults empty/invalid to Mon–Fri", () => {
    expect(normalizeWorkWeekdays(null)).toEqual([1, 2, 3, 4, 5]);
    expect(normalizeWorkWeekdays([])).toEqual([1, 2, 3, 4, 5]);
    expect(normalizeWorkWeekdays([0, 6, 9])).toEqual([1, 2, 3, 4, 5]);
  });

  it("dedupes and sorts valid days", () => {
    expect(normalizeWorkWeekdays([5, 1, 1, 3])).toEqual([1, 3, 5]);
  });
});

describe("toggleWorkWeekday", () => {
  it("requires at least one day", () => {
    expect(toggleWorkWeekday([3], 3)).toEqual([3]);
  });

  it("adds and removes days", () => {
    expect(toggleWorkWeekday([1, 2, 3, 4, 5], 1)).toEqual([2, 3, 4, 5]);
    expect(toggleWorkWeekday([2, 3, 4, 5], 1)).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("isPersonWorkWeekday / nonWorkWeekdayDatesInRange", () => {
  // 2026-03-16 Mon … 2026-03-20 Fri
  const person = { work_weekdays: [2, 3, 4] }; // Tue–Thu

  it("recognizes selected ISO weekdays", () => {
    expect(isPersonWorkWeekday(person, "2026-03-16")).toBe(false); // Mon
    expect(isPersonWorkWeekday(person, "2026-03-17")).toBe(true); // Tue
    expect(isPersonWorkWeekday(person, "2026-03-20")).toBe(false); // Fri
  });

  it("lists non-work weekdays in range", () => {
    expect(
      nonWorkWeekdayDatesInRange(person, "2026-03-16", "2026-03-20"),
    ).toEqual(["2026-03-16", "2026-03-20"]);
  });

  it("groups contiguous non-work weekdays into ranges", () => {
    // Mon off, Tue–Thu on, Fri off → two single-day ranges
    expect(
      nonWorkWeekdayRangesInRange(person, "2026-03-16", "2026-03-20"),
    ).toEqual([
      { start: "2026-03-16", end: "2026-03-16" },
      { start: "2026-03-20", end: "2026-03-20" },
    ]);
    // Mon–Tue off
    expect(
      nonWorkWeekdayRangesInRange(
        { work_weekdays: [3, 4, 5] },
        "2026-03-16",
        "2026-03-20",
      ),
    ).toEqual([{ start: "2026-03-16", end: "2026-03-17" }]);
  });
});
