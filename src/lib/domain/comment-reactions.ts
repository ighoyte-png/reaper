/** Matches DB check `task_comment_reactions_emoji_len` (raised to 32). */
export const MAX_REACTION_EMOJI_LENGTH = 32;

/** Validate a reaction emoji string against the DB length limit (Unicode code points). */
export function isValidReactionEmoji(emoji: string): boolean {
  const trimmed = emoji.trim();
  return (
    trimmed.length > 0 && [...trimmed].length <= MAX_REACTION_EMOJI_LENGTH
  );
}
