import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const migrations = [
  '20261201000100_etut_rooms.sql',
  '20261201000200_etut_sessions.sql',
  '20261201000300_etut_progress.sql',
  '20261203000100_etut_playlist.sql',
  '20261203000200_etut_profiles.sql',
  '20261203000300_etut_admin.sql',
  '20261203000400_etut_room_access.sql',
  '20261209000100_etut_account_data.sql',
];
const signupCleanup = '20261212000200_etut_signup_metadata_cleanup.sql';
const [ownerId, peerId, legacyId, unverifiedId] = Array.from(
  { length: 4 }, (_, index) => `00000000-0000-4000-8000-00000000000${index + 1}`,
);
const roomId = 'a0000000-0000-4000-8000-000000000001';
const createdAt = '2026-12-01T08:00:00+00:00';
const acknowledgedAt = '2026-12-03T08:00:00+00:00';
const noticeVersion = '2026-12-03';
const firstEnd = '2026-12-04T10:00:00+00:00';
const unrelatedMetadata = { internal: 'not_for_export' };
const pendingProfile = { username: 'yeni_uye', age: 19, noticeVersion };
const db = new PGlite({ extensions: { pgcrypto } });

async function setAccount(id = '', role = 'authenticated') {
  await db.exec('set role ' + role);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
}

async function accountData() {
  return (await db.query('select public.etut_get_account_data() as data')).rows[0].data;
}

function applyMigration(file) {
  return db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'));
}

async function authMetadata(id) {
  return (await db.query('select raw_user_meta_data from auth.users where id = $1', [id])).rows[0].raw_user_meta_data;
}

function focusEndedAt(round) {
  const timestamp = new Date(Date.parse(firstEnd) + Math.floor((round - 1) / 2) * 60_000);
  return timestamp.toISOString().replace('.000Z', '+00:00');
}

try {
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role supabase_auth_admin nologin;
    create schema auth;
    create table auth.users (
      id uuid primary key, email text, raw_user_meta_data jsonb, encrypted_password text,
      email_confirmed_at timestamptz, created_at timestamptz
    );
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated, anon, supabase_auth_admin;
    grant execute on function auth.uid() to authenticated, anon;
    create publication supabase_realtime;
    set timezone = 'UTC';
  `);
  for (const file of migrations) await applyMigration(file);

  for (const [id, email, emailConfirmedAt] of [
    [ownerId, 'owner@example.test', createdAt],
    [peerId, 'peer@example.test', createdAt],
    [legacyId, 'legacy@example.test', createdAt],
    [unverifiedId, 'unverified@example.test', null],
  ]) {
    const metadata = id === unverifiedId ? { ...unrelatedMetadata, etut_profile: pendingProfile } : unrelatedMetadata;
    await db.query(`
      insert into auth.users (id, email, email_confirmed_at, created_at, raw_user_meta_data, encrypted_password)
      values ($1, $2, $3, $4, $5::jsonb, 'fixture-hash')
    `, [id, email, emailConfirmedAt, createdAt, JSON.stringify(metadata)]);
  }
  await db.query(`
    insert into public.etut_profiles (user_id, username, age, notice_version, acknowledged_at)
    values ($1, 'owner_1', 17, $3, $4), ($2, 'peer_1', 18, $3, $4)
  `, [ownerId, peerId, noticeVersion, acknowledgedAt]);
  await db.query('insert into public.etut_daily_goals (user_id, target_minutes) values ($1, 75)', [ownerId]);
  await db.query('insert into public.etut_admins (user_id) values ($1)', [peerId]);
  await db.query(`
    insert into public.etut_rooms (id, owner_id, name, subject, capacity, visibility, work_minutes, break_minutes)
    values ($1, $2, 'Özel masa', 'Matematik', 2, 'private', 120, 5)
  `, [roomId, ownerId]);
  await db.query(`
    insert into public.etut_room_rounds (room_id, round_number, started_at, work_minutes, break_minutes)
    select $1, n, $2::timestamptz - interval '120 minutes' + ((n - 1) / 2) * interval '1 minute', 120, 5
    from generate_series(1, 103) as n
  `, [roomId, firstEnd]);
  await db.query(`
    insert into public.etut_round_completions (room_id, round_number, user_id, credited_minutes, focus_end)
    select room_id, round_number, $2::uuid, round_number, started_at + interval '120 minutes'
    from public.etut_room_rounds where room_id = $1
    union all
    select room_id, round_number, $3::uuid, 119, started_at + interval '120 minutes'
    from public.etut_room_rounds where room_id = $1 and round_number = 103
  `, [roomId, ownerId, peerId]);

  const staleSignupMetadata = {
    ...unrelatedMetadata,
    etut_profile: { username: 'eski_tercih', age: 16, noticeVersion },
  };
  await db.query('update auth.users set raw_user_meta_data = $2::jsonb where id = $1', [ownerId, JSON.stringify(staleSignupMetadata)]);
  assert.deepEqual(await authMetadata(ownerId), staleSignupMetadata);
  await setAccount(ownerId);
  const ownerExportBeforeCleanup = await accountData();
  await db.exec('reset role');
  await applyMigration(signupCleanup);
  assert.deepEqual(await authMetadata(ownerId), unrelatedMetadata);
  assert.deepEqual(await authMetadata(unverifiedId), { ...unrelatedMetadata, etut_profile: pendingProfile });

  await setAccount(ownerId, 'anon');
  await assert.rejects(accountData(), /permission denied/);
  await setAccount();
  await assert.rejects(accountData(), /etut_auth_required/);
  await setAccount(unverifiedId);
  await assert.rejects(accountData(), /etut_email_unverified/);

  await setAccount(ownerId);
  const ownerExportAfterCleanup = await accountData();
  assert.deepEqual(ownerExportAfterCleanup, ownerExportBeforeCleanup);
  assert.deepEqual(ownerExportAfterCleanup, {
    email: 'owner@example.test',
    createdAt,
    profile: { username: 'owner_1', age: 17, noticeVersion, acknowledgedAt },
    dailyGoalMinutes: 75,
    completedRounds: Array.from({ length: 100 }, (_, index) => {
      const round = 103 - index;
      return { focusEndedAt: focusEndedAt(round), creditedMinutes: round };
    }),
  });
  await assert.rejects(
    db.query('select public.etut_get_account_data($1::uuid)', [peerId]),
    /does not exist/,
  );
  await assert.rejects(db.query('select * from auth.users'), /permission denied/);
  await assert.rejects(db.query('select * from public.etut_round_completions'), /permission denied/);

  await setAccount(peerId);
  assert.deepEqual(await accountData(), {
    email: 'peer@example.test',
    createdAt,
    profile: { username: 'peer_1', age: 18, noticeVersion, acknowledgedAt },
    dailyGoalMinutes: null,
    completedRounds: [{ focusEndedAt: focusEndedAt(103), creditedMinutes: 119 }],
  });

  await setAccount(legacyId);
  assert.deepEqual(await accountData(), {
    email: 'legacy@example.test',
    createdAt,
    profile: null,
    dailyGoalMinutes: null,
    completedRounds: [],
  });

  await db.exec('reset role');
  await db.query('update auth.users set email_confirmed_at = $2 where id = $1', [unverifiedId, acknowledgedAt]);
  assert.deepEqual(await authMetadata(unverifiedId), unrelatedMetadata);
  await setAccount(unverifiedId);
  assert.deepEqual(await accountData(), {
    email: 'unverified@example.test',
    createdAt,
    profile: { ...pendingProfile, acknowledgedAt: createdAt },
    dailyGoalMinutes: null,
    completedRounds: [],
  });

  await db.exec('reset role');
  await db.query('insert into public.etut_member_bans (user_id) values ($1)', [ownerId]);
  await setAccount(ownerId);
  await assert.rejects(accountData(), /etut_member_banned/);
  console.log('ETÜT account data SQL checks passed before and after Auth signup metadata cleanup');
} finally {
  await db.close();
}
