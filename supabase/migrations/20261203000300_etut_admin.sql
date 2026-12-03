begin;

create table public.etut_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  granted_at timestamptz not null default clock_timestamp()
);

create table public.etut_member_bans (
  user_id uuid primary key references auth.users(id) on delete cascade,
  banned_at timestamptz not null default clock_timestamp()
);

create table public.etut_moderation_log (
  id bigint generated always as identity primary key,
  admin_id uuid references auth.users(id) on delete set null,
  member_id uuid references auth.users(id) on delete set null,
  banned boolean not null,
  occurred_at timestamptz not null default clock_timestamp()
);

alter table public.etut_admins enable row level security;
alter table public.etut_member_bans enable row level security;
alter table public.etut_moderation_log enable row level security;
revoke all on public.etut_admins, public.etut_member_bans, public.etut_moderation_log from public, anon, authenticated;
revoke all on sequence public.etut_moderation_log_id_seq from public, anon, authenticated;

create function public.etut_can_access()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and not exists (
    select 1 from public.etut_member_bans where user_id = auth.uid()
  );
$$;

create function public._etut_active_uid()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
begin
  if caller is not null and not public.etut_can_access() then
    raise exception 'etut_member_banned';
  end if;
  return caller;
end;
$$;

-- Update the authenticated identity check in these existing app routines.
-- Session, music and round RPCs also check _etut_session_room before accessing a room.
do $migration$
declare
  routine regprocedure;
  definition text;
begin
  foreach routine in array array[
    'public.etut_list_rooms()',
    'public.etut_create_room(text,text,integer,text,integer,integer,text)',
    'public.etut_join_room(uuid,integer,text,text)',
    'public.etut_get_invite(text)',
    'public._etut_session_room(uuid,boolean)',
    'public.etut_get_progress()',
    'public.etut_set_goal(integer)',
    'public.etut_get_profile()',
    'public.etut_complete_profile(text,integer,text)'
  ]::regprocedure[] loop
    definition := pg_get_functiondef(routine);
    if strpos(definition, 'auth.uid()') = 0 then
      raise exception 'Expected account check in %', routine;
    end if;
    definition := replace(definition, 'auth.uid()', 'public._etut_active_uid()');
    definition := replace(
      definition,
      'perform pg_advisory_xact_lock(hashtextextended(caller_id::text, 0));',
      'perform pg_advisory_xact_lock(hashtextextended(caller_id::text, 0)); perform public._etut_active_uid();'
    );
    execute definition;
  end loop;
end;
$migration$;

create policy etut_active_room_access on public.etut_rooms as restrictive
for select to authenticated using ((select public.etut_can_access()));
create policy etut_active_membership_access on public.etut_room_members as restrictive
for select to authenticated using ((select public.etut_can_access()));

create function public.etut_is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.etut_can_access() and exists (
    select 1 from public.etut_admins a join auth.users u on u.id = a.user_id
    where a.user_id = auth.uid() and u.email_confirmed_at is not null
  );
$$;

create function public._etut_require_admin()
returns uuid
language plpgsql
stable
set search_path = ''
as $$
begin
  if not public.etut_is_admin() then
    raise exception 'etut_admin_required';
  end if;
  return auth.uid();
end;
$$;

create function public.etut_admin_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public._etut_require_admin();
  return jsonb_build_object(
    'members', (select count(*) from auth.users),
    'verifiedMembers', (select count(*) from auth.users where email_confirmed_at is not null),
    'bannedMembers', (select count(*) from public.etut_member_bans),
    'rooms', (select count(*) from public.etut_rooms),
    'occupiedSeats', (select count(*) from public.etut_room_members),
    'reports', (select count(*) from public.etut_chat_reports)
  );
end;
$$;

create function public.etut_admin_members(p_search text default '', p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  filter_text text := lower(left(btrim(coalesce(p_search, '')), 160));
begin
  perform public._etut_require_admin();
  return (
    with matches as (
      select u.id, u.email, p.username, u.created_at, u.email_confirmed_at,
        b.banned_at, a.user_id is not null as is_admin
      from auth.users u
      left join public.etut_profiles p on p.user_id = u.id
      left join public.etut_member_bans b on b.user_id = u.id
      left join public.etut_admins a on a.user_id = u.id
      where position(filter_text in lower(coalesce(u.email, ''))) > 0
         or position(filter_text in coalesce(p.username, '')) > 0
    ), page as (
      select * from matches order by created_at desc, id
      limit 25 offset greatest(coalesce(p_offset, 0), 0)
    )
    select jsonb_build_object(
      'total', (select count(*) from matches),
      'members', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', id, 'email', email, 'username', username, 'createdAt', created_at,
          'verified', email_confirmed_at is not null, 'bannedAt', banned_at, 'isAdmin', is_admin
        ) order by created_at desc, id) from page
      ), '[]'::jsonb)
    )
  );
end;
$$;

create function public.etut_admin_set_ban(p_user_id uuid, p_banned boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  administrator uuid := public._etut_require_admin();
  target_room uuid;
begin
  if p_user_id is null or p_banned is null then
    raise exception 'etut_admin_invalid_member';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  if p_user_id = administrator or exists (select 1 from public.etut_admins where user_id = p_user_id) then
    raise exception 'etut_admin_protected';
  end if;
  if not exists (select 1 from auth.users where id = p_user_id) then
    raise exception 'etut_admin_invalid_member';
  end if;

  if p_banned then
    insert into public.etut_member_bans(user_id) values (p_user_id) on conflict do nothing;
    if not found then return; end if;
    select room_id into target_room from public.etut_room_members where user_id = p_user_id;
    if found then
      perform 1 from public.etut_rooms where id = target_room for update;
      delete from public.etut_room_members where user_id = p_user_id and room_id = target_room;
      update public.etut_rooms set updated_at = clock_timestamp() where id = target_room;
    end if;
  else
    delete from public.etut_member_bans where user_id = p_user_id;
    if not found then return; end if;
  end if;

  insert into public.etut_moderation_log(admin_id, member_id, banned) values (administrator, p_user_id, p_banned);
end;
$$;

create function public.etut_admin_log()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public._etut_require_admin();
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', event.id, 'admin', admin_user.email, 'member', member_user.email,
      'banned', event.banned, 'occurredAt', event.occurred_at
    ) order by event.id desc), '[]'::jsonb)
    from (select * from public.etut_moderation_log order by id desc limit 20) event
    left join auth.users admin_user on admin_user.id = event.admin_id
    left join auth.users member_user on member_user.id = event.member_id
  );
end;
$$;

revoke all on function public._etut_active_uid(), public._etut_require_admin(), public.etut_can_access(),
  public.etut_is_admin(), public.etut_admin_summary(), public.etut_admin_members(text, integer),
  public.etut_admin_set_ban(uuid, boolean), public.etut_admin_log()
from public, anon, authenticated;
grant execute on function public.etut_can_access(), public.etut_is_admin(), public.etut_admin_summary(),
  public.etut_admin_members(text, integer), public.etut_admin_set_ban(uuid, boolean), public.etut_admin_log()
to authenticated;

commit;
