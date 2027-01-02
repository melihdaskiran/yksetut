import assert from 'node:assert/strict';
import { assertReleaseCheck } from './release-check.mjs';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const baseline = [
  '20261201000100_etut_rooms.sql',
  '20261201000200_etut_sessions.sql',
  '20261201000300_etut_progress.sql',
  '20261203000100_etut_playlist.sql',
  '20261203000200_etut_profiles.sql',
  '20261203000300_etut_admin.sql',
  '20261203000400_etut_room_access.sql',
];
const mfaMigration = '20261207000100_etut_admin_mfa.sql';
const chatMigration = '20261208000300_etut_chat_moderation.sql';
const hideChatMigration = '20261212000100_etut_hide_reviewed_chat.sql';
const db = new PGlite({ extensions: { pgcrypto } });
const fixtureId = (group, n) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const messageId = (n) => fixtureId(2, n);
const [admin, otherAdmin, sender, reporter, otherReporter] = [1, 2, 3, 4, 5].map(n => fixtureId(0, n));
const roomId = fixtureId(1, 1);
const otherRoomId = fixtureId(1, 2);
const roomName = 'Özel matematik';
const cursorTime = '2026-12-01T12:00:00.123456+00:00';
const noResults = { reports: [], nextCursor: null };

function applyMigration(file) {
  return db.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'));
}

async function setAccount(id, aal, role = 'authenticated') {
  await db.exec('set role ' + role);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id ?? '']);
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: id, role, aal })]);
}

async function list(status = 'pending', cursor = {}) {
  return (await db.query('select public.etut_admin_list_chat_reports($1, $2, $3) as result', [
    status, cursor.createdAt ?? null, cursor.id ?? null,
  ])).rows[0].result;
}

async function review(id, decision) {
  return (await db.query('select public.etut_admin_review_chat_report($1, $2) as result', [id, decision])).rows[0].result;
}

async function readChat(id = roomId) {
  return (await db.query('select public.etut_get_chat($1) as result', [id])).rows[0].result;
}

async function roomUpdatedAt(id = roomId) {
  return (await db.query('select to_jsonb(updated_at) as value from public.etut_rooms where id = $1', [id])).rows[0].value;
}

async function assertDenied(error) {
  await assert.rejects(list(), error);
  await assert.rejects(review(messageId(42), 'violation'), error);
}

function messageIds(first, last) {
  return Array.from({ length: first - last + 1 }, (_, index) => messageId(first - index));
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
    grant usage on schema auth to authenticated, anon;
    grant execute on function auth.uid() to authenticated, anon;
  `);
  for (const file of baseline) await applyMigration(file);

  await assert.rejects(applyMigration(chatMigration), /Apply the ETÜT administrator MFA migration/);
  await db.exec('rollback');
  assert.equal((await db.query("select to_regclass('public.etut_chat_report_reviews') as table_name")).rows[0].table_name, null);
  await applyMigration(mfaMigration);
  const adminRpcCheck = readFileSync(new URL('../checks/admin-rpcs.sql', import.meta.url), 'utf8');
  assert.deepEqual((await db.query(adminRpcCheck)).rows, [{ admin_rpcs_match_release: false }]);
  await applyMigration(chatMigration);
  await assertReleaseCheck(db, adminRpcCheck, 'admin_rpcs_match_release', [
    `grant execute on function public.etut_admin_summary() to public`,
    `revoke execute on function public.etut_admin_members(text,integer) from authenticated`,
    `alter function public.etut_admin_set_ban(uuid,boolean) security invoker`,
    `alter function public.etut_admin_review_chat_report(uuid,text) reset search_path`,
    `create function public.etut_admin_log(integer) returns jsonb language sql as $$ select null::jsonb $$`,
    `create or replace function public.etut_admin_log() returns jsonb language plpgsql stable security definer set search_path = '' as $$ begin return null; end; $$`,
  ]);

  for (const [id, email] of [
    [admin, 'admin@example.test'], [otherAdmin, 'other-admin@example.test'], [sender, 'sender@example.test'],
    [reporter, 'reporter@example.test'], [otherReporter, 'other-reporter@example.test'],
  ]) {
    await db.query('insert into auth.users(id, email, email_confirmed_at) values ($1,$2,now())', [id, email]);
  }
  await db.query('insert into public.etut_admins (user_id) values ($1), ($2)', [admin, otherAdmin]);
  await db.query(`
    insert into auth.mfa_factors(user_id,factor_type,status)
    values ($1,'totp','verified'),($2,'totp','verified'),($3,'totp','verified')
  `, [admin, otherAdmin, reporter]);

  await db.query(`
    insert into public.etut_profiles(user_id,username,age,notice_version)
    values ($1,'gonderen',18,'2026-12-03'),($2,'bildiren',18,'2026-12-03'),($3,'diger_ogrenci',18,'2026-12-03')
  `, [sender, reporter, otherReporter]);
  await db.query(`
    insert into public.etut_rooms(id,owner_id,name,subject,capacity,visibility,work_minutes,break_minutes,updated_at)
    values ($1,$2,$3,'Matematik',8,'private',25,5,'2026-12-01T00:00:00Z'),
      ($4,$5,'Başka etüt','Fizik',8,'private',25,5,'2026-12-01T00:00:00Z')
  `, [roomId, sender, roomName, otherRoomId, otherReporter]);
  await db.query(`
    insert into public.etut_room_members(room_id,user_id,seat)
    values ($1,$2,1),($1,$3,2),($4,$5,1)
  `, [roomId, sender, reporter, otherRoomId, otherReporter]);
  await db.query(`
    insert into public.etut_room_rounds(room_id,round_number,started_at,work_minutes,break_minutes)
    values ($1,1,clock_timestamp() - interval '26 minutes',25,5),
      ($2,1,clock_timestamp() - interval '26 minutes',25,5)
  `, [roomId, otherRoomId]);
  await db.query(`
    insert into public.etut_chat_messages(id,room_id,round_number,sender_id,body,created_at)
    select ('20000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, $1, 1, $2,
      'Mesaj ' || i,
      case when i = 43 then '2026-12-01T12:00:00.123458Z'::timestamptz
           when i >= 25 then '2026-12-01T12:00:00.123457Z'::timestamptz
           when i >= 10 then '2026-12-01T12:00:00.123456Z'::timestamptz
           else '2026-12-01T12:00:00.123455Z'::timestamptz end
    from generate_series(1, 43) as i
  `, [roomId, sender]);
  await db.query('insert into public.etut_chat_reports(message_id,reporter_id) select id,$1 from public.etut_chat_messages where id<>$2', [
    reporter, messageId(43),
  ]);
  await db.query('insert into public.etut_chat_reports(message_id,reporter_id) values ($1,$2)', [messageId(42), otherReporter]);
  await db.query(`
    insert into public.etut_chat_messages(id,room_id,round_number,sender_id,body,created_at)
    select ('20000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, $1, 1, $2,
      'Önceki mesaj ' || i, '2026-12-01T11:59:00Z'::timestamptz + i * interval '1 millisecond'
    from generate_series(101, 159) as i
  `, [roomId, reporter]);
  await db.query(`
    insert into public.etut_chat_messages(id,room_id,round_number,sender_id,body,created_at)
    values ($1,$2,1,$3,'Diğer odanın mesajı',clock_timestamp())
  `, [messageId(200), otherRoomId, otherReporter]);

  await setAccount(admin, 'aal2', 'anon');
  await assertDenied(/permission denied/);
  await setAccount(null, 'aal2');
  await assertDenied(/etut_admin_required/);
  await setAccount(reporter, 'aal2');
  await assertDenied(/etut_admin_required/);
  for (const aal of [undefined, 'aal1']) {
    await setAccount(admin, aal);
    await assertDenied(/etut_admin_mfa_required/);
  }

  await setAccount(admin, 'aal2');
  await assert.rejects(db.query('select * from public.etut_chat_report_reviews'), /permission denied/);
  await assert.rejects(db.query('select reporter_id from public.etut_chat_reports'), /permission denied/);
  await assert.rejects(review(messageId(43), 'violation'), /etut_message_not_found/);
  await assert.rejects(review(messageId(100), 'violation'), /etut_message_not_found/);
  await assert.rejects(review(messageId(42), 'other'), /etut_invalid_report_review/);
  await assert.rejects(review(messageId(42), null), /etut_invalid_report_review/);
  await assert.rejects(list('other'), /etut_invalid_report_cursor/);
  await assert.rejects(list(null), /etut_invalid_report_cursor/);
  await assert.rejects(list('pending', { createdAt: cursorTime }), /etut_invalid_report_cursor/);
  await assert.rejects(list('pending', { id: messageId(23) }), /etut_invalid_report_cursor/);

  assert.deepEqual(await list('reviewed'), noResults);
  const first = await list();
  assert.deepEqual(first.reports.map(report => report.messageId), messageIds(42, 23));
  assert.deepEqual(first.nextCursor, { createdAt: cursorTime, id: messageId(23) });
  assert.deepEqual(first.reports[0], {
    messageId: messageId(42),
    message: 'Mesaj 42',
    sentAt: '2026-12-01T12:00:00.123457+00:00',
    roomName,
    senderLabel: first.reports[0].senderLabel,
    reporterCount: 2,
    review: null,
  });
  assert.match(first.reports[0].senderLabel, /^Öğrenci [0-9A-F]{8}$/);
  const serialized = JSON.stringify(first);
  for (const undisclosed of ['@example.test', 'reporterId', 'reviewerId', sender, reporter, otherReporter]) {
    assert.equal(serialized.includes(undisclosed), false);
  }
  const second = await list('pending', first.nextCursor);
  assert.deepEqual(second.reports.map(report => report.messageId), messageIds(22, 3));
  const third = await list('pending', second.nextCursor);
  assert.deepEqual(third.reports.map(report => report.messageId), messageIds(2, 1));
  assert.equal(third.nextCursor, null);

  await setAccount(sender, 'aal1');
  const before = await readChat();
  assert.equal(before.messages.length, 100);
  assert.ok(before.messages.some(message => message.id === messageId(42)));
  assert.ok(before.messages.some(message => message.id === messageId(1)));
  assert.ok(!before.messages.some(message => message.id === messageId(101)));
  await assert.rejects(db.query('select body from public.etut_chat_messages'), /permission denied/);
  await db.exec('reset role');
  const beforeUpdate = await roomUpdatedAt();
  const siblingUpdate = await roomUpdatedAt(otherRoomId);

  await setAccount(admin, 'aal2');
  const historicReview = await review(messageId(1), 'violation');
  await db.exec('reset role');
  const visibilityCheck = readFileSync(new URL('../checks/chat-visibility.sql', import.meta.url), 'utf8');
  assert.deepEqual((await db.query(visibilityCheck)).rows, [{ chat_visibility_matches_release: false }]);
  await applyMigration(hideChatMigration);
  await assertReleaseCheck(db, visibilityCheck, 'chat_visibility_matches_release', [
    'grant execute on function public._etut_notify_chat_violation() to authenticated',
    'grant execute on function public.etut_get_chat(uuid) to anon',
    'alter function public.etut_get_chat(uuid) security invoker',
    'create function public.etut_get_chat() returns jsonb language sql as $$ select null::jsonb $$',
    'alter table public.etut_chat_report_reviews disable trigger etut_notify_chat_violation',
    'drop trigger etut_notify_chat_violation on public.etut_chat_report_reviews',
    `create or replace trigger etut_notify_chat_violation after insert on public.etut_chat_report_reviews
       for each row when (new.decision = 'no_action') execute function public._etut_notify_chat_violation()`,
    `create or replace function public.etut_get_chat(p_room_id uuid) returns jsonb
       language plpgsql security definer set search_path = '' as $$ begin return null; end; $$`,
  ]);
  assert.equal(await roomUpdatedAt(), beforeUpdate);
  await setAccount(sender, 'aal1');
  const afterUpgrade = await readChat();
  assert.equal(afterUpgrade.messages.length, 100);
  assert.ok(!afterUpgrade.messages.some(message => message.id === messageId(1)));
  assert.ok(afterUpgrade.messages.some(message => message.id === messageId(42)));

  await setAccount(admin, 'aal2');
  const firstReview = await review(messageId(42), 'violation');
  assert.deepEqual(firstReview, { decision: 'violation', reviewedAt: firstReview.reviewedAt });
  assert.ok(Number.isFinite(Date.parse(firstReview.reviewedAt)));
  await db.exec('reset role');
  const afterViolation = await roomUpdatedAt();
  assert.notEqual(afterViolation, beforeUpdate);
  assert.equal(await roomUpdatedAt(otherRoomId), siblingUpdate);
  await setAccount(otherAdmin, 'aal2');
  assert.deepEqual(await review(messageId(42), 'no_action'), firstReview);
  for (let n = 41; n >= 22; n--) {
    assert.equal((await review(messageId(n), 'no_action')).decision, 'no_action');
  }
  assert.equal((await review(messageId(41), 'violation')).decision, 'no_action');

  const reviewed = await list('reviewed');
  assert.deepEqual(reviewed.reports.map(report => report.messageId), messageIds(42, 23));
  assert.deepEqual(reviewed.nextCursor, first.nextCursor);
  assert.deepEqual(reviewed.reports[0].review, firstReview);
  assert.equal(reviewed.reports[0].message, 'Mesaj 42');
  assert.equal(reviewed.reports[0].reporterCount, 2);
  assert.equal(reviewed.reports[0].review.reviewerId, undefined);
  const reviewedLast = await list('reviewed', reviewed.nextCursor);
  assert.deepEqual(reviewedLast.reports.map(report => report.messageId), [messageId(22), messageId(1)]);
  assert.deepEqual(reviewedLast.reports[1].review, historicReview);
  assert.equal(reviewedLast.nextCursor, null);
  assert.deepEqual((await list()).reports.map(report => report.messageId), messageIds(21, 2));

  await db.exec('reset role');
  assert.equal(await roomUpdatedAt(), afterViolation);
  for (const member of [sender, reporter]) {
    await setAccount(member, 'aal1');
    const chat = await readChat();
    assert.equal(chat.messages.length, 100);
    assert.ok(chat.messages.some(message => message.id === messageId(101)));
    assert.ok(chat.messages.some(message => message.id === messageId(41)));
    assert.ok(!chat.messages.some(message => message.id === messageId(42)));
    assert.ok(!chat.messages.some(message => message.id === messageId(200)));
  }

  await setAccount(otherReporter, 'aal1');
  await assert.rejects(readChat(), /etut_room_not_found/);
  assert.deepEqual((await readChat(otherRoomId)).messages.map(message => message.id), [messageId(200)]);

  await setAccount(reporter, 'aal1');
  await db.query('select public.etut_set_chat_block($1, $2, true)', [roomId, sender]);
  const blocked = await readChat();
  assert.deepEqual(blocked.blockedUsers.map(user => user.id), [sender]);
  assert.equal(blocked.messages.length, 59);
  assert.ok(blocked.messages.every(message => message.senderId === reporter));

  await db.exec('reset role');
  const audit = (await db.query(`
    select reviewer_id, decision, to_jsonb(reviewed_at) as reviewed_at
    from public.etut_chat_report_reviews where message_id = $1
  `, [messageId(42)])).rows[0];
  assert.deepEqual(audit, { reviewer_id: admin, decision: 'violation', reviewed_at: firstReview.reviewedAt });
  const columns = (await db.query(`
    select column_name from information_schema.columns
    where table_schema = 'public' and table_name = 'etut_chat_report_reviews' order by ordinal_position
  `)).rows.map(row => row.column_name);
  assert.deepEqual(columns, ['message_id', 'decision', 'reviewer_id', 'reviewed_at']);
  await db.query("delete from auth.mfa_factors where user_id=$1 and factor_type='totp'", [otherAdmin]);
  await setAccount(otherAdmin, 'aal2');
  await assertDenied(/etut_admin_mfa_required/);

  console.log('Chat moderation tests passed for MFA, private audit, first decision and filtered room chat.');
} finally {
  await db.close();
}
