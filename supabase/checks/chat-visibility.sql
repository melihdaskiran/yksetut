-- Catalog-only check for 20261212000100_etut_hide_reviewed_chat.sql.
-- Both the filtered feed and notification of existing subscribers are required.
with expected(signature, result_type, definer, body_sha256) as (
  values
    ('etut_get_chat(uuid)', 'jsonb', true,
     'd78c2221a7530d950cbf3b5d77a555de97344fea78aaf04f890e15e064a59fb0'),
    ('_etut_notify_chat_violation()', 'trigger', false,
     'd6ba835b73a39214be2a84fba94523f89ebe968cba6342aa5ce74a07c236cc14')
), installed as (
  select proc.*, lang.lanname
  from pg_catalog.pg_proc proc
  join pg_catalog.pg_language lang on lang.oid = proc.prolang
  where proc.pronamespace = 'public'::regnamespace
    and proc.proname in ('etut_get_chat', '_etut_notify_chat_violation')
)
select not exists (
  select 1 from expected e
  full join installed p on p.oid = pg_catalog.to_regprocedure('public.' || e.signature)
  where e.signature is null or p.oid is null
    or p.prokind <> 'f' or p.proretset or p.proisstrict
    or p.lanname <> 'plpgsql' or p.prorettype <> e.result_type::regtype
    or p.prosecdef <> e.definer or p.provolatile <> 'v'
    or p.proconfig is distinct from array['search_path=""']
    or (p.proname = 'etut_get_chat' and p.proargnames is distinct from array['p_room_id'])
    or has_function_privilege('anon', p.oid, 'EXECUTE')
    or has_function_privilege('authenticated', p.oid, 'EXECUTE') is distinct from (p.proname = 'etut_get_chat')
    or encode(sha256(convert_to(replace(p.prosrc, chr(13), ''), 'UTF8')), 'hex') <> e.body_sha256
) and exists (
  select 1 from pg_catalog.pg_trigger t
  where t.tgrelid = pg_catalog.to_regclass('public.etut_chat_report_reviews')
    and t.tgfoid = pg_catalog.to_regprocedure('public._etut_notify_chat_violation()')
    and t.tgname = 'etut_notify_chat_violation'
    and t.tgenabled = 'O' and not t.tgisinternal
    -- PostgreSQL qualifies the function name when public is outside the search path.
    and replace(pg_catalog.pg_get_triggerdef(t.oid), 'EXECUTE FUNCTION public.', 'EXECUTE FUNCTION ') =
      $trigger$CREATE TRIGGER etut_notify_chat_violation AFTER INSERT ON public.etut_chat_report_reviews FOR EACH ROW WHEN ((new.decision = 'violation'::text)) EXECUTE FUNCTION _etut_notify_chat_violation()$trigger$
) as chat_visibility_matches_release;
