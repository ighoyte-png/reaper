/** Matches DB check `task_comment_reactions_emoji_len` (raised to 40 for `:name:`). */
export const MAX_REACTION_EMOJI_LENGTH = 40;

const CUSTOM_REACTION_RE = /^:([a-z0-9_]{2,32}):$/;

/** Slack-style custom reaction token, e.g. `:party_parrot:`. */
export function formatCustomReactionEmoji(name: string): string {
  return `:${name}:`;
}

/** Returns the custom emoji handle if `emoji` is a `:name:` token. */
export function parseCustomReactionEmoji(emoji: string): string | null {
  const match = CUSTOM_REACTION_RE.exec(emoji.trim());
  return match?.[1] ?? null;
}

/** Validate a reaction emoji string against the DB length limit. */
export function isValidReactionEmoji(emoji: string): boolean {
  const trimmed = emoji.trim();
  if (!trimmed) return false;
  if (parseCustomReactionEmoji(trimmed)) return true;
  return [...trimmed].length <= MAX_REACTION_EMOJI_LENGTH;
}
