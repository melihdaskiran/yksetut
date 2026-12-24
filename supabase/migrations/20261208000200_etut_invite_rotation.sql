begin;

create function public.etut_rotate_room_invite(p_room_id uuid, p_expected_token text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public._etut_app_uid();
  current_token text;
begin
  if caller_id is null then
    raise exception 'etut_auth_required';
  end if;
  if p_room_id is null or p_expected_token is null or p_expected_token !~ '^[0-9a-f]{48}$' then
    raise exception 'etut_room_not_found';
  end if;

  -- Use the same lock order as joins and leaves: caller first, then room.
  perform pg_advisory_xact_lock(hashtextextended(caller_id::text, 0));
  perform public._etut_app_uid();

  perform 1
  from public.etut_rooms as room
  where room.id = p_room_id and room.owner_id = caller_id and room.visibility = 'private'
  for update;

  if not found then
    raise exception 'etut_room_not_found';
  end if;

  select invite.token into current_token
  from public.etut_room_invites as invite
  where invite.room_id = p_room_id;

  if not found then
    raise exception 'etut_room_not_found';
  end if;
  if current_token <> p_expected_token then
    -- A concurrent tab or a retried request already rotated the expected token.
    return current_token;
  end if;

  update public.etut_room_invites as invite
  set token = encode(extensions.gen_random_bytes(24), 'hex')
  where invite.room_id = p_room_id
  returning invite.token into current_token;

  update public.etut_rooms set updated_at = clock_timestamp() where id = p_room_id;
  return current_token;
end;
$$;

-- Keep password hashing outside the shared room lock, but recheck the invite
-- under that lock before admitting a new member. This preserves prior guards.
do $migration$
declare
  routine regprocedure := 'public.etut_join_room(uuid,integer,text,text)'::regprocedure;
  definition text := pg_get_functiondef(routine);
  locked_room constant text := $locked$
  -- Serialize both joins and leaves for this room before reading its seats.
  select room.* into target_room
  from public.etut_rooms as room
  where room.id = target_room_id
  for update;

  if not found then
    raise exception 'etut_room_not_found';
  end if;
$locked$;
  recheck constant text := $check$
  if p_invite_token is not null and (target_room.visibility <> 'private' or not exists (
    select 1 from public.etut_room_invites as invite
    where invite.room_id = target_room_id and invite.token = p_invite_token
  )) then
    raise exception 'etut_room_not_found';
  end if;
$check$;
begin
  if strpos(definition, 'caller_id uuid := public._etut_app_uid();') = 0
    or strpos(definition, 'perform public._etut_app_uid();') = 0
    or strpos(definition, locked_room) = 0
    or strpos(definition, recheck) <> 0 then
    raise exception 'Unexpected room join definition in %', routine;
  end if;

  execute replace(definition, locked_room, locked_room || recheck);
end;
$migration$;

revoke all on function public.etut_rotate_room_invite(uuid, text) from public, anon, authenticated;
grant execute on function public.etut_rotate_room_invite(uuid, text) to authenticated;

commit;
