begin;

create or replace function public._etut_require_admin()
returns uuid
language plpgsql
stable
set search_path = ''
as $$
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
$$;

commit;
