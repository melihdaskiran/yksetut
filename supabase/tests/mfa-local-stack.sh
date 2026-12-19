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
realtime="${prefix}-realtime"
realtime_enabled=${ETUT_TEST_REALTIME:-0}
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
  docker rm -f "$realtime" "$rest" "$auth" "$database" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
  rm -f -- "$fixture/gateway-url" "$fixture/wal2json.tar.gz"
  rmdir -- "$fixture"
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

pg_local() {
  docker exec -i "$database" psql -X -qAt -v ON_ERROR_STOP=1 -U postgres "$@"
}

install_realtime_decoder() {
  local source="$fixture/wal2json.tar.gz"
  curl --fail --silent --show-error --location --retry 2 --max-time 30 \
    'https://codeload.github.com/eulerto/wal2json/tar.gz/refs/tags/wal2json_2_6' --output "$source"
  printf '%s  %s\n' '18b4bdec28c74a8fc98a11c72de38378a760327ef8e5e42e975b0029eb96ba0d' "$source" \
    | sha256sum --check --status
  docker cp "$source" "$database:/tmp/wal2json.tar.gz"
  docker exec "$database" sh -ec '
    apk add --no-cache --virtual .etut-realtime-build gcc make musl-dev
    mkdir /tmp/etut-wal2json
    tar -xzf /tmp/wal2json.tar.gz -C /tmp/etut-wal2json --strip-components=1
    make --directory=/tmp/etut-wal2json with_llvm=no install
    apk del .etut-realtime-build
    rm -r /tmp/etut-wal2json /tmp/wal2json.tar.gz
  '
  pg_local -c "select pg_create_logical_replication_slot('etut_test_decoder', 'wal2json', true);" >/dev/null
}

wait_for_http() {
  node --input-type=module - "$1" "${2:-}" <<'JS'
const [url, token] = process.argv.slice(2);
const headers = token ? { Authorization: 'Bearer ' + token } : {};
const deadline = Date.now() + 25_000;
while (Date.now() < deadline) {
  try {
    if ((await fetch(url, { headers, signal: AbortSignal.timeout(1000) })).ok) process.exit(0);
  } catch {}
  await new Promise(resolve => setTimeout(resolve, 400));
}
throw new Error(`Local test service unavailable at ${url}`);
JS
}

docker network create "$network" >/dev/null
postgres_options=()
if [[ $realtime_enabled == 1 ]]; then
  postgres_options=(-c wal_level=logical -c output_plugin_libraries=pgoutput,wal2json)
fi
docker run --detach --name "$database" --network "$network" \
  --tmpfs /var/lib/postgresql/data -e "POSTGRES_PASSWORD=$pg_password" \
  postgres:17-alpine@sha256:f9cf3e1f0066f0eb0c48707d864f0ac5941e9ff454a072077d97a4d278d07d73 \
  "${postgres_options[@]}" >/dev/null

for (( attempt=0; attempt<30; ++attempt )); do
  if docker exec "$database" pg_isready -h 127.0.0.1 -U postgres -q; then break; fi
  sleep 1
done

if [[ $realtime_enabled == 1 ]]; then
  # Supabase's Postgres Changes service uses the wal2json logical decoder.
  install_realtime_decoder
fi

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

if [[ $realtime_enabled == 1 ]]; then
  # The room migration adds its table to the publication when it already exists.
  pg_local <<'SQL'
create role service_role nologin;
create schema _realtime;
create schema realtime;
create publication supabase_realtime;
SQL
fi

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

export NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$(ETUT_MFA_JWT_SECRET="$jwt_secret" node --input-type=module - <<'JS'
import { createHmac } from 'node:crypto';
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const claims = { role: 'anon', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 };
const body = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode(claims);
console.log(body + '.' + createHmac('sha256', process.env.ETUT_MFA_JWT_SECRET).update(body).digest('base64url'));
JS
)

realtime_origin=
if [[ $realtime_enabled == 1 ]]; then
  realtime_encryption_key=$(random_hex)
  docker run --detach --name "$realtime" --network "$network" --publish 127.0.0.1::4000 \
    -e PORT=4000 -e "DB_HOST=$database" -e DB_PORT=5432 -e DB_USER=postgres \
    -e "DB_PASSWORD=$pg_password" -e DB_NAME=postgres \
    -e 'DB_AFTER_CONNECT_QUERY=SET search_path TO _realtime' \
    -e "DB_ENC_KEY=${realtime_encryption_key:0:16}" -e "API_JWT_SECRET=$jwt_secret" \
    -e "SECRET_KEY_BASE=$(random_hex)" -e APP_NAME=realtime -e SEED_SELF_HOST=true \
    -e ERL_AFLAGS='-proto_dist inet_tcp' -e RLIMIT_NOFILE=1024 -e CLUSTER_STRATEGIES= \
    supabase/realtime:v2.34.47@sha256:4d2460cb6eb081b7cfec0e6b0af57f547497f60cf897621555303992d299f6e8 >/dev/null
  realtime_origin="http://$(docker port "$realtime" 4000/tcp)"
  wait_for_http "$realtime_origin/api/tenants/realtime-dev/health" "$NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"
  echo 'Local Realtime is ready.'
fi

node "$asset_dir/mfa-local-gateway.mjs" "$auth_origin" "$rest_origin" "$fixture/gateway-url" "$realtime_origin" &
gateway_pid=$!
for (( attempt=0; attempt<25; ++attempt )); do
  [[ -s $fixture/gateway-url ]] && break
  sleep 0.2
done

export NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_URL=$(cat "$fixture/gateway-url")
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
ETUT_MFA_MODERATION_ROOM_ID=$(pg_local -v admin_id="$admin_id" -v learner_email="$ETUT_MFA_LEARNER_EMAIL" <<'SQL'
insert into public.etut_admins(user_id) values (:'admin_id');

with room as (
  insert into public.etut_rooms (owner_id, name, subject, capacity, visibility, work_minutes, break_minutes)
  values (:'admin_id', 'Moderasyon test odası', 'Matematik', 4, 'private', 25, 30)
  returning id
), started as (
  insert into public.etut_room_rounds (room_id, round_number, started_at, work_minutes, break_minutes)
  select id, 1, now() - interval '26 minutes', 25, 30 from room
  returning room_id, round_number
), messages as (
  insert into public.etut_chat_messages (id, room_id, round_number, sender_id, body, created_at)
  select gen_random_uuid(), started.room_id, started.round_number, learner.id, fixture.body, now()
  from started cross join auth.users as learner
  cross join (values ('Yerel moderasyon test mesajı'), ('Yerel inceleme test mesajı')) as fixture(body)
  where learner.email = :'learner_email'
  returning id
), reports as (
  insert into public.etut_chat_reports (message_id, reporter_id) select id, :'admin_id' from messages
  returning message_id
)
select room_id from started where (select count(*) from reports) = 2;
SQL
)
export ETUT_MFA_MODERATION_ROOM_ID

echo 'Local Auth and PostgREST are ready with two synthetic accounts.'
"$@"
