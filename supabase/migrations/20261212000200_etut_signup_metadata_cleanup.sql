begin;

create function public._etut_cleanup_signup_profile_metadata()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update auth.users as account
  set raw_user_meta_data = account.raw_user_meta_data - 'etut_profile'
  where account.id = new.user_id
    and account.email_confirmed_at is not null
    and jsonb_typeof(account.raw_user_meta_data) = 'object'
    and account.raw_user_meta_data ? 'etut_profile';

  return new;
end;
$$;

-- A successful profile insert completes the signup metadata's handoff to ETÜT.
create trigger etut_cleanup_signup_profile_metadata
after insert on public.etut_profiles
for each row execute function public._etut_cleanup_signup_profile_metadata();

create function public._etut_guard_signup_profile_metadata()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.etut_profiles as profile where profile.user_id = new.id
  ) then
    new.raw_user_meta_data := new.raw_user_meta_data - 'etut_profile';
  end if;
  return new;
end;
$$;

-- Auth may save a signup snapshot again after the profile was created.
create trigger etut_guard_signup_profile_metadata
before update of raw_user_meta_data on auth.users
for each row when (
  new.email_confirmed_at is not null
  and jsonb_typeof(new.raw_user_meta_data) = 'object'
  and new.raw_user_meta_data ? 'etut_profile'
)
execute function public._etut_guard_signup_profile_metadata();

revoke all on function public._etut_cleanup_signup_profile_metadata(),
  public._etut_guard_signup_profile_metadata()
from public, anon, authenticated;

update auth.users as account
set raw_user_meta_data = account.raw_user_meta_data - 'etut_profile'
where account.email_confirmed_at is not null
  and jsonb_typeof(account.raw_user_meta_data) = 'object'
  and account.raw_user_meta_data ? 'etut_profile'
  and exists (
    select 1
    from public.etut_profiles as profile
    where profile.user_id = account.id
  );

commit;
