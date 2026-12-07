-- Permanent Mon–Fri work-day availability on people (not Time Off).

alter table public.people
  add column if not exists work_weekdays smallint[] not null default '{1,2,3,4,5}';

alter table public.people
  drop constraint if exists people_work_weekdays_check;

alter table public.people
  add constraint people_work_weekdays_check
  check (
    cardinality(work_weekdays) >= 1
    and work_weekdays <@ array[1, 2, 3, 4, 5]::smallint[]
    -- Uniqueness without a subquery (CHECK forbids them): count of
    -- distinct 1–5 members must equal array length.
    and cardinality(work_weekdays) = (
      (work_weekdays @> array[1]::smallint[])::int
      + (work_weekdays @> array[2]::smallint[])::int
      + (work_weekdays @> array[3]::smallint[])::int
      + (work_weekdays @> array[4]::smallint[])::int
      + (work_weekdays @> array[5]::smallint[])::int
    )
  );

create or replace function public.rpc_person_utilization_weeks(
  p_week_start date,
  p_weeks int,
  p_person_ids uuid[] default null
)
returns table (
  person_id uuid,
  week_start date,
  booked_hours numeric,
  available_hours numeric
)
language sql
stable
security invoker
set search_path = public
as $$
  with org as (
    select public.current_org_id() as id
  ),
  weeks as (
    select p_week_start + (i * 7) as week_start
    from generate_series(0, greatest(coalesce(p_weeks, 0) - 1, -1)) as i
  ),
  selected_people as (
    select
      p.id,
      p.organization_id,
      p.capacity_hours_week,
      coalesce(nullif(p.work_weekdays, '{}'::smallint[]), array[1, 2, 3, 4, 5]::smallint[])
        as work_weekdays
    from public.people p
    join org on org.id = p.organization_id
    where p_person_ids is null or p.id = any(p_person_ids)
  ),
  person_days as (
    select
      p.id as person_id,
      p.organization_id,
      p.work_weekdays,
      w.week_start,
      d.day::date as day,
      extract(isodow from d.day)::int as iso_dow,
      p.capacity_hours_week
        / greatest(cardinality(p.work_weekdays), 1) as capacity_per_day
    from selected_people p
    cross join weeks w
    cross join lateral generate_series(w.week_start, w.week_start + 4, interval '1 day') as d(day)
  )
  select
    d.person_id,
    d.week_start,
    coalesce(sum(
      case when full_leave.id is not null then 0
        else coalesce(partial_leave.hours_per_day, 0)
          + coalesce((
            select sum(public.assignment_hours_in_range(
              a.start_date, a.end_date, a.hours_per_day, a.recurrence,
              a.recurrence_end_date, a.recurrence_exceptions, d.day, d.day
            ))
            from public.assignments a
            join public.projects pr on pr.id = a.project_id
            where a.organization_id = d.organization_id
              and a.person_id = d.person_id
              and a.status in ('confirmed', 'tentative')
              and not coalesce(pr.sandbox_mode, false)
          ), 0)
      end
    ), 0) as booked_hours,
    coalesce(sum(
      case
        when full_leave.id is null
          and d.iso_dow = any (d.work_weekdays)
        then d.capacity_per_day
        else 0
      end
    ), 0) as available_hours
  from person_days d
  left join public.leave_days full_leave
    on full_leave.organization_id = d.organization_id
    and full_leave.person_id = d.person_id
    and full_leave.date = d.day
    and full_leave.status = 'approved'
    and full_leave.hours_per_day is null
  left join public.leave_days partial_leave
    on partial_leave.organization_id = d.organization_id
    and partial_leave.person_id = d.person_id
    and partial_leave.date = d.day
    and partial_leave.status = 'approved'
    and partial_leave.hours_per_day is not null
  group by d.person_id, d.week_start;
$$;

revoke all on function public.rpc_person_utilization_weeks(date, int, uuid[]) from public;
grant execute on function public.rpc_person_utilization_weeks(date, int, uuid[]) to authenticated;
