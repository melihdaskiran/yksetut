import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const db = new PGlite({ extensions: { pgcrypto } });
const migrations = [
  '20261201000100_etut_rooms.sql',
  '20261201000200_etut_sessions.sql',
  '20261201000300_etut_progress.sql',
  '20261203000100_etut_playlist.sql',
  '20261203000200_etut_profiles.sql',
  '20261203000300_etut_admin.sql',
  '20261203000400_etut_room_access.sql',
  '20261208000100_etut_room_directory.sql',
  '20261208000200_etut_invite_rotation.sql',
];
const uid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const [owner, guest, newcomer, noProfile, unverified, banned] = [1, 2, 3, 4, 5, 6].map(uid);
const publicRoomId = uid(101);
const missingRoomId = uid(102);
const password = ' Türkçe12 ';
const notFound = /etut_room_not_found/;

const releaseCheck = readFileSync(new URL('../checks/room-access.sql', import.meta.url), 'utf8');

async function checkRelease(expected, reason) {
  assert.deepEqual((await db.query(releaseCheck)).rows, [{ room_access_matches_release: expected }], reason);
}

async function setAccount(id, role = 'authenticated') {
  await db.exec('set role ' + role);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id ?? '']);
}

async function call(name, ...values) {
  const placeholders = values.map((_, index) => '$' + (index + 1)).join(', ');
  return (await db.query('select public.etut_' + name + '(' + placeholders + ') as result', values)).rows[0].result;
}

async function register(id, username, confirmed = true) {
  const profile = username ? { etut_profile: { username, age: 18, noticeVersion: '2026-12-03' } } : null;
  await db.query(
    'insert into auth.users (id, raw_user_meta_data, email_confirmed_at) values ($1, $2::jsonb, $3)',
    [id, JSON.stringify(profile), confirmed ? '2026-12-01T00:00:00Z' : null],
  );
}

async function storedInvite(roomId) {
  await db.exec('reset role');
  return (await db.query(`
    select invite.token, invite.password_hash, room.updated_at::text as updated_at
    from public.etut_room_invites as invite
    join public.etut_rooms as room on room.id = invite.room_id
    where invite.room_id = $1
  `, [roomId])).rows[0];
}

async function visibleRoom(roomId) {
  const { rows } = await db.query(`
    select
      exists (select 1 from public.etut_rooms where id = $1) as visible,
      (select seat from public.etut_room_members where room_id = $1) as seat
  `, [roomId]);
  return rows[0];
}

async function assertRoomAccessDenied(roomId, reason) {
  assert.deepEqual(await visibleRoom(roomId), { visible: false, seat: null });
  for (const action of ['get_round', 'get_chat', 'get_playlist']) {
    await assert.rejects(call(action, roomId), reason);
  }
}

try {
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create schema auth;
    create table auth.users (
      id uuid primary key, raw_user_meta_data jsonb, email text,
      email_confirmed_at timestamptz, created_at timestamptz not null default now()
    );
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated, anon;
    grant execute on function auth.uid() to authenticated, anon;
  `);
  for (const migration of migrations) {
    await db.exec(readFileSync(new URL('../migrations/' + migration, import.meta.url), 'utf8'));
  }

  await checkRelease(true, 'Only the complete room access and invite migrations should pass');
  for (const change of [
    'grant execute on function public._etut_room_json(uuid,uuid) to authenticated',
    'grant execute on function public.etut_list_room_directory(timestamptz,uuid,timestamptz,uuid) to anon',
    'revoke execute on function public.etut_rotate_room_invite(uuid,text) from authenticated',
    'alter function public.etut_get_invite(text) security invoker',
    'alter function public._etut_session_room(uuid,boolean) reset search_path',
    'drop function public._etut_room_directory_page(uuid,text,timestamptz,uuid)',
    'create function public.etut_join_room(uuid) returns jsonb language sql as $$select null::jsonb$$',
    'create or replace function public.etut_join_room(p_room_id uuid default null, p_seat integer default null, ' +
      'p_invite_token text default null, p_password text default null) returns jsonb language plpgsql ' +
      "security definer set search_path = '' as $$begin return null; end;$$",
  ]) {
    await db.exec('begin');
    await db.exec(change);
    await checkRelease(false, change);
    await db.exec('rollback');
  }

  await register(owner, 'oda_sahibi');
  await register(guest, 'misafir');
  await register(newcomer, 'yeni_uye');
  await register(noProfile, null);
  await register(unverified, 'onaysiz', false);
  await register(banned, 'engelli');
  await db.query('insert into public.etut_member_bans(user_id) values ($1)', [banned]);

  await setAccount(owner);
  const room = await call('create_room', 'Şifreli etüt', 'Matematik', 4, 'private', 25, 5, password);
  const original = room.inviteToken;
  assert.match(original, /^[a-f0-9]{48}$/);
  await call('add_track', room.id, 'youtube', 'M7lc1UVf-VE', 'Matematik molası');

  await setAccount(guest);
  const initialInvite = await call('get_invite', original);
  assert.equal(initialInvite.id, room.id);
  assert.equal(initialInvite.requiresPassword, true);
  const joined = await call('join_room', null, 3, original, password);
  assert.equal(joined.mySeat, 3);
  assert.equal(joined.inviteToken, null);
  await assert.rejects(call('rotate_room_invite', room.id, original), notFound);
  await assert.rejects(db.query('select * from public.etut_room_invites'), /permission denied/);

  await db.exec('reset role');
  await db.query(`
    insert into public.etut_rooms (id, owner_id, name, subject, capacity, visibility, work_minutes, break_minutes)
    values ($1, $2, 'Herkese açık', 'Matematik', 4, 'public', 25, 5)
  `, [publicRoomId, owner]);
  await db.query(`
    update public.etut_rooms
    set created_at = '2020-01-01T00:00:00Z', updated_at = '2020-01-01T00:00:00Z'
    where id = $1
  `, [room.id]);
  await db.query(`
    insert into public.etut_rooms (owner_id, name, subject, capacity, visibility, work_minutes, break_minutes)
    select $1, 'Özel oda ' || n, 'Fizik', 4, 'private', 25, 5
    from generate_series(1, 24) as n
  `, [owner]);
  await db.query(`
    insert into public.etut_room_password_attempts(room_id,user_id,failed_attempts,window_started_at)
    values ($1,$2,7,clock_timestamp())
  `, [room.id, newcomer]);

  await setAccount(newcomer);
  const badPassword = await call('join_room', null, null, original, password.trim());
  assert.deepEqual(badPassword, { error: 'etut_bad_password' });

  const before = await storedInvite(room.id);
  await setAccount(owner);
  const directoryBeforeRotation = await call('list_room_directory');
  assert.equal(directoryBeforeRotation.privatePage.rooms.length, 24);
  assert.ok(directoryBeforeRotation.privatePage.rooms.every(entry => entry.id !== room.id));
  assert.equal(directoryBeforeRotation.activeRoom.inviteToken, original);

  for (const [id, expected] of [
    [missingRoomId, original], [publicRoomId, original], [null, original],
    [room.id, null], [room.id, '000'], [room.id, 'a'.repeat(47)],
  ]) {
    await assert.rejects(call('rotate_room_invite', id, expected), notFound);
  }
  const rotated = await call('rotate_room_invite', room.id, original);
  assert.match(rotated, /^[a-f0-9]{48}$/);
  assert.notEqual(rotated, original);
  const after = await storedInvite(room.id);
  assert.equal(after.token, rotated);
  assert.equal(after.password_hash, before.password_hash);
  assert.notEqual(after.updated_at, before.updated_at);
  const attempts = (await db.query(`
    select failed_attempts from public.etut_room_password_attempts where room_id=$1 and user_id=$2
  `, [room.id, newcomer])).rows;
  assert.deepEqual(attempts, [{ failed_attempts: 8 }]);

  await setAccount(owner);
  assert.equal(await call('rotate_room_invite', room.id, original), rotated);
  const directoryAfterRotation = await call('list_room_directory');
  assert.deepEqual(directoryAfterRotation.privatePage, directoryBeforeRotation.privatePage);
  assert.equal(directoryAfterRotation.activeRoom.inviteToken, rotated);
  const cursor = directoryAfterRotation.privatePage.nextCursor;
  const nextDirectory = await call('list_room_directory', null, null, cursor.createdAt, cursor.id);
  assert.deepEqual(nextDirectory.privatePage.rooms, [directoryAfterRotation.activeRoom]);
  assert.equal(nextDirectory.privatePage.nextCursor, null);
  assert.deepEqual(await storedInvite(room.id), after);

  await setAccount(guest);
  assert.equal(await call('get_invite', original), null);
  await assert.rejects(call('join_room', null, null, original, password), notFound);
  await assert.rejects(call('rotate_room_invite', room.id, original), notFound);
  const current = await call('join_room', room.id, null, null, null);
  assert.equal(current.mySeat, 3);
  assert.deepEqual(current.occupiedSeats, [1, 3]);
  assert.equal(current.inviteToken, null);
  assert.deepEqual(await call('get_invite', rotated), initialInvite);
  const guestDirectory = await call('list_room_directory');
  assert.deepEqual(guestDirectory.privatePage.rooms, []);
  assert.equal(guestDirectory.activeRoom.id, room.id);
  assert.equal(guestDirectory.activeRoom.inviteToken, null);
  assert.deepEqual(await visibleRoom(room.id), { visible: true, seat: 3 });
  const chat = await call('get_chat', room.id);
  const { tracks } = await call('get_playlist', room.id);
  assert.equal(tracks.length, 1);

  await setAccount(newcomer);
  await assert.rejects(call('join_room', null, null, original, password), notFound);
  assert.deepEqual(await call('join_room', null, 2, rotated, password), { error: 'etut_password_rate_limited' });

  await db.exec('reset role');
  await db.query(`
    update public.etut_room_password_attempts set window_started_at = clock_timestamp() - interval '11 minutes'
    where room_id=$1 and user_id=$2
  `, [room.id, newcomer]);
  await setAccount(newcomer);
  const joinedAfterRotation = await call('join_room', null, 2, rotated, password);
  assert.equal(joinedAfterRotation.mySeat, 2);
  assert.deepEqual(joinedAfterRotation.occupiedSeats, [1, 2, 3]);
  assert.equal(joinedAfterRotation.inviteToken, null);

  await db.exec('reset role');
  await db.query('insert into public.etut_admins(user_id) values ($1)', [newcomer]);
  await setAccount(newcomer);
  await call('admin_set_ban', guest, true);
  await setAccount(guest);
  await assert.rejects(call('list_room_directory'), /etut_member_banned/);
  await assertRoomAccessDenied(room.id, /etut_member_banned/);
  await assert.rejects(call('get_invite', rotated), /etut_member_banned/);
  await assert.rejects(call('join_room', null, 3, rotated, password), /etut_member_banned/);
  await setAccount(newcomer);
  await call('admin_set_ban', guest, false);
  await setAccount(guest);
  const restoredDirectory = await call('list_room_directory');
  assert.deepEqual(restoredDirectory.privatePage.rooms, []);
  assert.equal(restoredDirectory.activeRoom, null);
  await assertRoomAccessDenied(room.id, notFound);
  assert.equal(await call('get_invite', original), null);
  await assert.rejects(call('join_room', null, 3, original, password), notFound);

  const rejoined = await call('join_room', null, 3, rotated, password);
  assert.equal(rejoined.mySeat, 3);
  assert.equal(rejoined.inviteToken, null);
  assert.deepEqual(await visibleRoom(room.id), { visible: true, seat: 3 });
  assert.deepEqual(await call('get_chat', room.id), chat);
  assert.deepEqual((await call('get_playlist', room.id)).tracks, tracks);

  await setAccount(owner);
  await call('leave_room', room.id);
  const fromLobby = await call('rotate_room_invite', room.id, rotated);
  assert.notEqual(fromLobby, rotated);
  const lobby = await call('list_room_directory', null, null, cursor.createdAt, cursor.id);
  assert.equal(lobby.activeRoom, null);
  assert.equal(lobby.privatePage.rooms[0].inviteToken, fromLobby);
  assert.deepEqual(lobby.privatePage.rooms[0].occupiedSeats, [2, 3]);
  await setAccount(guest);
  assert.equal(await call('get_invite', rotated), null);
  assert.deepEqual(await call('get_chat', room.id), chat);

  await setAccount(owner, 'anon');
  await assert.rejects(call('rotate_room_invite', room.id, rotated), /permission denied/);
  for (const [id, reason] of [
    [null, /etut_auth_required/],
    [noProfile, /etut_profile_required/],
    [unverified, /etut_email_unverified/],
    [banned, /etut_member_banned/],
  ]) {
    await setAccount(id);
    await assert.rejects(call('rotate_room_invite', room.id, rotated), reason);
  }

  console.log('Invite rotation tests passed for ownership, paged directory, password limits, guest access revocation and rejoin.');
} finally {
  await db.close();
}
