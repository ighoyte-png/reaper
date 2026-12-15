/**
 * Order outbox rows so unlinked task creates run in Reaper sort_order,
 * and parent comments drain before their replies.
 * Already-linked updates and non-task ops keep relative created_at order after creates.
 */

export type OutboxOrderRow = {
  id: string;
  entity_type: string;
  reaper_id: string;
  op: string;
  created_at?: string | null;
};

/**
 * Stable drain order:
 * 1) unlinked task upserts (by sort_order, then created_at)
 * 2) unlinked comment upserts (roots before replies; parent before its child)
 * 3) everything else in original relative order
 */
export function orderOutboxRowsForDrain(
  rows: OutboxOrderRow[],
  opts: {
    /** reaper task id → sort_order */
    taskSortOrder: Map<string, number>;
    /** reaper task ids that already have a ClickUp link */
    linkedTaskIds: Set<string>;
    /** reaper comment id → parent_comment_id (null/undefined = root) */
    commentParentById?: Map<string, string | null | undefined>;
    /** reaper comment ids that already have a ClickUp link */
    linkedCommentIds?: Set<string>;
  },
): OutboxOrderRow[] {
  const withIndex = rows.map((row, index) => ({ row, index }));
  const commentParentById = opts.commentParentById ?? new Map();
  const linkedCommentIds = opts.linkedCommentIds ?? new Set<string>();

  function isUnlinkedTaskCreate(row: OutboxOrderRow): boolean {
    if (row.entity_type !== "task") return false;
    if (row.op === "delete") return false;
    return !opts.linkedTaskIds.has(row.reaper_id);
  }

  function isUnlinkedCommentCreate(row: OutboxOrderRow): boolean {
    if (row.entity_type !== "comment") return false;
    if (row.op === "delete") return false;
    return !linkedCommentIds.has(row.reaper_id);
  }

  /** 0 = task create, 1 = comment create, 2 = other */
  function bucket(row: OutboxOrderRow): number {
    if (isUnlinkedTaskCreate(row)) return 0;
    if (isUnlinkedCommentCreate(row)) return 1;
    return 2;
  }

  withIndex.sort((a, b) => {
    const ba = bucket(a.row);
    const bb = bucket(b.row);
    if (ba !== bb) return ba - bb;

    if (ba === 0) {
      const sa = opts.taskSortOrder.get(a.row.reaper_id) ?? Number.MAX_SAFE_INTEGER;
      const sb = opts.taskSortOrder.get(b.row.reaper_id) ?? Number.MAX_SAFE_INTEGER;
      if (sa !== sb) return sa - sb;
      const ca = a.row.created_at ?? "";
      const cb = b.row.created_at ?? "";
      if (ca !== cb) return ca < cb ? -1 : 1;
      return a.index - b.index;
    }

    if (ba === 1) {
      const aParent = commentParentById.get(a.row.reaper_id) ?? null;
      const bParent = commentParentById.get(b.row.reaper_id) ?? null;
      if (aParent === b.row.reaper_id) return 1;
      if (bParent === a.row.reaper_id) return -1;
      const aIsReply = Boolean(aParent);
      const bIsReply = Boolean(bParent);
      if (aIsReply !== bIsReply) return aIsReply ? 1 : -1;
      const ca = a.row.created_at ?? "";
      const cb = b.row.created_at ?? "";
      if (ca !== cb) return ca < cb ? -1 : 1;
      return a.index - b.index;
    }

    return a.index - b.index;
  });

  return withIndex.map((x) => x.row);
}
