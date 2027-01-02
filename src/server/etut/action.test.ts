import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthApiError, AuthInvalidJwtError, AuthRetryableFetchError, AuthSessionMissingError, AuthUnknownError } from '@supabase/supabase-js';
import type { AdminMembers, AdminSummary, ChatReports, ChatReportReview, ModerationEvent } from '@/features/admin/admin-model';
import { privacyNoticeVersion } from '@/features/auth/profile-model';
import type { RoomPlaylist } from '@/features/rooms/playlist-model';
import type { AccountData, ChatFeed, ConnectedRoom, ProgressSummary, RoomDirectory, RoomInvite, RoundProgress, SharedRound } from '@/features/rooms/rooms-contract';
import { runAction } from './action';

const db = vi.hoisted(() => ({
  auth: { getUser: vi.fn(), mfa: { getAuthenticatorAssuranceLevel: vi.fn() } },
  rpc: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/supabase-js', async importOriginal => ({
  ...await importOriginal<typeof import('@supabase/supabase-js')>(),
  createClient: () => db,
}));

const route = 'https://etut.example.test/api/etut';
const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer header.payload.signature' };
const viewerId = '00000000-0000-4000-8000-000000000010';
const otherOwnerId = '00000000-0000-4000-8000-000000000011';
const directoryInput = {
  p_public_created_at: null, p_public_id: null, p_private_created_at: null, p_private_id: null,
};
const emptyPage = { rooms: [], nextCursor: null };
const publicRoom: ConnectedRoom = {
  id: '00000000-0000-4000-8000-000000000020',
  name: 'Açık matematik etüdü',
  subject: 'Matematik',
  capacity: 4,
  participants: 0,
  visibility: 'public',
  workMinutes: 25,
  breakMinutes: 5,
  status: 'waiting',
  occupiedSeats: [],
  ownerId: viewerId,
  mySeat: null,
  inviteToken: null,
};
const ownRoom: ConnectedRoom = {
  ...publicRoom, id: '00000000-0000-4000-8000-000000000021', name: 'Özel matematik etüdü',
  visibility: 'private', inviteToken: 'a'.repeat(48),
};
const guestRoom: ConnectedRoom = {
  ...ownRoom, id: '00000000-0000-4000-8000-000000000022', name: 'Konuk etüdü', ownerId: otherOwnerId,
  occupiedSeats: [2], participants: 1, mySeat: 2, inviteToken: null,
};
const directoryCursor = { id: publicRoom.id, createdAt: '2026-12-08T03:31:44.123456+00:00' };
const fullPage = [...Array.from({ length: 23 }, (_, index) => ({
  ...publicRoom, id: `00000000-0000-4000-8000-${String(index + 100).padStart(12, '0')}`,
})), publicRoom];
const roomDirectory: RoomDirectory = {
  publicPage: { rooms: fullPage, nextCursor: directoryCursor },
  privatePage: { rooms: [ownRoom], nextCursor: null },
  activeRoom: guestRoom,
};
const inviteInput = { p_token: 'b'.repeat(48) };
const roomInvite: RoomInvite = {
  id: guestRoom.id, name: guestRoom.name, subject: guestRoom.subject, capacity: guestRoom.capacity, requiresPassword: true,
};
const roomInput = { p_room_id: guestRoom.id };
const activeRound: SharedRound = {
  round: 2, startedAt: 1_796_725_891_234, serverNow: 1_796_725_921_234, workMinutes: 25, breakMinutes: 5,
};
const idleRound: SharedRound = { ...activeRound, round: 0, startedAt: null };
const roomPlaylist: RoomPlaylist = {
  tracks: [
    { id: '00000000-0000-4000-8000-000000000040', provider: 'youtube', mediaId: 'LocalYtb001', title: 'Deneme parçası' },
    { id: '00000000-0000-4000-8000-000000000041', provider: 'spotify', mediaId: 'ExampleTrack0000000000', title: 'İkinci deneme' },
  ],
  selectedId: '00000000-0000-4000-8000-000000000040',
  startedAt: activeRound.startedAt,
  serverNow: activeRound.serverNow,
};
const chatMessage: ChatFeed['messages'][number] = {
  id: '00000000-0000-4000-8000-000000000030', senderId: otherOwnerId, senderLabel: 'Öğrenci 0123ABCD',
  body: 'Mola notu ☕', createdAt: directoryCursor.createdAt,
};
const blockedUser = { id: '00000000-0000-4000-8000-000000000031', label: 'Öğrenci 4567ABCD' };
const seatedOwnRoom: ConnectedRoom = { ...ownRoom, participants: 1, occupiedSeats: [1], mySeat: 1 };
const createInput = {
  p_name: ownRoom.name, p_subject: ownRoom.subject, p_capacity: 4, p_visibility: 'private',
  p_work_minutes: 25, p_break_minutes: 5, p_password: 'sample password',
};
const joinInput = { p_room_id: null, p_seat: null, p_invite_token: 'c'.repeat(48), p_password: 'sample password' };
const reportListInput = { p_status: 'reviewed', p_before_created_at: null, p_before_id: null };
const reportReviewInput = { p_message_id: chatMessage.id, p_decision: 'no_action' };
const savedReview: ChatReportReview = { decision: 'violation', reviewedAt: '2026-12-08T06:31:44.102030+03:00' };
const report: ChatReports['reports'][number] = {
  messageId: chatMessage.id, message: chatMessage.body, sentAt: chatMessage.createdAt, roomName: guestRoom.name,
  senderLabel: chatMessage.senderLabel, reporterCount: 2, review: savedReview,
};
const reportPage = [
  ...Array.from({ length: 19 }, (_, i) => ({ ...report, messageId: '00000000-0000-4000-8000-0000000000' + (99 - i) })),
  report,
];
const reportCursor = { createdAt: report.sentAt, id: report.messageId };
const memberListInput = { p_search: '', p_offset: 25 };
const adminSummary: AdminSummary = { members: 32, verifiedMembers: 27, bannedMembers: 1, rooms: 4, occupiedSeats: 2, reports: 0 };
const adminMembers: AdminMembers = {
  total: 32,
  members: [
    {
      id: otherOwnerId, email: null, username: null, createdAt: null,
      verified: false, bannedAt: null, isAdmin: false,
    },
    {
      id: '00000000-0000-4000-8000-000000000032', email: 'member@example.test', username: 'ogrenci', createdAt: directoryCursor.createdAt,
      verified: true, bannedAt: savedReview.reviewedAt, isAdmin: false,
    },
  ],
};
const moderationEvent: ModerationEvent = {
  id: 31, admin: null, member: 'member@example.test', banned: true, occurredAt: savedReview.reviewedAt,
};
const secondModerationEvent: ModerationEvent = { ...moderationEvent, id: 30, admin: 'admin@example.test', member: null };
const accountDataAction = 'get-account-data';
const completedRound = { focusEndedAt: '2026-12-09T10:25:00+00:00', creditedMinutes: 25 };
const populatedAccountData = {
  email: 'student@example.test',
  createdAt: '2026-12-09T09:30:00.123456+00:00',
  profile: {
    username: 'ogrenci',
    age: 17,
    noticeVersion: '2026-12-03',
    acknowledgedAt: '2026-12-09T09:35:00+00:00',
  },
  dailyGoalMinutes: 60,
  completedRounds: [completedRound],
} satisfies AccountData;
const studentProfile = { ...populatedAccountData.profile, acknowledgedAt: savedReview.reviewedAt };
const completeProfileInput = { p_username: studentProfile.username, p_age: studentProfile.age, p_notice_version: privacyNoticeVersion };
const progressEntry = { rank: 1, label: 'Öğrenci 0123ABCD', points: 20, isMe: false };
const progressFeedback = { tag: 'helpful', count: 2 } as const;
const progressSummary: ProgressSummary = {
  targetMinutes: 60, todayMinutes: 0, weekStart: '2026-12-07', myRank: null, myPoints: 0,
  leaderboard: [progressEntry], feedback: [progressFeedback],
};
const goalInput = { p_target_minutes: 90 };
const updatedProgress = { ...progressSummary, targetMinutes: goalInput.p_target_minutes };
const roundInput = { p_room_id: guestRoom.id, p_round: 1 };
const progressPeer = { id: otherOwnerId, label: 'Öğrenci 4567ABCD', reviewed: false };
const roundProgress: RoundProgress = { eligible: true, completed: true, minutes: 25, peers: [progressPeer] };

function request(body = '{}', overrides?: HeadersInit, action = 'list-rooms') {
  return new Request(`${route}/${action}`, { method: 'POST', body, headers: { ...headers, ...overrides } });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://etut.example.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
  db.auth.getUser.mockResolvedValue({
    data: { user: { id: viewerId, factors: [{ factor_type: 'totp', status: 'verified' }] } }, error: null,
  });
  db.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({ data: { currentLevel: 'aal1' }, error: null });
});
afterEach(() => vi.unstubAllEnvs());

it('rejects an unknown operation and a foreign browser origin before doing any database work', async () => {
  expect((await runAction(request(), 'constructor')).status).toBe(404);
  expect((await runAction(request('{}', { Origin: 'https://other.example.test' }), 'list-rooms')).status).toBe(403);
  expect(db.auth.getUser).not.toHaveBeenCalled();
  expect(db.rpc).not.toHaveBeenCalled();
});

it.each([
  { site: 'cross-site', origin: undefined },
  { site: 'same-site', origin: 'https://etut.example.test' },
  { site: 'none', origin: 'https://etut.example.test' },
  { site: 'same-origin', origin: 'https://other.example.test' },
  { site: 'same-origin', origin: '' },
])('rejects incompatible browser metadata ($site, $origin) before reading the body', async ({ site, origin }) => {
  const input = request('{}', { 'Sec-Fetch-Site': site });
  if (origin !== undefined) input.headers.set('Origin', origin);

  const response = await runAction(input, 'list-rooms');

  expect(response.status).toBe(403);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_origin_forbidden' } });
  expect(input.bodyUsed).toBe(false);
  expect(db.auth.getUser).not.toHaveBeenCalled();
  expect(db.rpc).not.toHaveBeenCalled();
});

it('matches the public request origin behind the Next.js listener', async () => {
  const forwarded = new Request('http://localhost:3100/api/etut/list-rooms', {
    method: 'POST', body: '{}',
    headers: {
      ...headers, Host: 'etut.example.test', Origin: 'https://etut.example.test',
      'X-Forwarded-Proto': 'https', 'Sec-Fetch-Site': 'same-origin',
    },
  });
  db.rpc.mockResolvedValueOnce({ data: [], error: null });
  expect((await runAction(forwarded, 'list-rooms')).status).toBe(200);
  const crossOrigin = request('{}', { Host: 'etut.example.test, other.example.test', Origin: 'https://other.example.test' });
  expect((await runAction(crossOrigin, 'list-rooms')).status).toBe(403);
});

it('requires JSON, a bounded body and the exact argument shape', async () => {
  expect((await runAction(request('{}', { 'Content-Type': 'text/plain' }), 'list-rooms')).status).toBe(415);
  expect((await runAction(request(' '.repeat(8_193)), 'list-rooms')).status).toBe(413);
  expect((await runAction(request('{'), 'list-rooms')).status).toBe(400);
  expect((await runAction(request('{"p_user_id":"someone-else"}'), 'list-rooms')).status).toBe(400);
  expect(db.auth.getUser).not.toHaveBeenCalled();
});

it('returns an uncached deadline response before authenticating an unfinished request', async () => {
  vi.useFakeTimers();
  const options = { method: 'POST', body: new ReadableStream(), headers, duplex: 'half' };
  try {
    const result = runAction(new Request(`${route}/list-rooms`, options), 'list-rooms');
    await vi.advanceTimersByTimeAsync(10_000);
    const response = await result;

    expect(response.status).toBe(408);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ data: null, error: { message: 'etut_invalid_request' } });
    expect(db.auth.getUser).not.toHaveBeenCalled();
    expect(db.rpc).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it('does not accept an unverified session even when it supplies a bearer token', async () => {
  db.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
  expect((await runAction(request(), 'list-rooms')).status).toBe(401);
  expect(db.rpc).not.toHaveBeenCalled();
});

const authFailureCases = [
  { reason: 'missing session', error: new AuthSessionMissingError(), status: 401 },
  { reason: 'invalid JWT', error: new AuthInvalidJwtError('Invalid token details'), status: 401 },
  { reason: 'expired session', error: new AuthApiError('Token expired', 400, 'session_expired'), status: 401 },
  { reason: 'legacy unauthorized session', error: new AuthApiError('Unauthorized', 401, undefined), status: 401 },
  { reason: 'unreachable Auth', error: new AuthRetryableFetchError('Internal network details', 0), status: 503 },
  { reason: 'unavailable Auth', error: new AuthRetryableFetchError('Internal infrastructure details', 503), status: 503 },
  { reason: 'rate-limited Auth', error: new AuthApiError('Internal rate limit details', 429, 'over_request_rate_limit'), status: 503 },
  { reason: 'timed-out Auth', error: new AuthApiError('Internal timeout details', 408, 'request_timeout'), status: 503 },
  { reason: 'malformed Auth response', error: new AuthUnknownError('Internal parse details', null), status: 503 },
];

it.each(authFailureCases)('fails closed for $reason on room and administrator requests', async ({ error, status }) => {
  db.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error });
  db.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({ data: null, error });
  const message = status === 401 ? 'etut_auth_required' : 'etut_api_unavailable';

  for (const action of ['list-rooms', 'admin-summary']) {
    const response = await runAction(request('{}', undefined, action), action);
    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toBe('Authorization');
    expect(await response.json()).toEqual({ data: null, error: { message } });
  }
  expect(db.rpc).not.toHaveBeenCalled();
});

it('fails closed when Auth rejects the request rather than returning a result', async () => {
  db.auth.mfa.getAuthenticatorAssuranceLevel.mockRejectedValueOnce(new Error('Internal SDK failure'));
  const response = await runAction(request('{}', undefined, 'admin-summary'), 'admin-summary');
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
  expect(db.rpc).not.toHaveBeenCalled();
});

it('accepts a full directory cursor at database precision and rejects an incomplete pair', async () => {
  const cursor = {
    p_public_created_at: '2026-12-08T03:31:44.123456+00:00',
    p_public_id: '00000000-0000-4000-8000-000000000001',
    p_private_created_at: null,
    p_private_id: null,
  };
  expect((await runAction(request(JSON.stringify({ ...cursor, p_public_id: null })), 'list-room-directory')).status).toBe(400);
  expect(db.rpc).not.toHaveBeenCalled();

  db.rpc.mockResolvedValueOnce({ data: { publicPage: emptyPage, privatePage: emptyPage, activeRoom: null }, error: null });
  const response = await runAction(request(JSON.stringify(cursor)), 'list-room-directory');
  expect(response.status).toBe(200);
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_list_room_directory', cursor);
});

const missingRpc = {
  status: 404, error: { code: 'PGRST202', message: 'Missing database function details' }, data: null,
};

function requestDirectory(input: object = directoryInput) {
  const action = 'list-room-directory';
  return runAction(request(JSON.stringify(input), undefined, action), action);
}

it('uses the verified account’s existing list when the first page RPC is missing', async () => {
  db.rpc.mockResolvedValueOnce(missingRpc).mockResolvedValueOnce({
    data: [
      { ...publicRoom, inviteToken: 'c'.repeat(48), ownerEmail: 'redact@example.test' },
      { ...ownRoom, passwordHash: 'private' },
      { ...guestRoom, inviteToken: 'd'.repeat(48) },
    ],
    error: null,
  });
  const response = await requestDirectory();
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Authorization');
  expect(await response.json()).toEqual({
    data: { ...roomDirectory, publicPage: { rooms: [publicRoom], nextCursor: null } }, error: null,
  });
  expect(db.rpc.mock.calls).toEqual([['etut_list_room_directory', directoryInput], ['etut_list_rooms']]);
});

it.each([
  { name: 'empty list', rooms: [], activeRoom: null },
  { name: 'seat in an owned room', rooms: [seatedOwnRoom], activeRoom: seatedOwnRoom },
])('handles a legacy $name without losing membership', async ({ rooms, activeRoom }) => {
  db.rpc.mockResolvedValueOnce(missingRpc).mockResolvedValueOnce({ data: rooms, error: null });
  expect(await (await requestDirectory()).json()).toEqual({
    data: { publicPage: emptyPage, privatePage: { rooms, nextCursor: null }, activeRoom }, error: null,
  });
});

it.each([
  { status: 403, code: 'P0001', message: 'etut_member_banned', expected: 403 },
  { status: 404, code: 'PGRST205', message: 'Other database object', expected: 400 },
  { status: 503, code: 'PGRST202', message: 'Temporary interruption', expected: 503 },
])('does not try another room query on $status / $code', async ({ status, code, message, expected }) => {
  db.rpc.mockResolvedValueOnce({ data: null, status, error: { code, message } });
  expect((await requestDirectory()).status).toBe(expected);
  expect(db.rpc).toHaveBeenCalledTimes(1);
});

it.each(['public', 'private'])('never resets a %s cursor when the directory is missing', async scope => {
  db.rpc.mockResolvedValueOnce(missingRpc);
  const response = await requestDirectory({
    ...directoryInput, [`p_${scope}_created_at`]: directoryCursor.createdAt, [`p_${scope}_id`]: directoryCursor.id,
  });
  expect(response.status).toBe(503);
  expect(db.rpc).toHaveBeenCalledTimes(1);
});

it('respects an access denial from the legacy list', async () => {
  db.rpc.mockResolvedValueOnce(missingRpc)
    .mockResolvedValueOnce({ data: null, status: 400, error: { message: 'etut_member_banned' } });
  const response = await requestDirectory();
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_member_banned' } });
});

it.each([
  { name: 'a nonmember private room', data: [{ ...guestRoom, mySeat: null }] },
  { name: 'a duplicate room', data: [publicRoom, publicRoom] },
  { name: 'two active rooms', data: [seatedOwnRoom, guestRoom] },
  { name: 'malformed data', data: {} },
  { name: 'too many entries', data: Array(50).fill(publicRoom) },
  { name: 'more than one public page', data: Array.from({ length: 25 }, (_, i) => ({
    ...publicRoom, id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
  })) },
])('withholds a legacy directory containing $name', async ({ data }) => {
  db.rpc.mockResolvedValueOnce(missingRpc).mockResolvedValueOnce({ data, error: null });
  const response = await requestDirectory();
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
});

it('projects the verified viewer’s room directory and withholds tokens outside owned private rooms', async () => {
  const action = 'list-room-directory';
  db.rpc.mockResolvedValueOnce({
    data: {
      ...roomDirectory,
      publicPage: {
        rooms: fullPage.map(room => ({ ...room, inviteToken: 'b'.repeat(48), ownerEmail: 'owner@example.test' })),
        nextCursor: { ...directoryCursor, ownerEmail: 'owner@example.test' },
        internalNotes: 'sample notes',
      },
      privatePage: { rooms: [{ ...ownRoom, passwordHash: 'sample verifier' }], nextCursor: null },
      activeRoom: { ...guestRoom, inviteToken: 'c'.repeat(48), memberEmails: ['member@example.test'] },
      debug: 'sample diagnostic',
    },
    error: null,
  });

  const response = await runAction(request(JSON.stringify(directoryInput), undefined, action), action);

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Authorization');
  expect(await response.json()).toEqual({ data: roomDirectory, error: null });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_list_room_directory', directoryInput);
});

it.each([
  { time: '2026-12-08T06:31:44.123457+03:00', suffix: '001', status: 200 },
  { time: '2026-12-08T03:31:44.123455Z', suffix: '099', status: 503 },
  { time: '2026-12-08T06:31:44.123456+03:00', suffix: '021', status: 200 },
  { time: '2026-12-08T03:31:44.123456Z', suffix: '019', status: 503 },
  { time: '2026-12-08T03:31:44.1234567Z', suffix: '021', status: 400 },
])('compares room cursors in database order at $time with id $suffix', async ({ time, suffix, status }) => {
  if (status !== 400) db.rpc.mockResolvedValueOnce({ data: roomDirectory, error: null });
  const response = await requestDirectory({
    ...directoryInput, p_public_created_at: time, p_public_id: '00000000-0000-4000-8000-000000000' + suffix,
  });
  expect(response.status).toBe(status);
  if (status === 400) expect(db.rpc).not.toHaveBeenCalled();
  if (status === 503) expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
});

it('does not accept a newer private continuation even when the public page is valid', async () => {
  const rooms = fullPage.map((room, i) => ({
    ...ownRoom, id: '00000000-0000-4000-8000-000000000' + (300 + i),
  }));
  const privatePage = { rooms, nextCursor: { ...directoryCursor, id: rooms[23].id } };
  db.rpc.mockResolvedValueOnce({ data: { ...roomDirectory, privatePage }, error: null });
  const response = await requestDirectory({
    ...directoryInput, p_private_created_at: '2026-12-08T03:31:44.123Z', p_private_id: ownRoom.id,
  });
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
});

it.each(['public', 'private'])('rejects a %s page that repeats the requested cursor', async scope => {
  db.rpc.mockResolvedValueOnce({ data: roomDirectory, error: null });
  const response = await requestDirectory({
    ...directoryInput,
    [`p_${scope}_created_at`]: directoryCursor.createdAt,
    [`p_${scope}_id`]: scope === 'public' ? fullPage[0].id : ownRoom.id,
  });
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
  expect(db.rpc).toHaveBeenCalledTimes(1);
});

it.each([
  { description: 'a cursor on an incomplete page', page: { publicPage: { rooms: [publicRoom], nextCursor: directoryCursor } } },
  { description: 'a cursor pointing to a different room', page: { publicPage: { rooms: fullPage, nextCursor: { ...directoryCursor, id: ownRoom.id } } } },
  { description: 'a room on both pages', page: { privatePage: { rooms: [{ ...ownRoom, id: publicRoom.id }], nextCursor: null } } },
  { description: 'a second membership', page: { privatePage: { rooms: [seatedOwnRoom], nextCursor: null } } },
  { description: 'a missing active room', page: { privatePage: { rooms: [seatedOwnRoom], nextCursor: null }, activeRoom: null } },
  { description: 'different tokens for the same room', page: {
    privatePage: { rooms: [seatedOwnRoom], nextCursor: null }, activeRoom: { ...seatedOwnRoom, inviteToken: 'd'.repeat(48) },
  } },
  { description: 'a malformed room', page: { publicPage: { rooms: [{ ...publicRoom, capacity: '4' }], nextCursor: null } } },
  { description: 'a private room in the public page', page: { publicPage: { rooms: [ownRoom], nextCursor: null } } },
  { description: 'another owner’s private room in the private page', page: { privatePage: { rooms: [guestRoom], nextCursor: null } } },
  { description: 'an active room without a reserved seat', page: { activeRoom: { ...guestRoom, mySeat: null } } },
])('withholds the directory containing $description', async ({ page }) => {
  const action = 'list-room-directory';
  db.rpc.mockResolvedValueOnce({ data: { ...roomDirectory, ...page }, error: null });

  const response = await runAction(request(JSON.stringify(directoryInput), undefined, action), action);

  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
});

it.each([
  {
    description: 'the five public fields of a valid invite',
    value: { ...roomInvite, ownerEmail: 'owner@example.test', passwordHash: 'sample verifier' },
    expected: roomInvite,
  },
  { description: 'null for an unavailable invite', value: null, expected: null },
])('returns $description', async ({ value, expected }) => {
  const action = 'get-invite';
  db.rpc.mockResolvedValueOnce({ data: value, error: null });

  const response = await runAction(request(JSON.stringify(inviteInput), undefined, action), action);

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: expected, error: null });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_get_invite', inviteInput);
});

it('removes blocked content before sending the feed to the browser, regardless of ID casing', async () => {
  const blocked = { ...blockedUser, id: 'beabcdef-aaaa-4000-8000-000000000031' };
  const hidden = { ...chatMessage, senderId: blocked.id.toUpperCase(), id: blockedUser.id, body: 'hidden' };
  db.rpc.mockResolvedValueOnce({ data: { messages: [hidden, chatMessage], blockedUsers: [blocked] }, error: null });
  const response = await runAction(request(JSON.stringify(roomInput), undefined, 'get-chat'), 'get-chat');
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: { messages: [chatMessage], blockedUsers: [blocked] }, error: null });
});

it.each([
  { messages: [chatMessage, chatMessage], blockedUsers: [] },
  { messages: [], blockedUsers: [blockedUser, blockedUser] },
  { messages: [{ ...chatMessage, body: 'a'.repeat(501) }], blockedUsers: [] },
])('rejects duplicate chat entries and oversized message bodies', async data => {
  db.rpc.mockResolvedValueOnce({ data, error: null });
  const response = await runAction(request(JSON.stringify(roomInput), undefined, 'get-chat'), 'get-chat');
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
});

it('checks the chat character limit before contacting Supabase and accepts 500 Unicode symbols', async () => {
  const send = (body: string) => runAction(request(JSON.stringify({
    ...roomInput, p_message_id: chatMessage.id, p_body: body,
  }), undefined, 'send-message'), 'send-message');
  for (const invalid of ['   ', 'a'.repeat(501), '🌙'.repeat(499) + 'ab']) {
    expect((await send(invalid)).status).toBe(400);
  }
  expect(db.auth.getUser).not.toHaveBeenCalled();
  expect(db.rpc).not.toHaveBeenCalled();
  db.rpc.mockResolvedValueOnce({ data: null, error: null });
  expect((await send('🌙'.repeat(500))).status).toBe(200);
});

it('projects only the declared message and blocked-user fields from a chat feed', async () => {
  const action = 'get-chat';
  db.rpc.mockResolvedValueOnce({
    data: {
      messages: [{ ...chatMessage, senderEmail: 'sender@example.test', moderationNote: 'sample note' }],
      blockedUsers: [{ ...blockedUser, email: 'blocked@example.test' }],
      internalTicket: 'sample ticket',
    },
    error: null,
  });

  const response = await runAction(request(JSON.stringify(roomInput), undefined, action), action);

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: { messages: [chatMessage], blockedUsers: [blockedUser] }, error: null });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_get_chat', roomInput);
});

it.each([
  { action: 'get-round', rpc: 'etut_get_round', result: idleRound },
  { action: 'get-round', rpc: 'etut_get_round', result: activeRound },
  { action: 'start-round', rpc: 'etut_start_round', result: activeRound },
])('projects $action round $result.round and preserves the server clock', async ({ action, rpc, result }) => {
  db.rpc.mockResolvedValueOnce({ data: { ...result, ownerEmail: 'owner@example.test' }, error: null });

  const response = await runAction(request(JSON.stringify(roomInput), undefined, action), action);

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: result, error: null });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith(rpc, roomInput);
});

it.each([
  { provider: 'youtube', mediaId: 'LocalVideo12', title: 'Video' },
  { provider: 'youtube', mediaId: 'LocalVideo1', title: '  \t ' },
  { provider: 'spotify', mediaId: 'LocalVideo1', title: 'Parça' },
  { provider: 'spotify', mediaId: 'a'.repeat(21) + '_', title: 'Parça' },
  { provider: 'spotify', mediaId: 'a'.repeat(22), title: 'a'.repeat(81) },
])('rejects mismatched $provider links and invalid titles before authentication', async ({ provider, mediaId, title }) => {
  const input = { ...roomInput, p_provider: provider, p_media_id: mediaId, p_title: title };
  const response = await runAction(request(JSON.stringify(input), undefined, 'add-track'), 'add-track');
  expect(response.status).toBe(400);
  expect(db.auth.getUser).not.toHaveBeenCalled();
  expect(db.rpc).not.toHaveBeenCalled();
});

it('trims a Spotify title and counts Unicode characters like the database', async () => {
  const input = { ...roomInput, p_provider: 'spotify', p_media_id: 'a'.repeat(22), p_title: '🌙'.repeat(80) };
  db.rpc.mockResolvedValueOnce({ data: null, error: null });
  const body = JSON.stringify({ ...input, p_title: `  ${input.p_title}  ` });
  expect((await runAction(request(body, undefined, 'add-track'), 'add-track')).status).toBe(200);
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_add_track', input);
});

it.each([
  { tracks: [roomPlaylist.tracks[0], { ...roomPlaylist.tracks[1], id: roomPlaylist.selectedId }] },
  { tracks: [roomPlaylist.tracks[0], { ...roomPlaylist.tracks[0], id: roomPlaylist.tracks[1].id }] },
  { startedAt: roomPlaylist.serverNow + 1 },
  { startedAt: -1 },
])('withholds ambiguous queues and invalid playback clocks', async invalid => {
  db.rpc.mockResolvedValueOnce({ data: { ...roomPlaylist, ...invalid }, error: null });
  const response = await runAction(request(JSON.stringify(roomInput), undefined, 'get-playlist'), 'get-playlist');
  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
});

it.each([
  roomPlaylist,
  { ...roomPlaylist, tracks: [], selectedId: null, startedAt: null },
])('projects ordered playlist entries and their selection', async playlist => {
  db.rpc.mockResolvedValueOnce({
    data: { ...playlist, roomOwner: viewerId, tracks: playlist.tracks.map(track => ({ ...track, addedBy: viewerId })) },
    error: null,
  });

  const response = await runAction(request(JSON.stringify(roomInput), undefined, 'get-playlist'), 'get-playlist');

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: playlist, error: null });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_get_playlist', roomInput);
});

it.each([
  { action: 'get-round', input: roomInput, value: { ...activeRound, startedAt: null } },
  { action: 'start-round', input: roomInput, value: idleRound },
  { action: 'get-playlist', input: roomInput, value: { ...roomPlaylist, tracks: [] } },
  { action: 'get-playlist', input: roomInput, value: { ...roomPlaylist, startedAt: null } },
  {
    action: 'get-playlist', input: roomInput,
    value: { ...roomPlaylist, tracks: [{ ...roomPlaylist.tracks[0], mediaId: 'wrong-provider-id' }] },
  },
  { action: 'rotate-room-invite', input: { ...roomInput, p_expected_token: inviteInput.p_token }, value: { token: 'c'.repeat(48) } },
])('withholds an invalid $action response', async ({ action, input, value }) => {
  db.rpc.mockResolvedValueOnce({ data: value, error: null });

  const response = await runAction(request(JSON.stringify(input), undefined, action), action);

  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
});

it.each(['get-round', 'get-playlist'])('preserves a membership denial for %s', async action => {
  db.rpc.mockResolvedValueOnce({ data: null, error: { message: 'etut_room_not_found' } });

  const response = await runAction(request(JSON.stringify(roomInput), undefined, action), action);

  expect(response.status).toBe(400);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_room_not_found' } });
});

it.each([
  { action: 'leave-room', input: roomInput },
  { action: 'send-message', input: { ...roomInput, p_message_id: chatMessage.id, p_body: chatMessage.body } },
  { action: 'report-message', input: { ...roomInput, p_message_id: chatMessage.id } },
  { action: 'set-chat-block', input: { ...roomInput, p_user_id: otherOwnerId, p_blocked: true } },
  { action: 'add-track', input: { ...roomInput, p_provider: 'youtube', p_media_id: 'LocalYtb001', p_title: 'Deneme' } },
  { action: 'select-track', input: { ...roomInput, p_track_id: roomPlaylist.selectedId } },
  { action: 'remove-track', input: { ...roomInput, p_track_id: roomPlaylist.selectedId } },
])('acknowledges $action without forwarding a database payload', async ({ action, input }) => {
  db.rpc.mockResolvedValueOnce({ data: { roomId: guestRoom.id, userId: viewerId }, error: null });

  const response = await runAction(request(JSON.stringify(input), undefined, action), action);

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: null, error: null });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith(`etut_${action.replaceAll('-', '_')}`, input);
});

it.each([
  { action: 'get-invite', input: inviteInput, value: { ...roomInvite, requiresPassword: 'true' } },
  { action: 'get-invite', input: inviteInput, value: { ...roomInvite, name: ' 🌙 ' } },
  { action: 'get-invite', input: inviteInput, value: { ...roomInvite, subject: 'A'.repeat(81) } },
  { action: 'get-invite', input: inviteInput, value: { ...roomInvite, subject: '  ' } },
  { action: 'get-chat', input: roomInput, value: { messages: [{ ...chatMessage, body: 42 }], blockedUsers: [blockedUser] } },
])('returns an uncached service error for a malformed $action response', async ({ action, input, value }) => {
  db.rpc.mockResolvedValueOnce({ data: value, error: null });

  const response = await runAction(request(JSON.stringify(input), undefined, action), action);

  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Authorization');
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
});

it('rejects an account data request without authentication or with an account selector', async () => {
  const unauthenticated = request('{}', undefined, accountDataAction);
  unauthenticated.headers.delete('Authorization');
  const authDenied = await runAction(unauthenticated, accountDataAction);
  expect(authDenied.status).toBe(401);
  expect(await authDenied.json()).toEqual({ data: null, error: { message: 'etut_auth_required' } });

  const payload = JSON.stringify({ p_user_id: '6c9ed991-9ae5-4d15-b42b-c9209f1f8d90' });
  const invalid = await runAction(request(payload, undefined, accountDataAction), accountDataAction);
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toEqual({ data: null, error: { message: 'etut_invalid_request' } });
  expect(db.auth.getUser).not.toHaveBeenCalled();
  expect(db.rpc).not.toHaveBeenCalled();
});

it('returns private uncached account data for a verified session', async () => {
  const accountData: AccountData = {
    email: 'student@example.test',
    createdAt: '2026-12-09T09:30:00.123456+00:00',
    profile: null,
    dailyGoalMinutes: null,
    completedRounds: [],
  };
  db.rpc.mockResolvedValueOnce({ data: accountData, error: null });

  const response = await runAction(request('{}', undefined, accountDataAction), accountDataAction);

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Authorization');
  expect(await response.json()).toEqual({ data: accountData, error: null });
  expect(db.auth.getUser).toHaveBeenCalledExactlyOnceWith('header.payload.signature');
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_get_account_data', {});
});

it('returns only the declared account data fields at each level', async () => {
  db.rpc.mockResolvedValueOnce({
    data: {
      ...populatedAccountData,
      raw_user_meta_data: { provider: 'email' },
      profile: { ...populatedAccountData.profile, userId: 'learner-1' },
      completedRounds: [{ ...completedRound, roomId: 'room-1' }],
    },
    error: null,
  });

  const response = await runAction(request('{}', undefined, accountDataAction), accountDataAction);

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ data: populatedAccountData, error: null });
});

it.each([
  { caseName: 'missing data', data: null },
  { caseName: 'invalid profile', data: { ...populatedAccountData, profile: { username: 'ogrenci' } } },
  {
    caseName: 'invalid round',
    data: { ...populatedAccountData, completedRounds: [{ ...completedRound, creditedMinutes: '25' }] },
  },
  {
    caseName: 'more than 100 rounds',
    data: { ...populatedAccountData, completedRounds: Array.from({ length: 101 }, () => completedRound) },
  },
])('withholds the account data response for $caseName', async ({ data }) => {
  db.rpc.mockResolvedValueOnce({ data, error: null });

  const response = await runAction(request('{}', undefined, accountDataAction), accountDataAction);

  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Authorization');
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
});

it.each([
  { action: 'get-profile', rpc: 'etut_get_profile', input: {}, result: studentProfile },
  { action: 'complete-profile', rpc: 'etut_complete_profile', input: completeProfileInput, result: studentProfile },
])('returns only declared $action fields with the recorded acknowledgement timestamp', async ({ action, rpc, input, result }) => {
  db.rpc.mockResolvedValueOnce({ data: { ...result, userId: viewerId, email: 'student@example.test' }, error: null });

  const response = await runAction(request(JSON.stringify(input), undefined, action), action);

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: result, error: null });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith(rpc, input);
});

it('preserves a missing profile when reading an account that has not completed registration', async () => {
  db.rpc.mockResolvedValueOnce({ data: null, error: null });

  const response = await runAction(request('{}', undefined, 'get-profile'), 'get-profile');

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: null, error: null });
});

it.each([
  { action: 'get-progress', rpc: 'etut_get_progress', input: {}, result: progressSummary },
  { action: 'set-goal', rpc: 'etut_set_goal', input: goalInput, result: updatedProgress },
])('projects $action, retaining the week date and nullable personal rank', async ({ action, rpc, input, result }) => {
  db.rpc.mockResolvedValueOnce({
    data: {
      ...result,
      userId: viewerId,
      leaderboard: [{ ...progressEntry, userId: otherOwnerId, email: 'peer@example.test' }],
      feedback: [{ ...progressFeedback, reviewerId: otherOwnerId }],
    },
    error: null,
  });

  const response = await runAction(request(JSON.stringify(input), undefined, action), action);

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: result, error: null });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith(rpc, input);
});

it.each([
  { action: 'get-round-progress', rpc: 'etut_get_round_progress' },
  { action: 'complete-round', rpc: 'etut_complete_round' },
])('projects $action, preserving the peer selector and removing unrelated account fields', async ({ action, rpc }) => {
  db.rpc.mockResolvedValueOnce({
    data: { ...roundProgress, userId: viewerId, peers: [{ ...progressPeer, username: 'other_student' }] },
    error: null,
  });

  const response = await runAction(request(JSON.stringify(roundInput), undefined, action), action);

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: roundProgress, error: null });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith(rpc, roundInput);
});

it('preserves an ineligible round with no credited minutes or peers', async () => {
  const result: RoundProgress = { eligible: false, completed: false, minutes: 0, peers: [] };
  db.rpc.mockResolvedValueOnce({ data: result, error: null });

  const response = await runAction(request(JSON.stringify(roundInput), undefined, 'get-round-progress'), 'get-round-progress');

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ data: result, error: null });
});

const tiedLeaders = Array.from({ length: 20 }, (_, i) => ({
  ...progressEntry, label: 'Öğrenci ' + String(i).padStart(8, '0'),
}));
const ownEntry = { ...progressEntry, rank: 2, points: 10, isMe: true, label: 'Öğrenci ABCD1234' };

it.each([
  { myRank: 1, myPoints: 20, leaderboard: tiedLeaders },
  { myRank: 2, myPoints: 10, leaderboard: tiedLeaders },
  { myRank: 2, myPoints: 10, leaderboard: tiedLeaders.slice(0, 2).concat(ownEntry) },
])('accepts ties and a legitimate personal rank beyond the visible standings', async standings => {
  const result = { ...progressSummary, ...standings };
  db.rpc.mockResolvedValueOnce({ data: result, error: null });
  const response = await runAction(request('{}', undefined, 'get-progress'), 'get-progress');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ data: result, error: null });
});

it.each([
  { caseName: 'week starting on Tuesday', change: { weekStart: '2026-12-08' } },
  { caseName: 'repeated feedback', change: { feedback: [progressFeedback, progressFeedback] } },
  { caseName: 'points without a rank', change: { myPoints: 10 } },
  { caseName: 'rank without points', change: { myRank: 1 } },
  { caseName: 'an omitted visible student', change: { myPoints: 20, myRank: 1 } },
  { caseName: 'incorrect rank for a tie', change: { leaderboard: [progressEntry, { ...progressEntry, rank: 2 }] } },
  { caseName: 'increasing points', change: { leaderboard: [progressEntry, { ...progressEntry, points: 30 }] } },
  { caseName: 'two personal rows', change: { myRank: 2, myPoints: 10, leaderboard: [progressEntry, ownEntry, ownEntry] } },
  { caseName: 'conflicting personal score', change: { myRank: 2, myPoints: 12, leaderboard: [progressEntry, ownEntry] } },
  { caseName: 'a higher hidden score', change: { myRank: 2, myPoints: 22, leaderboard: tiedLeaders } },
])('withholds progress for $caseName', async ({ change }) => {
  db.rpc.mockResolvedValueOnce({ data: { ...progressSummary, ...change }, error: null });
  const response = await runAction(request('{}', undefined, 'get-progress'), 'get-progress');
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
});

it.each([
  { action: 'set-goal', input: goalInput, value: progressSummary, caseName: 'a different saved goal' },
  {
    action: 'get-round-progress', input: roundInput, caseName: 'duplicate peer',
    value: { ...roundProgress, peers: [progressPeer, progressPeer] },
  },
  {
    action: 'complete-round', input: roundInput, caseName: 'reviewing oneself',
    value: { ...roundProgress, peers: [{ ...progressPeer, id: viewerId }] },
  },
  {
    action: 'complete-round', input: roundInput, caseName: 'an ineligible completion',
    value: { ...roundProgress, eligible: false, minutes: 0 },
  },
  {
    action: 'get-round-progress', input: roundInput, caseName: 'eligibility without minutes',
    value: { ...roundProgress, minutes: 0 },
  },
  { action: 'complete-profile', input: completeProfileInput, value: null, caseName: 'missing saved profile' },
  {
    action: 'get-progress', input: {}, caseName: 'identifying leader label',
    value: { ...progressSummary, leaderboard: [{ ...progressEntry, label: 'peer@example.test' }] },
  },
  {
    action: 'get-round-progress', input: roundInput, caseName: 'invalid peer review flag',
    value: { ...roundProgress, peers: [{ ...progressPeer, reviewed: 'false' }] },
  },
  {
    action: 'get-round-progress', input: roundInput, caseName: 'peers before completion',
    value: { ...roundProgress, completed: false },
  },
  {
    action: 'complete-round', input: roundInput, caseName: 'completion without recorded credit',
    value: { ...roundProgress, completed: false, peers: [] },
  },
])('withholds the student result for $caseName', async ({ action, input, value }) => {
  db.rpc.mockResolvedValueOnce({ data: value, error: null });

  const response = await runAction(request(JSON.stringify(input), undefined, action), action);

  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Authorization');
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
});

it.each([
  { action: 'get-profile', input: {}, code: 'etut_email_unverified', status: 403 },
  { action: 'get-progress', input: {}, code: 'etut_profile_required', status: 403 },
  { action: 'get-round-progress', input: roundInput, code: 'etut_room_not_found', status: 400 },
])('keeps the database access decision for $action', async ({ action, input, code, status }) => {
  db.rpc.mockResolvedValueOnce({ data: null, error: { message: code } });

  const response = await runAction(request(JSON.stringify(input), undefined, action), action);

  expect(response.status).toBe(status);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: null, error: { message: code } });
});

it('acknowledges successful peer feedback without forwarding an unexpected database result', async () => {
  const input = { ...roundInput, p_user_id: otherOwnerId, p_tag: 'helpful' };
  db.rpc.mockResolvedValueOnce({ data: { peer: progressPeer }, error: null });

  const response = await runAction(request(JSON.stringify(input), undefined, 'review-peer'), 'review-peer');

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: null, error: null });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_review_peer', input);
});

it('checks role before delivering any member data', async () => {
  db.rpc.mockResolvedValueOnce({ data: false, error: null });
  const response = await runAction(request('{"p_search":"","p_offset":0}'), 'admin-members');
  expect(response.status).toBe(403);
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_is_admin');
});

it('validates the room and previous invitation before returning an uncached replacement', async () => {
  const input = { p_room_id: '00000000-0000-4000-8000-000000000001', p_expected_token: 'a'.repeat(48) };
  const action = 'rotate-room-invite';
  const rejected = await runAction(request(JSON.stringify({ ...input, p_expected_token: 'invalid' })), action);
  expect(rejected.status).toBe(400);
  expect(db.rpc).not.toHaveBeenCalled();

  const replacement = 'b'.repeat(48);
  db.rpc.mockResolvedValueOnce({ data: replacement, error: null });
  const response = await runAction(request(JSON.stringify(input)), action);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: replacement, error: null });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_rotate_room_invite', input);
});

it('reports unavailable rotation without leaking RPC details or trying an alternate write', async () => {
  const action = 'rotate-room-invite';
  const input = { p_room_id: ownRoom.id, p_expected_token: 'd'.repeat(48) };
  db.rpc.mockResolvedValueOnce(missingRpc);
  const response = await runAction(request(JSON.stringify(input), undefined, action), action);
  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_invite_rotation_unavailable' } });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_rotate_room_invite', input);
});

it('withholds an unchanged invite instead of reporting a successful rotation', async () => {
  const action = 'rotate-room-invite';
  const input = { p_room_id: ownRoom.id, p_expected_token: 'e'.repeat(48) };
  db.rpc.mockResolvedValueOnce({ data: input.p_expected_token, error: null });
  const response = await runAction(request(JSON.stringify(input), undefined, action), action);
  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_rotate_room_invite', input);
});

it('rejects single-factor admin sessions before running a privileged RPC', async () => {
  db.rpc.mockResolvedValueOnce({ data: true, error: null });
  const response = await runAction(request(), 'admin-summary');
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_admin_mfa_required' } });
  expect(db.auth.mfa.getAuthenticatorAssuranceLevel).toHaveBeenCalledWith('header.payload.signature');
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_is_admin');
});

it.each([
  { factors: undefined },
  { factors: [] },
  { factors: [{ factor_type: 'totp', status: 'unverified' }, { factor_type: 'phone', status: 'verified' }] },
])('denies an AAL2 admin without a currently verified TOTP factor ($factors)', async ({ factors }) => {
  db.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({ data: { currentLevel: 'aal2', nextLevel: 'aal2' }, error: null });
  db.auth.getUser.mockResolvedValueOnce({ data: { user: { id: viewerId, factors } }, error: null });
  db.rpc.mockResolvedValueOnce({ data: true, error: null });
  const action = 'admin-set-ban';
  const input = { p_user_id: otherOwnerId, p_banned: true };
  const response = await runAction(request(JSON.stringify(input), undefined, action), action);
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_admin_mfa_required' } });
  expect(db.auth.getUser).toHaveBeenCalledExactlyOnceWith('header.payload.signature');
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_is_admin');
});

it.each([
  { error: null, status: 401 },
  { error: new Error('Private Auth details'), status: 503 },
])('stops before the privileged RPC if current enrollment cannot be verified ($status)', async ({ error, status }) => {
  db.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({ data: { currentLevel: 'aal2' }, error: null });
  db.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error });
  db.rpc.mockResolvedValueOnce({ data: true, error: null });
  const response = await runAction(request(), 'admin-summary');
  expect(response.status).toBe(status);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.text()).not.toContain('Private Auth details');
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_is_admin');
});

it('runs an elevated admin request and respects updated database access', async () => {
  db.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({ data: { currentLevel: 'aal2' }, error: null });
  db.rpc.mockResolvedValueOnce({ data: true, error: null })
    .mockResolvedValueOnce({ data: null, error: { message: 'etut_admin_mfa_required' } });
  const response = await runAction(request(), 'admin-summary');
  expect(response.status).toBe(403);
  expect(db.rpc).toHaveBeenNthCalledWith(2, 'etut_admin_summary', {});
});

it.each([
  {
    action: 'admin-summary', rpc: 'etut_admin_summary', input: {}, expected: adminSummary,
    value: { ...adminSummary, memberEmails: ['member@example.test'] },
  },
  {
    action: 'admin-members', rpc: 'etut_admin_members', input: memberListInput, expected: adminMembers,
    value: {
      ...adminMembers,
      members: adminMembers.members.map(member => ({ ...member, phone: '+0000000000', loginMetadata: { provider: 'sample' } })),
      internalNotes: 'sample notes',
    },
  },
  {
    action: 'admin-log', rpc: 'etut_admin_log', input: {}, expected: [moderationEvent, secondModerationEvent],
    value: [{ ...moderationEvent, adminId: viewerId, memberId: otherOwnerId }, secondModerationEvent],
  },
])('projects only the documented fields of $action after administrator and MFA checks', async ({ action, rpc, input, value, expected }) => {
  db.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({ data: { currentLevel: 'aal2' }, error: null });
  db.rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: value, error: null });

  const response = await runAction(request(JSON.stringify(input), undefined, action), action);

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Authorization');
  expect(await response.json()).toEqual({ data: expected, error: null });
  expect(db.rpc).toHaveBeenNthCalledWith(1, 'etut_is_admin');
  expect(db.rpc).toHaveBeenNthCalledWith(2, rpc, input);
});

it.each([
  { action: 'admin-summary', input: {}, value: { ...adminSummary, members: -1 } },
  { action: 'admin-members', input: memberListInput, value: { ...adminMembers, members: [{ ...adminMembers.members[0], createdAt: 'yesterday' }] } },
  { action: 'admin-log', input: {}, value: [{ ...moderationEvent, id: Number.MAX_SAFE_INTEGER + 1 }] },
])('returns an uncached service error for a malformed $action response', async ({ action, input, value }) => {
  db.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({ data: { currentLevel: 'aal2' }, error: null });
  db.rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: value, error: null });

  const response = await runAction(request(JSON.stringify(input), undefined, action), action);

  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Authorization');
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
});

it.each([
  { allowed: false, level: 'aal2', code: 'etut_admin_required' },
  { allowed: true, level: 'aal1', code: 'etut_admin_mfa_required' },
])('keeps the audit log behind administrator access and MFA ($code)', async ({ allowed, level, code }) => {
  const action = 'admin-log';
  db.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({ data: { currentLevel: level }, error: null });
  db.rpc.mockResolvedValueOnce({ data: allowed, error: null });

  const response = await runAction(request('{}', undefined, action), action);

  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ data: null, error: { message: code } });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_is_admin');
});

it('acknowledges a saved ban without sending RPC data', async () => {
  const action = 'admin-set-ban';
  const input = { p_user_id: otherOwnerId, p_banned: true };
  db.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({ data: { currentLevel: 'aal2' }, error: null });
  db.rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: { memberId: otherOwnerId }, error: null });

  const response = await runAction(request(JSON.stringify(input), undefined, action), action);

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: null, error: null });
  expect(db.rpc).toHaveBeenNthCalledWith(2, 'etut_admin_set_ban', input);
});

it.each([
  { value: false, status: 200, data: false, error: null },
  { value: { isAdmin: true, memberId: viewerId }, status: 503, data: null, error: { message: 'etut_api_unavailable' } },
])('projects the authenticated role check at HTTP $status', async ({ value, status, data, error }) => {
  const action = 'is-admin';
  db.rpc.mockResolvedValueOnce({ data: value, error: null });

  const response = await runAction(request('{}', undefined, action), action);

  expect(response.status).toBe(status);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data, error });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_is_admin', {});
});

it('validates report review choices before invoking any moderation RPC', async () => {
  const input = { p_message_id: '00000000-0000-4000-8000-000000000001', p_decision: 'invalid' };
  const result = await runAction(request(JSON.stringify(input)), 'admin-review-chat-report');
  expect(result.status).toBe(400);
  expect(db.rpc).not.toHaveBeenCalled();
});

it('keeps report text behind MFA and private uncached API responses', async () => {
  const body = JSON.stringify({ p_status: 'pending', p_before_created_at: null, p_before_id: null });
  const operation = 'admin-list-chat-reports';
  db.rpc.mockResolvedValueOnce({ data: true, error: null });
  expect((await runAction(request(body), operation)).status).toBe(403);
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_is_admin');

  db.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({ data: { currentLevel: 'aal2' }, error: null });
  const data = { reports: [], nextCursor: null };
  db.rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data, error: null });
  const result = await runAction(request(body), operation);
  expect(result.status).toBe(200);
  expect(result.headers.get('cache-control')).toBe('private, no-store');
  expect(await result.json()).toEqual({ data, error: null });
  expect(db.rpc).toHaveBeenLastCalledWith('etut_admin_list_chat_reports', JSON.parse(body));
});

it('projects moderation reports without identifying metadata and preserves cursor precision', async () => {
  const action = 'admin-list-chat-reports';
  db.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({ data: { currentLevel: 'aal2' }, error: null });
  db.rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({
    data: {
      reports: [...reportPage.slice(0, -1), {
        ...report,
        senderEmail: 'sender@example.test',
        reporterEmails: ['reporter@example.test'],
        review: { ...savedReview, reviewerId: viewerId },
      }],
      nextCursor: { ...reportCursor, internalNotes: 'sample notes' },
      debug: 'sample diagnostic',
    },
    error: null,
  });

  const response = await runAction(request(JSON.stringify(reportListInput), undefined, action), action);

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Authorization');
  expect(await response.json()).toEqual({ data: { reports: reportPage, nextCursor: reportCursor }, error: null });
  expect(db.rpc).toHaveBeenNthCalledWith(1, 'etut_is_admin');
  expect(db.rpc).toHaveBeenNthCalledWith(2, 'etut_admin_list_chat_reports', reportListInput);
});

it.each([
  { reason: 'wrong review queue', reports: [{ ...report, review: null }] },
  { reason: 'duplicate message', reports: [report, { ...report, sentAt: '2026-12-07T03:31:44Z' }] },
  { reason: 'reversed ties', reports: [report, reportPage[0]] },
  { reason: 'short page with a continuation', reports: [report], nextCursor: reportCursor },
  { reason: 'wrong boundary', reports: reportPage, nextCursor: { ...reportCursor, id: reportPage[0].messageId } },
  { reason: 'changed timestamp', reports: reportPage, nextCursor: { ...reportCursor, createdAt: '2026-12-08T03:31:44.123Z' } },
])('withholds a moderation page with $reason', async ({ reports, nextCursor = null }) => {
  const action = 'admin-list-chat-reports';
  db.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({ data: { currentLevel: 'aal2' }, error: null });
  db.rpc.mockResolvedValueOnce({ data: true, error: null })
    .mockResolvedValueOnce({ data: { reports, nextCursor }, error: null });
  const response = await runAction(request(JSON.stringify(reportListInput), undefined, action), action);
  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
});

it.each([
  ['2026-12-08T03:31:44.123455Z', 503],
  ['2026-12-08T03:31:44.123457Z', 200],
] as const)('checks the first pending report against the requested boundary %s', async (time, expected) => {
  const action = 'admin-list-chat-reports';
  db.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({ data: { currentLevel: 'aal2' }, error: null });
  db.rpc.mockResolvedValueOnce({ data: true, error: null })
    .mockResolvedValueOnce({ data: { reports: [{ ...report, review: null }], nextCursor: null }, error: null });
  const input = { p_status: 'pending', p_before_created_at: time, p_before_id: ownRoom.id };
  const response = await runAction(request(JSON.stringify(input), undefined, action), action);
  expect(response.status).toBe(expected);
});

it('returns only the saved review decision and timestamp', async () => {
  const action = 'admin-review-chat-report';
  db.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({ data: { currentLevel: 'aal2' }, error: null });
  db.rpc.mockResolvedValueOnce({ data: true, error: null })
    .mockResolvedValueOnce({ data: { ...savedReview, reviewerId: viewerId, messageId: report.messageId }, error: null });

  const response = await runAction(request(JSON.stringify(reportReviewInput), undefined, action), action);

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: savedReview, error: null });
  expect(db.rpc).toHaveBeenNthCalledWith(2, 'etut_admin_review_chat_report', reportReviewInput);
});

it.each([
  { allowed: false, level: 'aal2', code: 'etut_admin_required' },
  { allowed: true, level: 'aal1', code: 'etut_admin_mfa_required' },
])('keeps moderation decisions behind administrator access and MFA ($code)', async ({ allowed, level, code }) => {
  const action = 'admin-review-chat-report';
  db.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({ data: { currentLevel: level }, error: null });
  db.rpc.mockResolvedValueOnce({ data: allowed, error: null });

  const response = await runAction(request(JSON.stringify(reportReviewInput), undefined, action), action);

  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ data: null, error: { message: code } });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_is_admin');
});

it.each([
  { action: 'admin-list-chat-reports', input: reportListInput, value: { reports: [{ ...report, senderLabel: 'sender@example.test' }], nextCursor: null } },
  { action: 'admin-review-chat-report', input: reportReviewInput, value: { ...savedReview, reviewedAt: 'yesterday' } },
])('withholds invalid moderation data from $action', async ({ action, input, value }) => {
  db.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({ data: { currentLevel: 'aal2' }, error: null });
  db.rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: value, error: null });

  const response = await runAction(request(JSON.stringify(input), undefined, action), action);

  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Authorization');
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
});

it('projects room list entries while preserving access to owned and joined private rooms', async () => {
  db.rpc.mockResolvedValueOnce({
    data: [
      { ...publicRoom, inviteToken: 'b'.repeat(48), ownerEmail: 'owner@example.test' },
      { ...ownRoom, passwordHash: 'sample verifier' },
      { ...guestRoom, inviteToken: 'c'.repeat(48), memberEmails: ['member@example.test'] },
    ],
    error: null,
  });
  const response = await runAction(request(), 'list-rooms');

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Authorization');
  expect(await response.json()).toEqual({ data: [publicRoom, ownRoom, guestRoom], error: null });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_list_rooms', {});
});

it.each([
  'relation public.internal_account_table is unavailable',
  'etut_internal_account_table',
])('withholds an unrecognized database error (%s)', async message => {
  db.rpc.mockResolvedValueOnce({ data: null, error: { message }, status: 400 });
  const failed = await runAction(request(), 'list-rooms');
  expect(failed.status).toBe(400);
  expect(await failed.json()).toEqual({ data: null, error: { message: 'etut_request_failed' } });
});

it.each([0, 408, 429, 500, 503, 504])('treats RPC status %i as an uncached service interruption', async status => {
  db.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({ data: { currentLevel: 'aal2' }, error: null });
  db.rpc.mockResolvedValueOnce({ data: null, error: { message: 'etut_member_banned' }, status })
    .mockResolvedValueOnce({ data: true, error: null, status: 200 })
    .mockResolvedValueOnce({ data: null, error: { message: 'etut_admin_required' }, status });

  for (const action of ['list-rooms', 'admin-summary']) {
    const response = await runAction(request('{}', undefined, action), action);
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toBe('Authorization');
    expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
  }
});

it.each([
  { code: 'etut_auth_required', status: 401 },
  { code: 'etut_member_banned', status: 403 },
])('preserves a known $status database access decision', async ({ code, status }) => {
  db.rpc.mockResolvedValueOnce({ data: null, error: { message: code }, status: 400 });
  const response = await runAction(request(), 'list-rooms');

  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ data: null, error: { message: code } });
});

it.each([
  { p_name: ' 🌙 ' }, { p_name: 'x'.repeat(81) }, { p_subject: '  ' }, { p_subject: 'a\0b' },
  { p_password: 'kısa' }, { p_password: 'ş'.repeat(37) }, { p_password: 'abcd\0ef' },
  { p_visibility: 'public' }, { p_capacity: 51 }, { p_capacity: 1 },
])('rejects invalid creation settings before calling Supabase (%#)', async changes => {
  const input = { ...createInput, ...changes };
  const response = await runAction(request(JSON.stringify(input)), 'create-room');
  expect(response.status).toBe(400);
  expect(db.rpc).not.toHaveBeenCalled();
});

it('counts Unicode labels by code point and preserves all 72 password bytes', async () => {
  const name = '🌙'.repeat(80);
  const password = ' ' + 'ş'.repeat(35) + ' ';
  const input = { ...createInput, p_name: ' ' + name, p_subject: ownRoom.subject + ' ', p_password: password };
  db.rpc.mockResolvedValueOnce({ data: { ...seatedOwnRoom, name }, error: null });

  const response = await runAction(request(JSON.stringify(input)), 'create-room');
  expect(response.status).toBe(200);
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_create_room', {
    ...createInput, p_name: name, p_password: password,
  });
});

it.each([{ p_invite_token: null }, { p_password: 'ş'.repeat(37) }])('rejects missing join targets and oversized passwords (%#)', async changes => {
  const input = { ...joinInput, ...changes };
  const response = await runAction(request(JSON.stringify(input), undefined, 'join-room'), 'join-room');
  expect(response.status).toBe(400);
  expect(db.rpc).not.toHaveBeenCalled();
});

it('keeps short password attempts subject to the join throttle', async () => {
  db.rpc.mockResolvedValueOnce({ data: { error: 'etut_password_rate_limited' }, error: null });
  const input = { ...joinInput, p_password: 'a' };
  const response = await runAction(request(JSON.stringify(input), undefined, 'join-room'), 'join-room');
  expect(response.status).toBe(429);
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_join_room', input);
});

it.each([
  { name: 'Başka oda' }, { subject: 'Fizik' }, { capacity: 5 }, { workMinutes: 30 }, { breakMinutes: 6 },
  { mySeat: 2, occupiedSeats: [2] }, { participants: 2, occupiedSeats: [1, 2] }, { inviteToken: null },
])('withholds rooms inconsistent with the requested setup or first seat (%#)', async changes => {
  db.rpc.mockResolvedValueOnce({ data: { ...seatedOwnRoom, ...changes }, error: null });
  const response = await runAction(request(JSON.stringify(createInput)), 'create-room');
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
});

it.each([
  { action: 'create-room', input: createInput, room: seatedOwnRoom },
  { action: 'join-room', input: joinInput, room: guestRoom },
])('returns only the verified participant’s room fields after $action', async ({ action, input, room }) => {
  db.rpc.mockResolvedValueOnce({
    data: { ...room, inviteToken: room.inviteToken ?? 'c'.repeat(48), passwordHash: 'sample verifier', ownerEmail: 'owner@example.test' },
    error: null,
  });

  const response = await runAction(request(JSON.stringify(input), undefined, action), action);

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: room, error: null });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith(action === 'create-room' ? 'etut_create_room' : 'etut_join_room', input);
});

it.each([
  { action: 'create-room', input: createInput, value: { ...seatedOwnRoom, capacity: '4' } },
  { action: 'create-room', input: createInput, value: { ...seatedOwnRoom, ownerId: otherOwnerId } },
  { action: 'create-room', input: createInput, value: { ...seatedOwnRoom, visibility: 'public', inviteToken: null } },
  { action: 'join-room', input: joinInput, value: { ...guestRoom, mySeat: null } },
  { action: 'join-room', input: joinInput, value: { ...guestRoom, name: 'X'.repeat(81) } },
  { action: 'list-rooms', input: {}, value: [{ ...guestRoom, mySeat: null }] },
  { action: 'list-rooms', input: {}, value: [seatedOwnRoom, guestRoom] },
  { action: 'list-rooms', input: {}, value: [ownRoom, ownRoom] },
])('withholds an invalid protected room response from $action', async ({ action, input, value }) => {
  db.rpc.mockResolvedValueOnce({ data: value, error: null });

  const response = await runAction(request(JSON.stringify(input), undefined, action), action);

  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
});

it('accepts the requested room regardless of UUID case and preserves its existing seat', async () => {
  const room = { ...guestRoom, id: '00000000-0000-4000-8000-000000ab0022' };
  const input = { p_room_id: room.id.toUpperCase(), p_seat: 1, p_invite_token: null, p_password: null };
  db.rpc.mockResolvedValueOnce({ data: room, error: null });

  const response = await runAction(request(JSON.stringify(input), undefined, 'join-room'), 'join-room');

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ data: room, error: null });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_join_room', input);
});

it.each([
  { input: { ...joinInput, p_room_id: ownRoom.id, p_invite_token: null }, room: guestRoom },
  { input: { ...joinInput, p_room_id: ownRoom.id }, room: guestRoom },
  { input: { ...joinInput, p_room_id: guestRoom.id }, room: { ...guestRoom, visibility: 'public' } },
  { input: joinInput, room: { ...guestRoom, visibility: 'public' } },
])('withholds successful joins whose room contradicts the request', async ({ input, room }) => {
  db.rpc.mockResolvedValueOnce({ data: room, error: null });
  const response = await runAction(request(JSON.stringify(input), undefined, 'join-room'), 'join-room');

  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_api_unavailable' } });
});

it('returns 429 when the room creation quota is exhausted', async () => {
  db.rpc.mockResolvedValueOnce({ data: null, error: { message: 'etut_room_creation_rate_limited' } });
  const body = JSON.stringify({
    p_name: 'Yeni etüt', p_subject: 'Matematik', p_capacity: 4, p_visibility: 'public',
    p_work_minutes: 25, p_break_minutes: 5, p_password: null,
  });

  const response = await runAction(request(body), 'create-room');
  expect(response.status).toBe(429);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_room_creation_rate_limited' } });
});

it.each([
  { code: 'etut_chat_rate_limited', status: 429 },
  { code: 'etut_chat_closed', status: 400 },
])('returns an uncached $status for $code when sending a chat message', async ({ code, status }) => {
  const action = 'send-message';
  const input = {
    p_room_id: '00000000-0000-4000-8000-000000000001',
    p_body: 'Çalışma notu',
    p_message_id: '00000000-0000-4000-8000-000000000002',
  };
  db.rpc.mockResolvedValueOnce({ data: null, error: { message: code } });

  const result = await runAction(request(JSON.stringify(input), undefined, action), action);
  expect(result.status).toBe(status);
  expect(result.headers.get('cache-control')).toBe('private, no-store');
  expect(result.headers.get('vary')).toBe('Authorization');
  expect(await result.json()).toEqual({ data: null, error: { message: code } });
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_send_message', input);
});

it.each([
  {
    database: { data: { error: 'etut_password_rate_limited' }, error: null },
    status: 429,
    response: { data: null, error: { message: 'etut_password_rate_limited' } },
  },
  {
    database: { data: { error: 'etut_bad_password' }, error: null },
    status: 200,
    response: { data: { error: 'etut_bad_password' }, error: null },
  },
  {
    database: { data: null, error: { message: 'etut_room_not_found' } },
    status: 400,
    response: { data: null, error: { message: 'etut_room_not_found' } },
  },
])('maps an invite join result to HTTP $status after the database call completes', async ({ database, status, response }) => {
  const input = { p_room_id: null, p_seat: null, p_invite_token: 'a'.repeat(48), p_password: 'sample password' };
  const action = 'join-room';
  db.rpc.mockResolvedValueOnce(database);

  const result = await runAction(request(JSON.stringify(input), undefined, action), action);
  expect(result.status).toBe(status);
  expect(result.headers.get('cache-control')).toBe('private, no-store');
  expect(result.headers.get('vary')).toBe('Authorization');
  expect(await result.json()).toEqual(response);
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_join_room', input);
});
