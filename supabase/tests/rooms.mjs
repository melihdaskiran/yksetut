import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const migration = readFileSync(new URL('../migrations/20261201000100_etut_rooms.sql', import.meta.url), 'utf8');
const setup = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable
  as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to authenticated, anon;
  grant execute on function auth.uid() to authenticated, anon;
`;

const db = new PGlite({ extensions: { pgcrypto } });
const users = Array.from({ length: 5 }, (_, index) => `00000000-0000-4000-8000-00000000000${index + 1}`);

async function setUser(index, role = 'authenticated') {
  await db.exec(`set role ${role}`);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [users[index] ?? '']);
}

async function call(name, args = []) {
  const placeholders = args.map((_, i) => `$${i + 1}`).join(', ');
  return (await db.query(`select public.etut_${name}(${placeholders}) as result`, args)).rows[0].result;
}

try {
  await db.exec(setup);
  await db.exec('create publication supabase_realtime');
  for (const id of users) {
    await db.query('insert into auth.users(id) values ($1)', [id]);
  }
  await db.exec(migration);
  assert.deepEqual(
    (await db.query("select tablename from pg_publication_tables where pubname = 'supabase_realtime'")).rows,
    [{ tablename: 'etut_rooms' }],
  );

  await setUser(-1, 'anon');
  await assert.rejects(call('list_rooms'), /permission denied/);
  await assert.rejects(db.query('select * from public.etut_rooms'), /permission denied/);
  await setUser(-1);
  await assert.rejects(call('list_rooms'), /etut_auth_required/);
  assert.equal((await db.query('select * from public.etut_rooms')).rows.length, 0);

  await setUser(0);
  assert.deepEqual(await call('list_rooms'), []);
  await assert.rejects(call('create_room', ['A', 'Matematik', 3, 'private', 25, 5]), /etut_invalid_room/);
  await assert.rejects(call('create_room', ['Gece etüdü', 'B'.repeat(81), 3, 'private', 25, 5]), /etut_invalid_room/);
  await assert.rejects(call('create_room', ['Gece etüdü', 'Matematik', 3, 'private', 25, 5, 'abcde']), /etut_invalid_room/);
  const privateRoom = await call('create_room', [' Gece etüdü ', ' Matematik ', 3, 'private', 25, 5, ' Türkçe12 ']);
  assert.deepEqual(privateRoom, {
    id: privateRoom.id, name: 'Gece etüdü', subject: 'Matematik', capacity: 3, participants: 1,
    visibility: 'private', workMinutes: 25, breakMinutes: 5, status: 'waiting',
    occupiedSeats: [1], ownerId: users[0], mySeat: 1, inviteToken: privateRoom.inviteToken,
  });
  assert.match(privateRoom.inviteToken, /^[0-9a-f]{48}$/);
  assert.deepEqual(await call('list_rooms'), [privateRoom]);
  await assert.rejects(db.query('select * from public.etut_room_invites'), /permission denied/);
  await assert.rejects(db.query('select * from public.etut_room_password_attempts'), /permission denied/);
  await assert.rejects(db.query('select public._etut_room_json($1, $2)', [privateRoom.id, users[0]]), /permission denied/);
  await assert.rejects(db.query('update public.etut_rooms set capacity = 8'), /permission denied/);
  await assert.rejects(db.query('delete from public.etut_room_members'), /permission denied/);
  await assert.rejects(call('create_room', ['Gündüz etüdü', 'Matematik', 4, 'public', 25, 5]), /etut_active_room/);

  await setUser(1);
  assert.deepEqual(await call('list_rooms'), []);
  assert.equal((await db.query('select * from public.etut_rooms')).rows.length, 0);
  assert.equal((await db.query('select * from public.etut_room_members')).rows.length, 0);
  const preview = await call('get_invite', [privateRoom.inviteToken]);
  assert.deepEqual(preview, { id: privateRoom.id, name: 'Gece etüdü', subject: 'Matematik', capacity: 3, requiresPassword: true });
  assert.equal(await call('get_invite', ['invalid']), null);
  assert.equal(await call('get_invite', ['0'.repeat(48)]), null);
  await assert.rejects(call('join_room', [privateRoom.id]), /etut_room_not_found/);
  assert.deepEqual(await call('join_room', [null, null, privateRoom.inviteToken]), { error: 'etut_bad_password' });
  assert.deepEqual(await call('join_room', [null, null, privateRoom.inviteToken, 'yanlışsifre']), { error: 'etut_bad_password' });
  assert.deepEqual(await call('join_room', [null, null, privateRoom.inviteToken, 'Türkçe12']), { error: 'etut_bad_password' });
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.deepEqual(await call('join_room', [null, null, privateRoom.inviteToken, 'short']), { error: 'etut_bad_password' });
  }
  assert.deepEqual(await call('join_room', [null, null, privateRoom.inviteToken, ' Türkçe12 ']), {
    error: 'etut_password_rate_limited',
  });
  await db.exec('reset role');
  assert.deepEqual(
    (await db.query('select failed_attempts from public.etut_room_password_attempts')).rows,
    [{ failed_attempts: 8 }],
  );
  await db.exec("update public.etut_room_password_attempts set window_started_at = clock_timestamp() - interval '11 minutes'");
  await setUser(1);
  assert.deepEqual(await call('join_room', [null, null, privateRoom.inviteToken, 'yeni yanlış']), { error: 'etut_bad_password' });
  await db.exec('reset role');
  assert.deepEqual(
    (await db.query('select failed_attempts from public.etut_room_password_attempts')).rows,
    [{ failed_attempts: 1 }],
  );
  await setUser(1);
  await assert.rejects(call('join_room', [null, 1, privateRoom.inviteToken, ' Türkçe12 ']), /etut_seat_taken/);
  await assert.rejects(call('join_room', [null, 0, privateRoom.inviteToken, ' Türkçe12 ']), /etut_invalid_seat/);
  const memberPrivate = await call('join_room', [null, null, privateRoom.inviteToken, ' Türkçe12 ']);
  assert.equal(memberPrivate.inviteToken, null);
  assert.equal(memberPrivate.mySeat, 2);
  assert.deepEqual(memberPrivate.occupiedSeats, [1, 2]);
  assert.deepEqual(await call('join_room', [privateRoom.id, 3]), memberPrivate);
  await db.exec('reset role');
  assert.equal((await db.query('select * from public.etut_room_password_attempts')).rows.length, 0);
  await setUser(1);
  assert.equal((await db.query('select * from public.etut_room_members')).rows.length, 1);
  assert.equal((await db.query('select * from public.etut_rooms')).rows.length, 1);

  await setUser(2);
  const fullRoom = await call('join_room', [null, 3, privateRoom.inviteToken, ' Türkçe12 ']);
  assert.equal(fullRoom.mySeat, 3);
  assert.equal(fullRoom.participants, 3);
  await setUser(3);
  await assert.rejects(call('join_room', [null, null, privateRoom.inviteToken, ' Türkçe12 ']), /etut_room_full/);
  await call('leave_room', [privateRoom.id]);
  const publicRoom = await call('create_room', ['Gündüz etüdü', 'Matematik', 4, 'public', 25, 5]);
  assert.equal(publicRoom.mySeat, 1);
  assert.equal(publicRoom.inviteToken, null);
  assert.deepEqual(await call('list_rooms'), [publicRoom]);

  await setUser(1);
  await assert.rejects(call('join_room', [publicRoom.id]), /etut_active_room/);
  await call('leave_room', [privateRoom.id]);
  await call('leave_room', [privateRoom.id]);
  const memberPublic = await call('join_room', [publicRoom.id, 3]);
  assert.deepEqual(memberPublic.occupiedSeats, [1, 3]);
  assert.equal(memberPublic.mySeat, 3);
  assert.deepEqual(await call('list_rooms'), [memberPublic]);

  await setUser(0);
  await call('leave_room', [privateRoom.id]);
  const ownedAfterLeaving = (await call('list_rooms')).find(room => room.id === privateRoom.id);
  assert.equal(ownedAfterLeaving.ownerId, users[0]);
  assert.equal(ownedAfterLeaving.mySeat, null);
  assert.equal(ownedAfterLeaving.inviteToken, privateRoom.inviteToken);
  assert.deepEqual(ownedAfterLeaving.occupiedSeats, [3]);
  assert.equal((await call('join_room', [privateRoom.id])).mySeat, 1);

  await setUser(4);
  const linkOnlyRoom = await call('create_room', ['Davet ile etüt', 'Biyoloji', 2, 'private', 50, 10]);
  assert.equal((await call('get_invite', [linkOnlyRoom.inviteToken])).requiresPassword, false);
  console.log('PostgreSQL migration RPC, RLS, password throttling, ownership, capacity, idempotency and publication assertions passed');
} finally {
  await db.close();
}

const local = new PGlite({ extensions: { pgcrypto } });
try {
  await local.exec(setup);
  await local.exec(migration);
  assert.equal((await local.query('select count(*) as count from pg_publication')).rows[0].count, 0);
  console.log('Migration also applies where supabase_realtime publication is absent');
} finally {
  await local.close();
}
