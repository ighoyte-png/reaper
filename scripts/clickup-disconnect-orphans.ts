/**
 * List (and optionally disconnect) ClickUp-synced projects, especially orphans
 * whose linked folder id is dead / reconciling is stuck.
 *
 * Usage:
 *   npx tsx scripts/clickup-disconnect-orphans.ts
 *   npx tsx scripts/clickup-disconnect-orphans.ts --disconnect 90119243220
 *   npx tsx scripts/clickup-disconnect-orphans.ts --disconnect-all-stuck
 */
import { createClient } from "@supabase/supabase-js";
import { readFileSync, existsSync } from "fs";
import { resolve } from "path";
import {
  disconnectProjectClickUpSync,
} from "../src/addons/clickup/sync";

function loadEnvFile(name: string) {
  const path = resolve(process.cwd(), name);
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env) || !process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadEnvFile(".env.local");
loadEnvFile(".env");

const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (!url || !key || key === "[SENSITIVE]") {
  console.error("Missing Supabase URL / service role key");
  process.exit(1);
}

const admin = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function main() {
  const args = process.argv.slice(2);
  const disconnectFolderId = args.includes("--disconnect")
    ? args[args.indexOf("--disconnect") + 1]
    : null;
  const disconnectAllStuck = args.includes("--disconnect-all-stuck");

  const { data: syncRows, error } = await admin
    .from("addon_clickup_project_sync")
    .select(
      "organization_id, project_id, enabled, reconciling, last_error, updated_at",
    )
    .eq("enabled", true);
  if (error) throw new Error(error.message);

  console.log("=== Enabled ClickUp project syncs ===");
  for (const row of syncRows ?? []) {
    const { data: link } = await admin
      .from("addon_clickup_links")
      .select("clickup_id")
      .eq("organization_id", row.organization_id)
      .eq("entity_type", "project")
      .eq("reaper_id", row.project_id)
      .maybeSingle();
    const { data: project } = await admin
      .from("projects")
      .select("name")
      .eq("id", row.project_id)
      .maybeSingle();

    const clickupId = link?.clickup_id ? String(link.clickup_id) : "(none)";
    console.log({
      project: project?.name ?? "(missing)",
      project_id: row.project_id,
      reconciling: row.reconciling,
      clickup_id: clickupId,
      updated_at: row.updated_at,
      last_error: String(row.last_error ?? "").slice(0, 120) || null,
    });

    const shouldDisconnect =
      (disconnectFolderId && clickupId === disconnectFolderId) ||
      (disconnectAllStuck &&
        (Boolean(row.reconciling) ||
          clickupId === "90119243220" ||
          /unreachable|List deleted|ACCESS_100|cancelled/i.test(
            String(row.last_error ?? ""),
          )));

    if (shouldDisconnect) {
      console.log("→ disconnecting", row.project_id);
      await disconnectProjectClickUpSync({
        admin,
        orgId: String(row.organization_id),
        projectId: String(row.project_id),
      });
      console.log("→ done");
    }
  }

  if (!disconnectFolderId && !disconnectAllStuck) {
    console.log(
      "\nDry run only. To disconnect folder 90119243220:\n  npx tsx scripts/clickup-disconnect-orphans.ts --disconnect 90119243220",
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
