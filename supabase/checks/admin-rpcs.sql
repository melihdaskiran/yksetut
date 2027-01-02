-- Companion to admin-mfa.sql. Compare the role predicate and every protected
-- RPC against the reviewed migrations, without invoking any of the functions.
with expected(signature, language_name, result_type, volatility, body_sha256) as (
  values
    ('etut_is_admin()', 'sql', 'boolean', 's',
     '2e6df0076795cdc461d6cf4d386c0a08625ede35008e73c9e2d57ecbfa94f2e3'),
    ('etut_admin_summary()', 'plpgsql', 'jsonb', 's',
     'cb03485d2efdeb5fe4e766c13a827a2a6b2d6cb55442b23ab030e8348fe6c278'),
    ('etut_admin_members(text,integer)', 'plpgsql', 'jsonb', 's',
     '7ede72a26b78451368d510c676cdc5545152a77271c651bf29bd8226f0196f1d'),
    ('etut_admin_set_ban(uuid,boolean)', 'plpgsql', 'void', 'v',
     'd33c4c4c870fe635fa6fdf444617e4058bdf09d4fb97dbae7af3b07160d882cb'),
    ('etut_admin_log()', 'plpgsql', 'jsonb', 's',
     'ba7b7ecb5743992796a9af6e614891bae2ba70de2af381b2cdd9e21f633aeacd'),
    ('etut_admin_list_chat_reports(text,timestamptz,uuid)', 'plpgsql', 'jsonb', 's',
     '14c6e23ab738086ee9c0dea8698ca59242b67ac7947f234a2a50d0776429b79a'),
    ('etut_admin_review_chat_report(uuid,text)', 'plpgsql', 'jsonb', 'v',
     '97d1da82fe5e77a65ae5d2ff073e44180fda2b6c03a12ce95f50f59d69b3cc4f')
), installed as (
  select proc.*, lang.lanname
  from pg_catalog.pg_proc proc
  join pg_catalog.pg_language lang on lang.oid = proc.prolang
  where proc.pronamespace = 'public'::regnamespace
    and (proc.proname = 'etut_is_admin' or starts_with(proc.proname, 'etut_admin_'))
)
select not exists (
  -- Missing signatures, unexpected overloads and extra admin RPCs all fail.
  select 1
  from expected e
  full join installed p on p.oid = pg_catalog.to_regprocedure('public.' || e.signature)
  where e.signature is null or p.oid is null
    or p.prokind <> 'f' or p.proretset or p.proisstrict
    or p.lanname <> e.language_name or p.prorettype <> e.result_type::regtype
    or not p.prosecdef or p.provolatile::text <> e.volatility
    or p.proconfig is distinct from array['search_path=""']
    or has_function_privilege('anon', p.oid, 'EXECUTE')
    or not has_function_privilege('authenticated', p.oid, 'EXECUTE')
    or encode(sha256(convert_to(replace(p.prosrc, chr(13), ''), 'UTF8')), 'hex') <> e.body_sha256
) as admin_rpcs_match_release;
