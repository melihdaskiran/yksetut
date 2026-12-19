begin;

create index etut_rooms_public_directory_idx on public.etut_rooms(created_at desc, id desc)
where visibility = 'public';

create index etut_rooms_private_directory_idx on public.etut_rooms(owner_id, created_at desc, id desc)
where visibility = 'private';

create function public._etut_room_directory_page(
  p_viewer_id uuid,
  p_visibility text,
  p_created_at timestamptz,
  p_id uuid
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  -- The inclusive bound is indexable even for the first page with no cursor.
  -- Excluding the exact cursor tuple makes every subsequent page strictly older.
  with candidates as (
    (
      select room.id, room.created_at
      from public.etut_rooms as room
      where p_visibility = 'public' and room.visibility = 'public'
        and (room.created_at, room.id) <= (
          coalesce(p_created_at, 'infinity'::timestamptz),
          coalesce(p_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)
        )
        and (room.created_at, room.id) is distinct from (p_created_at, p_id)
      order by room.created_at desc, room.id desc
      limit 25
    )
    union all
    (
      select room.id, room.created_at
      from public.etut_rooms as room
      where p_visibility = 'private' and room.visibility = 'private' and room.owner_id = p_viewer_id
        and (room.created_at, room.id) <= (
          coalesce(p_created_at, 'infinity'::timestamptz),
          coalesce(p_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)
        )
        and (room.created_at, room.id) is distinct from (p_created_at, p_id)
      order by room.created_at desc, room.id desc
      limit 25
    )
  ), numbered as (
    select id, created_at, row_number() over (order by created_at desc, id desc) as position
    from candidates
  )
  select jsonb_build_object(
    'rooms', coalesce(
      jsonb_agg(public._etut_room_json(id, p_viewer_id) order by position) filter (where position <= 24),
      '[]'::jsonb
    ),
    'nextCursor', case when count(*) > 24 then (
      jsonb_agg(jsonb_build_object('createdAt', created_at, 'id', id)) filter (where position = 24)
    ) -> 0 else null end
  )
  from numbered;
$$;

create function public.etut_list_room_directory(
  p_public_created_at timestamptz default null,
  p_public_id uuid default null,
  p_private_created_at timestamptz default null,
  p_private_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public._etut_app_uid();
  active_room jsonb;
begin
  if caller_id is null then
    raise exception 'etut_auth_required';
  end if;
  if (p_public_created_at is null) <> (p_public_id is null)
    or (p_private_created_at is null) <> (p_private_id is null) then
    raise exception 'etut_invalid_room_cursor';
  end if;

  select public._etut_room_json(member.room_id, caller_id) into active_room
  from public.etut_room_members as member
  where member.user_id = caller_id;

  return jsonb_build_object(
    'publicPage', public._etut_room_directory_page(caller_id, 'public', p_public_created_at, p_public_id),
    'privatePage', public._etut_room_directory_page(caller_id, 'private', p_private_created_at, p_private_id),
    'activeRoom', active_room
  );
end;
$$;

create or replace function public.etut_list_rooms()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with result as materialized (
    select public.etut_list_room_directory() as directory
  ), visible_rooms as (
    select public_room.value from result, jsonb_array_elements(directory #> '{publicPage,rooms}') as public_room
    union
    select private_room.value from result, jsonb_array_elements(directory #> '{privatePage,rooms}') as private_room
    union
    select directory -> 'activeRoom' from result where directory -> 'activeRoom' <> 'null'::jsonb
  )
  select coalesce(jsonb_agg(visible.value order by room.created_at desc, room.id), '[]'::jsonb)
  from visible_rooms as visible
  join public.etut_rooms as room on room.id = (visible.value ->> 'id')::uuid;
$$;

revoke all on function public._etut_room_directory_page(uuid, text, timestamptz, uuid),
  public.etut_list_room_directory(timestamptz, uuid, timestamptz, uuid)
from public, anon, authenticated;

grant execute on function public.etut_list_room_directory(timestamptz, uuid, timestamptz, uuid)
to authenticated;

commit;
