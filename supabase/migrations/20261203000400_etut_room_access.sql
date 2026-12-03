begin;

create function public._etut_app_uid()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := public._etut_active_uid();
begin
  if caller is null then
    return null;
  end if;
  if not public._etut_email_verified(caller) then
    raise exception 'etut_email_unverified';
  end if;
  if not exists (select 1 from public.etut_profiles where user_id = caller) then
    raise exception 'etut_profile_required';
  end if;
  return caller;
end;
$$;

create function public.etut_can_use_rooms()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.etut_can_access() and public._etut_email_verified(auth.uid()) and exists (
    select 1 from public.etut_profiles where user_id = auth.uid()
  );
$$;

-- Keep onboarding and administration independent of the general room-access gate.
-- Room session, music, and per-round progress functions use _etut_session_room.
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
    'public.etut_set_goal(integer)'
  ]::regprocedure[] loop
    definition := pg_get_functiondef(routine);
    if strpos(definition, 'public._etut_active_uid()') = 0 then
      raise exception 'Expected account check in %', routine;
    end if;
    execute replace(definition, 'public._etut_active_uid()', 'public._etut_app_uid()');
  end loop;
end;
$migration$;

alter policy etut_active_room_access on public.etut_rooms
using ((select public.etut_can_use_rooms()));
alter policy etut_active_membership_access on public.etut_room_members
using ((select public.etut_can_use_rooms()));

revoke all on function public._etut_app_uid(), public.etut_can_use_rooms() from public, anon, authenticated;
grant execute on function public.etut_can_use_rooms() to authenticated;

commit;
