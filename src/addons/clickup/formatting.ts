/**
 * Convert Reaper rich-text HTML (TipTap / SimpleRichText) into:
 * - Markdown for ClickUp task `markdown_content`
 * - ClickUp Quill-style rich `comment` blocks for task comments
 */

import {
  decodeHtmlEntities,
  tokenizeHtml,
  type WalkNode,
} from "@/lib/notes-html";
import type {
  ClickUpCommentAttributes,
  ClickUpCommentBlock,
  ClickUpCommentInput,
} from "@/addons/clickup/client";

const HAS_HTML_TAG = /<\/?[a-z][a-z0-9]*(?:\s[^>]*)?\/?>/i;

function isAbsoluteExternalHref(href: string | null | undefined): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (/^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

function rawTextOf(nodes: WalkNode[]): string {
  let out = "";
  for (const node of nodes) {
    if (node.type === "text") {
      out += decodeHtmlEntities(node.text ?? "").replace(/\u00A0/g, " ");
    } else if (node.tag === "BR") {
      out += "\n";
    } else {
      out += rawTextOf(node.children ?? []);
    }
  }
  return out;
}

/** Wrap inline markdown while hoisting leading/trailing spaces outside markers. */
function wrapMarkdownInline(inner: string, marker: string): string {
  if (!inner.trim()) return inner;
  const leading = /^\s*/.exec(inner)?.[0] ?? "";
  const trailing = /\s*$/.exec(inner)?.[0] ?? "";
  const core = inner.slice(leading.length, inner.length - trailing.length);
  if (!core) return inner;
  return `${leading}${marker}${core}${marker}${trailing}`;
}

function formatInlineCodeMarkdown(inner: string): string {
  if (!inner) return "";
  const runs = inner.match(/`+/g);
  const maxRun = runs ? Math.max(...runs.map((r) => r.length)) : 0;
  const fence = "`".repeat(maxRun + 1);
  const pad =
    inner.startsWith("`") || inner.endsWith("`") || (inner.startsWith(" ") && inner.endsWith(" "))
      ? " "
      : "";
  return `${fence}${pad}${inner}${pad}${fence}`;
}

function mentionText(node: WalkNode, fallback: string): string {
  const raw = (node.attrs?.["data-label"] ?? fallback).trim();
  if (!raw) return "";
  return `@${raw.replace(/^@/, "")}`;
}

function customEmojiText(node: WalkNode): string {
  const name = String(node.attrs?.["data-name"] ?? "").trim();
  return name ? `:${name}:` : "";
}

function renderMarkdownInline(nodes: WalkNode[]): string {
  let out = "";
  for (const node of nodes) {
    if (node.type === "text") {
      out += decodeHtmlEntities(node.text ?? "").replace(/\u00A0/g, " ");
      continue;
    }
    const tag = (node.tag ?? "").toUpperCase();
    const children = node.children ?? [];

    if (tag === "BR") {
      out += "\n";
      continue;
    }
    if (tag === "IMG") {
      if (node.attrs?.["data-type"] === "custom-emoji") {
        out += customEmojiText(node);
      } else {
        const alt = decodeHtmlEntities(node.attrs?.alt ?? "").trim();
        if (alt) out += alt;
      }
      continue;
    }
    if (tag === "SPAN" && node.attrs?.["data-type"] === "mention") {
      out += mentionText(node, rawTextOf(children));
      continue;
    }
    if (tag === "STRONG" || tag === "B") {
      out += wrapMarkdownInline(renderMarkdownInline(children), "**");
      continue;
    }
    if (tag === "EM" || tag === "I") {
      out += wrapMarkdownInline(renderMarkdownInline(children), "*");
      continue;
    }
    if (tag === "CODE") {
      out += formatInlineCodeMarkdown(rawTextOf(children));
      continue;
    }
    if (tag === "A") {
      const label = renderMarkdownInline(children);
      const href = isAbsoluteExternalHref(node.attrs?.href);
      if (!href) {
        out += label;
      } else if (!label.trim() || label.trim() === href) {
        out += href;
      } else {
        out += `[${label}](${href})`;
      }
      continue;
    }
    out += renderMarkdownInline(children);
  }
  return out;
}

function renderMarkdownList(
  listNode: WalkNode,
  ordered: boolean,
  depth: number,
): string {
  const indent = "  ".repeat(depth);
  const lines: string[] = [];
  let index = 1;

  for (const child of listNode.children ?? []) {
    if (child.type !== "element" || (child.tag ?? "").toUpperCase() !== "LI") {
      continue;
    }
    const prefix = ordered ? `${indent}${index}. ` : `${indent}- `;
    index += 1;

    const itemParts: string[] = [];
    const nestedLists: string[] = [];

    for (const liChild of child.children ?? []) {
      if (liChild.type === "element") {
        const t = (liChild.tag ?? "").toUpperCase();
        if (t === "UL" || t === "OL") {
          const nested = renderMarkdownList(liChild, t === "OL", depth + 1);
          if (nested) nestedLists.push(nested);
          continue;
        }
        if (t === "P" || t === "DIV") {
          const text = renderMarkdownInline(liChild.children ?? []).trim();
          if (text) itemParts.push(text);
          continue;
        }
        if (t === "PRE") {
          const code = rawTextOf(liChild.children ?? []).replace(/\n+$/, "");
          if (code) itemParts.push(`\`\`\`\n${code}\n\`\`\``);
          continue;
        }
      }
      const inline = renderMarkdownInline([liChild]);
      if (inline.trim()) itemParts.push(inline.trim());
    }

    const itemText = itemParts.join("\n").trim();
    if (itemText) {
      const subLines = itemText.split("\n");
      lines.push(`${prefix}${subLines[0]}`);
      const contIndent = " ".repeat(prefix.length);
      for (let i = 1; i < subLines.length; i += 1) {
        lines.push(`${contIndent}${subLines[i]}`);
      }
    } else if (nestedLists.length === 0) {
      lines.push(`${prefix}`.trimEnd());
    }
    for (const nested of nestedLists) {
      lines.push(nested);
    }
  }

  return lines.join("\n");
}

function renderMarkdownBlocks(nodes: WalkNode[]): string {
  const blocks: string[] = [];
  let inlineBuf: WalkNode[] = [];

  const flushInline = () => {
    if (inlineBuf.length === 0) return;
    const text = renderMarkdownInline(inlineBuf).trim();
    inlineBuf = [];
    if (text) blocks.push(text);
  };

  for (const node of nodes) {
    if (node.type === "text") {
      if ((node.text ?? "").trim() || inlineBuf.length > 0) {
        inlineBuf.push(node);
      }
      continue;
    }
    const tag = (node.tag ?? "").toUpperCase();
    const children = node.children ?? [];

    if (tag === "H1" || tag === "H2" || tag === "H3") {
      flushInline();
      const level = Number(tag[1]);
      const text = renderMarkdownInline(children).trim();
      if (text) blocks.push(`${"#".repeat(level)} ${text}`);
      continue;
    }
    if (tag === "P" || tag === "DIV") {
      flushInline();
      const text = renderMarkdownInline(children).trim();
      if (text) blocks.push(text);
      continue;
    }
    if (tag === "PRE") {
      flushInline();
      const code = rawTextOf(children).replace(/\r\n/g, "\n").replace(/\n+$/, "");
      if (code) blocks.push(`\`\`\`\n${code}\n\`\`\``);
      continue;
    }
    if (tag === "UL" || tag === "OL") {
      flushInline();
      const rendered = renderMarkdownList(node, tag === "OL", 0);
      if (rendered) blocks.push(rendered);
      continue;
    }
    inlineBuf.push(node);
  }

  flushInline();
  return blocks.join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Convert Reaper HTML notes into ClickUp-compatible Markdown (`markdown_content`).
 * Plain text (without HTML tags) is preserved as-is.
 */
export function notesToMarkdown(notes: string | null | undefined): string {
  if (!notes) return "";
  if (!HAS_HTML_TAG.test(notes)) {
    return notes.replace(/\r\n/g, "\n").replace(/\u00A0/g, " ").trim();
  }
  return renderMarkdownBlocks(tokenizeHtml(notes));
}

// ---------------------------------------------------------------------------
// ClickUp rich-text comment blocks (Quill Delta-style `comment` array)
// ---------------------------------------------------------------------------

type InlineMarks = {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  code?: boolean;
  link?: string;
};

function cleanInlineAttrs(marks: InlineMarks): ClickUpCommentAttributes | undefined {
  const attrs: ClickUpCommentAttributes = {};
  if (marks.bold) attrs.bold = true;
  if (marks.italic) attrs.italic = true;
  if (marks.underline) attrs.underline = true;
  if (marks.code) attrs.code = true;
  if (marks.link) attrs.link = marks.link;
  return Object.keys(attrs).length > 0 ? attrs : undefined;
}

function sameAttrs(
  a: ClickUpCommentAttributes | undefined,
  b: ClickUpCommentAttributes | undefined,
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Convert Reaper HTML comment body into ClickUp rich-text `comment` blocks.
 */
export function notesToClickUpCommentBlocks(
  notes: string | null | undefined,
): ClickUpCommentBlock[] {
  if (!notes) return [];
  if (!HAS_HTML_TAG.test(notes)) {
    const plain = notes.replace(/\r\n/g, "\n").replace(/\u00A0/g, " ").trim();
    return plain ? [{ text: plain }] : [];
  }

  const blocks: ClickUpCommentBlock[] = [];

  const pushText = (text: string, marks: InlineMarks) => {
    const normalized = text.replace(/\u00A0/g, " ");
    if (!normalized) return;
    const attributes = cleanInlineAttrs(marks);
    const prev = blocks[blocks.length - 1];
    // Never merge into a block-formatted newline (list / code-block).
    if (prev && prev.text !== "\n" && sameAttrs(prev.attributes, attributes)) {
      prev.text += normalized;
      return;
    }
    blocks.push(attributes ? { text: normalized, attributes } : { text: normalized });
  };

  const pushNewline = (blockAttrs?: ClickUpCommentAttributes) => {
    blocks.push(blockAttrs ? { text: "\n", attributes: blockAttrs } : { text: "\n" });
  };

  const walkInline = (nodes: WalkNode[], marks: InlineMarks) => {
    for (const node of nodes) {
      if (node.type === "text") {
        pushText(decodeHtmlEntities(node.text ?? ""), marks);
        continue;
      }
      const tag = (node.tag ?? "").toUpperCase();
      const children = node.children ?? [];

      if (tag === "BR") {
        pushNewline();
        continue;
      }
      if (tag === "IMG") {
        if (node.attrs?.["data-type"] === "custom-emoji") {
          pushText(customEmojiText(node), marks);
        } else {
          const alt = decodeHtmlEntities(node.attrs?.alt ?? "").trim();
          if (alt) pushText(alt, marks);
        }
        continue;
      }
      if (tag === "SPAN" && node.attrs?.["data-type"] === "mention") {
        pushText(mentionText(node, rawTextOf(children)), marks);
        continue;
      }
      if (tag === "STRONG" || tag === "B") {
        walkInline(children, { ...marks, bold: true });
        continue;
      }
      if (tag === "EM" || tag === "I") {
        walkInline(children, { ...marks, italic: true });
        continue;
      }
      if (tag === "U") {
        walkInline(children, { ...marks, underline: true });
        continue;
      }
      if (tag === "CODE") {
        walkInline(children, { ...marks, code: true });
        continue;
      }
      if (tag === "A") {
        const href = isAbsoluteExternalHref(node.attrs?.href);
        walkInline(children, href ? { ...marks, link: href } : marks);
        continue;
      }
      walkInline(children, marks);
    }
  };

  const walkList = (
    listNode: WalkNode,
    listType: "bullet" | "ordered",
    indent: number,
  ) => {
    const lineAttrs: ClickUpCommentAttributes = {
      list: { list: listType },
      ...(indent > 0 ? { indent } : {}),
    };

    for (const child of listNode.children ?? []) {
      if (child.type !== "element" || (child.tag ?? "").toUpperCase() !== "LI") {
        continue;
      }
      const nestedLists: WalkNode[] = [];
      let emittedForItem = false;

      for (const liChild of child.children ?? []) {
        if (liChild.type === "element") {
          const t = (liChild.tag ?? "").toUpperCase();
          if (t === "UL" || t === "OL") {
            nestedLists.push(liChild);
            continue;
          }
          if (t === "P" || t === "DIV") {
            if (emittedForItem) pushNewline();
            walkInline(liChild.children ?? [], {});
            emittedForItem = true;
            continue;
          }
        }
        walkInline([liChild], {});
        emittedForItem = true;
      }

      if (emittedForItem || nestedLists.length === 0) {
        pushNewline(lineAttrs);
      }

      for (const nested of nestedLists) {
        const nestedType =
          (nested.tag ?? "").toUpperCase() === "OL" ? "ordered" : "bullet";
        walkList(nested, nestedType, indent + 1);
      }
    }
  };

  const walkBlocks = (nodes: WalkNode[]) => {
    for (const node of nodes) {
      if (node.type === "text") {
        const decoded = decodeHtmlEntities(node.text ?? "");
        if (decoded.trim()) pushText(decoded, {});
        continue;
      }
      const tag = (node.tag ?? "").toUpperCase();
      const children = node.children ?? [];

      if (tag === "H1" || tag === "H2" || tag === "H3") {
        const before = blocks.length;
        walkInline(children, { bold: true });
        if (blocks.length > before) pushNewline();
        continue;
      }
      if (tag === "P" || tag === "DIV") {
        const before = blocks.length;
        walkInline(children, {});
        if (blocks.length > before) pushNewline();
        continue;
      }
      if (tag === "PRE") {
        const code = rawTextOf(children).replace(/\r\n/g, "\n").replace(/\n+$/, "");
        if (!code) continue;
        for (const line of code.split("\n")) {
          if (line) pushText(line, {});
          pushNewline({ "code-block": { "code-block": "plain" } });
        }
        continue;
      }
      if (tag === "UL" || tag === "OL") {
        walkList(node, tag === "OL" ? "ordered" : "bullet", 0);
        continue;
      }
      walkInline([node], {});
    }
  };

  walkBlocks(tokenizeHtml(notes));

  // Trim leading plain newlines.
  while (blocks.length > 0 && blocks[0]!.text === "\n" && !blocks[0]!.attributes) {
    blocks.shift();
  }
  // Trim trailing plain newlines (never trim list / code-block line terminators).
  while (
    blocks.length > 0 &&
    blocks[blocks.length - 1]!.text === "\n" &&
    !blocks[blocks.length - 1]!.attributes
  ) {
    blocks.pop();
  }

  return blocks;
}

/**
 * Build the ClickUp comment API payload (rich `comment` blocks when any
 * formatting is present, plain `commentText` otherwise) plus plain text for
 * content hashing / empty checks.
 */
export function commentPayloadFromHtml(
  body: string | null | undefined,
  plainFallback: string,
): ClickUpCommentInput {
  const blocks = notesToClickUpCommentBlocks(body);
  const hasRichFormatting = blocks.some(
    (b) => b.attributes && Object.keys(b.attributes).length > 0,
  );
  if (hasRichFormatting) {
    return { comment: blocks };
  }
  return { commentText: plainFallback };
}
