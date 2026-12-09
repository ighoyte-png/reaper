/**
 * Convert Reaper rich-text HTML (TipTap / SimpleRichText) into:
 * - Markdown for ClickUp task `markdown_content`
 * - ClickUp Quill-style rich `comment` blocks for task comments
 */

import {
  decodeHtmlEntities,
  sanitizeNotesHtml,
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

// ---------------------------------------------------------------------------
// Inbound ClickUp → Reaper HTML (Markdown descriptions + Quill comment blocks)
// ---------------------------------------------------------------------------

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderMarkdownInlineToHtml(text: string): string {
  // 1. Protect inline code spans so markers inside code aren't parsed.
  const codePlaceholders: string[] = [];
  let s = text.replace(/`([^`\n]+)`/g, (_m, code: string) => {
    const idx = codePlaceholders.length;
    codePlaceholders.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  // 2. Escape remaining raw HTML before applying markdown inline syntax.
  s = escapeHtml(s);

  // 3. Markdown links [label](https://...) or [label](mailto:...)
  s = s.replace(
    /\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^)\s]+)\)/gi,
    (_m, label: string, url: string) =>
      `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`,
  );

  // 4. Bold (**text** or __text__)
  s = s.replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/__([^_\n]+?)__/g, "<strong>$1</strong>");

  // 5. Italic (*text* or _text_) — avoid matching snake_case identifiers.
  s = s.replace(/(?<!\*)\*([^*\n]+?)\*(?!\*)/g, "<em>$1</em>");
  s = s.replace(/(^|[\s(])_([^_\n]+?)_(?=$|[\s).,!?;:])/g, "$1<em>$2</em>");

  // 6. Restore inline code placeholders.
  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx: string) => {
    return codePlaceholders[Number(idx)] ?? "";
  });

  return s;
}

/**
 * Convert ClickUp `markdown_description` into sanitized Reaper TipTap HTML.
 */
export function markdownToNotesHtml(
  markdown: string | null | undefined,
): string {
  if (!markdown) return "";
  const normalized = markdown.replace(/\r\n/g, "\n").trim();
  if (!normalized) return "";

  const lines = normalized.split("\n");
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;

    // Blank line
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (/^```/.test(line.trim())) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i]!.trim())) {
        codeLines.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length) i += 1; // consume closing ```
      out.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    // Headings (# .. ###; h4-h6 map to h3 since Reaper allows h1-h3)
    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(line.trim());
    if (headingMatch) {
      const level = Math.min(3, headingMatch[1]!.length);
      out.push(
        `<h${level}>${renderMarkdownInlineToHtml(headingMatch[2]!.trim())}</h${level}>`,
      );
      i += 1;
      continue;
    }

    // Bullet or ordered list
    const listMatch = /^(\s*)(?:([-*+])|(\d+)\.)\s+(.*)$/.exec(line);
    if (listMatch) {
      const ordered = Boolean(listMatch[3]);
      const tag = ordered ? "ol" : "ul";
      const items: string[] = [];
      while (i < lines.length) {
        const lm = /^(\s*)(?:([-*+])|(\d+)\.)\s+(.*)$/.exec(lines[i]!);
        if (!lm) break;
        const itemOrdered = Boolean(lm[3]);
        if (itemOrdered !== ordered) break;
        items.push(`<li><p>${renderMarkdownInlineToHtml(lm[4]!.trim())}</p></li>`);
        i += 1;
      }
      out.push(`<${tag}>${items.join("")}</${tag}>`);
      continue;
    }

    // Paragraph (consecutive non-blank, non-block lines)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i]!;
      if (!cur.trim()) break;
      if (
        /^```/.test(cur.trim()) ||
        /^#{1,6}\s+/.test(cur.trim()) ||
        /^\s*(?:[-*+]|\d+\.)\s+/.test(cur)
      ) {
        break;
      }
      paraLines.push(renderMarkdownInlineToHtml(cur));
      i += 1;
    }
    if (paraLines.length > 0) {
      out.push(`<p>${paraLines.join("<br>")}</p>`);
    }
  }

  return sanitizeNotesHtml(out.join(""));
}

export type ClickUpInboundCommentPart =
  | string
  | {
      text?: string;
      type?: string;
      user?: { id?: number; username?: string; email?: string };
      emoticon?: { code?: string };
      attributes?: Record<string, unknown>;
    };

function extractListKind(
  attrs: Record<string, unknown> | undefined,
): "bullet" | "ordered" | null {
  if (!attrs || !attrs.list) return null;
  const raw =
    typeof attrs.list === "string"
      ? attrs.list
      : typeof attrs.list === "object" && attrs.list !== null
        ? String((attrs.list as { list?: unknown }).list ?? "")
        : "";
  if (raw === "ordered") return "ordered";
  if (
    raw === "bullet" ||
    raw === "checked" ||
    raw === "unchecked" ||
    raw === "toggled"
  ) {
    return "bullet";
  }
  return null;
}

function isCodeBlockAttr(attrs: Record<string, unknown> | undefined): boolean {
  if (!attrs) return false;
  return Boolean(attrs["code-block"]);
}

function renderInlineClickUpSegment(
  text: string,
  attrs: Record<string, unknown> | undefined,
): string {
  if (!text) return "";
  let html = escapeHtml(text);
  if (!attrs) return html;
  if (attrs.code) html = `<code>${html}</code>`;
  if (attrs.bold) html = `<strong>${html}</strong>`;
  if (attrs.italic) html = `<em>${html}</em>`;
  if (attrs.underline) html = `<u>${html}</u>`;
  const link = typeof attrs.link === "string" ? isAbsoluteExternalHref(attrs.link) : null;
  if (link) {
    html = `<a href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">${html}</a>`;
  }
  return html;
}

/**
 * Convert ClickUp's Quill-style `comment.comment` array into sanitized Reaper HTML.
 */
export function clickUpCommentBlocksToNotesHtml(
  parts: ReadonlyArray<ClickUpInboundCommentPart>,
): string {
  type Line = {
    html: string;
    raw: string;
    list: "bullet" | "ordered" | null;
    codeBlock: boolean;
  };

  const lines: Line[] = [];
  let curHtml = "";
  let curRaw = "";

  const flushLine = (attrs?: Record<string, unknown>) => {
    lines.push({
      html: curHtml,
      raw: curRaw,
      list: extractListKind(attrs),
      codeBlock: isCodeBlockAttr(attrs),
    });
    curHtml = "";
    curRaw = "";
  };

  for (const part of parts) {
    if (typeof part === "string") {
      const pieces = part.replace(/\r\n/g, "\n").split("\n");
      for (let idx = 0; idx < pieces.length; idx += 1) {
        const piece = pieces[idx]!;
        if (piece) {
          curHtml += escapeHtml(piece);
          curRaw += piece;
        }
        if (idx < pieces.length - 1) flushLine();
      }
      continue;
    }

    if (part.type === "tag" && part.user?.username) {
      const mention = `@${part.user.username.replace(/^@/, "")}`;
      curHtml += escapeHtml(mention);
      curRaw += mention;
      continue;
    }

    if (part.type === "emoticon" && part.emoticon?.code) {
      const code = parseInt(part.emoticon.code, 16);
      const glyph = Number.isFinite(code)
        ? String.fromCodePoint(code)
        : String(part.text ?? "");
      curHtml += escapeHtml(glyph);
      curRaw += glyph;
      continue;
    }

    const rawText = String(part.text ?? "").replace(/\r\n/g, "\n");
    const attrs = part.attributes;

    // Block-level newline fragment (ClickUp/Quill convention)
    if (rawText === "\n") {
      flushLine(attrs);
      continue;
    }

    const pieces = rawText.split("\n");
    for (let idx = 0; idx < pieces.length; idx += 1) {
      const piece = pieces[idx]!;
      if (piece) {
        curHtml += renderInlineClickUpSegment(piece, attrs);
        curRaw += piece;
      }
      if (idx < pieces.length - 1) {
        flushLine(idx === pieces.length - 2 ? attrs : undefined);
      }
    }
  }

  if (curHtml || curRaw) {
    flushLine();
  }

  // Group consecutive lines into HTML blocks (<p>, <ul>, <ol>, <pre><code>).
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.codeBlock) {
      const codeLines: string[] = [];
      while (i < lines.length && lines[i]!.codeBlock) {
        codeLines.push(lines[i]!.raw);
        i += 1;
      }
      out.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      continue;
    }
    if (line.list) {
      const kind = line.list;
      const tag = kind === "ordered" ? "ol" : "ul";
      const items: string[] = [];
      while (i < lines.length && lines[i]!.list === kind) {
        items.push(`<li><p>${lines[i]!.html}</p></li>`);
        i += 1;
      }
      out.push(`<${tag}>${items.join("")}</${tag}>`);
      continue;
    }
    if (!line.html.trim() && !line.raw.trim()) {
      i += 1;
      continue;
    }
    out.push(`<p>${line.html}</p>`);
    i += 1;
  }

  return sanitizeNotesHtml(out.join(""));
}

