import { describe, expect, it } from "vitest";
import { resolveNotificationClient } from "@/lib/domain/notifications";

describe("resolveNotificationClient", () => {
  const lookup = {
    clients: [{ id: "c1", name: "Acme Corp", color: "#3b82f6" }],
    projects: [{ id: "p1", slug: "acme-web", client_id: "c1" }],
    tasks: [{ id: "t1", project_id: "p1" }],
    task_comments: [{ id: "cm1", task_id: "t1" }],
    bulletins: [{ id: "b1", project_id: "p1" }],
  };

  it("resolves client from task, comment, and bulletin entity ids", () => {
    expect(
      resolveNotificationClient(
        { entity_type: "task", entity_id: "t1", href: "/" },
        lookup,
      ),
    ).toEqual({ clientName: "Acme Corp", clientColor: "#3b82f6" });

    expect(
      resolveNotificationClient(
        { entity_type: "comment", entity_id: "cm1", href: "/" },
        lookup,
      ),
    ).toEqual({ clientName: "Acme Corp", clientColor: "#3b82f6" });

    expect(
      resolveNotificationClient(
        { entity_type: "bulletin", entity_id: "b1", href: "/" },
        lookup,
      ),
    ).toEqual({ clientName: "Acme Corp", clientColor: "#3b82f6" });
  });

  it("falls back to project id/slug or ?task= in href", () => {
    expect(
      resolveNotificationClient(
        {
          entity_type: null,
          entity_id: null,
          href: "/sovyn/projects/acme-web?task=missing",
        },
        lookup,
      ),
    ).toEqual({ clientName: "Acme Corp", clientColor: "#3b82f6" });

    expect(
      resolveNotificationClient(
        { entity_type: null, entity_id: null, href: "/tasks?task=t1" },
        lookup,
      ),
    ).toEqual({ clientName: "Acme Corp", clientColor: "#3b82f6" });
  });
});
