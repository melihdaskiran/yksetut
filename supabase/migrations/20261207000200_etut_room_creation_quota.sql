begin;

create index etut_rooms_owner_created_at_idx on public.etut_rooms(owner_id, created_at);

create or replace function public.etut_create_room(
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
  caller_id uuid := public._etut_app_uid();
  room_id uuid;
  creation_time timestamptz;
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
  perform public._etut_app_uid();

  if exists (select 1 from public.etut_room_members as member where member.user_id = caller_id) then
    raise exception 'etut_active_room';
  end if;

  -- Use the same timestamp for the quota window and the new room after acquiring the owner lock.
  creation_time := clock_timestamp();
  if (
    select count(*)
    from public.etut_rooms as room
    where room.owner_id = caller_id and room.created_at > creation_time - interval '30 minutes'
  ) >= 5 then
    raise exception 'etut_room_creation_rate_limited';
  end if;

  insert into public.etut_rooms (
    owner_id, name, subject, capacity, visibility, work_minutes, break_minutes, created_at, updated_at
  ) values (
    caller_id, room_name, room_subject, p_capacity, p_visibility, p_work_minutes, p_break_minutes,
    creation_time, creation_time
  ) returning id into room_id;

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

commit;
