import { describe, expect, it, vi } from "vitest";
import { applyProjectManagerScheduleTime } from "@/components/projects/apply-pm-schedule";
import { expandAssignmentInRange } from "@/lib/domain/recurrence";
import { workingDaysBetween } from "@/lib/domain/dates";
import type { Assignment, AssignmentBoundTask } from "@/lib/types";

function assignment(partial: Partial<Assignment> & { id: string }): Assignment {
  return {
    organization_id: "org",
    person_id: "pm-1",
    project_id: "proj-1",
    start_date: "2026-08-24",
    end_date: "2026-08-28",
    hours_per_day: 2,
    allocation_pct: null,
    status: "confirmed",
    notes: "Project management",
    recurrence: "none",
    recurrence_end_date: null,
    recurrence_exceptions: [],
    created_at: "2026-01-01T00:00:00.000Z",
    edited_at: null,
    edited_by_profile_id: null,
    ...partial,
  };
}

function mockReplace(byId: Map<string, Assignment>, deleted: string[]) {
  return vi.fn(
    async (args: { deleteIds: string[]; upserts: Assignment[] }) => {
      for (const id of args.deleteIds) {
        deleted.push(id);
        byId.delete(id);
      }
      for (const a of args.upserts) {
        byId.set(a.id, a);
      }
    },
  );
}

describe("applyProjectManagerScheduleTime bound-task protection", () => {
  it("does not delete protected assignments and punches their days", async () => {
    const existing = [
      assignment({ id: "pm-hours", hours_per_day: 2 }),
      assignment({
        id: "prod",
        notes: "Design",
        hours_per_day: 6,
        start_date: "2026-08-25",
        end_date: "2026-08-26",
      }),
    ];
    const boundTasks: AssignmentBoundTask[] = [
      {
        assignment_id: "prod",
        task_id: "task-1",
        organization_id: "org",
        sort_order: 0,
        bound_source: "schedule",
        out_of_sync: false,
      },
    ];
    const deleted: string[] = [];
    const byId = new Map<string, Assignment>();
    let n = 0;
    const replaceAssignments = mockReplace(byId, deleted);

    const result = await applyProjectManagerScheduleTime({
      organizationId: "org",
      projectId: "proj-1",
      managerPersonId: "pm-1",
      startDate: "2026-08-24",
      endDate: "2026-08-28",
      hoursPerDay: 3,
      assignments: existing,
      leaveDays: [],
      assignmentBoundTasks: boundTasks,
      newId: (prefix) => `${prefix}-${++n}`,
      replaceAssignments,
    });

    expect(result.created).toBe(true);
    expect(replaceAssignments).toHaveBeenCalledTimes(1);
    expect(deleted).toContain("pm-hours");
    expect(deleted).not.toContain("prod");
    expect(result.leaveTrimmed).toBe(true);

    const booked = new Set<string>();
    for (const a of byId.values()) {
      for (const occ of expandAssignmentInRange(
        a,
        "2026-08-24",
        "2026-08-28",
      )) {
        for (const day of workingDaysBetween(occ.start_date, occ.end_date)) {
          booked.add(day);
        }
      }
    }
    expect(booked.has("2026-08-25")).toBe(false);
    expect(booked.has("2026-08-26")).toBe(false);
    expect(booked.has("2026-08-24") || booked.has("2026-08-27")).toBe(true);
  });

  it("never deletes a protected id when rebuilding around it", async () => {
    const replaceAssignments = vi.fn(async () => {});
    let n = 0;
    const result = await applyProjectManagerScheduleTime({
      organizationId: "org",
      projectId: "proj-1",
      managerPersonId: "pm-1",
      startDate: "2026-08-24",
      endDate: "2026-08-28",
      hoursPerDay: 2,
      assignments: [
        assignment({
          id: "prod",
          start_date: "2026-08-25",
          end_date: "2026-08-26",
          hours_per_day: 8,
        }),
      ],
      leaveDays: [],
      assignmentBoundTasks: [
        {
          assignment_id: "prod",
          task_id: "task-1",
          organization_id: "org",
          sort_order: 0,
          bound_source: "project",
          out_of_sync: false,
        },
      ],
      newId: (prefix) => `${prefix}-${++n}`,
      replaceAssignments,
    });
    expect(result.created).toBe(true);
    expect(replaceAssignments).toHaveBeenCalledTimes(1);
    const call = replaceAssignments.mock.calls[0]![0] as {
      deleteIds: string[];
    };
    expect(call.deleteIds).not.toContain("prod");
  });

  it("protects assignments with bound-task notes even without bind rows", async () => {
    const deleted: string[] = [];
    const byId = new Map<string, Assignment>();
    let n = 0;
    const replaceAssignments = mockReplace(byId, deleted);
    await applyProjectManagerScheduleTime({
      organizationId: "org",
      projectId: "proj-1",
      managerPersonId: "pm-1",
      startDate: "2026-08-24",
      endDate: "2026-08-28",
      hoursPerDay: 3,
      assignments: [
        assignment({ id: "pm-hours", hours_per_day: 2 }),
        assignment({
          id: "prod-notes",
          notes: "<!--reaper-bound-tasks--><p><strong>Tasks Bound to Assignment</strong></p><ul><li>Design</li></ul>",
          hours_per_day: 6,
          start_date: "2026-08-25",
          end_date: "2026-08-26",
          recurrence: "none",
          recurrence_end_date: null,
        }),
      ],
      leaveDays: [],
      assignmentBoundTasks: [],
      newId: (prefix) => `${prefix}-${++n}`,
      replaceAssignments,
    });
    expect(deleted).toContain("pm-hours");
    expect(deleted).not.toContain("prod-notes");
  });

  it("never upserts an unpunched weekly that still covers leave days", async () => {
    const upserted: Assignment[] = [];
    let n = 0;
    await applyProjectManagerScheduleTime({
      organizationId: "org",
      projectId: "proj-1",
      managerPersonId: "pm-1",
      startDate: "2026-08-03",
      endDate: "2026-08-28",
      hoursPerDay: 2,
      assignments: [assignment({ id: "pm-old" })],
      leaveDays: [
        {
          id: "lv1",
          organization_id: "org",
          person_id: "pm-1",
          date: "2026-08-12",
          kind: "vacation",
          hours_per_day: null,
          status: "approved",
          notes: "",
        },
      ],
      newId: (prefix) => `${prefix}-${++n}`,
      replaceAssignments: async ({ upserts }) => {
        upserted.push(...upserts);
      },
    });
    for (const row of upserted) {
      for (const occ of expandAssignmentInRange(
        row,
        "2026-08-03",
        "2026-08-28",
      )) {
        const days = workingDaysBetween(occ.start_date, occ.end_date);
        expect(days).not.toContain("2026-08-12");
      }
    }
  });

  it("awaits a single replaceAssignments call with deletes then upserts", async () => {
    let resolved = false;
    const replaceAssignments = vi.fn(
      () =>
        new Promise<{ deleteIds: string[]; upserts: Assignment[] } | void>(
          (resolve) => {
            setTimeout(() => {
              resolved = true;
              resolve();
            }, 5);
          },
        ),
    );
    let n = 0;
    const resultPromise = applyProjectManagerScheduleTime({
      organizationId: "org",
      projectId: "proj-1",
      managerPersonId: "pm-1",
      startDate: "2026-08-24",
      endDate: "2026-08-28",
      hoursPerDay: 0.25,
      assignments: [assignment({ id: "pm-old", hours_per_day: 0.25 })],
      leaveDays: [],
      newId: (prefix) => `${prefix}-${++n}`,
      replaceAssignments: async (args) => {
        await replaceAssignments(args);
      },
    });
    expect(resolved).toBe(false);
    const result = await resultPromise;
    expect(resolved).toBe(true);
    expect(result.created).toBe(true);
    expect(replaceAssignments).toHaveBeenCalledTimes(1);
    const call = replaceAssignments.mock.calls[0]![0] as {
      deleteIds: string[];
      upserts: Assignment[];
    };
    expect(call.deleteIds).toEqual(["pm-old"]);
    expect(call.upserts.length).toBeGreaterThan(0);
  });

  it("propagates replaceAssignments failures", async () => {
    await expect(
      applyProjectManagerScheduleTime({
        organizationId: "org",
        projectId: "proj-1",
        managerPersonId: "pm-1",
        startDate: "2026-08-24",
        endDate: "2026-08-28",
        hoursPerDay: 2,
        assignments: [],
        leaveDays: [],
        newId: (prefix) => `${prefix}-1`,
        replaceAssignments: async () => {
          throw new Error("remote failed");
        },
      }),
    ).rejects.toThrow("remote failed");
  });
});
