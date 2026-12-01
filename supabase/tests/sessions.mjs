import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const migrationNames = ['20261201000100_etut_rooms.sql', '20261201000200_etut_sessions.sql'];
const migrations = migrationNames.map(name => readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'));
const db = new PGlite({ extensions: { pgcrypto } });
const users = Array.from({ length: 4 }, (_, index) => `00000000-0000-4000-8000-00000000000${index + 1}`);
const messageId = number => `10000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

async function setUser(index, role = 'authenticated') {
  await db.exec(`set role ${role}`);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [users[index] ?? '']);
}

async function call(name, ...args) {
  const parameters = args.map((_, index) => `$${index + 1}`).join(', ');
  return (await db.query(`select public.etut_${name}(${parameters}) as result`, args)).rows[0].result;
}

async function setFirstRoundAge(roomId, seconds, user) {
  await db.exec('reset role');
  await db.query(
    'update public.etut_room_rounds set started_at = clock_timestamp() - make_interval(secs => $2) where room_id = $1 and round_number = 1',
    [roomId, seconds]
  );
  await setUser(user);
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
    [{ tablename: 'etut_rooms' }]
  );

  await setUser(0);
  const room = await call('create_room', 'Ortak Etüt', 'Fizik', 4, 'public', 5, 1);
  const roomId = room.id;
  assert.equal(room.status, 'waiting');
  const waiting = await call('get_round', roomId);
  assert.deepEqual(waiting, { round: 0, startedAt: null, serverNow: waiting.serverNow, workMinutes: 5, breakMinutes: 1 });
  assert.ok(Number.isSafeInteger(waiting.serverNow) && Math.abs(Date.now() - waiting.serverNow) < 2_000);
  assert.deepEqual(await call('get_chat', roomId), { messages: [], blockedUsers: [] });
  await assert.rejects(call('send_message', roomId, 'Hazırım', messageId(1)), /etut_chat_closed/);

  await setUser(-1, 'anon');
  await assert.rejects(call('get_round', roomId), /permission denied/);
  await setUser(-1);
  await assert.rejects(call('get_round', roomId), /etut_auth_required/);
  await setUser(3);
  await assert.rejects(call('get_round', roomId), /etut_room_not_found/);
  await assert.rejects(call('get_chat', roomId), /etut_room_not_found/);
  await assert.rejects(call('start_round', roomId), /etut_room_not_found/);
  await assert.rejects(call('send_message', roomId, 'Üye değil', messageId(1)), /etut_room_not_found/);
  await assert.rejects(call('report_message', roomId, messageId(1)), /etut_room_not_found/);
  await assert.rejects(call('set_chat_block', roomId, users[0], true), /etut_room_not_found/);

  await setUser(1);
  await call('join_room', roomId);
  await assert.rejects(call('start_round', roomId), /etut_host_required/);
  await setUser(2);
  await call('join_room', roomId);
  await setUser(0);
  const started = await call('start_round', roomId);
  assert.deepEqual(started, {
    round: 1, startedAt: started.startedAt, serverNow: started.serverNow, workMinutes: 5, breakMinutes: 1,
  });
  assert.ok(Number.isSafeInteger(started.startedAt) && started.serverNow >= started.startedAt);
  assert.equal((await call('list_rooms'))[0].status, 'focus');
  await assert.rejects(call('start_round', roomId), /etut_round_active/);

  await db.exec('reset role');
  await db.query('update public.etut_rooms set work_minutes = 10, break_minutes = 2 where id = $1', [roomId]);
  await setUser(1);
  const snapshot = await call('get_round', roomId);
  assert.equal(snapshot.startedAt, started.startedAt);
  assert.equal(snapshot.workMinutes, 5);
  assert.equal(snapshot.breakMinutes, 1);
  await assert.rejects(call('send_message', roomId, 'Odak sırasında', messageId(1)), /etut_chat_closed/);

  await setFirstRoundAge(roomId, 300, 0);
  assert.equal((await call('list_rooms'))[0].status, 'break');
  await assert.rejects(call('start_round', roomId), /etut_round_active/);
  await assert.rejects(call('send_message', roomId, ' \t\n ', messageId(1)), /etut_invalid_message/);
  await assert.rejects(call('send_message', roomId, 'a'.repeat(501), messageId(1)), /etut_invalid_message/);
  await assert.rejects(call('send_message', roomId, 'Geçersiz kimlik', null), /etut_invalid_message/);
  await call('send_message', roomId, ' İlk mesaj ', messageId(1));
  await call('send_message', roomId, 'Aynı kimlikle tekrar', messageId(1));
  assert.deepEqual(
    (await call('get_chat', roomId)).messages.map(message => message.body),
    ['İlk mesaj']
  );
  await assert.rejects(call('report_message', roomId, messageId(1)), /etut_message_not_found/);

  await setUser(1);
  await assert.rejects(call('send_message', roomId, 'Çakışan kimlik', messageId(1)), /etut_invalid_message/);
  await call('send_message', roomId, 'İkinci mesaj', messageId(2));
  const { messages } = await call('get_chat', roomId);
  assert.deepEqual(messages.map(message => message.id), [messageId(1), messageId(2)]);
  assert.deepEqual(messages.map(message => message.senderId), users.slice(0, 2));
  assert.ok(messages.every(message => /^Öğrenci [A-F0-9]{8}$/.test(message.senderLabel)));
  assert.ok(messages.every(message => Number.isFinite(Date.parse(message.createdAt))));
  assert.notEqual(messages[0].senderLabel, messages[1].senderLabel);

  await call('report_message', roomId, messageId(1));
  await call('report_message', roomId, messageId(1));
  for (const table of ['etut_room_rounds', 'etut_chat_messages', 'etut_chat_blocks', 'etut_chat_reports']) {
    await assert.rejects(db.query(`select * from public.${table}`), /permission denied/);
    await assert.rejects(db.query(`delete from public.${table}`), /permission denied/);
  }
  await assert.rejects(db.query('select public._etut_latest_round($1)', [roomId]), /permission denied/);
  await db.exec('reset role');
  assert.deepEqual(
    (await db.query('select message_id, reporter_id from public.etut_chat_reports')).rows,
    [{ message_id: messageId(1), reporter_id: users[1] }]
  );

  await setUser(1);
  await assert.rejects(call('set_chat_block', roomId, users[1], true), /etut_invalid_block/);
  await assert.rejects(call('set_chat_block', roomId, users[3], true), /etut_invalid_block/);
  await call('set_chat_block', roomId, users[0], true);
  const blocked = await call('get_chat', roomId);
  assert.deepEqual(blocked.messages.map(message => message.id), [messageId(2)]);
  assert.deepEqual(blocked.blockedUsers, [{ id: users[0], label: messages[0].senderLabel }]);
  await setUser(0);
  const opposite = await call('get_chat', roomId);
  assert.deepEqual(opposite.messages.map(message => message.id), [messageId(1)]);
  assert.deepEqual(opposite.blockedUsers, []);
  const beforeLeave = await call('get_round', roomId);
  await call('leave_room', roomId);
  await assert.rejects(call('get_round', roomId), /etut_room_not_found/);
  await assert.rejects(call('start_round', roomId), /etut_room_not_found/);

  await setUser(2);
  const afterLeave = await call('get_round', roomId);
  assert.equal(afterLeave.startedAt, beforeLeave.startedAt);
  assert.ok(afterLeave.serverNow >= beforeLeave.serverNow);
  assert.deepEqual((await call('get_chat', roomId)).messages.map(message => message.id), [messageId(1), messageId(2)]);

  await setUser(1);
  for (let number = 3; number <= 7; number++) await call('send_message', roomId, 'Mola', messageId(number));
  await assert.rejects(call('send_message', roomId, 'Sınır', messageId(8)), /etut_chat_rate_limited/);
  await db.exec('reset role');
  await db.query(
    "update public.etut_chat_messages set created_at = clock_timestamp() - interval '11 seconds' where sender_id = $1",
    [users[1]]
  );
  await setUser(1);
  await call('send_message', roomId, 'Sınırdan sonra', messageId(8));

  await call('leave_room', roomId);
  const { id: secondRoom } = await call('create_room', 'İkinci Etüt', 'Matematik', 3, 'public', 5, 1);
  await call('start_round', secondRoom);
  await setUser(0);
  await call('join_room', secondRoom);
  await setFirstRoundAge(secondRoom, 300, 0);
  await call('send_message', secondRoom, 'İkinci odada mola', messageId(9));
  await setUser(1);
  const accountBlock = await call('get_chat', secondRoom);
  assert.deepEqual(accountBlock.messages, []);
  assert.deepEqual(accountBlock.blockedUsers, blocked.blockedUsers);

  await setUser(0);
  await call('leave_room', secondRoom);
  await setUser(1);
  await call('set_chat_block', secondRoom, users[0], false);
  assert.deepEqual((await call('get_chat', secondRoom)).blockedUsers, []);
  assert.deepEqual((await call('get_chat', secondRoom)).messages.map(message => message.id), [messageId(9)]);

  await setUser(0);
  await call('join_room', roomId);
  await setFirstRoundAge(roomId, 360, 0);
  assert.equal((await call('list_rooms')).find(item => item.id === roomId).status, 'waiting');
  assert.deepEqual((await call('get_chat', roomId)).messages, []);
  await assert.rejects(call('send_message', roomId, 'Mola bitti', messageId(10)), /etut_chat_closed/);
  await call('send_message', roomId, 'Hâlâ aynı kimlik', messageId(1));
  const nextRound = await call('start_round', roomId);
  assert.equal(nextRound.round, 2);
  assert.equal(nextRound.workMinutes, 10);
  assert.equal(nextRound.breakMinutes, 2);
  assert.deepEqual((await call('get_chat', roomId)).messages, []);

  console.log('PostgreSQL shared rounds, server-gated break chat, membership, moderation, and publication assertions passed');
} finally {
  await db.close();
}
