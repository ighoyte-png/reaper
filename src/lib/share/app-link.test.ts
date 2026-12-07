import { describe, expect, it } from "vitest";
import { absoluteAppUrl } from "@/lib/share/app-link";

describe("absoluteAppUrl", () => {
  it("prefixes relative paths with the site origin", () => {
    const url = absoluteAppUrl("/acme/projects/client/job?task=t1");
    expect(url).toMatch(/^https?:\/\//);
    expect(url.endsWith("/acme/projects/client/job?task=t1")).toBe(true);
  });

  it("leaves absolute http(s) URLs unchanged", () => {
    expect(absoluteAppUrl("https://example.com/x")).toBe("https://example.com/x");
  });
});
