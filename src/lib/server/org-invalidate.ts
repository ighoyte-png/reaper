import { createAdminClient, isServiceRoleConfigured } from "@/lib/supabase/admin";
import {
  ORG_INVALIDATE_EVENT,
  buildOrgInvalidatePayload,
} from "@/lib/realtime/org-invalidate";

/**
 * Best-effort org-live invalidate via Realtime HTTP broadcast (no WebSocket).
 * Call after server writers mutate tables peers used to learn via postgres_changes.
 */
export async function broadcastOrgInvalidate(
  organizationId: string,
  tables: string[],
  opts?: { projectIds?: string[] },
): Promise<void> {
  const orgId = organizationId?.trim();
  if (!orgId || !tables.length) return;
  if (!isServiceRoleConfigured()) return;

  const payload = buildOrgInvalidatePayload({
    organizationId: orgId,
    tables,
    projectIds: opts?.projectIds,
  });
  if (payload.tables.length === 0) return;

  try {
    const admin = createAdminClient();
    const channel = admin.channel(`org-live:${orgId}`);
    try {
      // httpSend avoids opening a billed Realtime WebSocket from the server.
      await channel.httpSend(ORG_INVALIDATE_EVENT, payload);
    } finally {
      await admin.removeChannel(channel);
    }
  } catch (err) {
    console.warn("broadcastOrgInvalidate failed", err);
  }
}
