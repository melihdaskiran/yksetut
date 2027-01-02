import assert from 'node:assert/strict';
import { assertReleaseCheck } from './release-check.mjs';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const migrationNames = [
  '20261201000100_etut_rooms.sql',
  '20261201000200_etut_sessions.sql',
  '20261201000300_etut_progress.sql',
  '20261203000100_etut_playlist.sql',
  '20261203000200_etut_profiles.sql',
  '20261203000300_etut_admin.sql',
];
const accessMigration = '20261203000400_etut_room_access.sql';
const adminMfaMigration = '20261207000100_etut_admin_mfa.sql';
const adminMfaCheck = readFileSync(new URL('../checks/admin-mfa.sql', import.meta.url), 'utf8');
const signupMetadataMigration = '20261212000200_etut_signup_metadata_cleanup.sql';
const users = Array.from({ length: 7 }, (_, index) => '00000000-0000-4000-8000-00000000000' + (index + 1));
const noticeVersion = '2026-12-03';
const db = new PGlite({ extensions: { pgcrypto } });

async function setAccount(index, role = 'authenticated', aal) {
  await db.exec('set role ' + role);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [users[index] ?? '']);
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: users[index], role, aal })]);
}

async function rpc(name, ...args) {
  const parameters = args.map((_, index) => '$' + (index + 1)).join(', ');
  return (await db.query('select public.etut_' + name + '(' + parameters + ') as result', args)).rows[0].result;
}

async function assertAdminDenied(errorCode) {
  for (const [action, ...args] of [
    ['admin_summary'], ['admin_members', '', 0], ['admin_log'], ['admin_set_ban', users[3], true],
  ]) {
    await assert.rejects(rpc(action, ...args), errorCode);
  }
}

async function register(index, metadata = null, confirmed = false) {
  await db.exec('set role supabase_auth_admin');
  await db.query(`
    insert into auth.users (id, raw_user_meta_data, email_confirmed_at)
    values ($1, $2::jsonb, case when $3 then now() end)
  `, [
    users[index], metadata === null ? null : JSON.stringify(metadata), confirmed,
  ]);
}

async function verify(index) {
  await db.exec('set role supabase_auth_admin');
  await db.query('update auth.users set email_confirmed_at = now() where id = $1', [users[index]]);
}

function registration(username, age, version = noticeVersion) {
  return { etut_profile: { username, age, noticeVersion: version } };
}

async function authMetadata(index) {
  await db.exec('reset role');
  const { rows } = await db.query('select raw_user_meta_data from auth.users where id = $1', [users[index]]);
  return rows[0].raw_user_meta_data;
}

async function setAuthMetadata(index, metadata) {
  await db.exec('set role supabase_auth_admin');
  await db.query('update auth.users set raw_user_meta_data = $2::jsonb where id = $1', [
    users[index], JSON.stringify(metadata),
  ]);
}

function assertProfile(actual, username, age) {
  assert.deepEqual(actual, { username, age, noticeVersion, acknowledgedAt: actual.acknowledgedAt });
  assert.equal(typeof actual.acknowledgedAt, 'string');
  assert.ok(Math.abs(Date.now() - Date.parse(actual.acknowledgedAt)) < 2_000);
}

try {
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role supabase_auth_admin nologin;
    create schema auth;
    create table auth.users (
      id uuid primary key, raw_user_meta_data jsonb, email text,
      email_confirmed_at timestamptz, created_at timestamptz not null default now()
    );
    create type auth.factor_type as enum ('totp', 'phone');
    create type auth.factor_status as enum ('unverified', 'verified');
    create table auth.mfa_factors (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references auth.users(id) on delete cascade,
      factor_type auth.factor_type not null,
      status auth.factor_status not null
    );
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable
      as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
    grant usage on schema auth to authenticated, anon, supabase_auth_admin;
    grant execute on function auth.uid() to authenticated, anon;
    grant insert on auth.users to supabase_auth_admin;
    grant select (id), update (email_confirmed_at, raw_user_meta_data) on auth.users to supabase_auth_admin;
    create publication supabase_realtime;
  `);
  await register(0);
  await db.exec('reset role');
  assert.deepEqual((await db.query(adminMfaCheck)).rows, [{ admin_mfa_matches_release: false }]);
  for (const file of migrationNames) {
    await db.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'));
  }

  await verify(0);
  await setAccount(0);
  const legacyRoom = await rpc('create_room', 'Eski etüt', 'Matematik', 4, 'public', 25, 5, null);
  await db.exec('reset role');
  await db.query('insert into public.etut_admins(user_id) values ($1)', [users[0]]);
  await db.exec(readFileSync(new URL('../migrations/' + accessMigration, import.meta.url), 'utf8'));
  await db.query("insert into auth.mfa_factors(user_id, factor_type, status) values ($1, 'totp', 'verified'), ($1, 'phone', 'verified')", [users[0]]);
  assert.deepEqual((await db.query(adminMfaCheck)).rows, [{ admin_mfa_matches_release: false }]);
  await db.exec(readFileSync(new URL('../migrations/' + adminMfaMigration, import.meta.url), 'utf8'));
  await assertReleaseCheck(db, adminMfaCheck, 'admin_mfa_matches_release', [
    `grant execute on function public._etut_require_admin() to authenticated`,
    `grant execute on function public._etut_require_admin() to public`,
    `alter function public._etut_require_admin() security definer`,
    `create function public._etut_require_admin(integer) returns uuid language sql as $$ select null::uuid $$`,
  ]);

  assert.deepEqual(
    (await db.query("select relrowsecurity from pg_class where oid = 'public.etut_profiles'::regclass")).rows,
    [{ relrowsecurity: true }],
  );
  assert.deepEqual(
    (await db.query("select tablename from pg_publication_tables where pubname = 'supabase_realtime'")).rows,
    [{ tablename: 'etut_rooms' }],
  );

  await setAccount(0, 'anon');
  await assert.rejects(rpc('get_profile'), /permission denied/);
  await assert.rejects(rpc('complete_profile', 'ogrenci_1', 17, noticeVersion), /permission denied/);
  await assert.rejects(db.query('select * from public.etut_profiles'), /permission denied/);

  await setAccount(-1);
  await assert.rejects(rpc('get_profile'), /etut_auth_required/);
  await assert.rejects(rpc('complete_profile', 'ogrenci_1', 17, noticeVersion), /etut_auth_required/);

  for (const aal of [undefined, 'aal1']) {
    await setAccount(0, 'authenticated', aal);
    assert.equal(await rpc('is_admin'), true);
    await assertAdminDenied(/etut_admin_mfa_required/);
  }

  await setAccount(0, 'authenticated', 'aal2');
  assert.equal(await rpc('get_profile'), null);
  assert.equal(await rpc('can_access'), true);
  assert.equal(await rpc('can_use_rooms'), false);
  assert.equal(await rpc('is_admin'), true);
  assert.equal((await rpc('admin_summary')).occupiedSeats, 1);
  await assert.rejects(db.query('select public._etut_app_uid()'), /permission denied/);
  await assert.rejects(db.query('select public._etut_require_admin()'), /permission denied/);
  await assert.rejects(db.query('select * from auth.mfa_factors'), /permission denied/);
  for (const [action, args] of [
    ['list_rooms', []], ['create_room', ['Yeni etüt', 'Matematik', 4, 'public', 25, 5, null]],
    ['join_room', [legacyRoom.id, 1, null, null]], ['get_invite', ['a'.repeat(48)]],
    ['get_round', [legacyRoom.id]], ['get_chat', [legacyRoom.id]], ['get_playlist', [legacyRoom.id]],
    ['get_progress', []], ['set_goal', [60]], ['get_round_progress', [legacyRoom.id, 1]],
  ]) {
    await assert.rejects(rpc(action, ...args), /etut_profile_required/);
  }
  assert.deepEqual((await db.query('select id from public.etut_rooms')).rows, []);
  assert.deepEqual((await db.query('select seat from public.etut_room_members')).rows, []);
  await rpc('leave_room', legacyRoom.id);
  for (const [username, age, version] of [
    ['ab', 17, noticeVersion],
    ['a'.repeat(25), 17, noticeVersion],
    ['ögrenci', 17, noticeVersion],
    ['Kelvin', 17, noticeVersion],
    ['ogrenci-1', 17, noticeVersion],
    [null, 17, noticeVersion],
    ['ogrenci_1', 0, noticeVersion],
    ['ogrenci_1', 121, noticeVersion],
    ['ogrenci_1', null, noticeVersion],
    ['ogrenci_1', 17, '2026-12-02'],
    ['ogrenci_1', 17, null],
  ]) {
    await assert.rejects(rpc('complete_profile', username, age, version), /etut_invalid_profile/);
  }
  assert.equal(await rpc('get_profile'), null);
  const legacyProfile = await rpc('complete_profile', '\u00a0 OgrEnci_1\t', 17, noticeVersion);
  assertProfile(legacyProfile, 'ogrenci_1', 17);
  assert.deepEqual(await rpc('complete_profile', 'OGRenci_1', 17, noticeVersion), legacyProfile);
  assert.deepEqual(await rpc('complete_profile', 'unclaimed_name', 18, noticeVersion), legacyProfile);
  assert.deepEqual(await rpc('get_profile'), legacyProfile);
  assert.equal(await rpc('can_use_rooms'), true);
  assert.equal((await rpc('list_rooms')).length, 1);
  assert.deepEqual((await db.query('select seat from public.etut_room_members')).rows, []);

  const signupMetadata = {
    etut_profile: { username: ' Yeni_1 ', age: 1, noticeVersion, acknowledgedAt: '2000-01-01T00:00:00Z' },
    unrelated: { etut_profile: 'nested provider data' },
  };
  const conflictingMetadata = { ...registration(' YENI_1 ', 16), unrelated: 'provider data' };
  const unresolvedLegacyMetadata = registration('ogrenci_1', 19);
  await register(1, signupMetadata);
  await register(2, { unrelated: { provider: 'legacy' } });
  await register(3);
  await register(5, conflictingMetadata);
  await register(6, unresolvedLegacyMetadata, true);
  await db.exec('reset role');
  await db.query('update auth.users set raw_user_meta_data = $2::jsonb where id = $1', [
    users[0], JSON.stringify({ ...registration('ogrenci_1', 17), unrelated: { provider: 'legacy' } }),
  ]);
  await db.exec(readFileSync(new URL('../migrations/' + signupMetadataMigration, import.meta.url), 'utf8'));
  assert.deepEqual((await db.query('select user_id from public.etut_profiles where username = $1', ['yeni_1'])).rows, []);
  assert.deepEqual(await authMetadata(0), { unrelated: { provider: 'legacy' } });
  assert.deepEqual(await authMetadata(1), signupMetadata);
  assert.deepEqual(await authMetadata(6), unresolvedLegacyMetadata);

  await setAuthMetadata(0, { ...registration('ogrenci_1', 17), unrelated: { provider: 'updated' } });
  assert.deepEqual(await authMetadata(0), { unrelated: { provider: 'updated' } });
  const replayedSignupMetadata = { ...signupMetadata, provider_updated: true };
  await setAuthMetadata(1, replayedSignupMetadata);
  assert.deepEqual(await authMetadata(1), replayedSignupMetadata);
  const replayedUnresolvedMetadata = { ...unresolvedLegacyMetadata, provider_updated: true };
  await setAuthMetadata(6, replayedUnresolvedMetadata);
  assert.deepEqual(await authMetadata(6), replayedUnresolvedMetadata);
  await setAccount(0);
  assert.deepEqual(await rpc('get_profile'), legacyProfile);

  await setAccount(1);
  assert.equal(await rpc('can_use_rooms'), false);
  await assert.rejects(rpc('get_profile'), /etut_email_unverified/);
  await assert.rejects(rpc('complete_profile', 'new_user', 17, noticeVersion), /etut_email_unverified/);
  await assert.rejects(rpc('list_rooms'), /etut_email_unverified/);
  await assert.rejects(db.query('select public._etut_cleanup_signup_profile_metadata()'), /permission denied/);
  await assert.rejects(db.query('select public._etut_guard_signup_profile_metadata()'), /permission denied/);
  assert.deepEqual((await db.query('select id from public.etut_rooms')).rows, []);

  await verify(1);
  await verify(2);
  await verify(3);
  await verify(5);
  assert.deepEqual(await authMetadata(1), { unrelated: signupMetadata.unrelated, provider_updated: true });
  assert.deepEqual(await authMetadata(2), { unrelated: { provider: 'legacy' } });
  assert.equal(await authMetadata(3), null);
  assert.deepEqual(await authMetadata(5), conflictingMetadata);
  await setAccount(5);
  assert.equal(await rpc('get_profile'), null);
  await assert.rejects(rpc('list_rooms'), /etut_profile_required/);
  await assert.rejects(rpc('complete_profile', 'YENI_1', 16, noticeVersion), /etut_username_taken/);
  assert.deepEqual(await authMetadata(5), conflictingMetadata);
  await setAccount(5);
  assertProfile(await rpc('complete_profile', 'diger_yeni', 16, noticeVersion), 'diger_yeni', 16);
  assert.deepEqual(await authMetadata(5), { unrelated: conflictingMetadata.unrelated });

  await setAccount(1);
  const newProfile = await rpc('get_profile');
  assertProfile(newProfile, 'yeni_1', 1);
  assert.deepEqual(await rpc('complete_profile', 'ogrenci_1', 30, noticeVersion), newProfile);

  await setAccount(2);
  assert.equal(await rpc('get_profile'), null);
  await assert.rejects(rpc('complete_profile', ' YENI_1 ', 18, noticeVersion), /etut_username_taken/);
  assert.equal(await rpc('get_profile'), null);
  const renamed = await rpc('complete_profile', 'z'.repeat(24), 120, noticeVersion);
  assertProfile(renamed, 'z'.repeat(24), 120);

  await setAccount(3);
  assert.equal(await rpc('get_profile'), null);
  await assert.rejects(db.query('select * from public.etut_profiles'), /permission denied/);
  await assert.rejects(db.query('update public.etut_profiles set age = 50'), /permission denied/);
  await assert.rejects(db.query('delete from public.etut_profiles'), /permission denied/);
  await assert.rejects(db.query(
    "insert into public.etut_profiles (user_id, username, age, notice_version) values ($1, 'spoofed', 20, $2)",
    [users[3], noticeVersion],
  ), /permission denied/);
  await assert.rejects(db.query(
    "select public._etut_store_profile($1, 'spoofed', 20, $2)", [users[3], noticeVersion],
  ), /permission denied/);

  for (const metadata of [
    { etut_profile: null },
    { etut_profile: [] },
    { etut_profile: 'spoofed' },
    { etut_profile: { username: 'new_user', age: 17 } },
    registration(12, 17),
    registration('new_user', '17'),
    registration('new_user', 17.5),
    registration('new_user', 0),
    registration('new_user', 121),
    registration('new_user', 1e50),
    registration('new_user', 17, 20261203),
    registration('new_user', 17, '2026-12-02'),
    registration('not-allowed', 17),
  ]) {
    await assert.rejects(register(4, metadata), /etut_invalid_profile/);
  }
  await db.exec('reset role');
  assert.deepEqual((await db.query('select id from auth.users where id = $1', [users[4]])).rows, []);
  assert.deepEqual((await db.query('select user_id from public.etut_profiles where user_id = $1', [users[4]])).rows, []);

  await setAuthMetadata(3, registration('changed', 10));
  await setAuthMetadata(1, registration('changed', 10));
  await setAccount(3);
  assert.equal(await rpc('get_profile'), null);
  await setAccount(1);
  assert.deepEqual(await rpc('get_profile'), newProfile);

  await db.exec('reset role');
  await db.query('delete from auth.users where id = $1', [users[1]]);
  assert.deepEqual((await db.query('select user_id from public.etut_profiles where user_id = $1', [users[1]])).rows, []);
  await register(4, registration(' YENI_1 ', 16), true);
  assert.deepEqual(await authMetadata(4), {});
  await setAccount(4);
  assertProfile(await rpc('get_profile'), 'yeni_1', 16);

  await db.exec('reset role');
  await db.query("update auth.users set email='admin@example.test', email_confirmed_at=now() where id=$1", [users[0]]);
  await db.query("update auth.users set email='member@example.test', email_confirmed_at=now() where id=$1", [users[3]]);

  await setAccount(3, 'authenticated', 'aal2');
  assert.equal(await rpc('is_admin'), false);
  await assertAdminDenied(/etut_admin_required/);
  await assert.rejects(db.query('insert into public.etut_admins(user_id) values ($1)', [users[3]]), /permission denied/);
  await rpc('complete_profile', 'uyelik_3', 17, noticeVersion);

  await setAccount(0, 'authenticated', 'aal2');
  assert.equal(await rpc('is_admin'), true);
  const targetRoom = await rpc('create_room', 'Matematik odası', 'Matematik', 4, 'private', 25, 5, null);
  const joinArgs = [null, 2, targetRoom.inviteToken, null];
  await setAccount(3);
  assert.equal((await rpc('join_room', ...joinArgs)).mySeat, 2);
  assert.equal((await rpc('get_round', targetRoom.id)).round, 0);

  await setAccount(0, 'authenticated', 'aal2');
  assert.equal((await rpc('admin_summary')).occupiedSeats, 2);
  const matches = await rpc('admin_members', 'member@example.test', 0);
  assert.equal(matches.total, 1);
  assert.equal(matches.members[0].email, 'member@example.test');
  assert.equal(Object.hasOwn(matches.members[0], 'age'), false);
  await assert.rejects(rpc('admin_set_ban', users[0], true), /etut_admin_protected/);
  await rpc('admin_set_ban', users[3], true);
  await rpc('admin_set_ban', users[3], true);
  assert.equal((await rpc('admin_summary')).occupiedSeats, 1);
  assert.equal((await rpc('admin_summary')).bannedMembers, 1);
  assert.equal((await rpc('admin_log')).length, 1);

  await setAccount(3);
  assert.equal(await rpc('can_access'), false);
  assert.equal(await rpc('can_use_rooms'), false);
  await assert.rejects(rpc('get_profile'), /etut_member_banned/);
  await assert.rejects(rpc('complete_profile', 'uyelik_3', 17, noticeVersion), /etut_member_banned/);
  await assert.rejects(rpc('list_rooms'), /etut_member_banned/);
  await assert.rejects(rpc('get_progress'), /etut_member_banned/);
  await assert.rejects(rpc('get_round', targetRoom.id), /etut_member_banned/);
  await assert.rejects(rpc('get_invite', targetRoom.inviteToken), /etut_member_banned/);
  await assert.rejects(rpc('get_chat', targetRoom.id), /etut_member_banned/);
  await assert.rejects(rpc('join_room', ...joinArgs), /etut_member_banned/);
  assert.equal((await db.query('select id from public.etut_rooms')).rows.length, 0);

  await setAccount(0, 'authenticated', 'aal2');
  await rpc('admin_set_ban', users[3], false);
  const log = await rpc('admin_log');
  assert.deepEqual(log.map(event => event.banned), [false, true]);
  assert.equal((await rpc('admin_summary')).bannedMembers, 0);
  await setAccount(3);
  assert.equal(await rpc('can_access'), true);
  assert.equal((await rpc('list_rooms')).some(room => room.id === targetRoom.id), false);
  await assert.rejects(rpc('get_round', targetRoom.id), /etut_room_not_found/);
  assert.equal((await rpc('get_invite', targetRoom.inviteToken)).id, targetRoom.id);
  assert.equal((await rpc('join_room', ...joinArgs)).mySeat, 2);

  await setAccount(0, 'authenticated', 'aal2');
  assert.equal((await rpc('admin_summary')).occupiedSeats, 2);
  await db.exec('reset role');
  await db.query("delete from auth.mfa_factors where user_id = $1 and factor_type = 'totp'", [users[0]]);
  await db.query("insert into auth.mfa_factors(user_id, factor_type, status) values ($1, 'totp', 'unverified')", [users[0]]);
  // The previously issued claim is unchanged after the verified factor was removed.
  await db.exec('set role authenticated');
  assert.equal(await rpc('is_admin'), true);
  await assertAdminDenied(/etut_admin_mfa_required/);
  console.log('Profiles, signup metadata cleanup, administrator MFA, access restrictions and moderation audit tests passed.');
} finally {
  await db.close();
}
