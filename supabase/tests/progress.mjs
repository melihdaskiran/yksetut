import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const migrations = [
  '20261201000100_etut_rooms.sql',
  '20261201000200_etut_sessions.sql',
  '20261201000300_etut_progress.sql',
];

const users = Array.from({ length: 8 }, (_, index) => `00000000-0000-4000-8000-00000000000${index + 1}`);
const db = new PGlite({ extensions: { pgcrypto } });

async function setAccount(index) {
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [users[index] ?? '']);
}

async function rpc(name, args = []) {
  const placeholders = args.map((_, index) => `$${index + 1}`).join(', ');
  return (await db.query(`select public.etut_${name}(${placeholders}) as result`, args)).rows[0].result;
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
  `);
  for (const file of migrations) {
    await db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'));
  }
  for (const id of users) {
    await db.query('insert into auth.users (id) values ($1)', [id]);
  }

  await db.exec('set role anon');
  await assert.rejects(rpc('get_progress'), /permission denied/);
  await setAccount(-1);
  await assert.rejects(rpc('get_progress'), /etut_auth_required/);
  await assert.rejects(rpc('set_goal', [30]), /etut_auth_required/);

  await setAccount(0);
  const empty = await rpc('get_progress');
  assert.equal(empty.targetMinutes, 60);
  assert.equal(empty.todayMinutes, 0);
  assert.equal(empty.myRank, null);
  assert.deepEqual(empty.leaderboard, []);
  assert.deepEqual(empty.feedback, []);
  assert.match(empty.weekStart, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal((await rpc('set_goal', [45])).targetMinutes, 45);
  assert.equal((await rpc('get_progress')).targetMinutes, 45);
  await assert.rejects(rpc('set_goal', [4]), /etut_invalid_goal/);
  await assert.rejects(rpc('set_goal', [601]), /etut_invalid_goal/);
  await assert.rejects(db.query('select * from public.etut_daily_goals'), /permission denied/);
  await assert.rejects(db.query('select * from public.etut_round_completions'), /permission denied/);
  await assert.rejects(db.query('select * from public.etut_peer_reviews'), /permission denied/);

  const room = await rpc('create_room', ['Çalışma masası', 'Fizik', 8, 'public', 25, 5]);
  const roundArgs = [room.id, 1];
  await assert.rejects(rpc('get_round_progress', roundArgs), /etut_round_not_found/);
  await setAccount(1);
  await rpc('join_room', [room.id]);
  await setAccount(0);
  await rpc('start_round', [room.id]);
  assert.deepEqual(await rpc('get_round_progress', roundArgs), {
    eligible: false, completed: false, minutes: 0, peers: [],
  });
  await assert.rejects(rpc('complete_round', roundArgs), /etut_round_ineligible/);

  await db.exec('reset role');
  await db.query(`update public.etut_room_rounds
    set started_at = clock_timestamp() - interval '25 minutes 1 millisecond' where room_id = $1`, [room.id]);
  await db.query(`update public.etut_room_members as member
    set joined_at = round.started_at from public.etut_room_rounds as round
    where member.room_id = $1 and member.room_id = round.room_id`, [room.id]);

  await setAccount(2);
  await assert.rejects(rpc('get_round_progress', roundArgs), /etut_room_not_found/);
  await rpc('join_room', [room.id]);
  await assert.rejects(rpc('complete_round', roundArgs), /etut_round_ineligible/);

  await setAccount(0);
  assert.deepEqual(await rpc('complete_round', roundArgs), {
    eligible: true, completed: true, minutes: 25, peers: [],
  });
  assert.equal((await rpc('complete_round', roundArgs)).minutes, 25);
  await assert.rejects(rpc('review_peer', [...roundArgs, users[0], 'on-time']), /etut_invalid_review/);
  await assert.rejects(rpc('review_peer', [...roundArgs, users[1], 'helpful']), /etut_invalid_review/);
  assert.equal((await rpc('get_progress')).todayMinutes, 25);
  assert.equal((await rpc('get_progress')).myPoints, 10);

  await setAccount(1);
  const completed = await rpc('complete_round', roundArgs);
  assert.equal(completed.peers[0].id, users[0]);
  assert.match(completed.peers[0].label, /^Öğrenci /);
  assert.equal(completed.peers[0].reviewed, false);
  await assert.rejects(rpc('review_peer', [...roundArgs, users[0], 'negative']), /etut_invalid_review/);
  await rpc('review_peer', [...roundArgs, users[0], 'helpful']);
  await rpc('review_peer', [...roundArgs, users[0], 'focused']);
  assert.equal((await rpc('get_round_progress', roundArgs)).peers[0].reviewed, true);

  await setAccount(0);
  await rpc('review_peer', [...roundArgs, users[1], 'on-time']);
  const leader = await rpc('get_progress');
  assert.equal(leader.myPoints, 12);
  assert.equal(leader.myRank, 1);
  assert.deepEqual(leader.feedback, [{ tag: 'helpful', count: 1 }]);
  assert.equal(leader.leaderboard[0].isMe, true);
  assert.deepEqual(Object.keys(leader.leaderboard[0]).sort(), ['isMe', 'label', 'points', 'rank']);
  assert.equal(leader.leaderboard[1].points, 10);
  await rpc('set_chat_block', [room.id, users[1], true]);
  assert.deepEqual((await rpc('get_round_progress', roundArgs)).peers, []);
  await setAccount(1);
  await assert.rejects(rpc('review_peer', [...roundArgs, users[0], 'helpful']), /etut_invalid_review/);

  await db.exec('reset role');
  await db.query(`
    insert into public.etut_room_rounds (room_id, round_number, started_at, work_minutes, break_minutes)
    select $1, round, clock_timestamp() - interval '30 minutes', 25, 5
    from generate_series(2, 13) as round
  `, [room.id]);
  await db.query(`
    insert into public.etut_round_completions (room_id, round_number, user_id, credited_minutes, focus_end)
    select $1, round, $2, 25,
      date_trunc('week', clock_timestamp() at time zone 'Europe/Istanbul') at time zone 'Europe/Istanbul'
    from generate_series(2, 13) as round
  `, [room.id, users[0]]);
  for (const user of users.slice(2)) {
    await db.query(`
      insert into public.etut_round_completions (room_id, round_number, user_id, credited_minutes, focus_end)
      values ($1, 2, $2, 25, clock_timestamp())
    `, [room.id, user]);
    await db.query(`
      insert into public.etut_peer_reviews (room_id, round_number, reviewer_id, peer_id, tag)
      values ($1, 2, $2, $3, 'on-time')
    `, [room.id, user, users[0]]);
  }
  await setAccount(0);
  assert.equal((await rpc('get_progress')).myPoints, 110, 'weekly score caps at 100 + 10');
  await assert.rejects(rpc('complete_round', roundArgs), /etut_round_not_found/);

  await db.exec('reset role');
  await db.query(`
    update public.etut_round_completions set focus_end = '2027-01-10T21:00:00Z'
    where room_id = $1 and round_number = 13 and user_id = $2
  `, [room.id, users[0]]);
  async function progressAt(timestamp) {
    const result = await db.query('select public._etut_progress_at($1, $2::timestamptz) as result', [users[0], timestamp]);
    return result.rows[0].result;
  }
  const sunday = await progressAt('2027-01-10T20:59:59Z');
  const monday = await progressAt('2027-01-10T21:00:00Z');
  assert.equal(sunday.weekStart, '2027-01-04');
  assert.equal(sunday.todayMinutes, 0);
  assert.equal(monday.weekStart, '2027-01-11');
  assert.equal(monday.todayMinutes, 25);
  assert.equal(monday.myPoints, 10);

  console.log('PostgreSQL completion eligibility, feedback privacy and deduplication, score caps, and Istanbul time boundaries passed');
} finally {
  await db.close();
}
