begin;

alter table public.etut_room_members
  add column joined_at timestamptz not null default clock_timestamp();

create table public.etut_round_completions (
  room_id uuid not null,
  round_number integer not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  credited_minutes integer not null check (credited_minutes between 1 and 120),
  focus_end timestamptz not null,
  primary key (room_id, round_number, user_id),
  foreign key (room_id, round_number)
    references public.etut_room_rounds(room_id, round_number) on delete cascade
);

create index etut_completions_time_idx on public.etut_round_completions(focus_end, user_id);
create index etut_completions_user_time_idx on public.etut_round_completions(user_id, focus_end);

create table public.etut_peer_reviews (
  room_id uuid not null,
  round_number integer not null,
  reviewer_id uuid not null,
  peer_id uuid not null,
  tag text not null check (tag in ('on-time', 'focused', 'helpful')),
  reviewed_at timestamptz not null default clock_timestamp(),
  primary key (room_id, round_number, reviewer_id, peer_id),
  check (reviewer_id <> peer_id),
  foreign key (room_id, round_number, reviewer_id)
    references public.etut_round_completions(room_id, round_number, user_id) on delete cascade,
  foreign key (room_id, round_number, peer_id)
    references public.etut_round_completions(room_id, round_number, user_id) on delete cascade
);

create index etut_peer_reviews_time_idx on public.etut_peer_reviews(reviewed_at);
create index etut_peer_reviews_received_idx on public.etut_peer_reviews(peer_id, tag);
create index etut_peer_reviews_peer_round_idx on public.etut_peer_reviews(room_id, round_number, peer_id);

create table public.etut_daily_goals (
  user_id uuid primary key references auth.users(id) on delete cascade,
  target_minutes integer not null check (target_minutes between 5 and 600)
);

alter table public.etut_round_completions enable row level security;
alter table public.etut_peer_reviews enable row level security;
alter table public.etut_daily_goals enable row level security;

revoke all on public.etut_round_completions, public.etut_peer_reviews, public.etut_daily_goals
from public, anon, authenticated;

create function public._etut_focus_end(p_round public.etut_room_rounds)
returns timestamptz
language sql
immutable
strict
set search_path = ''
as $$
  select p_round.started_at + make_interval(mins => p_round.work_minutes);
$$;

create function public._etut_current_progress_round(p_room_id uuid, p_round integer)
returns public.etut_room_rounds
language plpgsql
stable
set search_path = ''
as $$
declare
  current_round public.etut_room_rounds := public._etut_latest_round(p_room_id);
begin
  if current_round.round_number is null or current_round.round_number is distinct from p_round then
    raise exception 'etut_round_not_found';
  end if;
  return current_round;
end;
$$;

create function public._etut_credit_minutes(p_round public.etut_room_rounds, p_user_id uuid, p_now timestamptz)
returns integer
language sql
stable
set search_path = ''
as $$
  select coalesce((
    select case
      when p_now >= timing.focus_end and timing.seconds_attended >= p_round.work_minutes * 48
        then floor(timing.seconds_attended / 60)::integer
      else 0
    end
    from public.etut_room_members as member
    cross join lateral (
      select public._etut_focus_end(p_round) as focus_end,
        extract(epoch from (public._etut_focus_end(p_round) -
          greatest(member.joined_at, p_round.started_at))) as seconds_attended
    ) as timing
    where member.room_id = p_round.room_id and member.user_id = p_user_id
  ), 0);
$$;

create function public._etut_can_review(p_user_id uuid, p_peer_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_user_id is not null and p_peer_id is not null and p_user_id <> p_peer_id
    and not exists (
      select 1 from public.etut_chat_blocks as block
      where (block.blocker_id = p_user_id and block.blocked_id = p_peer_id)
         or (block.blocker_id = p_peer_id and block.blocked_id = p_user_id)
    );
$$;

create function public._etut_round_progress_json(
  p_round public.etut_room_rounds,
  p_user_id uuid,
  p_now timestamptz
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with own as (
    select credited_minutes from public.etut_round_completions
    where room_id = p_round.room_id and round_number = p_round.round_number and user_id = p_user_id
  ), available as (
    select coalesce((select credited_minutes from own), public._etut_credit_minutes(p_round, p_user_id, p_now)) as minutes
  )
  select jsonb_build_object(
    'eligible', available.minutes > 0,
    'completed', exists (select 1 from own),
    'minutes', available.minutes,
    'peers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', peer.user_id,
        'label', public._etut_chat_label(peer.user_id),
        'reviewed', exists (
          select 1 from public.etut_peer_reviews as review
          where review.room_id = p_round.room_id and review.round_number = p_round.round_number
            and review.reviewer_id = p_user_id and review.peer_id = peer.user_id
        )
      ) order by public._etut_chat_label(peer.user_id), peer.user_id)
      from public.etut_round_completions as peer
      where exists (select 1 from own)
        and peer.room_id = p_round.room_id and peer.round_number = p_round.round_number
        and public._etut_can_review(p_user_id, peer.user_id)
    ), '[]'::jsonb)
  )
  from available;
$$;

create function public._etut_progress_at(p_user_id uuid, p_now timestamptz)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with calendar as (
    select (p_now at time zone 'Europe/Istanbul')::date as day,
      date_trunc('week', p_now at time zone 'Europe/Istanbul')::date as week
  ), bounds as (
    select week,
      day::timestamp at time zone 'Europe/Istanbul' as day_start,
      (day + 1)::timestamp at time zone 'Europe/Istanbul' as day_end,
      week::timestamp at time zone 'Europe/Istanbul' as week_start,
      (week + 7)::timestamp at time zone 'Europe/Istanbul' as week_end
    from calendar
  ), round_scores as (
    select completion.user_id, 10 * least(count(*), 10) as points
    from public.etut_round_completions as completion cross join bounds
    where completion.focus_end >= bounds.week_start and completion.focus_end < bounds.week_end
    group by completion.user_id
  ), first_pair_reviews as (
    select distinct on (least(review.reviewer_id, review.peer_id), greatest(review.reviewer_id, review.peer_id))
      review.peer_id
    from public.etut_peer_reviews as review cross join bounds
    where review.reviewed_at >= bounds.week_start and review.reviewed_at < bounds.week_end
    order by least(review.reviewer_id, review.peer_id), greatest(review.reviewer_id, review.peer_id),
      review.reviewed_at, review.room_id, review.round_number, review.reviewer_id
  ), bonus_scores as (
    select peer_id as user_id, 2 * least(count(*), 5) as points
    from first_pair_reviews
    group by peer_id
  ), scores as (
    select coalesce(round_scores.user_id, bonus_scores.user_id) as user_id,
      coalesce(round_scores.points, 0) + coalesce(bonus_scores.points, 0) as points
    from round_scores full join bonus_scores using (user_id)
  ), ranked as (
    select user_id, points, dense_rank() over (order by points desc) as rank
    from scores
  ), leaders as (
    select rank, user_id, points, public._etut_chat_label(user_id) as label
    from ranked
    order by rank, label, user_id
    limit 20
  )
  select jsonb_build_object(
    'targetMinutes', coalesce((select target_minutes from public.etut_daily_goals where user_id = p_user_id), 60),
    'todayMinutes', coalesce((
      select sum(completion.credited_minutes) from public.etut_round_completions as completion
      where completion.user_id = p_user_id and completion.focus_end >= bounds.day_start
        and completion.focus_end < bounds.day_end
    ), 0),
    'weekStart', to_char(bounds.week, 'YYYY-MM-DD'),
    'myRank', (select rank from ranked where user_id = p_user_id),
    'myPoints', coalesce((select points from ranked where user_id = p_user_id), 0),
    'leaderboard', coalesce((
      select jsonb_agg(jsonb_build_object(
        'rank', rank, 'label', label, 'points', points, 'isMe', user_id = p_user_id
      ) order by rank, label, user_id)
      from leaders
    ), '[]'::jsonb),
    'feedback', coalesce((
      select jsonb_agg(jsonb_build_object('tag', feedback.tag, 'count', feedback.received) order by feedback.tag)
      from (
        select tag, count(*) as received from public.etut_peer_reviews
        where peer_id = p_user_id group by tag
      ) as feedback
    ), '[]'::jsonb)
  )
  from bounds;
$$;

create function public.etut_get_progress()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
begin
  if caller_id is null then
    raise exception 'etut_auth_required';
  end if;
  return public._etut_progress_at(caller_id, statement_timestamp());
end;
$$;

create function public.etut_set_goal(p_target_minutes integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
begin
  if caller_id is null then
    raise exception 'etut_auth_required';
  end if;
  if p_target_minutes is null or p_target_minutes not between 5 and 600 then
    raise exception 'etut_invalid_goal';
  end if;
  insert into public.etut_daily_goals (user_id, target_minutes)
  values (caller_id, p_target_minutes)
  on conflict (user_id) do update set target_minutes = excluded.target_minutes;
  return public._etut_progress_at(caller_id, statement_timestamp());
end;
$$;

create function public.etut_get_round_progress(p_room_id uuid, p_round integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  room_round public.etut_room_rounds;
begin
  perform public._etut_session_room(p_room_id, false);
  room_round := public._etut_current_progress_round(p_room_id, p_round);
  return public._etut_round_progress_json(room_round, auth.uid(), statement_timestamp());
end;
$$;

create function public.etut_complete_round(p_room_id uuid, p_round integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  room_round public.etut_room_rounds;
  credit integer;
  recorded_at timestamptz;
begin
  perform public._etut_session_room(p_room_id, true);
  room_round := public._etut_current_progress_round(p_room_id, p_round);
  recorded_at := clock_timestamp();

  if not exists (
    select 1 from public.etut_round_completions
    where room_id = p_room_id and round_number = p_round and user_id = caller_id
  ) then
    credit := public._etut_credit_minutes(room_round, caller_id, recorded_at);
    if credit = 0 then
      raise exception 'etut_round_ineligible';
    end if;
    insert into public.etut_round_completions (room_id, round_number, user_id, credited_minutes, focus_end)
    values (p_room_id, p_round, caller_id, credit, public._etut_focus_end(room_round));
    update public.etut_rooms set updated_at = recorded_at where id = p_room_id;
  end if;

  return public._etut_round_progress_json(room_round, caller_id, recorded_at);
end;
$$;

create function public.etut_review_peer(p_room_id uuid, p_round integer, p_user_id uuid, p_tag text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
begin
  perform public._etut_session_room(p_room_id, true);
  perform public._etut_current_progress_round(p_room_id, p_round);

  if p_tag is null or p_tag not in ('on-time', 'focused', 'helpful')
    or not public._etut_can_review(caller_id, p_user_id)
    or not exists (
      select 1 from public.etut_round_completions
      where room_id = p_room_id and round_number = p_round and user_id = caller_id
    )
    or not exists (
      select 1 from public.etut_round_completions
      where room_id = p_room_id and round_number = p_round and user_id = p_user_id
    ) then
    raise exception 'etut_invalid_review';
  end if;

  insert into public.etut_peer_reviews (room_id, round_number, reviewer_id, peer_id, tag)
  values (p_room_id, p_round, caller_id, p_user_id, p_tag)
  on conflict do nothing;

  if found then
    update public.etut_rooms set updated_at = clock_timestamp() where id = p_room_id;
  end if;
end;
$$;

revoke all on function
  public._etut_focus_end(public.etut_room_rounds),
  public._etut_current_progress_round(uuid, integer),
  public._etut_credit_minutes(public.etut_room_rounds, uuid, timestamptz),
  public._etut_can_review(uuid, uuid),
  public._etut_round_progress_json(public.etut_room_rounds, uuid, timestamptz),
  public._etut_progress_at(uuid, timestamptz),
  public.etut_get_progress(),
  public.etut_set_goal(integer),
  public.etut_get_round_progress(uuid, integer),
  public.etut_complete_round(uuid, integer),
  public.etut_review_peer(uuid, integer, uuid, text)
from public, anon, authenticated;

grant execute on function
  public.etut_get_progress(),
  public.etut_set_goal(integer),
  public.etut_get_round_progress(uuid, integer),
  public.etut_complete_round(uuid, integer),
  public.etut_review_peer(uuid, integer, uuid, text)
to authenticated;

commit;
