-- Inspect only catalog metadata. Fingerprints include the access and locked
-- invite checks installed by later migrations in the existing join routine.
with expected(signature, language_name, result_type, volatility, definer, member_call, arg_names, defaults, body_sha256) as (
  values
    ('_etut_app_uid()', 'plpgsql', 'uuid', 's', true, false, null, 0,
     'e28c803692b6dc2e3b7d57ae172e12ad0a17b349ca13c3add2d0f0612e190046'),
    ('etut_can_use_rooms()', 'sql', 'boolean', 's', true, true, null, 0,
     'dedfcbc951c6a109682079770c7d19f957e6ae68901b61340cd9b78014d1172e'),
    ('_etut_session_room(uuid,boolean)', 'plpgsql', 'public.etut_rooms', 'v', false, false,
     'p_room_id,p_lock_room', 0, '24b1f981441ed187e78d5e1475347b28945eec64424b3a8333d1ff5d6adcbd2c'),
    ('_etut_room_json(uuid,uuid)', 'sql', 'jsonb', 's', false, false,
     'p_room_id,p_viewer_id', 0, '1fdc208ef92551deb6445bd41993078c26db71dee508ed2de9e1219723bdd602'),
    ('_etut_room_directory_page(uuid,text,timestamptz,uuid)', 'sql', 'jsonb', 's', false, false,
     'p_viewer_id,p_visibility,p_created_at,p_id', 0, '7107644b9a840c259d86952d21f5ebeb6d1610c398c71fc12b43fe2fb8434a23'),
    ('etut_list_room_directory(timestamptz,uuid,timestamptz,uuid)', 'plpgsql', 'jsonb', 's', true, true,
     'p_public_created_at,p_public_id,p_private_created_at,p_private_id', 4, '83fa667f5233834a297a95de15f2eb856e11a16175b946f94aae7346c28fca5e'),
    ('etut_list_rooms()', 'sql', 'jsonb', 's', true, true, null, 0,
     'bdfca8c8df5932010d3b0e62871408a6f80fe35d0752a8302c19c3c78aa926a2'),
    ('etut_get_invite(text)', 'plpgsql', 'jsonb', 's', true, true,
     'p_token', 0, 'f22085ced85afaa6510378809250e3b2eff5448d0662213928b4fe7778012b29'),
    ('etut_rotate_room_invite(uuid,text)', 'plpgsql', 'text', 'v', true, true,
     'p_room_id,p_expected_token', 0, '3718f1a0172d46091b352a4283f61b89b1647b2697088de81c2344c4439d5724'),
    ('etut_join_room(uuid,integer,text,text)', 'plpgsql', 'jsonb', 'v', true, true,
     'p_room_id,p_seat,p_invite_token,p_password', 4, '102fb8923ad525996c8abe457b1725cd77e4a60c6cbafa878178d3885063b429')
), installed as (
  select proc.*, lang.lanname
  from pg_catalog.pg_proc proc
  join pg_catalog.pg_language lang on lang.oid = proc.prolang
  where proc.pronamespace = 'public'::regnamespace
    and proc.proname in (select split_part(signature, '(', 1) from expected)
)
select not exists (
  select 1
  from expected e
  full join installed p on p.oid = pg_catalog.to_regprocedure('public.' || e.signature)
  where e.signature is null or p.oid is null
    or p.prokind <> 'f' or p.proretset or p.proisstrict
    or p.lanname <> e.language_name or p.prorettype is distinct from pg_catalog.to_regtype(e.result_type)
    or p.prosecdef <> e.definer or p.provolatile::text <> e.volatility
    or p.proconfig is distinct from array['search_path=""']
    or p.proargnames is distinct from string_to_array(e.arg_names, ',')
    or p.pronargdefaults <> e.defaults
    or has_function_privilege('anon', p.oid, 'EXECUTE')
    or has_function_privilege('authenticated', p.oid, 'EXECUTE') is distinct from e.member_call
    or encode(sha256(convert_to(replace(p.prosrc, chr(13), ''), 'UTF8')), 'hex') <> e.body_sha256
) as room_access_matches_release;
