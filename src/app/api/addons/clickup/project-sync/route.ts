import { NextResponse } from "next/server";
import { requireClickUpManagerApi } from "@/addons/clickup/api-auth";
import {
  isInvalidTokenClickUpError,
  isNotFoundClickUpError,
  isUnauthorizedClickUpError,
  resolveOrgClickUpAuth,
} from "@/addons/clickup/auth";
import {
  getFolder,
  getFolders,
  type ClickUpFolder,
} from "@/addons/clickup/client";
import { getLink, loadSettings } from "@/addons/clickup/db";
import {
  disconnectProjectClickUpSync,
  isStaleProjectReconciling,
  processOutbox,
  reconcileProject,
} from "@/addons/clickup/sync";
import type { ReconcileSummary } from "@/addons/clickup/types";
import type { SupabaseClient } from "@supabase/supabase-js";

export type ClickUpLinkedFolder = {
  id: string;
  name: string;
  /** Parent › … › leaf when nested. */
  path: string;
};

function folderPathLabel(
  folders: ClickUpFolder[],
  folderId: string,
): { name: string; path: string } | null {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const leaf = byId.get(folderId);
  if (!leaf) return null;
  const parts: string[] = [];
  const seen = new Set<string>();
  let cur: ClickUpFolder | undefined = leaf;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    parts.unshift(cur.name);
    const parentId: string = String(cur.parent_folder ?? "").trim();
    cur = parentId ? byId.get(parentId) : undefined;
  }
  return { name: leaf.name, path: parts.join(" › ") };
}

async function resolveLinkedFolder(args: {
  admin: SupabaseClient;
  orgId: string;
  projectId: string;
}): Promise<{
  clickup_folder: ClickUpLinkedFolder | null;
  folder_unreachable: boolean;
  workspace_unreachable: boolean;
  connection_reason: string | null;
}> {
  const { admin, orgId, projectId } = args;
  const folderId = await getLink(admin, orgId, "project", projectId);
  if (!folderId) {
    return {
      clickup_folder: null,
      folder_unreachable: false,
      workspace_unreachable: false,
      connection_reason: null,
    };
  }

  const settings = await loadSettings(admin, orgId);
  if (!settings?.space_id) {
    return {
      clickup_folder: { id: folderId, name: folderId, path: folderId },
      folder_unreachable: true,
      workspace_unreachable: false,
      connection_reason:
        "ClickUp Space is not configured — disconnect and reconnect after setup",
    };
  }

  let auth;
  try {
    auth = await resolveOrgClickUpAuth(admin, orgId);
  } catch (e) {
    return {
      clickup_folder: { id: folderId, name: folderId, path: folderId },
      folder_unreachable: true,
      workspace_unreachable: true,
      connection_reason:
        e instanceof Error
          ? e.message
          : "ClickUp credentials unavailable — disconnect this project",
    };
  }

  try {
    const folders = await getFolders(auth, settings.space_id);
    const labeled = folderPathLabel(folders, folderId);
    if (labeled) {
      return {
        clickup_folder: {
          id: folderId,
          name: labeled.name,
          path: labeled.path,
        },
        folder_unreachable: false,
        workspace_unreachable: false,
        connection_reason: null,
      };
    }
  } catch (e) {
    if (
      isUnauthorizedClickUpError(e) ||
      isInvalidTokenClickUpError(e) ||
      isNotFoundClickUpError(e)
    ) {
      return {
        clickup_folder: { id: folderId, name: folderId, path: folderId },
        folder_unreachable: true,
        workspace_unreachable: true,
        connection_reason:
          "ClickUp workspace is unreachable (account cancelled, token revoked, or Space deleted)",
      };
    }
    /* fall through to single-folder fetch */
  }

  try {
    const folder = await getFolder(auth, folderId);
    const name = folder.name?.trim() || folderId;
    return {
      clickup_folder: { id: folderId, name, path: name },
      folder_unreachable: false,
      workspace_unreachable: false,
      connection_reason: null,
    };
  } catch (e) {
    const reason = isNotFoundClickUpError(e)
      ? "Synced ClickUp folder is missing or deleted"
      : isUnauthorizedClickUpError(e) || isInvalidTokenClickUpError(e)
        ? "ClickUp workspace is unreachable (account cancelled or token revoked)"
        : "Could not verify the synced ClickUp folder";
    return {
      clickup_folder: { id: folderId, name: folderId, path: folderId },
      folder_unreachable: true,
      workspace_unreachable:
        isUnauthorizedClickUpError(e) || isInvalidTokenClickUpError(e),
      connection_reason: reason,
    };
  }
}

async function clearStaleReconcilingLock(
  admin: SupabaseClient,
  orgId: string,
  projectId: string,
  row: {
    reconciling?: boolean | null;
    updated_at?: string | null;
  } | null,
): Promise<{
  cleared: boolean;
  row: Record<string, unknown> | null;
}> {
  if (!row?.reconciling) {
    return { cleared: false, row: row as Record<string, unknown> | null };
  }
  if (!isStaleProjectReconciling(row.updated_at)) {
    return { cleared: false, row: row as Record<string, unknown> | null };
  }

  const now = new Date().toISOString();
  await admin
    .from("addon_clickup_project_sync")
    .update({
      reconciling: false,
      last_error:
        "Reconcile interrupted or timed out. Disconnect if ClickUp is gone, or Re-sync to retry.",
      updated_at: now,
    })
    .eq("organization_id", orgId)
    .eq("project_id", projectId);

  const { data } = await admin
    .from("addon_clickup_project_sync")
    .select("*")
    .eq("organization_id", orgId)
    .eq("project_id", projectId)
    .maybeSingle();

  return { cleared: true, row: (data as Record<string, unknown> | null) ?? null };
}

export async function GET(request: Request) {
  try {
    const auth = await requireClickUpManagerApi(request);
    if ("error" in auth) return auth.error;
    const url = new URL(request.url);
    const projectId = url.searchParams.get("projectId");
    if (!projectId) {
      return NextResponse.json({ error: "projectId required" }, { status: 400 });
    }
    const { data: raw } = await auth.admin
      .from("addon_clickup_project_sync")
      .select("*")
      .eq("organization_id", auth.caller.organization_id)
      .eq("project_id", projectId)
      .maybeSingle();

    const stale = await clearStaleReconcilingLock(
      auth.admin,
      auth.caller.organization_id,
      projectId,
      raw,
    );
    const data = stale.row ?? raw;

    const linked = await resolveLinkedFolder({
      admin: auth.admin,
      orgId: auth.caller.organization_id,
      projectId,
    });

    return NextResponse.json({
      sync: data ?? {
        organization_id: auth.caller.organization_id,
        project_id: projectId,
        enabled: false,
        link_mode: null,
        reconciling: false,
        last_reconcile_summary: null,
        last_error: null,
      },
      clickup_folder: linked.clickup_folder,
      folder_unreachable: linked.folder_unreachable,
      workspace_unreachable: linked.workspace_unreachable,
      connection_reason: linked.connection_reason,
      reconciling_stale_cleared: stale.cleared,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed" },
      { status: 500 },
    );
  }
}

export async function PUT(request: Request) {
  try {
    const auth = await requireClickUpManagerApi(request);
    if ("error" in auth) return auth.error;
    const body = (await request.json()) as {
      projectId?: string;
      enabled?: boolean;
      link_mode?: "link" | "create";
      link_clickup_folder_id?: string | null;
      resync?: boolean;
      /** Fully clear links + stuck reconciling (for cancelled ClickUp accounts). */
      disconnect?: boolean;
    };
    const projectId = body.projectId?.trim();
    if (!projectId) {
      return NextResponse.json({ error: "projectId required" }, { status: 400 });
    }

    const settings = await loadSettings(
      auth.admin,
      auth.caller.organization_id,
    );
    if (!settings?.enabled) {
      return NextResponse.json(
        { error: "Enable the ClickUp addon in Settings → Admin first" },
        { status: 400 },
      );
    }

    const { data: project } = await auth.admin
      .from("projects")
      .select("id, sandbox_mode")
      .eq("id", projectId)
      .eq("organization_id", auth.caller.organization_id)
      .maybeSingle();
    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    if (project.sandbox_mode && body.enabled) {
      return NextResponse.json(
        { error: "Sandbox projects cannot sync to ClickUp" },
        { status: 400 },
      );
    }

    const enabling = body.enabled === true;
    const resync = body.resync === true;
    const disconnect =
      body.disconnect === true || body.enabled === false;
    const linkMode = body.link_mode ?? "create";

    if (disconnect && !enabling && !resync) {
      await disconnectProjectClickUpSync({
        admin: auth.admin,
        orgId: auth.caller.organization_id,
        projectId,
      });
      const { data } = await auth.admin
        .from("addon_clickup_project_sync")
        .select("*")
        .eq("organization_id", auth.caller.organization_id)
        .eq("project_id", projectId)
        .maybeSingle();
      return NextResponse.json({
        sync: data,
        clickup_folder: null,
        folder_unreachable: false,
        workspace_unreachable: false,
        connection_reason: null,
      });
    }

    if (enabling || resync) {
      await auth.admin.from("addon_clickup_project_sync").upsert({
        organization_id: auth.caller.organization_id,
        project_id: projectId,
        enabled: true,
        link_mode: linkMode,
        reconciling: true,
        last_error: null,
        updated_at: new Date().toISOString(),
      });

      let summary: ReconcileSummary;
      try {
        summary = await reconcileProject({
          admin: auth.admin,
          orgId: auth.caller.organization_id,
          projectId,
          linkMode,
          linkClickUpFolderId: body.link_clickup_folder_id,
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await auth.admin.from("addon_clickup_project_sync").upsert({
          organization_id: auth.caller.organization_id,
          project_id: projectId,
          enabled: true,
          link_mode: linkMode,
          reconciling: false,
          last_error: msg,
          updated_at: new Date().toISOString(),
        });
        return NextResponse.json({ error: msg }, { status: 500 });
      }

      await auth.admin.from("addon_clickup_project_sync").upsert({
        organization_id: auth.caller.organization_id,
        project_id: projectId,
        enabled: true,
        link_mode: linkMode,
        reconciling: false,
        last_reconcile_summary: summary,
        last_error: summary.errors[0] ?? null,
        updated_at: new Date().toISOString(),
      });

      // Drain any outbox that queued while reconciling was on
      void processOutbox(auth.admin, auth.caller.organization_id, 50);

      const { data } = await auth.admin
        .from("addon_clickup_project_sync")
        .select("*")
        .eq("organization_id", auth.caller.organization_id)
        .eq("project_id", projectId)
        .maybeSingle();
      const linked = await resolveLinkedFolder({
        admin: auth.admin,
        orgId: auth.caller.organization_id,
        projectId,
      });

      return NextResponse.json({
        sync: data,
        summary,
        clickup_folder: linked.clickup_folder,
        folder_unreachable: linked.folder_unreachable,
        workspace_unreachable: linked.workspace_unreachable,
        connection_reason: linked.connection_reason,
      });
    }

    return NextResponse.json({ error: "No action" }, { status: 400 });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed" },
      { status: 500 },
    );
  }
}
