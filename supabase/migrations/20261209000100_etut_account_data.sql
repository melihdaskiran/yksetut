begin;

create function public.etut_get_account_data()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := public._etut_active_uid();
  account_data jsonb;
begin
  if caller_id is null then
    raise exception 'etut_auth_required';
  end if;
  if not public._etut_email_verified(caller_id) then
    raise exception 'etut_email_unverified';
  end if;

  select jsonb_build_object(
    'email', account.email,
    'createdAt', account.created_at,
    'profile', (
      select public._etut_profile_json(profile)
      from public.etut_profiles as profile
      where profile.user_id = caller_id
    ),
    'dailyGoalMinutes', (
      select goal.target_minutes
      from public.etut_daily_goals as goal
      where goal.user_id = caller_id
    ),
    'completedRounds', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'focusEndedAt', recent.focus_end,
        'creditedMinutes', recent.credited_minutes
      ) order by recent.focus_end desc, recent.room_id desc, recent.round_number desc), '[]'::jsonb)
      from (
        select focus_end, credited_minutes, room_id, round_number
        from public.etut_round_completions
        where user_id = caller_id
        order by focus_end desc, room_id desc, round_number desc
        limit 100
      ) as recent
    )
  ) into account_data
  from auth.users as account
  where account.id = caller_id
    and account.email is not null
    and account.created_at is not null;

  if not found then
    raise exception 'etut_auth_required';
  end if;
  return account_data;
end;
$$;

revoke all on function public.etut_get_account_data() from public, anon, authenticated;
grant execute on function public.etut_get_account_data() to authenticated;

commit;
