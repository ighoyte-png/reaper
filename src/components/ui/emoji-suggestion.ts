"use client";

import type {
  SuggestionKeyDownProps,
  SuggestionProps,
} from "@tiptap/suggestion";
import type { OrganizationEmoji } from "@/lib/types";
import { organizationEmojiSrc } from "@/lib/domain/organization-emojis";
import {
  ensureSystemEmojiIndex,
  getSystemEmojiIndex,
  searchSystemEmojis,
  subscribeSystemEmojiIndex,
} from "@/lib/emoji/system-emoji-index";

export type EmojiSuggestionItem = {
  id: string;
  name: string;
  /** Custom image emoji. */
  src?: string;
  /** Native system emoji character. */
  native?: string;
};

function filterCustomEmojis(
  emojis: OrganizationEmoji[],
  query: string,
): EmojiSuggestionItem[] {
  const q = query.trim().toLowerCase().replace(/^:+|:+$/g, "");
  return emojis
    .map((e) => ({
      id: `custom:${e.id}`,
      name: e.name,
      src: organizationEmojiSrc(e),
    }))
    .filter((e) => (q ? e.name.includes(q) : true))
    .sort((a, b) => {
      if (!q) return a.name.localeCompare(b.name);
      const aStarts = a.name.startsWith(q) ? 0 : 1;
      const bStarts = b.name.startsWith(q) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
      return a.name.localeCompare(b.name);
    });
}

function mergeSuggestionItems(
  custom: OrganizationEmoji[],
  query: string,
  limit = 8,
): EmojiSuggestionItem[] {
  const q = query.trim().toLowerCase().replace(/^:+|:+$/g, "");
  const customItems = filterCustomEmojis(custom, query);
  const customNames = new Set(customItems.map((e) => e.name));

  // Kick off / reuse CDN load for system shortcodes.
  void ensureSystemEmojiIndex();

  const systemItems: EmojiSuggestionItem[] = searchSystemEmojis(q, limit)
    .filter((e) => !customNames.has(e.name))
    .map((e) => ({
      id: `native:${e.name}`,
      name: e.name,
      native: e.native,
    }));

  // Prefer workspace custom matches, then system.
  const merged = [...customItems, ...systemItems];
  if (!q) {
    // Empty `:` — custom first, then common system fillers.
    return merged.slice(0, limit);
  }

  return merged
    .sort((a, b) => {
      const aStarts = a.name.startsWith(q) ? 0 : 1;
      const bStarts = b.name.startsWith(q) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
      const aCustom = a.src ? 0 : 1;
      const bCustom = b.src ? 0 : 1;
      if (aCustom !== bCustom) return aCustom - bCustom;
      return a.name.localeCompare(b.name);
    })
    .slice(0, limit);
}

/**
 * TipTap suggestion for `:` — workspace custom emojis + system shortcodes.
 */
export function createEmojiSuggestion(emojis: OrganizationEmoji[]) {
  return {
    char: ":" as const,
    allowSpaces: false,
    items: ({ query }: { query: string }): EmojiSuggestionItem[] =>
      mergeSuggestionItems(emojis, query, 8),
    command: ({
      editor,
      range,
      props,
    }: {
      editor: SuggestionProps["editor"];
      range: SuggestionProps["range"];
      props: EmojiSuggestionItem;
    }) => {
      if (props.src) {
        editor
          .chain()
          .focus()
          .insertContentAt(range, [
            {
              type: "customEmoji",
              attrs: {
                name: props.name,
                src: props.src.startsWith("data:")
                  ? props.src
                  : `/api/emojis/${encodeURIComponent(props.name)}`,
              },
            },
            { type: "text", text: " " },
          ])
          .run();
        return;
      }
      const native = props.native?.trim();
      if (!native) return;
      editor
        .chain()
        .focus()
        .insertContentAt(range, [{ type: "text", text: `${native} ` }])
        .run();
    },
    render: () => {
      let popup: HTMLDivElement | null = null;
      let selectedIndex = 0;
      let latest: SuggestionProps<EmojiSuggestionItem> | null = null;
      let unsub: (() => void) | null = null;

      function destroy() {
        unsub?.();
        unsub = null;
        popup?.remove();
        popup = null;
      }

      function paint() {
        if (!popup || !latest) return;
        // Refresh items from latest query once the CDN index arrives.
        const items = mergeSuggestionItems(
          emojis,
          latest.query ?? "",
          8,
        );
        // Keep TipTap's item list in sync for Enter selection.
        latest.items = items;
        selectedIndex = Math.max(
          0,
          Math.min(selectedIndex, Math.max(0, items.length - 1)),
        );

        popup.replaceChildren();
        popup.className =
          "fixed z-[80] max-h-52 w-56 overflow-y-auto rounded-md border border-[var(--border)] bg-[var(--bg)] py-1 shadow-lg";

        if (items.length === 0) {
          const empty = document.createElement("div");
          empty.className = "px-3 py-2 text-xs text-[var(--text-muted)]";
          empty.textContent =
            getSystemEmojiIndex().length === 0 ? "Loading emojis…" : "No emojis";
          popup.appendChild(empty);
        } else {
          items.forEach((item, index) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className =
              index === selectedIndex
                ? "flex w-full cursor-pointer items-center gap-2 bg-[var(--row-hover)] px-3 py-1.5 text-left text-sm text-[var(--text)]"
                : "flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-sm text-[var(--text)] hover:bg-[var(--row-hover)]";

            if (item.src) {
              const img = document.createElement("img");
              img.src = item.src;
              img.alt = "";
              img.className = "h-5 w-5 shrink-0 object-contain";
              btn.appendChild(img);
            } else {
              const glyph = document.createElement("span");
              glyph.className =
                "inline-flex h-5 w-5 shrink-0 items-center justify-center text-base leading-none";
              glyph.textContent = item.native ?? "";
              btn.appendChild(glyph);
            }

            const label = document.createElement("span");
            label.className = "truncate font-mono text-xs";
            label.textContent = `:${item.name}:`;
            btn.appendChild(label);
            btn.addEventListener("mousedown", (e) => {
              e.preventDefault();
              latest?.command(item);
            });
            popup!.appendChild(btn);
          });
        }

        const rect = latest.clientRect?.();
        if (rect) {
          const top = rect.bottom + 6;
          const left = Math.min(
            rect.left,
            window.innerWidth - popup.offsetWidth - 8,
          );
          popup.style.top = `${Math.min(top, window.innerHeight - popup.offsetHeight - 8)}px`;
          popup.style.left = `${Math.max(8, left)}px`;
        }
      }

      return {
        onStart(props: SuggestionProps<EmojiSuggestionItem>) {
          latest = props;
          selectedIndex = 0;
          destroy();
          popup = document.createElement("div");
          document.body.appendChild(popup);
          void ensureSystemEmojiIndex();
          unsub = subscribeSystemEmojiIndex(() => paint());
          paint();
        },
        onUpdate(props: SuggestionProps<EmojiSuggestionItem>) {
          latest = props;
          selectedIndex = 0;
          paint();
        },
        onKeyDown(props: SuggestionKeyDownProps) {
          if (!latest) return false;
          const { event } = props;
          if (event.key === "Escape") {
            destroy();
            return true;
          }
          const items = latest.items;
          if (event.key === "ArrowUp") {
            event.preventDefault();
            const len = items.length;
            if (len === 0) return true;
            selectedIndex = (selectedIndex + len - 1) % len;
            paint();
            return true;
          }
          if (event.key === "ArrowDown") {
            event.preventDefault();
            const len = items.length;
            if (len === 0) return true;
            selectedIndex = (selectedIndex + 1) % len;
            paint();
            return true;
          }
          if (event.key === "Enter" || event.key === "Tab") {
            const item = items[selectedIndex];
            if (item) {
              event.preventDefault();
              latest.command(item);
              return true;
            }
          }
          return false;
        },
        onExit() {
          destroy();
          latest = null;
        },
      };
    },
  };
}
