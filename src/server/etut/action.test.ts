import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthApiError, AuthInvalidJwtError, AuthRetryableFetchError, AuthSessionMissingError, AuthUnknownError } from '@supabase/supabase-js';
import type { AccountData } from '@/features/rooms/rooms-contract';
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

function request(body = '{}', overrides?: HeadersInit, action = 'list-rooms') {
  return new Request(`${route}/${action}`, { method: 'POST', body, headers: { ...headers, ...overrides } });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://etut.example.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
  db.auth.getUser.mockResolvedValue({ data: { user: { id: 'learner-1' } }, error: null });
  db.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({ data: { currentLevel: 'aal1' }, error: null });
});
afterEach(() => vi.unstubAllEnvs());

it('rejects an unknown operation and a foreign browser origin before doing any database work', async () => {
  expect((await runAction(request(), 'constructor')).status).toBe(404);
  expect((await runAction(request('{}', { Origin: 'https://other.example.test' }), 'list-rooms')).status).toBe(403);
  expect(db.auth.getUser).not.toHaveBeenCalled();
  expect(db.rpc).not.toHaveBeenCalled();
});

it('matches the public request origin behind the Next.js listener', async () => {
  const forwarded = new Request('http://localhost:3100/api/etut/list-rooms', {
    method: 'POST', body: '{}',
    headers: { ...headers, Host: 'etut.example.test', Origin: 'https://etut.example.test', 'X-Forwarded-Proto': 'https' },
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

  db.rpc.mockResolvedValueOnce({ data: { activeRoom: null }, error: null });
  const response = await runAction(request(JSON.stringify(cursor)), 'list-room-directory');
  expect(response.status).toBe(200);
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_list_room_directory', cursor);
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

it('rejects single-factor admin sessions before running a privileged RPC', async () => {
  db.rpc.mockResolvedValueOnce({ data: true, error: null });
  const response = await runAction(request(), 'admin-summary');
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ data: null, error: { message: 'etut_admin_mfa_required' } });
  expect(db.auth.mfa.getAuthenticatorAssuranceLevel).toHaveBeenCalledWith('header.payload.signature');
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

it('returns uncached room data and withholds database error details', async () => {
  db.rpc.mockResolvedValueOnce({ data: [{ id: 'room-1' }], error: null });
  const response = await runAction(request(), 'list-rooms');
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ data: [{ id: 'room-1' }], error: null });

  db.rpc.mockResolvedValueOnce({ data: null, error: { message: 'relation public.internal_account_table is unavailable' } });
  const failed = await runAction(request(), 'list-rooms');
  expect(await failed.json()).toEqual({ data: null, error: { message: 'etut_request_failed' } });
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
