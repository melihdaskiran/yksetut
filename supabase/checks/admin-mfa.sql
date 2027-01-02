-- Read-only release check for 20261207000100_etut_admin_mfa.sql.
-- Compare the installed guard, not migration history or user records.
-- A missing or modified definition must be reviewed before release.
select exists (
  select 1
  from pg_catalog.pg_proc as guard
  join pg_catalog.pg_language as lang on guard.prolang = lang.oid
  where guard.oid = pg_catalog.to_regprocedure('public._etut_require_admin()')
    and guard.prokind = 'f' and not guard.proretset and not guard.proisstrict
    and lang.lanname = 'plpgsql'
    and guard.prorettype = 'uuid'::regtype
    and not guard.prosecdef
    and guard.provolatile = 's'
    and guard.proconfig = array['search_path=""']
    and not has_function_privilege('anon', guard.oid, 'EXECUTE')
    and not has_function_privilege('authenticated', guard.oid, 'EXECUTE')
    and not exists (
      select 1 from pg_catalog.pg_proc other
      where other.pronamespace = guard.pronamespace and other.proname = guard.proname
        and other.oid <> guard.oid
    )
    and replace(guard.prosrc, chr(13), '') = $expected$
declare
  caller_id uuid := auth.uid();
begin
  if not public.etut_is_admin() then
    raise exception 'etut_admin_required';
  end if;

  if (auth.jwt() ->> 'aal') is distinct from 'aal2' or not exists (
    select 1
    from auth.mfa_factors as factor
    where factor.user_id = caller_id and factor.factor_type = 'totp' and factor.status = 'verified'
  ) then
    raise exception 'etut_admin_mfa_required';
  end if;

  return caller_id;
end;
$expected$
) as admin_mfa_matches_release;
