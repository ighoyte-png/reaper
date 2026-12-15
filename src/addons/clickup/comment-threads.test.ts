import { describe, expect, it } from "vitest";
import { orderOutboxRowsForDrain } from "@/addons/clickup/outbox-order";
import {
  mapThreadedReplyToReaperFields,
  shouldCreateThreadedClickUpComment,
} from "@/addons/clickup/inbound";

describe("shouldCreateThreadedClickUpComment", () => {
  it("routes replies to /comment/{id}/reply", () => {
    expect(shouldCreateThreadedClickUpComment("parent-1")).toBe(true);
    expect(shouldCreateThreadedClickUpComment("  ")).toBe(false);
    expect(shouldCreateThreadedClickUpComment(null)).toBe(false);
    expect(shouldCreateThreadedClickUpComment(undefined)).toBe(false);
  });
});

describe("mapThreadedReplyToReaperFields", () => {
  it("maps reply body and parent_comment_id", () => {
    const mapped = mapThreadedReplyToReaperFields({
      listed: {
        id: "cu-reply-1",
        comment_text: "Nested reply",
        date: Date.parse("2026-06-01T12:00:00Z"),
      },
      reaperTaskId: "task-1",
      reaperParentCommentId: "root-reaper",
      organizationId: "org-1",
      authorProfileId: "profile-1",
      commentId: "reply-reaper",
    });
    expect(mapped).toMatchObject({
      id: "reply-reaper",
      organization_id: "org-1",
      task_id: "task-1",
      parent_comment_id: "root-reaper",
      author_profile_id: "profile-1",
      body: "Nested reply",
      created_at: "2026-06-01T12:00:00.000Z",
    });
  });
});

describe("orderOutboxRowsForDrain comment parents", () => {
  it("drains parent comment before child reply when both pending", () => {
    const rows = [
      {
        id: "o1",
        entity_type: "comment",
        reaper_id: "child",
        op: "upsert",
        created_at: "2026-11-27T10:00:00Z",
      },
      {
        id: "o2",
        entity_type: "comment",
        reaper_id: "parent",
        op: "upsert",
        created_at: "2026-11-27T10:00:01Z",
      },
    ];
    const ordered = orderOutboxRowsForDrain(rows, {
      taskSortOrder: new Map(),
      linkedTaskIds: new Set(),
      commentParentById: new Map([
        ["parent", null],
        ["child", "parent"],
      ]),
      linkedCommentIds: new Set(),
    });
    expect(ordered.map((r) => r.reaper_id)).toEqual(["parent", "child"]);
  });

  it("keeps linked comment updates after unlinked creates order", () => {
    const rows = [
      {
        id: "o1",
        entity_type: "comment",
        reaper_id: "linked-root",
        op: "upsert",
        created_at: "2026-11-27T10:00:00Z",
      },
      {
        id: "o2",
        entity_type: "comment",
        reaper_id: "new-reply",
        op: "upsert",
        created_at: "2026-11-27T10:00:01Z",
      },
      {
        id: "o3",
        entity_type: "comment",
        reaper_id: "new-root",
        op: "upsert",
        created_at: "2026-11-27T10:00:02Z",
      },
    ];
    const ordered = orderOutboxRowsForDrain(rows, {
      taskSortOrder: new Map(),
      linkedTaskIds: new Set(),
      commentParentById: new Map([
        ["linked-root", null],
        ["new-root", null],
        ["new-reply", "new-root"],
      ]),
      linkedCommentIds: new Set(["linked-root"]),
    });
    // Unlinked creates: root before reply; linked update keeps batch-relative index among non-creates.
    expect(ordered.map((r) => r.reaper_id)).toEqual([
      "new-root",
      "new-reply",
      "linked-root",
    ]);
  });
});
