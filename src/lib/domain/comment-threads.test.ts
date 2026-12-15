import { describe, expect, it } from "vitest";
import {
  groupCommentsIntoThreads,
  validateCommentParent,
} from "@/lib/domain/comment-threads";
import type { TaskComment } from "@/lib/types";

function comment(
  partial: Partial<TaskComment> & Pick<TaskComment, "id" | "task_id">,
): TaskComment {
  return {
    organization_id: "org",
    parent_comment_id: null,
    author_profile_id: "p1",
    body: "hi",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: null,
    mentioned_person_ids: [],
    reactions: [],
    ...partial,
  };
}

describe("validateCommentParent", () => {
  const comments = [
    comment({ id: "root", task_id: "t1" }),
    comment({
      id: "reply",
      task_id: "t1",
      parent_comment_id: "root",
      created_at: "2026-01-01T00:01:00Z",
    }),
    comment({ id: "other-root", task_id: "t2" }),
  ];

  it("allows null parent", () => {
    expect(
      validateCommentParent({
        parentCommentId: null,
        taskId: "t1",
        comments,
      }),
    ).toBeNull();
  });

  it("rejects missing parent", () => {
    expect(
      validateCommentParent({
        parentCommentId: "missing",
        taskId: "t1",
        comments,
      }),
    ).toMatch(/not found/i);
  });

  it("rejects cross-task parent", () => {
    expect(
      validateCommentParent({
        parentCommentId: "other-root",
        taskId: "t1",
        comments,
      }),
    ).toMatch(/same task/i);
  });

  it("rejects reply-to-reply", () => {
    expect(
      validateCommentParent({
        parentCommentId: "reply",
        taskId: "t1",
        comments,
      }),
    ).toMatch(/one-level/i);
  });

  it("allows reply to root on same task", () => {
    expect(
      validateCommentParent({
        parentCommentId: "root",
        taskId: "t1",
        comments,
      }),
    ).toBeNull();
  });
});

describe("groupCommentsIntoThreads", () => {
  it("groups roots with chronological replies", () => {
    const comments = [
      comment({
        id: "r2",
        task_id: "t1",
        created_at: "2026-01-01T00:02:00Z",
      }),
      comment({
        id: "r1",
        task_id: "t1",
        created_at: "2026-01-01T00:00:00Z",
      }),
      comment({
        id: "a2",
        task_id: "t1",
        parent_comment_id: "r1",
        created_at: "2026-01-01T00:03:00Z",
      }),
      comment({
        id: "a1",
        task_id: "t1",
        parent_comment_id: "r1",
        created_at: "2026-01-01T00:01:00Z",
      }),
    ];
    const groups = groupCommentsIntoThreads(comments);
    expect(groups.map((g) => g.root.id)).toEqual(["r1", "r2"]);
    expect(groups[0]!.replies.map((r) => r.id)).toEqual(["a1", "a2"]);
    expect(groups[1]!.replies).toEqual([]);
  });

  it("surfaces orphan replies as synthetic roots", () => {
    const comments = [
      comment({
        id: "orphan",
        task_id: "t1",
        parent_comment_id: "gone",
      }),
    ];
    const groups = groupCommentsIntoThreads(comments);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.root.id).toBe("orphan");
  });
});
