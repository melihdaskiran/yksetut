import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const migrationNames = [
  '20261201000100_etut_rooms.sql',
  '20261201000200_etut_sessions.sql',
  '20261201000300_etut_progress.sql',
  '20261203000100_etut_playlist.sql',
];
const migrations = migrationNames.map(name => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'));
const db = new PGlite({ extensions: { pgcrypto } });
const users = Array.from({ length: 4 }, (_, index) => `00000000-0000-4000-8000-00000000000${index + 1}`);
const youtubeId = 'dQw4w9WgXcQ';
const spotifyId = '4uLU6hMCjMI75M1A2tKUQC';
const extraYoutubeId = number => `v${String(number).padStart(10, '0')}`;
const oldUpdatedAt = '2026-01-01T00:00:00Z';

async function setUser(index, role = 'authenticated') {
  await db.exec(`set role ${role}`);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [users[index] ?? '']);
}

async function call(name, ...args) {
  const parameters = args.map((_, index) => `$${index + 1}`).join(', ');
  return (await db.query(`select public.etut_${name}(${parameters}) as result`, args)).rows[0].result;
}

async function setOldRoomUpdate(roomId, userIndex) {
  await db.exec('reset role');
  await db.query('update public.etut_rooms set updated_at = $2 where id = $1', [roomId, oldUpdatedAt]);
  await setUser(userIndex);
}

async function roomUpdated(roomId) {
  const { rows } = await db.query('select updated_at > $2 as changed from public.etut_rooms where id = $1', [roomId, oldUpdatedAt]);
  return rows[0].changed;
}

try {
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated, anon;
    grant execute on function auth.uid() to authenticated, anon;
    create publication supabase_realtime;
  `);
  for (const userId of users) await db.query('insert into auth.users(id) values ($1)', [userId]);
  for (const migration of migrations) await db.exec(migration);

  assert.deepEqual(
    (await db.query("select tablename from pg_publication_tables where pubname = 'supabase_realtime'")).rows,
    [{ tablename: 'etut_rooms' }],
  );

  await setUser(0);
  const { id: roomId } = await call('create_room', 'Müzikli Etüt', 'Fizik', 4, 'public', 25, 5);
  const empty = await call('get_playlist', roomId);
  assert.deepEqual(empty, { tracks: [], selectedId: null, startedAt: null, serverNow: empty.serverNow });
  assert.ok(Number.isSafeInteger(empty.serverNow) && Math.abs(Date.now() - empty.serverNow) < 2_000);

  await setUser(-1, 'anon');
  await assert.rejects(call('get_playlist', roomId), /permission denied/);
  await assert.rejects(call('add_track', roomId, 'youtube', youtubeId, 'Şarkı'), /permission denied/);
  await assert.rejects(call('select_track', roomId, null), /permission denied/);
  await assert.rejects(call('remove_track', roomId, null), /permission denied/);
  await setUser(-1);
  await assert.rejects(call('get_playlist', roomId), /etut_auth_required/);
  await setUser(3);
  await assert.rejects(call('get_playlist', roomId), /etut_room_not_found/);
  await assert.rejects(call('add_track', roomId, 'youtube', youtubeId, 'Şarkı'), /etut_room_not_found/);
  await assert.rejects(call('select_track', roomId, null), /etut_room_not_found/);
  await assert.rejects(call('remove_track', roomId, null), /etut_room_not_found/);

  await setUser(1);
  await call('join_room', roomId);
  for (const table of ['etut_room_tracks', 'etut_room_playback']) {
    await assert.rejects(db.query(`select * from public.${table}`), /permission denied/);
    await assert.rejects(db.query(`delete from public.${table}`), /permission denied/);
  }
  await assert.rejects(db.query("select nextval('public.etut_room_tracks_queue_position_seq')"), /permission denied/);
  await assert.rejects(db.query('select public._etut_require_music_host($1)', [roomId]), /permission denied/);

  for (const [provider, mediaId, title] of [
    ['other', youtubeId, 'Şarkı'],
    ['YouTube', youtubeId, 'Şarkı'],
    [null, youtubeId, 'Şarkı'],
    ['youtube', null, 'Şarkı'],
    ['youtube', 'too-short', 'Şarkı'],
    ['youtube', `${youtubeId}\n`, 'Şarkı'],
    ['youtube', 'a'.repeat(10) + 'ş', 'Şarkı'],
    ['youtube', 'a'.repeat(10) + '/', 'Şarkı'],
    ['spotify', youtubeId, 'Şarkı'],
    ['spotify', 'a'.repeat(21) + '-', 'Şarkı'],
    ['youtube', youtubeId, null],
    ['youtube', youtubeId, ' \n\t '],
    ['youtube', youtubeId, '\u00a0\u202f\ufeff'],
    ['youtube', youtubeId, 'ş'.repeat(81)],
  ]) {
    await assert.rejects(call('add_track', roomId, provider, mediaId, title), /etut_invalid_track/);
  }

  await setOldRoomUpdate(roomId, 1);
  await call('add_track', roomId, 'youtube', youtubeId, '\u00a0 İlk şarkı \n');
  assert.equal(await roomUpdated(roomId), true);
  await call('add_track', roomId, 'spotify', spotifyId, 'ş'.repeat(80));
  const { tracks: [firstTrack, secondTrack] } = await call('get_playlist', roomId);
  assert.match(firstTrack.id, /^[0-9a-f-]{36}$/);
  assert.deepEqual(firstTrack, { id: firstTrack.id, provider: 'youtube', mediaId: youtubeId, title: 'İlk şarkı' });
  assert.deepEqual(secondTrack, { id: secondTrack.id, provider: 'spotify', mediaId: spotifyId, title: 'ş'.repeat(80) });
  await assert.rejects(call('select_track', roomId, firstTrack.id), /etut_music_host_required/);
  await assert.rejects(call('select_track', roomId, null), /etut_music_host_required/);
  await assert.rejects(call('remove_track', roomId, firstTrack.id), /etut_music_host_required/);

  const extraIds = Array.from({ length: 10 }, (_, index) => extraYoutubeId(index));
  for (const mediaId of extraIds) await call('add_track', roomId, 'youtube', mediaId, 'Sıradaki şarkı');
  await assert.rejects(call('add_track', roomId, 'youtube', extraYoutubeId(10), 'Yeni şarkı'), /etut_playlist_full/);
  await setOldRoomUpdate(roomId, 1);
  await call('add_track', roomId, 'youtube', youtubeId, 'Yinelenen şarkı');
  assert.equal(await roomUpdated(roomId), false);
  const full = await call('get_playlist', roomId);
  assert.deepEqual(full.tracks.map(track => track.mediaId), [youtubeId, spotifyId, ...extraIds]);
  assert.deepEqual(full.tracks[0], firstTrack);

  await setUser(2);
  const { id: otherRoomId } = await call('create_room', 'İkinci Etüt', 'Matematik', 4, 'private', 25, 5);
  await call('add_track', otherRoomId, 'youtube', youtubeId, 'Diğer odanın parçası');
  const { tracks: [otherTrack] } = await call('get_playlist', otherRoomId);
  await assert.rejects(call('get_playlist', roomId), /etut_room_not_found/);
  await assert.rejects(call('select_track', otherRoomId, firstTrack.id), /etut_track_not_found/);
  await assert.rejects(call('remove_track', otherRoomId, firstTrack.id), /etut_track_not_found/);

  await setOldRoomUpdate(roomId, 0);
  await assert.rejects(call('select_track', roomId, otherTrack.id), /etut_track_not_found/);
  await assert.rejects(call('remove_track', roomId, otherTrack.id), /etut_track_not_found/);
  await call('select_track', roomId, secondTrack.id);
  const previous = await call('get_playlist', roomId);
  assert.equal(previous.selectedId, secondTrack.id);
  await call('select_track', roomId, firstTrack.id);
  assert.equal(await roomUpdated(roomId), true);
  const started = await call('get_playlist', roomId);
  assert.equal(started.selectedId, firstTrack.id);
  assert.ok(Number.isSafeInteger(started.startedAt));
  assert.ok(started.startedAt >= previous.startedAt && started.serverNow >= started.startedAt);

  await setUser(1);
  const memberPlayback = await call('get_playlist', roomId);
  assert.equal(memberPlayback.selectedId, started.selectedId);
  assert.equal(memberPlayback.startedAt, started.startedAt);

  await setOldRoomUpdate(roomId, 0);
  await call('remove_track', roomId, secondTrack.id);
  assert.equal(await roomUpdated(roomId), true);
  assert.equal((await call('get_playlist', roomId)).selectedId, firstTrack.id);
  await call('add_track', roomId, 'spotify', spotifyId, 'Yeniden eklenen şarkı');
  assert.equal((await call('get_playlist', roomId)).tracks.at(-1).mediaId, spotifyId);

  await setOldRoomUpdate(roomId, 0);
  await call('select_track', roomId, null);
  assert.equal(await roomUpdated(roomId), true);
  const cleared = await call('get_playlist', roomId);
  assert.equal(cleared.selectedId, null);
  assert.equal(cleared.startedAt, null);

  await call('select_track', roomId, firstTrack.id);
  await setOldRoomUpdate(roomId, 0);
  await call('remove_track', roomId, firstTrack.id);
  assert.equal(await roomUpdated(roomId), true);
  const removed = await call('get_playlist', roomId);
  assert.equal(removed.selectedId, null);
  assert.equal(removed.startedAt, null);
  assert.equal(removed.tracks.some(track => track.id === firstTrack.id), false);

  await call('leave_room', roomId);
  await assert.rejects(call('select_track', roomId, null), /etut_room_not_found/);
  await assert.rejects(call('get_playlist', roomId), /etut_room_not_found/);

  await setUser(2);
  await call('select_track', otherRoomId, otherTrack.id);
  await db.exec('reset role');
  await db.query('delete from public.etut_rooms where id = $1', [otherRoomId]);
  for (const table of ['etut_room_tracks', 'etut_room_playback']) {
    assert.deepEqual((await db.query(`select * from public.${table} where room_id = $1`, [otherRoomId])).rows, []);
  }

  console.log('Room playlist migration and access tests passed.');
} finally {
  await db.close();
}
