-- Allow longer Unicode emoji sequences (ZWJ / flags / skin tones) from the full picker.

alter table public.task_comment_reactions
  drop constraint if exists task_comment_reactions_emoji_len;

alter table public.task_comment_reactions
  add constraint task_comment_reactions_emoji_len
  check (char_length(emoji) between 1 and 32);
