begin;

create table public.etut_room_rounds (
  room_id uuid not null references public.etut_rooms(id) on delete cascade,
  round_number integer not null check (round_number > 0),
  started_at timestamptz not null,
  work_minutes integer not null check (work_minutes between 5 and 120),
  break_minutes integer not null check (break_minutes between 1 and 30),
  primary key (room_id, round_number)
);

create table public.etut_chat_messages (
  id uuid primary key,
  room_id uuid not null,
  round_number integer not null,
  sender_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null,
  foreign key (room_id, round_number) references public.etut_room_rounds(room_id, round_number) on delete cascade
);

create index etut_chat_room_round_time_idx on public.etut_chat_messages(room_id, round_number, created_at desc, id);
create index etut_chat_sender_time_idx on public.etut_chat_messages(sender_id, room_id, round_number, created_at desc);

create table public.etut_chat_blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create index etut_chat_blocked_idx on public.etut_chat_blocks(blocked_id);

create table public.etut_chat_reports (
  message_id uuid not null references public.etut_chat_messages(id) on delete cascade,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  primary key (message_id, reporter_id)
);

create index etut_chat_reporter_idx on public.etut_chat_reports(reporter_id);

alter table public.etut_room_rounds enable row level security;
alter table public.etut_chat_messages enable row level security;
alter table public.etut_chat_blocks enable row level security;
alter table public.etut_chat_reports enable row level security;

revoke all on public.etut_room_rounds, public.etut_chat_messages, public.etut_chat_blocks, public.etut_chat_reports
from public, anon, authenticated;

create function public._etut_session_room(p_room_id uuid, p_lock_room boolean)
returns public.etut_rooms
language plpgsql
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  member_room public.etut_rooms%rowtype;
begin
  if caller_id is null then
    raise exception 'etut_auth_required';
  end if;

  if p_lock_room then
    -- Match the membership RPC lock order before checking the caller's seat.
    perform pg_advisory_xact_lock(hashtextextended(caller_id::text, 0));
  end if;

  select room.* into member_room
  from public.etut_rooms as room
  join public.etut_room_members as member on member.room_id = room.id
  where room.id = p_room_id and member.user_id = caller_id;

  if not found then
    raise exception 'etut_room_not_found';
  end if;

  if p_lock_room then
    select room.* into member_room
    from public.etut_rooms as room
    where room.id = p_room_id
    for update;

    if not found then
      raise exception 'etut_room_not_found';
    end if;
  end if;

  return member_room;
end;
$$;

create function public._etut_latest_round(p_room_id uuid)
returns public.etut_room_rounds
language sql
stable
set search_path = ''
as $$
  select round_record.*
  from public.etut_room_rounds as round_record
  where round_record.room_id = p_room_id
  order by round_record.round_number desc
  limit 1;
$$;

create function public._etut_round_json(
  p_room public.etut_rooms,
  p_round public.etut_room_rounds,
  p_now timestamptz
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'round', coalesce(p_round.round_number, 0),
    'startedAt', floor(extract(epoch from p_round.started_at) * 1000)::bigint,
    'serverNow', floor(extract(epoch from p_now) * 1000)::bigint,
    'workMinutes', coalesce(p_round.work_minutes, p_room.work_minutes),
    'breakMinutes', coalesce(p_round.break_minutes, p_room.break_minutes)
  );
$$;

create function public._etut_break_open(p_round public.etut_room_rounds, p_now timestamptz)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    p_now >= p_round.started_at + make_interval(mins => p_round.work_minutes)
      and p_now < p_round.started_at + make_interval(mins => p_round.work_minutes + p_round.break_minutes),
    false
  );
$$;

create or replace function public._etut_room_json(p_room_id uuid, p_viewer_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', room.id,
    'name', room.name,
    'subject', room.subject,
    'capacity', room.capacity,
    'participants', count(member.user_id),
    'visibility', room.visibility,
    'workMinutes', room.work_minutes,
    'breakMinutes', room.break_minutes,
    'status', coalesce((
      select case
        when statement_timestamp() >= round_record.started_at
          and statement_timestamp() < round_record.started_at + make_interval(mins => round_record.work_minutes)
          then 'focus'
        when public._etut_break_open(round_record, statement_timestamp()) then 'break'
        else 'waiting'
      end
      from public.etut_room_rounds as round_record
      where round_record.room_id = room.id
      order by round_record.round_number desc
      limit 1
    ), 'waiting'),
    'occupiedSeats', coalesce(
      jsonb_agg(member.seat order by member.seat) filter (where member.seat is not null),
      '[]'::jsonb
    ),
    'ownerId', room.owner_id,
    'mySeat', max(member.seat) filter (where member.user_id = p_viewer_id),
    'inviteToken', case when room.visibility = 'private' and room.owner_id = p_viewer_id
      then (select invite.token from public.etut_room_invites as invite where invite.room_id = room.id)
      else null
    end
  )
  from public.etut_rooms as room
  left join public.etut_room_members as member on member.room_id = room.id
  where room.id = p_room_id
  group by room.id;
$$;

create function public._etut_chat_label(p_user_id uuid)
returns text
language sql
immutable
strict
set search_path = ''
as $$
  select 'Öğrenci ' || upper(substr(encode(extensions.digest(p_user_id::text, 'sha256'), 'hex'), 1, 8));
$$;

create function public.etut_get_round(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  member_room public.etut_rooms := public._etut_session_room(p_room_id, false);
  room_round public.etut_room_rounds := public._etut_latest_round(p_room_id);
begin
  return public._etut_round_json(member_room, room_round, clock_timestamp());
end;
$$;

create function public.etut_start_round(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  member_room public.etut_rooms := public._etut_session_room(p_room_id, true);
  room_round public.etut_room_rounds;
  start_time timestamptz;
begin
  if member_room.owner_id <> auth.uid() then
    raise exception 'etut_host_required';
  end if;

  room_round := public._etut_latest_round(p_room_id);
  start_time := clock_timestamp();
  if start_time < room_round.started_at + make_interval(mins => room_round.work_minutes + room_round.break_minutes) then
    raise exception 'etut_round_active';
  end if;

  insert into public.etut_room_rounds (room_id, round_number, started_at, work_minutes, break_minutes)
  values (p_room_id, coalesce(room_round.round_number, 0) + 1, start_time, member_room.work_minutes, member_room.break_minutes)
  returning * into room_round;

  update public.etut_rooms set updated_at = clock_timestamp() where id = p_room_id;
  return public._etut_round_json(member_room, room_round, clock_timestamp());
end;
$$;

create function public.etut_get_chat(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  room_round public.etut_room_rounds;
  messages jsonb := '[]'::jsonb;
  blocked_users jsonb;
begin
  perform public._etut_session_room(p_room_id, false);
  room_round := public._etut_latest_round(p_room_id);

  if public._etut_break_open(room_round, clock_timestamp()) then
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', message.id,
          'senderId', message.sender_id,
          'senderLabel', public._etut_chat_label(message.sender_id),
          'body', message.body,
          'createdAt', message.created_at
        ) order by message.created_at, message.id
      ),
      '[]'::jsonb
    ) into messages
    from (
      select candidate.id, candidate.sender_id, candidate.body, candidate.created_at
      from public.etut_chat_messages as candidate
      where candidate.room_id = p_room_id and candidate.round_number = room_round.round_number
        and not exists (
          select 1 from public.etut_chat_blocks as block
          where (block.blocker_id = caller_id and block.blocked_id = candidate.sender_id)
            or (block.blocker_id = candidate.sender_id and block.blocked_id = caller_id)
        )
      order by candidate.created_at desc, candidate.id desc
      limit 100
    ) as message;
  end if;

  select coalesce(
    jsonb_agg(jsonb_build_object('id', block.blocked_id, 'label', public._etut_chat_label(block.blocked_id))
      order by block.blocked_id),
    '[]'::jsonb
  ) into blocked_users
  from public.etut_chat_blocks as block
  where block.blocker_id = caller_id;

  return jsonb_build_object('messages', messages, 'blockedUsers', blocked_users);
end;
$$;

create function public.etut_send_message(p_room_id uuid, p_body text, p_message_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  room_round public.etut_room_rounds;
  sent_at timestamptz;
  message_body text := btrim(p_body, E' \t\r\n');
begin
  perform public._etut_session_room(p_room_id, true);

  if p_message_id is null then
    raise exception 'etut_invalid_message';
  end if;

  if exists (
    select 1 from public.etut_chat_messages as message
    where message.id = p_message_id and message.room_id = p_room_id and message.sender_id = caller_id
  ) then
    return;
  end if;

  if message_body is null or char_length(message_body) not between 1 and 500 then
    raise exception 'etut_invalid_message';
  end if;

  room_round := public._etut_latest_round(p_room_id);
  sent_at := clock_timestamp();
  if not public._etut_break_open(room_round, sent_at) then
    raise exception 'etut_chat_closed';
  end if;

  if (
    select count(*) from public.etut_chat_messages as message
    where message.sender_id = caller_id and message.room_id = p_room_id
      and message.round_number = room_round.round_number and message.created_at > sent_at - interval '10 seconds'
  ) >= 6 then
    raise exception 'etut_chat_rate_limited';
  end if;

  insert into public.etut_chat_messages (id, room_id, round_number, sender_id, body, created_at)
  values (p_message_id, p_room_id, room_round.round_number, caller_id, message_body, sent_at)
  on conflict (id) do nothing;

  if not found then
    raise exception 'etut_invalid_message';
  end if;

  update public.etut_rooms set updated_at = clock_timestamp() where id = p_room_id;
end;
$$;

create function public.etut_report_message(p_room_id uuid, p_message_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
begin
  perform public._etut_session_room(p_room_id, true);

  if not exists (
    select 1 from public.etut_chat_messages as message
    where message.id = p_message_id and message.room_id = p_room_id and message.sender_id <> caller_id
  ) then
    raise exception 'etut_message_not_found';
  end if;

  insert into public.etut_chat_reports (message_id, reporter_id)
  values (p_message_id, caller_id)
  on conflict do nothing;
end;
$$;

create function public.etut_set_chat_block(p_room_id uuid, p_user_id uuid, p_blocked boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
begin
  perform public._etut_session_room(p_room_id, true);

  if p_user_id is null or p_user_id = caller_id or p_blocked is null then
    raise exception 'etut_invalid_block';
  end if;

  if p_blocked then
    if not exists (
      select 1 from public.etut_room_members as member
      where member.room_id = p_room_id and member.user_id = p_user_id
    ) and not exists (
      select 1 from public.etut_chat_messages as message
      where message.room_id = p_room_id and message.sender_id = p_user_id
    ) then
      raise exception 'etut_invalid_block';
    end if;

    insert into public.etut_chat_blocks (blocker_id, blocked_id)
    values (caller_id, p_user_id)
    on conflict do nothing;
  else
    delete from public.etut_chat_blocks as block
    where block.blocker_id = caller_id and block.blocked_id = p_user_id;
  end if;

  if found then
    update public.etut_rooms set updated_at = clock_timestamp() where id = p_room_id;
  end if;
end;
$$;

revoke all on function
  public._etut_session_room(uuid, boolean),
  public._etut_latest_round(uuid),
  public._etut_round_json(public.etut_rooms, public.etut_room_rounds, timestamptz),
  public._etut_break_open(public.etut_room_rounds, timestamptz),
  public._etut_chat_label(uuid),
  public.etut_get_round(uuid),
  public.etut_start_round(uuid),
  public.etut_get_chat(uuid),
  public.etut_send_message(uuid, text, uuid),
  public.etut_report_message(uuid, uuid),
  public.etut_set_chat_block(uuid, uuid, boolean)
from public, anon, authenticated;

grant execute on function
  public.etut_get_round(uuid),
  public.etut_start_round(uuid),
  public.etut_get_chat(uuid),
  public.etut_send_message(uuid, text, uuid),
  public.etut_report_message(uuid, uuid),
  public.etut_set_chat_block(uuid, uuid, boolean)
to authenticated;

commit;
