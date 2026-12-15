"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { EmojiPicker, type SkinTone } from "frimousse";
import { cn } from "@/lib/cn";
import {
  formatCustomReactionEmoji,
  isValidReactionEmoji,
} from "@/lib/domain/comment-reactions";
import {
  organizationEmojiSrc,
} from "@/lib/domain/organization-emojis";
import type { OrganizationEmoji } from "@/lib/types";

export {
  isValidReactionEmoji,
  MAX_REACTION_EMOJI_LENGTH,
} from "@/lib/domain/comment-reactions";

const SKIN_TONE_STORAGE_KEY = "reaper:emoji-reaction-skin-tone";

const SKIN_TONES: SkinTone[] = [
  "none",
  "light",
  "medium-light",
  "medium",
  "medium-dark",
  "dark",
];

function readStoredSkinTone(): SkinTone {
  if (typeof window === "undefined") return "none";
  try {
    const raw = window.localStorage.getItem(SKIN_TONE_STORAGE_KEY);
    if (raw && (SKIN_TONES as string[]).includes(raw)) {
      return raw as SkinTone;
    }
  } catch {
    /* ignore */
  }
  return "none";
}

function writeStoredSkinTone(skinTone: SkinTone) {
  try {
    window.localStorage.setItem(SKIN_TONE_STORAGE_KEY, skinTone);
  } catch {
    /* ignore */
  }
}

function filterCustomEmojis(
  emojis: OrganizationEmoji[],
  query: string,
): OrganizationEmoji[] {
  const q = query.trim().toLowerCase().replace(/^:+|:+$/g, "");
  const ranked = [...emojis].sort((a, b) => a.name.localeCompare(b.name));
  if (!q) return ranked;
  return ranked
    .filter((e) => e.name.includes(q))
    .sort((a, b) => {
      const aStarts = a.name.startsWith(q) ? 0 : 1;
      const bStarts = b.name.startsWith(q) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
      return a.name.localeCompare(b.name);
    });
}

type EmojiReactionPickerProps = {
  onSelect: (emoji: string) => void;
  customEmojis?: OrganizationEmoji[];
  className?: string;
};

/**
 * Full emoji picker for comment reactions: system emojis + workspace custom.
 */
export function EmojiReactionPicker({
  onSelect,
  customEmojis = [],
  className,
}: EmojiReactionPickerProps) {
  const [skinTone, setSkinTone] = useState<SkinTone>("none");
  const [ready, setReady] = useState(false);
  const [search, setSearch] = useState("");

  useEffect(() => {
    setSkinTone(readStoredSkinTone());
    setReady(true);
  }, []);

  const applySkinTone = useCallback((next: SkinTone) => {
    setSkinTone(next);
    writeStoredSkinTone(next);
  }, []);

  const filteredCustom = useMemo(
    () => filterCustomEmojis(customEmojis, search),
    [customEmojis, search],
  );

  if (!ready) {
    return (
      <div
        className={cn(
          "flex h-[340px] w-[312px] items-center justify-center rounded-md border border-[var(--border)] bg-[var(--bg)] text-sm text-[var(--text-muted)] shadow-md",
          className,
        )}
      >
        Loading…
      </div>
    );
  }

  return (
    <EmojiPicker.Root
      className={cn(
        "isolate flex h-[340px] w-[312px] flex-col overflow-hidden rounded-md border border-[var(--border)] bg-[var(--bg)] shadow-md",
        className,
      )}
      columns={8}
      skinTone={skinTone}
      onEmojiSelect={({ emoji }) => {
        if (!isValidReactionEmoji(emoji)) return;
        onSelect(emoji.trim());
      }}
    >
      <div className="flex items-center gap-1.5 border-b border-[var(--border)] px-2 pb-1.5 pt-2">
        <EmojiPicker.Search
          autoFocus
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search emoji…"
          className="min-w-0 flex-1 appearance-none rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-sm text-[var(--text)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
        />
        <EmojiPicker.SkinTone emoji="✋">
          {({ skinTone: current, setSkinTone: setTone, skinToneVariations }) => {
            const preview =
              skinToneVariations.find((v) => v.skinTone === current)?.emoji ??
              "✋";
            return (
              <button
                type="button"
                className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-base hover:bg-[var(--row-hover)]"
                title="Skin tone"
                aria-label={`Skin tone: ${current}`}
                onClick={() => {
                  const idx = SKIN_TONES.indexOf(current);
                  const next =
                    SKIN_TONES[(idx + 1) % SKIN_TONES.length] ?? "none";
                  setTone(next);
                  applySkinTone(next);
                }}
              >
                {preview}
              </button>
            );
          }}
        </EmojiPicker.SkinTone>
      </div>
      <EmojiPicker.Viewport className="relative flex-1 outline-none">
        {filteredCustom.length > 0 ? (
          <div className="select-none">
            <div className="sticky top-0 z-[2] bg-[var(--bg)] px-2.5 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
              Custom
            </div>
            <div className="grid grid-cols-8 gap-0 px-1.5 pb-1">
              {filteredCustom.map((emoji) => (
                <button
                  key={emoji.id}
                  type="button"
                  title={`:${emoji.name}:`}
                  aria-label={`React with :${emoji.name}:`}
                  className="inline-flex size-9 cursor-pointer items-center justify-center rounded-md hover:bg-[var(--row-hover)]"
                  onClick={() => {
                    const token = formatCustomReactionEmoji(emoji.name);
                    if (!isValidReactionEmoji(token)) return;
                    onSelect(token);
                  }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={organizationEmojiSrc(emoji)}
                    alt=""
                    className="h-5 w-5 object-contain"
                  />
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <EmojiPicker.Loading className="absolute inset-0 flex items-center justify-center text-sm text-[var(--text-muted)]">
          Loading…
        </EmojiPicker.Loading>
        <EmojiPicker.Empty>
          {() =>
            filteredCustom.length > 0 ? null : (
              <span className="absolute inset-0 flex items-center justify-center text-sm text-[var(--text-muted)]">
                No emoji found.
              </span>
            )
          }
        </EmojiPicker.Empty>
        <EmojiPicker.List
          className="select-none pb-1.5"
          components={{
            CategoryHeader: ({ category, ...props }) => (
              <div
                className="sticky top-0 z-[1] bg-[var(--bg)] px-2.5 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]"
                {...props}
              >
                {category.label}
              </div>
            ),
            Row: ({ children, ...props }) => (
              <div className="scroll-my-1 px-1.5" {...props}>
                {children}
              </div>
            ),
            Emoji: ({ emoji, ...props }) => (
              <button
                type="button"
                className={cn(
                  "inline-flex size-9 cursor-pointer items-center justify-center rounded-md text-lg hover:bg-[var(--row-hover)]",
                  emoji.isActive && "bg-[var(--row-hover)]",
                )}
                {...props}
                title={emoji.label}
                aria-label={emoji.label}
              >
                {emoji.emoji}
              </button>
            ),
          }}
        />
      </EmojiPicker.Viewport>
    </EmojiPicker.Root>
  );
}
