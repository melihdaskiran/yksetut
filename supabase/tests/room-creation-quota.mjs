import assert from 'node:assert/strict';
import { assertReleaseCheck } from './release-check.mjs';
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
];
const owner = '00000000-0000-4000-8000-000000000001';
const otherOwner = '00000000-0000-4000-8000-000000000002';
const noProfile = '00000000-0000-4000-8000-000000000003';
const unverified = '00000000-0000-4000-8000-000000000004';
const releaseCheck = readFileSync(new URL('../checks/room-creation-quota.sql', import.meta.url), 'utf8');
const quotaError = /etut_room_creation_rate_limited/;
const db = new PGlite({ extensions: { pgcrypto } });

async function migrate(file) {
  await db.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'));
}

async function asMember(id) {
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
}

async function rpc(name, ...args) {
  const placeholders = args.map((_, index) => '$' + (index + 1)).join(', ');
  return (await db.query('select public.etut_' + name + '(' + placeholders + ') as result', args)).rows[0].result;
}

function createRoom(name, visibility = 'public') {
  return rpc('create_room', name, 'Matematik', 4, visibility, 25, 5, null);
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
  assert.deepEqual((await db.query(releaseCheck)).rows, [{ room_creation_matches_release: false }]);
  for (const file of migrations) await migrate(file);
  assert.deepEqual((await db.query(releaseCheck)).rows, [{ room_creation_matches_release: false }]);

  await db.query('insert into auth.users (id, email_confirmed_at) values ($1, now()), ($2, now()), ($3, now()), ($4, null)', [
    owner, otherOwner, noProfile, unverified,
  ]);
  await asMember(owner);
  await rpc('complete_profile', 'oda_sahibi', 18, '2026-12-03');
  const originalRoom = await createRoom('Kota öncesi etüt');
  await rpc('leave_room', originalRoom.id);

  await db.exec('reset role');
  for (const file of [
    '20261207000200_etut_room_creation_quota.sql',
    '20261208000100_etut_room_directory.sql',
    '20261208000200_etut_invite_rotation.sql',
  ]) await migrate(file);

  await assertReleaseCheck(db, releaseCheck, 'room_creation_matches_release', [
    `grant execute on function public.etut_create_room(text,text,integer,text,integer,integer,text) to anon`,
    `revoke execute on function public.etut_create_room(text,text,integer,text,integer,integer,text) from authenticated`,
    `alter function public.etut_create_room(text,text,integer,text,integer,integer,text) strict`,
    `create function public.etut_create_room(text) returns jsonb language sql as $$ select null::jsonb $$`,
  ]);
  await asMember(noProfile);
  await assert.rejects(createRoom('Profilsiz etüt'), /etut_profile_required/);
  await asMember(unverified);
  await assert.rejects(createRoom('Onaysız etüt'), /etut_email_unverified/);

  await asMember(owner);
  await assert.rejects(createRoom('a'), /etut_invalid_room/);
  const privateRoom = await createRoom('Özel etüt', 'private');
  assert.match(privateRoom.inviteToken, /^[a-f0-9]{48}$/);
  await assert.rejects(createRoom('İkinci aktif oda'), /etut_active_room/);
  await rpc('leave_room', privateRoom.id);
  for (const number of [3, 4, 5]) {
    const room = await createRoom(`Etüt ${number}`);
    await rpc('leave_room', room.id);
  }

  const fullDirectory = await rpc('list_room_directory');
  assert.equal(fullDirectory.publicPage.rooms.length, 4);
  assert.deepEqual(fullDirectory.privatePage.rooms.map(room => room.id), [privateRoom.id]);
  assert.equal(fullDirectory.activeRoom, null);
  await assert.rejects(createRoom('Altıncı herkese açık etüt'), quotaError);
  await assert.rejects(createRoom('Altıncı özel etüt', 'private'), quotaError);
  assert.deepEqual(await rpc('list_room_directory'), fullDirectory);
  assert.equal((await rpc('list_rooms')).length, 5);

  await asMember(otherOwner);
  await rpc('complete_profile', 'diger_sahip', 18, '2026-12-03');
  const independentRoom = await createRoom('Başka hesabın etüdü');
  const independentDirectory = await rpc('list_room_directory');
  assert.deepEqual(independentDirectory.privatePage.rooms, []);
  assert.equal(independentDirectory.activeRoom.id, independentRoom.id);
  await rpc('leave_room', independentRoom.id);
  assert.equal(await rpc('get_invite', privateRoom.inviteToken).then(invite => invite.id), privateRoom.id);

  await asMember(owner);
  const joined = await rpc('join_room', independentRoom.id, 1, null, null);
  assert.equal(joined.mySeat, 1);
  await rpc('leave_room', independentRoom.id);

  await db.exec('reset role');
  await db.query("update public.etut_rooms set created_at = clock_timestamp() - interval '31 minutes' where id = $1", [privateRoom.id]);

  await asMember(owner);
  const rejoined = await rpc('join_room', privateRoom.id, 1, null, null);
  const rotatedToken = await rpc('rotate_room_invite', rejoined.id, rejoined.inviteToken);
  assert.notEqual(rotatedToken, rejoined.inviteToken);
  const updatedDirectory = await rpc('list_room_directory');
  const updatedRoom = { ...rejoined, inviteToken: rotatedToken };
  assert.deepEqual(updatedDirectory.activeRoom, updatedRoom);
  assert.deepEqual(updatedDirectory.privatePage.rooms, [updatedRoom]);
  await rpc('leave_room', rejoined.id);

  const afterExpiry = await createRoom('Kota yenilendiğinde etüt');
  await rpc('leave_room', afterExpiry.id);
  await assert.rejects(createRoom('Kota tekrar doldu'), quotaError);
  assert.equal((await rpc('list_rooms')).filter(room => room.ownerId === owner).length, 6);

  console.log('Room creation quota tests passed for mixed visibility, paged directory state, invite rotation and rolling windows.');
} finally {
  await db.close();
}
