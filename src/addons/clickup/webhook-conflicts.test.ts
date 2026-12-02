import { describe, expect, it } from "vitest";
import {
  findConflictingSpaceWebhooks,
  normalizeWebhookEndpoint,
} from "@/addons/clickup/inbound";
import type { ClickUpWebhook } from "@/addons/clickup/client";

describe("findConflictingSpaceWebhooks", () => {
  const endpoint = "https://app.reaperpm.com/api/addons/clickup/webhook";

  it("normalizes trailing slashes on endpoints", () => {
    expect(normalizeWebhookEndpoint(`${endpoint}/`)).toBe(endpoint);
  });

  it("includes the known stored id even when space differs", () => {
    const hooks: ClickUpWebhook[] = [
      {
        id: "stored",
        space_id: "999",
        endpoint: "https://other.example/webhook",
      },
    ];
    const found = findConflictingSpaceWebhooks(hooks, {
      spaceId: "111",
      endpoint,
      knownId: "stored",
    });
    expect(found.map((h) => h.id)).toEqual(["stored"]);
  });

  it("matches orphans by space id when stored id is gone", () => {
    const hooks: ClickUpWebhook[] = [
      {
        id: "orphan",
        space_id: "111",
        endpoint,
      },
      {
        id: "other-space",
        space_id: "222",
        endpoint: "https://other.example/webhook",
      },
    ];
    const found = findConflictingSpaceWebhooks(hooks, {
      spaceId: "111",
      endpoint,
      knownId: "stale-missing",
    });
    expect(found.map((h) => h.id)).toEqual(["orphan"]);
  });

  it("matches endpoint orphans with blank space_id", () => {
    const hooks: ClickUpWebhook[] = [
      {
        id: "blank-space",
        space_id: null,
        endpoint: `${endpoint}/`,
      },
    ];
    const found = findConflictingSpaceWebhooks(hooks, {
      spaceId: "111",
      endpoint,
      knownId: null,
    });
    expect(found.map((h) => h.id)).toEqual(["blank-space"]);
  });

  it("does not delete a different space that shares the Reaper endpoint", () => {
    const hooks: ClickUpWebhook[] = [
      {
        id: "space-a",
        space_id: "111",
        endpoint,
      },
      {
        id: "space-b",
        space_id: "222",
        endpoint,
      },
    ];
    const found = findConflictingSpaceWebhooks(hooks, {
      spaceId: "111",
      endpoint,
      knownId: null,
    });
    expect(found.map((h) => h.id)).toEqual(["space-a"]);
  });
});
