import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runAction } from './action';

const db = vi.hoisted(() => ({ auth: { getUser: vi.fn() }, rpc: vi.fn() }));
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
