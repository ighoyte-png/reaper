import { describe, expect, it } from "vitest";
import {
  availableHoursInRange,
  buildBookedHoursByPersonDay,
  capacityLevel,
  dailyCapacityHours,
  personBookedHoursInRange,
  personBookedHoursOnDay,
  projectBookedHoursByProjectInRange,
  projectEndLookupFromProjects,
  sumBookedHoursFromDayMap,
  utilizationPct,
} from "@/lib/domain/capacity";
import { expandAssignmentsInRange } from "@/lib/domain/recurrence";
import type { Assignment, Person } from "@/lib/types";

function personFixture(partial: Partial<Person> = {}): Person {
  return {
    id: "p1",
    organization_id: "org",
    profile_id: null,
    name: "Pat",
    email: "",
    role_title: "",
    department: "",
    office: "",
    capacity_hours_week: 40,
    work_weekdays: [1, 2, 3, 4, 5],
    cost_rate: 0,
    timezone: "UTC",
    holiday_calendar_id: null,
    avatar_url: null,
    avatar_attachment_id: null,
    hide_from_schedule: false,
    hide_from_utilization: false,
    is_contractor: false,
    avatar_color: null,
    deleted_at: null,
    ...partial,
  };
}

describe("work weekdays capacity", () => {
  it("divides weekly capacity by selected work days", () => {
    expect(dailyCapacityHours(personFixture())).toBe(8);
    expect(
      dailyCapacityHours(personFixture({ work_weekdays: [1, 2, 3, 4] })),
    ).toBe(10);
  });

  it("counts available hours only on selected weekdays", () => {
    // Mon–Fri week; person works Tue–Thu only → 3 × 10 = 30
    const person = personFixture({
      capacity_hours_week: 30,
      work_weekdays: [2, 3, 4],
    });
    expect(
      availableHoursInRange(person, "2026-03-16", "2026-03-20", []),
    ).toBe(30);
  });
});

describe("capacityLevel", () => {
  const thresholds = {
    lowMaxPct: 60,
    nearPct: 85,
    overPct: 101,
  };

  it("treats exactly 100% as not over when over threshold is 101%", () => {
    // 40 booked / 40 available = 100%
    expect(capacityLevel(40, 40, false, thresholds)).toBe("near");
  });

  it("turns over only when utilization reaches the configured over %", () => {
    expect(capacityLevel(40.4, 40, false, thresholds)).toBe("over");
  });

  it("uses low / healthy / near bands from settings", () => {
    expect(capacityLevel(20, 40, false, thresholds)).toBe("low"); // 50%
    expect(capacityLevel(28, 40, false, thresholds)).toBe("healthy"); // 70%
    expect(capacityLevel(36, 40, false, thresholds)).toBe("near"); // 90%
  });

  it("does not use hard-coded 100% over when thresholds are provided", () => {
    expect(utilizationPct(40, 40)).toBe(100);
    expect(capacityLevel(40, 40, false, { overPct: 100 })).toBe("over");
    expect(capacityLevel(40, 40, false, { overPct: 101 })).not.toBe("over");
  });
});

function weekly(partial: Partial<Assignment> = {}): Assignment {
  return {
    id: "a1",
    organization_id: "org",
    person_id: "p1",
    project_id: "proj-1",
    start_date: "2026-03-17",
    end_date: "2026-03-17",
    hours_per_day: 8,
    allocation_pct: null,
    status: "confirmed",
    notes: "",
    recurrence: "weekly",
    recurrence_end_date: null,
    recurrence_exceptions: [],
    created_at: "2026-03-17T00:00:00.000Z",
    edited_at: null,
    edited_by_profile_id: null,
    ...partial,
  };
}

describe("personBookedHoursInRange project-end parity with Schedule", () => {
  const assignments = [weekly()];
  const leaveDays: never[] = [];
  // Week after project end (Mon–Fri).
  const weekStart = "2026-04-13";
  const weekEnd = "2026-04-17";

  it("excludes weekly occurrences past the project end (Schedule truth)", () => {
    const projectEndById = projectEndLookupFromProjects([
      { id: "proj-1", end_date: "2026-04-07" },
    ]);
    expect(
      personBookedHoursInRange(
        "p1",
        weekStart,
        weekEnd,
        assignments,
        leaveDays,
        true,
        projectEndById,
      ),
    ).toBe(0);
  });

  it("still counts the week when project end is omitted (legacy undercount gap)", () => {
    expect(
      personBookedHoursInRange(
        "p1",
        weekStart,
        weekEnd,
        assignments,
        leaveDays,
      ),
    ).toBe(8);
  });

  it("matches expand → day map → sum used by Schedule util bands", () => {
    const projectEndById = projectEndLookupFromProjects([
      { id: "proj-1", end_date: "2026-04-07" },
    ]);
    const rangeStart = "2026-03-16";
    const rangeEnd = "2026-04-17";
    const occurrences = expandAssignmentsInRange(
      assignments,
      rangeStart,
      rangeEnd,
      projectEndById,
    );
    const dayMap = buildBookedHoursByPersonDay(occurrences, leaveDays);
    const scheduleBooked = sumBookedHoursFromDayMap(
      dayMap.get("p1"),
      weekStart,
      weekEnd,
      "p1",
      leaveDays,
    );
    const helperBooked = personBookedHoursInRange(
      "p1",
      weekStart,
      weekEnd,
      assignments,
      leaveDays,
      true,
      projectEndById,
    );
    expect(helperBooked).toBe(scheduleBooked);
    expect(helperBooked).toBe(0);
  });
});

describe("tentative assignment capacity rules", () => {
  const day = "2026-04-06"; // Monday
  const weekStart = "2026-04-06";
  const weekEnd = "2026-04-10";
  const tentativeA = weekly({
    id: "tent-1",
    project_id: "proj-1",
    recurrence: "none",
    recurrence_end_date: null,
    start_date: day,
    end_date: day,
    hours_per_day: 6,
    status: "tentative",
  });
  const tentativeB = weekly({
    id: "tent-2",
    project_id: "proj-2",
    recurrence: "none",
    recurrence_end_date: null,
    start_date: day,
    end_date: day,
    hours_per_day: 4,
    status: "tentative",
  });
  const confirmed = weekly({
    id: "conf-1",
    project_id: "proj-3",
    recurrence: "none",
    recurrence_end_date: null,
    start_date: day,
    end_date: day,
    hours_per_day: 3,
    status: "confirmed",
  });

  it("excludes tentative assignments by default across all capacity helpers", () => {
    const all = [tentativeA, tentativeB, confirmed];
    expect(personBookedHoursOnDay("p1", day, all, [])).toBe(3);
    expect(personBookedHoursInRange("p1", weekStart, weekEnd, all, [])).toBe(3);

    const occs = expandAssignmentsInRange(all, weekStart, weekEnd);
    const dayMap = buildBookedHoursByPersonDay(occs, []);
    expect(dayMap.get("p1")?.get(day)).toBe(3);

    const byProject = projectBookedHoursByProjectInRange(
      weekStart,
      weekEnd,
      all,
      [],
    );
    expect(byProject.get("proj-1")).toBeUndefined();
    expect(byProject.get("proj-2")).toBeUndefined();
    expect(byProject.get("proj-3")).toBe(3);
  });

  it("includes tentative assignments when includeTentative is true (Schedule view toggle)", () => {
    const all = [tentativeA, tentativeB, confirmed];
    expect(personBookedHoursOnDay("p1", day, all, [], true)).toBe(13);
    expect(
      personBookedHoursInRange("p1", weekStart, weekEnd, all, [], true),
    ).toBe(13);

    const occs = expandAssignmentsInRange(all, weekStart, weekEnd);
    const dayMap = buildBookedHoursByPersonDay(occs, [], true);
    expect(dayMap.get("p1")?.get(day)).toBe(13);
  });

  it("counts an assignment toward capacity as soon as status changes from tentative to confirmed", () => {
    const before = [tentativeA];
    const after = [{ ...tentativeA, status: "confirmed" as const }];
    expect(personBookedHoursInRange("p1", weekStart, weekEnd, before, [])).toBe(
      0,
    );
    expect(personBookedHoursInRange("p1", weekStart, weekEnd, after, [])).toBe(
      6,
    );
  });
});
