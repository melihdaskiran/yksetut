-- Read-only release check for 20261207000200_etut_room_creation_quota.sql.
-- Fingerprint only the UTF-8 function body between the two $$ delimiters,
-- including the first and last newlines. Ignore CRLF differences.
select exists (
  select 1
  from pg_catalog.pg_proc as creation
  join pg_catalog.pg_language as lang on lang.oid = creation.prolang
  where creation.oid = pg_catalog.to_regprocedure(
    'public.etut_create_room(text,text,integer,text,integer,integer,text)'
  )
    and lang.lanname = 'plpgsql'
    and creation.prorettype = 'jsonb'::regtype
    and creation.prosecdef
    and creation.provolatile = 'v'
    and 'search_path=""' = any(creation.proconfig)
    and encode(sha256(convert_to(replace(creation.prosrc, chr(13), ''), 'UTF8')), 'hex')
      = 'd9c883b808a36a5142add67b3cc2236fddc7069a1715a33a3fed0d1d5599db9a'
) as room_creation_matches_release;
