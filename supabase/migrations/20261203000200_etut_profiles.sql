begin;

create table public.etut_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text collate pg_catalog."C" not null unique check (username ~ '^[a-z0-9_]{3,24}$'),
  age integer not null check (age between 1 and 120),
  notice_version text not null check (notice_version = '2026-12-03'),
  acknowledged_at timestamptz not null default clock_timestamp()
);

alter table public.etut_profiles enable row level security;
revoke all on public.etut_profiles from public, anon, authenticated;

create function public._etut_profile_json(p_profile public.etut_profiles)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'username', p_profile.username,
    'age', p_profile.age,
    'noticeVersion', p_profile.notice_version,
    'acknowledgedAt', p_profile.acknowledged_at
  );
$$;

create function public._etut_profile_username(
  p_username text,
  p_age integer,
  p_notice_version text
)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  -- Match the whitespace trimmed by the client's username input.
  normalized_username text := lower(btrim(
    p_username,
    U&'\0009\000A\000B\000C\000D\0020\00A0\1680' ||
    U&'\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'
  ) collate pg_catalog."C");
begin
  if not coalesce(
    normalized_username collate pg_catalog."C" ~ '^[a-z0-9_]{3,24}$'
    and p_age between 1 and 120
    and p_notice_version = '2026-12-03',
    false
  ) then
    raise exception 'etut_invalid_profile';
  end if;

  return normalized_username;
end;
$$;

create function public._etut_store_profile(
  p_user_id uuid,
  p_username text,
  p_age integer,
  p_notice_version text,
  p_acknowledged_at timestamptz default null,
  p_allow_conflict boolean default false
)
returns public.etut_profiles
language plpgsql
set search_path = ''
as $$
declare
  saved_profile public.etut_profiles%rowtype;
begin
  insert into public.etut_profiles (user_id, username, age, notice_version, acknowledged_at)
  values (p_user_id, p_username, p_age, p_notice_version, coalesce(p_acknowledged_at, clock_timestamp()))
  on conflict do nothing
  returning * into saved_profile;

  if not found then
    select profile.* into saved_profile
    from public.etut_profiles as profile
    where profile.user_id = p_user_id;

    if not found and not p_allow_conflict then
      raise exception 'etut_username_taken';
    end if;
  end if;

  return saved_profile;
end;
$$;

create function public._etut_email_verified(p_user_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from auth.users where id = p_user_id and email_confirmed_at is not null
  );
$$;

create function public.etut_get_profile()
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
  if not public._etut_email_verified(caller_id) then
    raise exception 'etut_email_unverified';
  end if;

  return (
    select public._etut_profile_json(profile)
    from public.etut_profiles as profile
    where profile.user_id = caller_id
  );
end;
$$;

create function public.etut_complete_profile(p_username text, p_age integer, p_notice_version text)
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
  if not public._etut_email_verified(caller_id) then
    raise exception 'etut_email_unverified';
  end if;

  return public._etut_profile_json(public._etut_store_profile(
    caller_id, public._etut_profile_username(p_username, p_age, p_notice_version), p_age, p_notice_version
  ));
end;
$$;

create function public._etut_profile_from_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  profile_data jsonb := new.raw_user_meta_data -> 'etut_profile';
  profile_age numeric;
  normalized_username text;
begin
  if profile_data is null then
    return new;
  end if;

  if jsonb_typeof(profile_data) is distinct from 'object'
    or jsonb_typeof(profile_data -> 'username') is distinct from 'string'
    or jsonb_typeof(profile_data -> 'age') is distinct from 'number'
    or jsonb_typeof(profile_data -> 'noticeVersion') is distinct from 'string'
  then
    raise exception 'etut_invalid_profile';
  end if;

  profile_age := (profile_data ->> 'age')::numeric;
  if profile_age not between 1 and 120 or profile_age <> trunc(profile_age) then
    raise exception 'etut_invalid_profile';
  end if;

  normalized_username := public._etut_profile_username(
    profile_data ->> 'username',
    profile_age::integer,
    profile_data ->> 'noticeVersion'
  );

  if new.email_confirmed_at is not null then
    -- Confirmation succeeds even when the preferred name has since been claimed.
    perform public._etut_store_profile(new.id, normalized_username, profile_age::integer,
      profile_data ->> 'noticeVersion', new.created_at, true);
  end if;
  return new;
exception when raise_exception then
  -- Invalid pending metadata can be corrected on the normal profile completion screen.
  if tg_op = 'UPDATE' and sqlerrm = 'etut_invalid_profile' then
    return new;
  end if;
  raise;
end;
$$;

create trigger etut_profile_on_signup
after insert on auth.users
for each row execute function public._etut_profile_from_signup();

create trigger etut_profile_on_verification
after update of email_confirmed_at on auth.users
for each row when (old.email_confirmed_at is null and new.email_confirmed_at is not null)
execute function public._etut_profile_from_signup();

revoke all on function
  public._etut_profile_json(public.etut_profiles),
  public._etut_profile_username(text, integer, text),
  public._etut_store_profile(uuid, text, integer, text, timestamptz, boolean),
  public._etut_email_verified(uuid),
  public._etut_profile_from_signup(),
  public.etut_get_profile(),
  public.etut_complete_profile(text, integer, text)
from public, anon, authenticated;

grant execute on function public.etut_get_profile(), public.etut_complete_profile(text, integer, text)
to authenticated;

commit;
