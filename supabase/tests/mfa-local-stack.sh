#!/usr/bin/env bash
set -euo pipefail

if (( $# == 0 )); then
  echo 'Usage: mfa-local-stack.sh <test command> [args...]' >&2
  exit 2
fi

asset_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
cd -- "$asset_dir/../.."
if [[ ! -f supabase/migrations/20261207000100_etut_admin_mfa.sql ]]; then
  echo 'The ETÜT administrator MFA migration must be present.' >&2
  exit 2
fi

fixture=$(mktemp -d "${TMPDIR:-/tmp}/etut-mfa.XXXXXXXX")
prefix="etut-mfa-${fixture##*.}"
network="${prefix}-network"
database="${prefix}-database"
auth="${prefix}-auth"
rest="${prefix}-rest"
gateway_pid=
random_hex() {
  node -p 'require("node:crypto").randomBytes(32).toString("hex")'
}

pg_password=$(random_hex)
rest_password=$(random_hex)
jwt_secret=$(random_hex)

cleanup() {
  if [[ -n $gateway_pid ]]; then
    kill "$gateway_pid" 2>/dev/null || true
    wait "$gateway_pid" 2>/dev/null || true
  fi
  docker rm -f "$rest" "$auth" "$database" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
  rm -f -- "$fixture/gateway-url"
  rmdir -- "$fixture"
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

pg_local() {
  docker exec -i "$database" psql -X -qAt -v ON_ERROR_STOP=1 -U postgres "$@"
}

wait_for_http() {
  node --input-type=module - "$1" <<'JS'
const url = process.argv[2];
const deadline = Date.now() + 25_000;
while (Date.now() < deadline) {
  try {
    if ((await fetch(url, { signal: AbortSignal.timeout(1000) })).ok) process.exit(0);
  } catch {}
  await new Promise(resolve => setTimeout(resolve, 400));
}
throw new Error(`Local test service unavailable at ${url}`);
JS
}

docker network create "$network" >/dev/null
docker run --detach --name "$database" --network "$network" \
  --tmpfs /var/lib/postgresql/data -e "POSTGRES_PASSWORD=$pg_password" \
  postgres:17-alpine@sha256:f9cf3e1f0066f0eb0c48707d864f0ac5941e9ff454a072077d97a4d278d07d73 >/dev/null

for (( attempt=0; attempt<30; ++attempt )); do
  if docker exec "$database" pg_isready -h 127.0.0.1 -U postgres -q; then break; fi
  sleep 1
done

pg_local -v rest_password="$rest_password" <<'SQL'
create schema auth;
create schema extensions;
create extension pgcrypto with schema extensions;
alter role postgres set search_path to auth, public, extensions;
create role anon nologin;
create role authenticated nologin;
create role authenticator login noinherit password :'rest_password';
grant anon, authenticated to authenticator;

create function auth.jwt()
returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
$$;
create function auth.uid()
returns uuid language sql stable as $$
  select (auth.jwt() ->> 'sub')::uuid
$$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.jwt(), auth.uid() to anon, authenticated;
SQL

docker run --detach --name "$auth" --network "$network" --publish 127.0.0.1::9999 \
  -e GOTRUE_API_HOST=0.0.0.0 -e GOTRUE_API_PORT=9999 -e API_EXTERNAL_URL=http://127.0.0.1:9999 \
  -e GOTRUE_DB_DRIVER=postgres -e GOTRUE_DB_NAMESPACE=auth \
  -e "GOTRUE_DB_DATABASE_URL=postgres://postgres:${pg_password}@${database}:5432/postgres?sslmode=disable" \
  -e GOTRUE_SITE_URL=http://127.0.0.1:9999 -e GOTRUE_DISABLE_SIGNUP=false \
  -e "GOTRUE_JWT_SECRET=$jwt_secret" -e GOTRUE_JWT_AUD=authenticated \
  -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated -e GOTRUE_JWT_EXP=1200 \
  -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true -e GOTRUE_MAILER_AUTOCONFIRM=true \
  -e GOTRUE_MFA_TOTP_ENROLL_ENABLED=true -e GOTRUE_MFA_TOTP_VERIFY_ENABLED=true \
  supabase/gotrue:v2.199.0 >/dev/null

auth_origin="http://$(docker port "$auth" 9999/tcp)"
wait_for_http "$auth_origin/health"

for migration in supabase/migrations/*.sql; do
  pg_local < "$migration"
done

docker run --detach --name "$rest" --network "$network" --publish 127.0.0.1::3000 \
  -e "PGRST_DB_URI=postgres://authenticator:${rest_password}@${database}:5432/postgres?sslmode=disable" \
  -e PGRST_DB_SCHEMAS=public -e PGRST_DB_EXTRA_SEARCH_PATH=public,extensions \
  -e PGRST_DB_ANON_ROLE=anon -e "PGRST_JWT_SECRET=$jwt_secret" -e PGRST_JWT_AUD=authenticated \
  postgrest/postgrest:v14.18 >/dev/null

rest_origin="http://$(docker port "$rest" 3000/tcp)"
wait_for_http "$rest_origin/"

node "$asset_dir/mfa-local-gateway.mjs" "$auth_origin" "$rest_origin" "$fixture/gateway-url" &
gateway_pid=$!
for (( attempt=0; attempt<25; ++attempt )); do
  [[ -s $fixture/gateway-url ]] && break
  sleep 0.2
done

export NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_URL=$(cat "$fixture/gateway-url")
export NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$(ETUT_MFA_JWT_SECRET="$jwt_secret" node --input-type=module - <<'JS'
import { createHmac } from 'node:crypto';
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const claims = { role: 'anon', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 };
const body = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode(claims);
console.log(body + '.' + createHmac('sha256', process.env.ETUT_MFA_JWT_SECRET).update(body).digest('base64url'));
JS
)
export ETUT_MFA_ADMIN_EMAIL=admin-mfa@example.com
export ETUT_MFA_LEARNER_EMAIL=learner-mfa@example.com
export ETUT_MFA_TEST_PASSWORD
ETUT_MFA_TEST_PASSWORD="Test-A9-$(random_hex)"
admin_id=$(node --input-type=module - <<'JS'
import { createClient } from '@supabase/supabase-js';
const {
  NEXT_PUBLIC_SUPABASE_URL: origin,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key,
  ETUT_MFA_ADMIN_EMAIL: admin,
  ETUT_MFA_LEARNER_EMAIL: learner,
  ETUT_MFA_TEST_PASSWORD: password,
} = process.env;
const { auth } = createClient(origin, key, { auth: { persistSession: false, autoRefreshToken: false } });
for (const [email, username] of [[admin, 'mfa_admin'], [learner, 'mfa_learner']]) {
  const { data, error } = await auth.signUp({
    email, password, options: { data: { etut_profile: { username, age: 18, noticeVersion: '2026-12-03' } } },
  });
  if (error || !data.session || !data.user?.email_confirmed_at) {
    throw new Error('The local fixture account could not be confirmed: ' + (error?.message ?? 'missing session'));
  }
  if (email === admin) console.log(data.user.id);
}
JS
)
pg_local -v admin_id="$admin_id" -v learner_email="$ETUT_MFA_LEARNER_EMAIL" <<'SQL'
insert into public.etut_admins(user_id) values (:'admin_id');

with room as (
  insert into public.etut_rooms (owner_id, name, subject, capacity, visibility, work_minutes, break_minutes)
  values (:'admin_id', 'Moderasyon test odası', 'Matematik', 4, 'private', 25, 5)
  returning id
), started as (
  insert into public.etut_room_rounds (room_id, round_number, started_at, work_minutes, break_minutes)
  select id, 1, now(), 25, 5 from room
  returning room_id, round_number
), message as (
  insert into public.etut_chat_messages (id, room_id, round_number, sender_id, body, created_at)
  select gen_random_uuid(), started.room_id, started.round_number, learner.id, 'Yerel moderasyon test mesajı', now()
  from started cross join auth.users as learner where learner.email = :'learner_email'
  returning id
)
insert into public.etut_chat_reports (message_id, reporter_id) select id, :'admin_id' from message;
SQL

echo 'Local Auth and PostgREST are ready with two synthetic accounts.'
"$@"
