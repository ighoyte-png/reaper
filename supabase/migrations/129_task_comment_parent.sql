-- One-level nested comment threads (root + replies), matching ClickUp.

alter table public.task_comments
  add column if not exists parent_comment_id uuid
    references public.task_comments(id) on delete cascade;

create index if not exists task_comments_task_parent_created_idx
  on public.task_comments (task_id, parent_comment_id, created_at);

-- Parent must be a same-task root comment (no reply-to-reply).
create or replace function public.task_comments_validate_parent()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  parent_row public.task_comments%rowtype;
begin
  if new.parent_comment_id is null then
    return new;
  end if;

  if new.parent_comment_id = new.id then
    raise exception 'task_comments.parent_comment_id cannot reference itself';
  end if;

  select * into parent_row
  from public.task_comments
  where id = new.parent_comment_id;

  if not found then
    raise exception 'task_comments.parent_comment_id % not found', new.parent_comment_id;
  end if;

  if parent_row.organization_id is distinct from new.organization_id
     or parent_row.task_id is distinct from new.task_id then
    raise exception 'task_comments.parent_comment_id must share organization_id and task_id';
  end if;

  if parent_row.parent_comment_id is not null then
    raise exception 'task_comments.parent_comment_id must reference a root comment';
  end if;

  return new;
end;
$$;

drop trigger if exists task_comments_validate_parent_biu on public.task_comments;
create trigger task_comments_validate_parent_biu
  before insert or update of parent_comment_id, task_id, organization_id
  on public.task_comments
  for each row
  execute function public.task_comments_validate_parent();
