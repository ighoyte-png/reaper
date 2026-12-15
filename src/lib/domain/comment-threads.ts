/** One-level comment threads (root + replies), matching ClickUp nesting. */

import type { TaskComment } from "@/lib/types";

export type CommentThreadGroup = {
  root: TaskComment;
  replies: TaskComment[];
};

/** Group flat comments into root → replies (chronological within each group). */
export function groupCommentsIntoThreads(
  comments: TaskComment[],
): CommentThreadGroup[] {
  const roots = comments
    .filter((c) => !c.parent_comment_id)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const byParent = new Map<string, TaskComment[]>();
  for (const c of comments) {
    if (!c.parent_comment_id) continue;
    const list = byParent.get(c.parent_comment_id) ?? [];
    list.push(c);
    byParent.set(c.parent_comment_id, list);
  }
  for (const list of byParent.values()) {
    list.sort((a, b) => a.created_at.localeCompare(b.created_at));
  }
  // Orphan replies (parent missing from the set) surface as synthetic roots
  // so they remain visible rather than disappearing.
  const rootIds = new Set(roots.map((r) => r.id));
  const orphans = comments
    .filter(
      (c) =>
        c.parent_comment_id != null && !rootIds.has(c.parent_comment_id),
    )
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  const groups: CommentThreadGroup[] = roots.map((root) => ({
    root,
    replies: byParent.get(root.id) ?? [],
  }));
  for (const orphan of orphans) {
    groups.push({ root: orphan, replies: [] });
  }
  return groups;
}

/**
 * Validate a reply parent against comments already known for the task.
 * Returns an error message, or null when valid / when parent is null.
 */
export function validateCommentParent(args: {
  parentCommentId: string | null | undefined;
  taskId: string;
  comments: Pick<TaskComment, "id" | "task_id" | "parent_comment_id">[];
}): string | null {
  const parentId = args.parentCommentId?.trim() || null;
  if (!parentId) return null;
  const parent = args.comments.find((c) => c.id === parentId);
  if (!parent) return "Parent comment not found";
  if (parent.task_id !== args.taskId) {
    return "Parent comment must belong to the same task";
  }
  if (parent.parent_comment_id) {
    return "Cannot reply to a reply (one-level threads only)";
  }
  return null;
}
