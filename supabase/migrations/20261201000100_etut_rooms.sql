begin;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table public.etut_rooms (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 80),
  subject text not null check (char_length(subject) between 1 and 80),
  capacity integer not null check (capacity between 2 and 50),
  visibility text not null check (visibility in ('public', 'private')),
  work_minutes integer not null check (work_minutes between 5 and 120),
  break_minutes integer not null check (break_minutes between 1 and 30),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp()
);

create table public.etut_room_members (
  room_id uuid not null references public.etut_rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  seat integer not null check (seat between 1 and 50),
  primary key (room_id, user_id),
  unique (room_id, seat),
  unique (user_id)
);

create table public.etut_room_invites (
  room_id uuid primary key references public.etut_rooms(id) on delete cascade,
  token text not null unique default encode(extensions.gen_random_bytes(24), 'hex'),
  password_hash text
);

create table public.etut_room_password_attempts (
  room_id uuid not null references public.etut_rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  failed_attempts integer not null check (failed_attempts between 1 and 8),
  window_started_at timestamptz not null,
  primary key (room_id, user_id)
);

create index etut_rooms_owner_idx on public.etut_rooms(owner_id);
create index etut_room_password_attempts_user_idx on public.etut_room_password_attempts(user_id);

alter table public.etut_rooms enable row level security;
alter table public.etut_room_members enable row level security;
alter table public.etut_room_invites enable row level security;
alter table public.etut_room_password_attempts enable row level security;

revoke all on public.etut_rooms, public.etut_room_members, public.etut_room_invites, public.etut_room_password_attempts
from public, anon, authenticated;
grant select on public.etut_rooms, public.etut_room_members to authenticated;

create policy etut_read_own_membership on public.etut_room_members
for select to authenticated
using (user_id = (select auth.uid()));

create policy etut_read_rooms on public.etut_rooms
for select to authenticated
using (
  (select auth.uid()) is not null
  and (
    visibility = 'public'
    or owner_id = (select auth.uid())
    or id in (select member.room_id from public.etut_room_members as member)
  )
);

create function public._etut_room_json(p_room_id uuid, p_viewer_id uuid)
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
    'status', 'waiting',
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

create function public.etut_list_rooms()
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

  return (
    select coalesce(
      jsonb_agg(public._etut_room_json(room.id, caller_id) order by room.created_at desc, room.id),
      '[]'::jsonb
    )
    from public.etut_rooms as room
    where room.visibility = 'public'
      or room.owner_id = caller_id
      or exists (
        select 1
        from public.etut_room_members as member
        where member.room_id = room.id and member.user_id = caller_id
      )
  );
end;
$$;

create function public.etut_create_room(
  p_name text,
  p_subject text,
  p_capacity integer,
  p_visibility text,
  p_work_minutes integer,
  p_break_minutes integer,
  p_password text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  room_id uuid;
  room_name text := btrim(p_name);
  room_subject text := btrim(p_subject);
  room_password text := nullif(p_password, '');
begin
  if caller_id is null then
    raise exception 'etut_auth_required';
  end if;

  if not coalesce(
    char_length(room_name) between 2 and 80
      and char_length(room_subject) between 1 and 80
      and p_capacity between 2 and 50
      and p_visibility in ('public', 'private')
      and p_work_minutes between 5 and 120
      and p_break_minutes between 1 and 30,
    false
  ) then
    raise exception 'etut_invalid_room';
  end if;
  if p_visibility = 'private' and room_password is not null
    and octet_length(room_password) not between 6 and 72 then
    raise exception 'etut_invalid_room';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(caller_id::text, 0));
  if exists (select 1 from public.etut_room_members as member where member.user_id = caller_id) then
    raise exception 'etut_active_room';
  end if;

  insert into public.etut_rooms (owner_id, name, subject, capacity, visibility, work_minutes, break_minutes)
  values (caller_id, room_name, room_subject, p_capacity, p_visibility, p_work_minutes, p_break_minutes)
  returning id into room_id;

  insert into public.etut_room_members (room_id, user_id, seat)
  values (room_id, caller_id, 1);

  if p_visibility = 'private' then
    insert into public.etut_room_invites (room_id, password_hash)
    values (
      room_id,
      case when room_password is not null
        then extensions.crypt(room_password, extensions.gen_salt('bf', 10))
        else null
      end
    );
  end if;

  return public._etut_room_json(room_id, caller_id);
end;
$$;

create function public.etut_join_room(
  p_room_id uuid default null,
  p_seat integer default null,
  p_invite_token text default null,
  p_password text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  target_room_id uuid := p_room_id;
  target_room public.etut_rooms%rowtype;
  target_seat integer;
  invitation public.etut_room_invites%rowtype;
  supplied_password text := nullif(p_password, '');
  attempt_time timestamptz;
  failed_attempts_in_window integer;
  password_matches boolean;
begin
  if caller_id is null then
    raise exception 'etut_auth_required';
  end if;

  if p_invite_token is not null then
    if p_invite_token !~ '^[0-9a-f]{48}$' then
      raise exception 'etut_room_not_found';
    end if;

    select invite.* into invitation
    from public.etut_room_invites as invite
    where invite.token = p_invite_token;

    if not found or (p_room_id is not null and p_room_id <> invitation.room_id) then
      raise exception 'etut_room_not_found';
    end if;
    target_room_id := invitation.room_id;
  end if;

  -- Serialize changes for this user across rooms before taking any room lock.
  perform pg_advisory_xact_lock(hashtextextended(caller_id::text, 0));

  select room.* into target_room
  from public.etut_rooms as room
  where room.id = target_room_id;

  if not found then
    raise exception 'etut_room_not_found';
  end if;

  if exists (
    select 1
    from public.etut_room_members as member
    where member.room_id = target_room_id and member.user_id = caller_id
  ) then
    return public._etut_room_json(target_room_id, caller_id);
  end if;

  if target_room.visibility = 'private' and target_room.owner_id <> caller_id then
    if invitation.room_id is null then
      raise exception 'etut_room_not_found';
    end if;
    if invitation.password_hash is not null then
      attempt_time := clock_timestamp();
      select attempt.failed_attempts into failed_attempts_in_window
      from public.etut_room_password_attempts as attempt
      where attempt.room_id = target_room_id and attempt.user_id = caller_id
        and attempt.window_started_at > attempt_time - interval '10 minutes';

      if failed_attempts_in_window >= 8 then
        return jsonb_build_object('error', 'etut_password_rate_limited');
      end if;

      password_matches := case when octet_length(supplied_password) between 6 and 72
        then extensions.crypt(supplied_password, invitation.password_hash) is not distinct from invitation.password_hash
        else false
      end;

      if not password_matches then
        -- Returning the failure commits this attempt alongside the RPC result.
        insert into public.etut_room_password_attempts as attempt (room_id, user_id, failed_attempts, window_started_at)
        values (target_room_id, caller_id, 1, attempt_time)
        on conflict (room_id, user_id) do update
        set failed_attempts = coalesce(failed_attempts_in_window, 0) + 1,
          window_started_at = case when failed_attempts_in_window is null
            then excluded.window_started_at else attempt.window_started_at end;
        return jsonb_build_object('error', 'etut_bad_password');
      end if;

      delete from public.etut_room_password_attempts as attempt
      where attempt.room_id = target_room_id and attempt.user_id = caller_id;
    end if;
  end if;

  if exists (select 1 from public.etut_room_members as member where member.user_id = caller_id) then
    raise exception 'etut_active_room';
  end if;

  -- Serialize both joins and leaves for this room before reading its seats.
  select room.* into target_room
  from public.etut_rooms as room
  where room.id = target_room_id
  for update;

  if not found then
    raise exception 'etut_room_not_found';
  end if;

  if p_seat is not null and p_seat not between 1 and target_room.capacity then
    raise exception 'etut_invalid_seat';
  end if;

  if (
    select count(*) from public.etut_room_members as member where member.room_id = target_room_id
  ) >= target_room.capacity then
    raise exception 'etut_room_full';
  end if;

  select slot.seat into target_seat
  from pg_catalog.generate_series(1, target_room.capacity) as slot(seat)
  where (p_seat is null or slot.seat = p_seat)
    and not exists (
      select 1
      from public.etut_room_members as member
      where member.room_id = target_room_id and member.seat = slot.seat
    )
  order by slot.seat
  limit 1;

  if not found then
    raise exception 'etut_seat_taken';
  end if;

  insert into public.etut_room_members (room_id, user_id, seat)
  values (target_room_id, caller_id, target_seat);

  update public.etut_rooms set updated_at = clock_timestamp() where id = target_room_id;
  return public._etut_room_json(target_room_id, caller_id);
end;
$$;

create function public.etut_leave_room(p_room_id uuid)
returns void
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

  perform pg_advisory_xact_lock(hashtextextended(caller_id::text, 0));

  if not exists (
    select 1
    from public.etut_room_members as member
    where member.room_id = p_room_id and member.user_id = caller_id
  ) then
    return;
  end if;

  perform 1
  from public.etut_rooms as room
  where room.id = p_room_id
  for update;

  delete from public.etut_room_members as member
  where member.room_id = p_room_id and member.user_id = caller_id;

  if found then
    update public.etut_rooms set updated_at = clock_timestamp() where id = p_room_id;
  end if;
end;
$$;

create function public.etut_get_invite(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'etut_auth_required';
  end if;
  if p_token is null or p_token !~ '^[0-9a-f]{48}$' then
    return null;
  end if;

  return (
    select jsonb_build_object(
      'id', room.id,
      'name', room.name,
      'subject', room.subject,
      'capacity', room.capacity,
      'requiresPassword', invite.password_hash is not null
    )
    from public.etut_room_invites as invite
    join public.etut_rooms as room on room.id = invite.room_id
    where invite.token = p_token and room.visibility = 'private'
  );
end;
$$;

revoke all on function
  public._etut_room_json(uuid, uuid),
  public.etut_list_rooms(),
  public.etut_create_room(text, text, integer, text, integer, integer, text),
  public.etut_join_room(uuid, integer, text, text),
  public.etut_leave_room(uuid),
  public.etut_get_invite(text)
from public, anon, authenticated;

grant execute on function
  public.etut_list_rooms(),
  public.etut_create_room(text, text, integer, text, integer, integer, text),
  public.etut_join_room(uuid, integer, text, text),
  public.etut_leave_room(uuid),
  public.etut_get_invite(text)
to authenticated;

do $$
begin
  if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime' and not puballtables)
    and not exists (
      select 1 from pg_catalog.pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'etut_rooms'
    ) then
    alter publication supabase_realtime add table public.etut_rooms;
  end if;
end;
$$;

commit;
