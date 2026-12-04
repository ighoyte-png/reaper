"use client";

import { useMemo } from "react";
import { SmilePlus } from "lucide-react";
import { parseCustomReactionEmoji } from "@/lib/domain/comment-reactions";
import { organizationEmojiSrc } from "@/lib/domain/organization-emojis";
import type { OrganizationEmoji } from "@/lib/types";

const LEADING_NATIVE_RE =
  /^(\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?)*)/u;

export type ReactionLeadingEmoji =
  | { kind: "custom"; name: string; src: string }
  | { kind: "native"; emoji: string }
  | { kind: "token"; token: string };

/** Parse the leading emoji token from a reaction notice body line. */
export function parseReactionNoticeLeading(
  text: string,
  customByName: Map<string, OrganizationEmoji>,
): { leading: ReactionLeadingEmoji | null; remainder: string } {
  const trimmed = text.trimStart();
  const customName = (() => {
    const match = /^:([a-z0-9_]{2,32}):/.exec(trimmed);
    return match?.[1] ?? null;
  })();
  if (customName) {
    const token = `:${customName}:`;
    const remainder = trimmed.slice(token.length).trimStart();
    const custom = customByName.get(customName);
    if (custom) {
      return {
        leading: {
          kind: "custom",
          name: customName,
          src: organizationEmojiSrc(custom),
        },
        remainder,
      };
    }
    return { leading: { kind: "token", token }, remainder };
  }

  const nativeMatch = LEADING_NATIVE_RE.exec(trimmed);
  if (nativeMatch?.[1]) {
    return {
      leading: { kind: "native", emoji: nativeMatch[1] },
      remainder: trimmed.slice(nativeMatch[1].length).trimStart(),
    };
  }

  // Fallback: first whitespace-separated token if it looks like `:name:`
  const token = trimmed.split(/\s+/, 1)[0] ?? "";
  if (parseCustomReactionEmoji(token)) {
    return {
      leading: { kind: "token", token },
      remainder: trimmed.slice(token.length).trimStart(),
    };
  }

  return { leading: null, remainder: trimmed };
}

function EmojiGlyph({ leading }: { leading: ReactionLeadingEmoji }) {
  if (leading.kind === "custom") {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={leading.src}
        alt={`:${leading.name}:`}
        className="h-4 w-4 object-contain"
      />
    );
  }
  if (leading.kind === "native") {
    return (
      <span className="text-[15px] leading-none" aria-hidden>
        {leading.emoji}
      </span>
    );
  }
  return (
    <span className="font-mono text-[11px] leading-none">{leading.token}</span>
  );
}

/** Icon well content for a reaction notice (emoji instead of SmilePlus). */
export function ReactionNoticeIcon({
  subtitle,
  customEmojis,
}: {
  subtitle: string;
  customEmojis: OrganizationEmoji[];
}) {
  const customByName = useMemo(() => {
    const map = new Map<string, OrganizationEmoji>();
    for (const emoji of customEmojis) map.set(emoji.name, emoji);
    return map;
  }, [customEmojis]);

  const firstLine = subtitle.split("\n")[0] ?? "";
  const { leading } = parseReactionNoticeLeading(firstLine, customByName);
  if (!leading) {
    return <SmilePlus size={16} strokeWidth={1.75} />;
  }
  if (leading.kind === "custom") {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={leading.src}
        alt={`:${leading.name}:`}
        className="h-5 w-5 object-contain"
      />
    );
  }
  if (leading.kind === "native") {
    return <span className="text-lg leading-none">{leading.emoji}</span>;
  }
  return (
    <span className="max-w-[2rem] truncate font-mono text-[9px]">
      {leading.token}
    </span>
  );
}

/** Subtitle body with custom emoji image substituted for `:name:` tokens. */
export function ReactionNoticeSubtitle({
  text,
  customEmojis,
}: {
  text: string;
  customEmojis: OrganizationEmoji[];
}) {
  const customByName = useMemo(() => {
    const map = new Map<string, OrganizationEmoji>();
    for (const emoji of customEmojis) map.set(emoji.name, emoji);
    return map;
  }, [customEmojis]);

  const lines = text.split("\n");
  return (
    <span className="flex flex-col gap-0.5">
      {lines.map((line, index) => {
        if (index === 0) {
          const { leading, remainder } = parseReactionNoticeLeading(
            line,
            customByName,
          );
          if (leading) {
            return (
              <span key={index} className="inline-flex items-center gap-1.5">
                <EmojiGlyph leading={leading} />
                <span>{remainder}</span>
              </span>
            );
          }
        }
        return <span key={index}>{line}</span>;
      })}
    </span>
  );
}
