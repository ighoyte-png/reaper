import { NextResponse } from "next/server";
import {
  getLink,
} from "@/addons/clickup/db";
import {
  hydrateThreadedRepliesForTask,
  pruneCommentsDeletedInClickUpForReaperTask,
} from "@/addons/clickup/inbound";
import { requireAuthApiAccess } from "@/lib/api/require-auth";

export const runtime = "nodejs";

/**
 * Opportunistic CU→Reaper comment prune (+ thread hydrate) for one task.
 * ClickUp does not emit a comment-deleted webhook and does not embed replies
 * in task comment events, so we reconcile when a thread is opened.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireAuthApiAccess(request);
    if ("error" in auth) return auth.error;

    const body = (await request.json().catch(() => ({}))) as {
      task_id?: string;
    };
    const taskId = body.task_id?.trim();
    if (!taskId) {
      return NextResponse.json({ error: "task_id required" }, { status: 400 });
    }

    const orgId = auth.caller.organization_id;
    let hydrated = 0;
    const clickUpTaskId = await getLink(auth.admin, orgId, "task", taskId);
    if (clickUpTaskId) {
      try {
        hydrated = await hydrateThreadedRepliesForTask({
          admin: auth.admin,
          orgId,
          clickUpTaskId,
        });
      } catch {
        /* non-fatal — prune still runs */
      }
    }

    const removed = await pruneCommentsDeletedInClickUpForReaperTask({
      admin: auth.admin,
      orgId,
      reaperTaskId: taskId,
    });
    return NextResponse.json({ ok: true, removed, hydrated });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed" },
      { status: 500 },
    );
  }
}
