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
mailbox="${prefix}-mailbox"
realtime_enabled=${ETUT_TEST_REALTIME:-0}
email_enabled=${ETUT_TEST_EMAIL:-0}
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
  docker rm -f "$mailbox" "$realtime" "$rest" "$auth" "$database" >/dev/null 2>&1 || true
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

fixture_jwt() {
  ETUT_MFA_JWT_SECRET="$jwt_secret" node --input-type=module - "$1" "$2" <<'JS'
import { createHmac } from 'node:crypto';
const [role, lifetime] = process.argv.slice(2);
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const claims = { role, aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + Number(lifetime) };
const body = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode(claims);
console.log(body + '.' + createHmac('sha256', process.env.ETUT_MFA_JWT_SECRET).update(body).digest('base64url'));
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

auth_publish_port=
auth_external_url=http://127.0.0.1:9999
auth_site_url=$auth_external_url
auth_autoconfirm=true
mail_options=()
if [[ $email_enabled == 1 ]]; then
  export ETUT_TEST_AUTH_EMAIL_APP_URL=${ETUT_TEST_AUTH_EMAIL_APP_URL:-http://127.0.0.1:3197}
  if [[ ! $ETUT_TEST_AUTH_EMAIL_APP_URL =~ ^http://127\.0\.0\.1:[1-9][0-9]{0,4}$ ]]; then
    echo 'The email test app must use an HTTP loopback origin with a port.' >&2
    exit 2
  fi
  docker run --detach --name "$mailbox" --network "$network" --publish 127.0.0.1::8025 \
    axllent/mailpit:v1.27.10@sha256:b1f1be18af530d939a11ee8820b379e0c88eeec204d904bfad68862adced3a5a >/dev/null
  export ETUT_TEST_MAILBOX_URL
  ETUT_TEST_MAILBOX_URL="http://$(docker port "$mailbox" 8025/tcp)"
  wait_for_http "$ETUT_TEST_MAILBOX_URL/readyz"

  # GoTrue needs the browser-facing address before it can compose verification links.
  auth_publish_port=$(node --input-type=module - <<'JS'
import { createServer } from 'node:net';
const socket = createServer();
socket.listen(0, '127.0.0.1', () => {
  console.log(socket.address().port);
  socket.close();
});
JS
)
  auth_external_url="http://127.0.0.1:$auth_publish_port"
  auth_site_url=$ETUT_TEST_AUTH_EMAIL_APP_URL
  auth_autoconfirm=false
  mail_options=(
    -e "GOTRUE_URI_ALLOW_LIST=$auth_site_url/salon,$auth_site_url/sifre-yenile"
    -e GOTRUE_JWT_ADMIN_ROLES=service_role
    -e "GOTRUE_SMTP_HOST=$mailbox" -e GOTRUE_SMTP_PORT=1025
    -e GOTRUE_SMTP_MAX_FREQUENCY=0s
    -e GOTRUE_SMTP_ADMIN_EMAIL=etut-mail@example.test -e GOTRUE_SMTP_SENDER_NAME=ETUT
  )
fi

docker run --detach --name "$auth" --network "$network" --publish "127.0.0.1:$auth_publish_port:9999" \
  -e GOTRUE_API_HOST=0.0.0.0 -e GOTRUE_API_PORT=9999 -e "API_EXTERNAL_URL=$auth_external_url" \
  -e GOTRUE_DB_DRIVER=postgres -e GOTRUE_DB_NAMESPACE=auth \
  -e "GOTRUE_DB_DATABASE_URL=postgres://postgres:${pg_password}@${database}:5432/postgres?sslmode=disable" \
  -e "GOTRUE_SITE_URL=$auth_site_url" -e GOTRUE_DISABLE_SIGNUP=false \
  -e "GOTRUE_JWT_SECRET=$jwt_secret" -e GOTRUE_JWT_AUD=authenticated \
  -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated -e GOTRUE_JWT_EXP=1200 \
  -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true -e "GOTRUE_MAILER_AUTOCONFIRM=$auth_autoconfirm" \
  -e GOTRUE_MFA_TOTP_ENROLL_ENABLED=true -e GOTRUE_MFA_TOTP_VERIFY_ENABLED=true \
  "${mail_options[@]}" \
  supabase/gotrue:v2.199.0 >/dev/null

auth_origin="http://$(docker port "$auth" 9999/tcp)"
wait_for_http "$auth_origin/health"
if [[ $email_enabled == 1 ]]; then
  export ETUT_TEST_AUTH_ORIGIN=$auth_origin
fi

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

# Check the installed database before issuing sessions or creating test members.
for check in admin-mfa admin-rpcs room-creation-quota room-access chat-visibility; do
  if [[ $(pg_local < "supabase/checks/$check.sql") != t ]]; then
    echo "ETÜT database release check failed: $check" >&2
    exit 1
  fi
done

docker run --detach --name "$rest" --network "$network" --publish 127.0.0.1::3000 \
  -e "PGRST_DB_URI=postgres://authenticator:${rest_password}@${database}:5432/postgres?sslmode=disable" \
  -e PGRST_DB_SCHEMAS=public -e PGRST_DB_EXTRA_SEARCH_PATH=public,extensions \
  -e PGRST_DB_ANON_ROLE=anon -e "PGRST_JWT_SECRET=$jwt_secret" -e PGRST_JWT_AUD=authenticated \
  postgrest/postgrest:v14.18 >/dev/null

rest_origin="http://$(docker port "$rest" 3000/tcp)"
wait_for_http "$rest_origin/"

export NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$(fixture_jwt anon 3600)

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
fixture_admin_key=
if [[ $email_enabled == 1 ]]; then
  fixture_admin_key=$(fixture_jwt service_role 60)
fi
admin_id=$(ETUT_MFA_FIXTURE_ADMIN_KEY="$fixture_admin_key" node --input-type=module - <<'JS'
import { createClient } from '@supabase/supabase-js';
const {
  NEXT_PUBLIC_SUPABASE_URL: origin,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key,
  ETUT_MFA_ADMIN_EMAIL: admin,
  ETUT_MFA_LEARNER_EMAIL: learner,
  ETUT_MFA_TEST_PASSWORD: password,
  ETUT_MFA_FIXTURE_ADMIN_KEY: fixtureAdminKey,
} = process.env;

const { auth } = createClient(origin, fixtureAdminKey || key, {
  auth: { persistSession: false, autoRefreshToken: false },
});
for (const [email, username] of [[admin, 'mfa_admin'], [learner, 'mfa_learner']]) {
  const profile = { etut_profile: { username, age: 18, noticeVersion: '2026-12-03' } };
  const { data, error } = fixtureAdminKey
    ? await auth.admin.createUser({ email, password, email_confirm: true, user_metadata: profile })
    : await auth.signUp({ email, password, options: { data: profile } });
  if (error || !data.user?.email_confirmed_at || (!fixtureAdminKey && !data.session)) {
    throw new Error('The local fixture account could not be confirmed: ' + (error?.message ?? 'missing confirmation'));
  }
  if (email === admin) console.log(data.user.id);
}
JS
)
unset fixture_admin_key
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

if [[ ${ETUT_TEST_PROGRESS:-0} == 1 ]]; then
  ETUT_PROGRESS_ROOM_ID=$(pg_local -v admin_id="$admin_id" -v learner_email="$ETUT_MFA_LEARNER_EMAIL" <<'SQL'
with room as (
  insert into public.etut_rooms (owner_id, name, subject, capacity, visibility, work_minutes, break_minutes, created_at)
  values (:'admin_id', 'Yerel ilerleme etüdü', 'Matematik', 4, 'private', 25, 5,
    statement_timestamp() - interval '36 minutes')
  returning id
), completed_round as (
  insert into public.etut_room_rounds (room_id, round_number, started_at, work_minutes, break_minutes)
  select id, 1, statement_timestamp() - interval '35 minutes', 25, 5 from room
  returning room_id, round_number, started_at, work_minutes
), learner_seat as (
  insert into public.etut_room_members (room_id, user_id, seat, joined_at)
  select completed_round.room_id, learner.id, 2, completed_round.started_at - interval '1 minute'
  from completed_round cross join auth.users as learner where learner.email = :'learner_email'
  returning room_id
), peer_completion as (
  insert into public.etut_round_completions (room_id, round_number, user_id, credited_minutes, focus_end)
  select room_id, round_number, :'admin_id', work_minutes, started_at + make_interval(mins => work_minutes)
  from completed_round
  returning room_id
)
select learner_seat.room_id from learner_seat join peer_completion using (room_id);
SQL
)
  if [[ -z $ETUT_PROGRESS_ROOM_ID ]]; then
    echo 'The local completed round fixture was not created.' >&2
    exit 1
  fi
  export ETUT_PROGRESS_ROOM_ID
fi

if [[ ${ETUT_TEST_DIRECTORY:-0} == 1 ]]; then
  pg_local -v admin_id="$admin_id" -v learner_email="$ETUT_MFA_LEARNER_EMAIL" <<'SQL'
with fixture_groups(owner_id, visibility, name_prefix) as (
  select :'admin_id'::uuid, 'public', 'Yerel açık etüt'
  union all
  select id, 'private', 'Yerel özel etüt' from auth.users where email = :'learner_email'
), fixture_rooms as (
  select owner_id, visibility, name_prefix || ' ' || lpad(number::text, 2, '0') as name,
    statement_timestamp() - interval '2 hours' + number * interval '1 minute' as created_at
  from fixture_groups cross join generate_series(1, 26) as room_number(number)
), inserted as (
  insert into public.etut_rooms (owner_id, name, subject, capacity, visibility, work_minutes, break_minutes, created_at, updated_at)
  select owner_id, name, 'Matematik', 4, visibility, 25, 5, created_at, created_at
  from fixture_rooms
  returning id, visibility
)
insert into public.etut_room_invites (room_id)
select id from inserted where visibility = 'private';
SQL
fi

echo 'Local Auth and PostgREST are ready with two synthetic accounts.'
"$@"
