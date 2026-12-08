import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const db = new PGlite({ extensions: { pgcrypto } });
const baseMigrations = [
  '20261201000100_etut_rooms.sql',
  '20261201000200_etut_sessions.sql',
  '20261201000300_etut_progress.sql',
  '20261203000100_etut_playlist.sql',
  '20261203000200_etut_profiles.sql',
  '20261203000300_etut_admin.sql',
  '20261203000400_etut_room_access.sql',
];

const userId = (number) => '00000000-0000-4000-8000-' + String(number).padStart(12, '0');
const roomId = (group, number) => `${group}0000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const owner = userId(1);
const guest = userId(2);
const otherOwner = userId(3);
const noProfile = userId(4);
const unverified = userId(5);
const banned = userId(6);
const hiddenRoom = roomId(3, 1);
const ownedActive = roomId(2, 1);
const publicActive = roomId(1, 51);
const publicCutoff = '2026-12-01T12:00:00.654321+00:00';
const privateCutoff = '2026-12-01T12:00:00.431245+00:00';

function applyMigration(file) {
  return db.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'));
}

async function setAccount(id, role = 'authenticated') {
  await db.exec('set role ' + role);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id ?? '']);
}

async function callDirectory(publicCursor = null, privateCursor = null) {
  const args = [publicCursor?.createdAt ?? null, publicCursor?.id ?? null,
    privateCursor?.createdAt ?? null, privateCursor?.id ?? null];
  return (await db.query('select public.etut_list_room_directory($1, $2, $3, $4) as result', args)).rows[0].result;
}

async function callLegacy() {
  return (await db.query('select public.etut_list_rooms() as result')).rows[0].result;
}

function ids(page) {
  return page.rooms.map((room) => room.id);
}

function descending(group, first, last) {
  return Array.from({ length: first - last + 1 }, (_, index) => roomId(group, first - index));
}

async function register(id, username, confirmed = true) {
  const profile = username ? { etut_profile: { username, age: 18, noticeVersion: '2026-12-03' } } : null;
  await db.query(
    'insert into auth.users (id, raw_user_meta_data, email_confirmed_at) values ($1, $2::jsonb, $3)',
    [id, JSON.stringify(profile), confirmed ? '2026-12-01T00:00:00Z' : null],
  );
}

try {
  await db.exec(`
    set time zone 'UTC';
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
  for (const file of baseMigrations) await applyMigration(file);
  await register(owner, 'oda_sahibi');
  await register(guest, 'misafir');
  await register(otherOwner, 'diger_sahip');
  await register(noProfile, null);
  await register(unverified, 'onaysiz', false);
  await register(banned, 'engelli');
  await db.query('insert into public.etut_member_bans(user_id) values ($1)', [banned]);

  // Seed pre-migration rooms, including timestamps that differ only by microseconds.
  await db.query(`
    insert into public.etut_rooms (id, owner_id, name, subject, capacity, visibility, work_minutes, break_minutes, created_at)
    select ('10000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid,
      $1, 'Açık oda ' || i, 'Matematik', 8, 'public', 25, 5,
      case when i >= 40 then '2026-12-01T12:00:00.654322Z'::timestamptz
           when i >= 19 then '2026-12-01T12:00:00.654321Z'::timestamptz
           else '2026-12-01T12:00:00.654320Z'::timestamptz end
    from generate_series(1, 51) as i
  `, [otherOwner]);
  await db.query(`
    insert into public.etut_rooms (id, owner_id, name, subject, capacity, visibility, work_minutes, break_minutes, created_at)
    select ('20000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid,
      $1, 'Özel oda ' || i, 'Fizik', 8, 'private', 25, 5, $2::timestamptz
    from generate_series(1, 27) as i
  `, [owner, privateCutoff]);
  await db.query(`
    insert into public.etut_rooms (id, owner_id, name, subject, capacity, visibility, work_minutes, break_minutes)
    values ($1, $2, 'Gizli etüt', 'Türkçe', 8, 'private', 40, 10)
  `, [hiddenRoom, otherOwner]);
  await db.query(`
    insert into public.etut_room_invites(room_id, token) values
      ($1, repeat('a', 48)), ($2, repeat('b', 48)), ($3, repeat('c', 48))
  `, [ownedActive, hiddenRoom, roomId(2, 27)]);
  await db.query('insert into public.etut_room_members(room_id, user_id, seat) values ($1,$2,4), ($3,$4,3)', [
    ownedActive, owner, hiddenRoom, guest,
  ]);

  await applyMigration('20261208000100_etut_room_directory.sql');
  const unchanged = await db.query('select count(*)::int as rooms from public.etut_rooms');
  assert.equal(unchanged.rows[0].rooms, 79);
  const indexNames = await db.query(`
    select indexname from pg_indexes where schemaname = 'public' and indexname like 'etut_rooms%_directory_idx'
    order by indexname
  `);
  assert.deepEqual(indexNames.rows.map(row => row.indexname), [
    'etut_rooms_private_directory_idx', 'etut_rooms_public_directory_idx',
  ]);

  await setAccount(owner);
  const first = await callDirectory();
  assert.deepEqual((await db.query('select public.etut_list_room_directory() as result')).rows[0].result, first);
  assert.deepEqual(ids(first.publicPage), descending(1, 51, 28));
  assert.deepEqual(ids(first.privatePage), descending(2, 27, 4));
  assert.deepEqual(first.publicPage.nextCursor, { createdAt: publicCutoff, id: roomId(1, 28) });
  assert.deepEqual(first.privatePage.nextCursor, { createdAt: privateCutoff, id: roomId(2, 4) });
  assert.ok(first.publicPage.rooms.every((room) => room.visibility === 'public' && room.inviteToken === null));
  assert.ok(first.privatePage.rooms.every((room) => room.visibility === 'private' && room.ownerId === owner));
  assert.equal(first.privatePage.rooms[0].inviteToken, 'c'.repeat(48));
  assert.equal(first.activeRoom.id, ownedActive);
  assert.equal(first.activeRoom.mySeat, 4);
  assert.equal(first.activeRoom.inviteToken, 'a'.repeat(48));

  const secondPublic = await callDirectory(first.publicPage.nextCursor);
  assert.deepEqual(ids(secondPublic.publicPage), descending(1, 27, 4));
  assert.deepEqual(secondPublic.privatePage, first.privatePage);
  assert.deepEqual(secondPublic.activeRoom, first.activeRoom);
  const secondPrivate = await callDirectory(null, first.privatePage.nextCursor);
  assert.deepEqual(secondPrivate.publicPage, first.publicPage);
  assert.deepEqual(ids(secondPrivate.privatePage), descending(2, 3, 1));
  assert.equal(secondPrivate.privatePage.nextCursor, null);
  assert.deepEqual(secondPrivate.privatePage.rooms.at(-1), first.activeRoom);

  const last = await callDirectory(secondPublic.publicPage.nextCursor, first.privatePage.nextCursor);
  assert.deepEqual(ids(last.publicPage), descending(1, 3, 1));
  assert.equal(last.publicPage.nextCursor, null);
  assert.deepEqual(last.privatePage, secondPrivate.privatePage);
  const exactlyOnePage = await callDirectory({ createdAt: publicCutoff, id: roomId(1, 25) });
  assert.deepEqual(ids(exactlyOnePage.publicPage), descending(1, 24, 1));
  assert.equal(exactlyOnePage.publicPage.nextCursor, null);
  const empty = await callDirectory({ createdAt: '2026-12-01T12:00:00.654320Z', id: roomId(1, 1) },
    { createdAt: privateCutoff, id: ownedActive });
  assert.deepEqual(empty.publicPage, { rooms: [], nextCursor: null });
  assert.deepEqual(empty.privatePage, { rooms: [], nextCursor: null });

  for (const [publicCursor, privateCursor] of [
    [{ createdAt: publicCutoff }, null],
    [{ id: roomId(1, 28) }, null],
    [null, { createdAt: privateCutoff }],
    [null, { id: roomId(2, 4) }],
  ]) {
    await assert.rejects(callDirectory(publicCursor, privateCursor), /etut_invalid_room_cursor/);
  }

  const legacyOwner = await callLegacy();
  assert.equal(legacyOwner.length, 49);
  assert.equal(new Set(legacyOwner.map((room) => room.id)).size, 49);
  assert.deepEqual(legacyOwner.find((room) => room.id === ownedActive), first.activeRoom);
  assert.equal(legacyOwner.some((room) => room.id === hiddenRoom), false);
  await assert.rejects(db.query(
    "select public._etut_room_directory_page($1, 'private', null, null)", [otherOwner],
  ), /permission denied/);
  await assert.rejects(db.query('select * from public.etut_room_invites'), /permission denied/);

  await setAccount(guest);
  const guestView = await callDirectory();
  assert.deepEqual(ids(guestView.publicPage), ids(first.publicPage));
  assert.deepEqual(guestView.privatePage, { rooms: [], nextCursor: null });
  assert.equal(guestView.activeRoom.id, hiddenRoom);
  assert.equal(guestView.activeRoom.mySeat, 3);
  assert.equal(guestView.activeRoom.inviteToken, null);
  const guestLegacy = await callLegacy();
  assert.equal(guestLegacy.length, 25);
  assert.deepEqual(guestLegacy.find((room) => room.id === hiddenRoom), guestView.activeRoom);
  assert.equal(guestLegacy.some((room) => room.ownerId === owner), false);

  await db.exec('reset role');
  await db.query('update public.etut_room_members set room_id = $1 where user_id = $2', [publicActive, guest]);
  await setAccount(guest);
  assert.equal((await callDirectory()).activeRoom.id, publicActive);
  const legacyWithVisibleActive = await callLegacy();
  assert.equal(legacyWithVisibleActive.length, 24);
  assert.equal(legacyWithVisibleActive.filter((room) => room.id === publicActive).length, 1);
  await db.query('select public.etut_leave_room($1)', [publicActive]);
  assert.equal((await callDirectory()).activeRoom, null);

  await setAccount(owner, 'anon');
  await assert.rejects(callDirectory(), /permission denied/);
  await assert.rejects(callLegacy(), /permission denied/);
  for (const [id, reason] of [
    [null, /etut_auth_required/],
    [noProfile, /etut_profile_required/],
    [unverified, /etut_email_unverified/],
    [banned, /etut_member_banned/],
  ]) {
    await setAccount(id);
    await assert.rejects(callDirectory(), reason);
    await assert.rejects(callLegacy(), reason);
  }

  console.log('Room directory tests passed for bounded pages, timestamp ties, active-room access, invite privacy, and access gates.');
} finally {
  await db.close();
}
