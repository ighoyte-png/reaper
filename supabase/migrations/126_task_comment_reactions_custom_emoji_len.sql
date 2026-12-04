-- Allow Slack-style :custom_name: reaction tokens (name up to 32 + colons).

alter table public.task_comment_reactions
  drop constraint if exists task_comment_reactions_emoji_len;

alter table public.task_comment_reactions
  add constraint task_comment_reactions_emoji_len
  check (char_length(emoji) between 1 and 40);
