import { describe, expect, it } from "vitest";
import {
  STALE_PROJECT_RECONCILE_MS,
  isStaleProjectReconciling,
} from "@/addons/clickup/sync";

describe("isStaleProjectReconciling", () => {
  it("treats missing timestamps as stale", () => {
    expect(isStaleProjectReconciling(null)).toBe(true);
    expect(isStaleProjectReconciling(undefined)).toBe(true);
    expect(isStaleProjectReconciling("not-a-date")).toBe(true);
  });

  it("is fresh inside the lock window", () => {
    const now = Date.parse("2026-05-01T12:00:00.000Z");
    const updated = new Date(now - STALE_PROJECT_RECONCILE_MS + 60_000).toISOString();
    expect(isStaleProjectReconciling(updated, now)).toBe(false);
  });

  it("is stale at or beyond the lock window", () => {
    const now = Date.parse("2026-05-01T12:00:00.000Z");
    const updated = new Date(now - STALE_PROJECT_RECONCILE_MS).toISOString();
    expect(isStaleProjectReconciling(updated, now)).toBe(true);
  });
});
