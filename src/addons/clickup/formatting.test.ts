import { describe, expect, it } from "vitest";
import {
  commentPayloadFromHtml,
  notesToClickUpCommentBlocks,
  notesToMarkdown,
} from "@/addons/clickup/formatting";

describe("notesToMarkdown", () => {
  it("converts headings, bold, italic, inline code, and links", () => {
    const html =
      '<h1>Spec</h1><p>Check <strong>bold</strong>, <em>italic</em>, <code>npm test</code>, and <a href="https://example.com">docs</a>.</p>';
    expect(notesToMarkdown(html)).toBe(
      "# Spec\n\nCheck **bold**, *italic*, `npm test`, and [docs](https://example.com).",
    );
  });

  it("hoists whitespace outside bold/italic markers", () => {
    expect(notesToMarkdown("<p><strong>Hello </strong><em>world</em></p>")).toBe(
      "**Hello** *world*",
    );
    expect(notesToMarkdown("<p><strong>Hello</strong><em> world</em></p>")).toBe(
      "**Hello** *world*",
    );
  });

  it("converts bulleted, ordered, and nested lists from TipTap HTML", () => {
    const html =
      "<ul><li><p>First</p><ul><li><p>Nested</p></li></ul></li><li><p>Second</p></li></ul><ol><li><p>One</p></li><li><p>Two</p></li></ol>";
    expect(notesToMarkdown(html)).toBe(
      "- First\n  - Nested\n- Second\n\n1. One\n2. Two",
    );
  });

  it("converts fenced code blocks, mentions, and custom emojis", () => {
    const html =
      '<p>Ping <span data-type="mention" data-id="p1" data-label="Ian">@Ian</span> <img data-type="custom-emoji" data-name="shipit" src="/api/emojis/shipit" /></p><pre><code>const x = 1;\nconsole.log(x);</code></pre>';
    expect(notesToMarkdown(html)).toBe(
      "Ping @Ian :shipit:\n\n```\nconst x = 1;\nconsole.log(x);\n```",
    );
  });

  it("preserves plain text without HTML tags", () => {
    expect(notesToMarkdown("Plain line 1\n\n- item")).toBe(
      "Plain line 1\n\n- item",
    );
  });
});

describe("notesToClickUpCommentBlocks", () => {
  it("builds inline rich attributes (bold, italic, underline, code, link)", () => {
    const html =
      '<p><strong>Bold</strong> <em>ital</em> <u>under</u> <code>fn()</code> <a href="https://reaperpm.com">link</a></p>';
    expect(notesToClickUpCommentBlocks(html)).toEqual([
      { text: "Bold", attributes: { bold: true } },
      { text: " " },
      { text: "ital", attributes: { italic: true } },
      { text: " " },
      { text: "under", attributes: { underline: true } },
      { text: " " },
      { text: "fn()", attributes: { code: true } },
      { text: " " },
      { text: "link", attributes: { link: "https://reaperpm.com" } },
    ]);
  });

  it("attaches Quill list attributes to item trailing newlines including nested indent", () => {
    const html =
      "<ul><li><p>Top</p><ul><li><p>Sub</p></li></ul></li></ul><ol><li><p>Step 1</p></li></ol>";
    expect(notesToClickUpCommentBlocks(html)).toEqual([
      { text: "Top" },
      { text: "\n", attributes: { list: { list: "bullet" } } },
      { text: "Sub" },
      { text: "\n", attributes: { list: { list: "bullet" }, indent: 1 } },
      { text: "Step 1" },
      { text: "\n", attributes: { list: { list: "ordered" } } },
    ]);
  });

  it("applies code-block attribute per line for pre blocks", () => {
    const html = "<pre><code>a = 1\nb = 2</code></pre>";
    expect(notesToClickUpCommentBlocks(html)).toEqual([
      { text: "a = 1" },
      { text: "\n", attributes: { "code-block": { "code-block": "plain" } } },
      { text: "b = 2" },
      { text: "\n", attributes: { "code-block": { "code-block": "plain" } } },
    ]);
  });

  it("renders headings as bold lines in comments", () => {
    const html = "<h2>Heading</h2><p>Body</p>";
    expect(notesToClickUpCommentBlocks(html)).toEqual([
      { text: "Heading", attributes: { bold: true } },
      { text: "\n" },
      { text: "Body" },
    ]);
  });

  it("uses rich comment payload only when formatting is present", () => {
    expect(commentPayloadFromHtml("<p>Just plain</p>", "Just plain")).toEqual({
      commentText: "Just plain",
    });
    expect(
      commentPayloadFromHtml("<p><strong>Bold</strong></p>", "Bold"),
    ).toEqual({
      comment: [{ text: "Bold", attributes: { bold: true } }],
    });
  });
});
