"use client";

import { useCallback, useEffect, useState } from "react";
import { EmojiPicker, type SkinTone } from "frimousse";
import { cn } from "@/lib/cn";
import { isValidReactionEmoji } from "@/lib/domain/comment-reactions";

export { isValidReactionEmoji, MAX_REACTION_EMOJI_LENGTH } from "@/lib/domain/comment-reactions";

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

type EmojiReactionPickerProps = {
  onSelect: (emoji: string) => void;
  className?: string;
};

/**
 * Full native emoji picker for comment reactions (search, categories, skin tones).
 */
export function EmojiReactionPicker({
  onSelect,
  className,
}: EmojiReactionPickerProps) {
  const [skinTone, setSkinTone] = useState<SkinTone>("none");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setSkinTone(readStoredSkinTone());
    setReady(true);
  }, []);

  const applySkinTone = useCallback((next: SkinTone) => {
    setSkinTone(next);
    writeStoredSkinTone(next);
  }, []);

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
        <EmojiPicker.Loading className="absolute inset-0 flex items-center justify-center text-sm text-[var(--text-muted)]">
          Loading…
        </EmojiPicker.Loading>
        <EmojiPicker.Empty className="absolute inset-0 flex items-center justify-center text-sm text-[var(--text-muted)]">
          No emoji found.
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
