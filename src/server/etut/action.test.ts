import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runAction } from './action';

const db = vi.hoisted(() => ({
  auth: { getUser: vi.fn(), mfa: { getAuthenticatorAssuranceLevel: vi.fn() } },
  rpc: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => db }));

const route = 'https://etut.example.test/api/etut/list-rooms';
const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer header.payload.signature' };

function request(body = '{}', overrides?: HeadersInit) {
  return new Request(route, { method: 'POST', body, headers: { ...headers, ...overrides } });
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
  db.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: {} });
  expect((await runAction(request(), 'list-rooms')).status).toBe(401);
  expect(db.rpc).not.toHaveBeenCalled();
});

it('checks role before delivering any member data', async () => {
  db.rpc.mockResolvedValueOnce({ data: false, error: null });
  const response = await runAction(request('{"p_search":"","p_offset":0}'), 'admin-members');
  expect(response.status).toBe(403);
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith('etut_is_admin');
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
