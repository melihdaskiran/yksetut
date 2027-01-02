import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError } from '@supabase/supabase-js';
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import type { ChatReport, ChatReports } from '../admin/admin-model';
import type { AccountData, ChatFeed, ConnectedRoom, ProgressSummary, RoomDirectory, RoomInvite, RoomsGateway, RoundProgress, SharedRound } from './rooms-gateway';

const supabase = vi.hoisted(() => {
  const channel = {
    on: vi.fn().mockReturnThis(),
    subscribe: vi.fn().mockReturnThis(),
  };
  const unsubscribe = vi.fn();
  const authState = { data: { subscription: { unsubscribe } } };
  const client = {
    auth: {
      getUser: vi.fn(),
      getSession: vi.fn(),
      onAuthStateChange: vi.fn<(callback: (event: AuthChangeEvent, session: Session | null) => void) => typeof authState>(
        () => authState,
      ),
      signInWithPassword: vi.fn(),
      signUp: vi.fn(),
      resend: vi.fn(),
      resetPasswordForEmail: vi.fn(),
      updateUser: vi.fn(),
      signOut: vi.fn(),
    },
    rpc: vi.fn(),
    channel: vi.fn(() => channel),
    removeChannel: vi.fn().mockResolvedValue('ok'),
  };
  const detachedAuth = { setSession: vi.fn(), updateUser: vi.fn(), dispose: vi.fn() };
  const createAuthClient = vi.fn(function () { return detachedAuth; });
  return { client, channel, unsubscribe, detachedAuth, createAuthClient, createClient: vi.fn(() => client) };
});

vi.mock('@supabase/supabase-js', async importOriginal => ({
  ...await importOriginal<typeof import('@supabase/supabase-js')>(),
  AuthClient: supabase.createAuthClient,
  createClient: supabase.createClient,
}));

const localSite = new URL('https://etut.test/odalar?davet=abc123#access_token=ignore');
const projectUrl = 'https://etut-test.supabase.co';
const publishableKey = 'sb_publishable_test-project';
const studentSession = { access_token: 'test-access', refresh_token: 'test-refresh', user: { id: 'student' } };
const inviteToken = 'a1'.repeat(24);
const invalidInviteToken = `${inviteToken}&next=https://external.test`;

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', projectUrl);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', publishableKey);
  supabase.client.auth.getSession.mockResolvedValue({ data: { session: studentSession }, error: null });
  supabase.detachedAuth.setSession.mockResolvedValue({ data: { session: studentSession, user: studentSession.user }, error: null });
  supabase.detachedAuth.updateUser.mockResolvedValue({ data: { user: studentSession.user }, error: null });
  supabase.detachedAuth.dispose.mockResolvedValue(undefined);
  vi.stubGlobal('fetch', async (path: string, options: RequestInit) => {
    expect(path).toMatch(/^\/api\/etut\//);
    expect(options).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer test-access' } });
    const action = 'etut_' + path.split('/').at(-1)?.replaceAll('-', '_');
    const args = JSON.parse(String(options.body));
    const result = Object.keys(args).length ? await supabase.client.rpc(action, args) : await supabase.client.rpc(action);
    return Response.json(result);
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function browserGateway() {
  vi.stubGlobal('window', { location: localSite });
  const { getRoomsGateway } = await import('./rooms-gateway');
  const gateway = getRoomsGateway();
  if (!gateway) throw new Error('Expected the configured gateway');
  expect(getRoomsGateway()).toBe(gateway);
  return gateway;
}

describe('Supabase room configuration', () => {
  it('validates configuration on the server without creating a client', async () => {
    const { isRoomsGatewayConfigured, getRoomsGateway } = await import('./rooms-gateway');
    expect(isRoomsGatewayConfigured()).toBe(true);
    expect(getRoomsGateway()).toBeNull();
    expect(supabase.createClient).not.toHaveBeenCalled();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', undefined);
    expect(isRoomsGatewayConfigured()).toBe(false);
  });

  it('accepts a legacy anon key only without a privileged role', async () => {
    const { isRoomsGatewayConfigured } = await import('./rooms-gateway');
    const roleKey = (role: string) => `header.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.sig`;

    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', roleKey('anon'));
    expect(isRoomsGatewayConfigured()).toBe(true);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', roleKey('service_role'));
    expect(isRoomsGatewayConfigured()).toBe(false);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_secret_do-not-use');
    expect(isRoomsGatewayConfigured()).toBe(false);
  });

  it('accepts loopback development URLs and rejects HTTP remote URLs and credentials', async () => {
    const { isRoomsGatewayConfigured } = await import('./rooms-gateway');

    for (const url of ['http://127.0.0.1:54321', 'http://localhost:54321', 'http://[::1]:54321']) {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', url);
      expect(isRoomsGatewayConfigured(), url).toBe(true);
    }
    for (const url of ['http://remote.test', 'https://u:p@remote.test', 'https://remote.test?a=b']) {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', url);
      expect(isRoomsGatewayConfigured(), url).toBe(false);
    }
  });
});

describe('Supabase room gateway', () => {
  describe('session verification', () => {
    const valid = { data: { session: studentSession }, error: null };
    const unavailable = 'Oturum kontrol edilemedi. Tekrar dene.';

    it('blocks a room action before fetch when Auth fails transiently', async () => {
      const gateway = await browserGateway();
      supabase.client.auth.getSession.mockResolvedValueOnce({
        data: { session: null }, error: new AuthApiError('Provider rate limit details', 429, 'over_request_rate_limit'),
      });

      await expect(gateway.joinRoom(studentSession.user.id, { inviteToken })).rejects.toMatchObject({
        name: 'Error', message: 'Kısa bir süre bekleyip tekrar dene.',
      });
      expect(supabase.client.rpc).not.toHaveBeenCalled();
    });

    it('discards an admin response if the follow-up session check is unavailable', async () => {
      const gateway = await browserGateway();
      supabase.client.auth.getSession.mockResolvedValueOnce(valid).mockResolvedValueOnce({
        data: { session: null }, error: new AuthRetryableFetchError('Provider outage details', 503),
      });
      supabase.client.rpc.mockResolvedValueOnce({ data: { members: [] }, error: null });

      await expect(gateway.getAdminMembers(studentSession.user.id, '', 0)).rejects.toMatchObject({
        name: 'Error', message: unavailable,
      });
      expect(supabase.client.rpc).toHaveBeenCalledOnce();
    });

    it('keeps a rejected session check retryable without surfacing provider details', async () => {
      const gateway = await browserGateway();
      supabase.client.auth.getSession.mockRejectedValueOnce(new Error('Private provider detail'));

      await expect(gateway.getAdminSummary(studentSession.user.id)).rejects.toMatchObject({
        name: 'Error', message: unavailable,
      });
      expect(supabase.client.rpc).not.toHaveBeenCalled();
    });

    it.each([new AuthSessionMissingError(), new AuthApiError('Expired session', 400, 'session_expired')])(
      'uses an authoritative admin refusal when Auth reports a missing session (%s)',
      async (error) => {
        const gateway = await browserGateway();
        supabase.client.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error });

        await expect(gateway.getAdminSummary(studentSession.user.id)).rejects.toMatchObject({
          name: 'AdminAccessDeniedError', code: 'etut_auth_required', message: 'Devam etmek için giriş yap.',
        });
        expect(supabase.client.rpc).not.toHaveBeenCalled();
      },
    );

    it('keeps an account lookup outage retryable and reports an expired session as empty', async () => {
      const gateway = await browserGateway();
      supabase.client.auth.getUser
        .mockResolvedValueOnce({ data: { user: null }, error: new AuthApiError('Expired session', 401, 'session_expired') })
        .mockResolvedValueOnce({ data: { user: null }, error: new AuthRetryableFetchError('Provider outage details', 503) });

      await expect(gateway.getAccount()).resolves.toBeNull();
      await expect(gateway.getAccount()).rejects.toMatchObject({ name: 'Error', message: unavailable });
    });
  });

  it.each([
    { code: 'etut_auth_required', account: true, message: 'Devam etmek için giriş yap.' },
    {
      code: 'etut_member_banned', account: true, message: 'Yönetici bu hesabın ETÜT erişimini engelledi.',
    },
    {
      code: 'etut_email_unverified', account: true, message: 'Devam etmek için e-posta adresini doğrula.',
    },
    {
      code: 'etut_profile_required', account: true, message: 'Salonu kullanmak için önce profilini tamamla.',
    },
    {
      code: 'etut_room_not_found', account: false, message: 'Oda bulunamadı veya davet bağlantısı artık geçerli değil.',
    },
  ])('preserves the typed denial and localized message for $code', async ({ code, account, message }) => {
    const gateway = await browserGateway();
    const { isAccountAccessDenied, isRoomAccessDenied, RoomAccessDeniedError } = await import('./access-error');
    supabase.client.rpc.mockResolvedValueOnce({ data: null, error: { message: code } });

    const error = await gateway.getRound(studentSession.user.id, 'room-1').catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(RoomAccessDeniedError);
    expect(error).toMatchObject({ code, message });
    expect(isAccountAccessDenied(error)).toBe(account);
    expect(isRoomAccessDenied(error)).toBe(true);
  });

  it('does not classify API unavailability as loss of access', async () => {
    const gateway = await browserGateway();
    const { isRoomAccessDenied } = await import('./access-error');
    supabase.client.rpc.mockResolvedValueOnce({ data: null, error: { message: 'etut_api_unavailable' } });

    const error = await gateway.getRound(studentSession.user.id, 'room-1').catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ message: 'Çalışma turu yüklenemedi. Tekrar dene.' });
    expect(isRoomAccessDenied(error)).toBe(false);
  });

  it('retains the localized denial when joining returns a room error in its result', async () => {
    const gateway = await browserGateway();
    supabase.client.rpc.mockResolvedValueOnce({ data: { error: 'etut_room_not_found' }, error: null });

    await expect(gateway.joinRoom(studentSession.user.id, { inviteToken })).rejects.toMatchObject({
      code: 'etut_room_not_found',
      message: 'Oda bulunamadı veya davet bağlantısı artık geçerli değil.',
    });
  });

  it('sends page cursors without changing timestamp precision or time zone offsets', async () => {
    const gateway = await browserGateway();
    const publicCursor = { createdAt: '2026-12-08T14:20:30.123456+00:00', id: '6c9ed991-9ae5-4d15-b42b-c9209f1f8d90' };
    const privateCursor = { createdAt: '2026-12-08T17:20:30.123455+03:00', id: 'd7f0c46d-bbe8-4373-a3af-0ccad5a3c343' };
    const publicRoom: ConnectedRoom = {
      id: publicCursor.id,
      name: 'Açık etüt',
      subject: 'Matematik',
      capacity: 4,
      visibility: 'public',
      participants: 0,
      workMinutes: 25,
      breakMinutes: 5,
      status: 'waiting',
      occupiedSeats: [],
      ownerId: 'öğrenci',
      mySeat: null,
      inviteToken: null,
    };
    const privateRoom: ConnectedRoom = {
      ...publicRoom,
      id: privateCursor.id,
      name: 'Özel etüt',
      visibility: 'private',
      participants: 1,
      occupiedSeats: [1],
      mySeat: 1,
      inviteToken,
    };
    const firstPage: RoomDirectory = {
      publicPage: { rooms: [publicRoom], nextCursor: publicCursor },
      privatePage: { rooms: [privateRoom], nextCursor: privateCursor },
      activeRoom: privateRoom,
    };
    const lastPage: RoomDirectory = {
      publicPage: { rooms: [], nextCursor: null },
      privatePage: { rooms: [], nextCursor: null },
      activeRoom: privateRoom,
    };
    supabase.client.rpc.mockResolvedValueOnce({ data: firstPage, error: null })
      .mockResolvedValueOnce({ data: lastPage, error: null });

    const directory = await gateway.listRoomDirectory(studentSession.user.id, { publicCursor: null, privateCursor: null });
    expect(directory).toEqual(firstPage);
    await expect(gateway.listRoomDirectory(studentSession.user.id, {
      publicCursor: directory.publicPage.nextCursor,
      privateCursor: directory.privatePage.nextCursor,
    })).resolves.toEqual(lastPage);

    expect(supabase.client.rpc.mock.calls).toEqual([
      ['etut_list_room_directory', {
        p_public_created_at: null,
        p_public_id: null,
        p_private_created_at: null,
        p_private_id: null,
      }],
      ['etut_list_room_directory', {
        p_public_created_at: '2026-12-08T14:20:30.123456+00:00',
        p_public_id: publicCursor.id,
        p_private_created_at: '2026-12-08T17:20:30.123455+03:00',
        p_private_id: privateCursor.id,
      }],
    ]);
  });

  it('provides a localized error if the directory cursor is invalid', async () => {
    const gateway = await browserGateway();
    supabase.client.rpc.mockResolvedValueOnce({ data: null, error: { message: 'etut_invalid_room_cursor' } });

    await expect(gateway.listRoomDirectory(studentSession.user.id, { publicCursor: null, privateCursor: null }))
      .rejects.toThrow('Oda listesindeki sayfa geçersiz. Listeyi yenile.');
  });

  describe('private room invite rotation', () => {
    const roomId = '6c9ed991-9ae5-4d15-b42b-c9209f1f8d90';
    const rotatedToken = 'b2'.repeat(24);
    const failure = 'Davet bağlantısı yenilenemedi. Tekrar dene.';

    it('forwards the current invite separately from the room ID and returns the new token', async () => {
      const gateway = await browserGateway();
      supabase.client.rpc.mockResolvedValueOnce({ data: rotatedToken, error: null });

      await expect(gateway.rotateRoomInvite(studentSession.user.id, roomId, inviteToken)).resolves.toBe(rotatedToken);
      expect(supabase.client.rpc).toHaveBeenCalledExactlyOnceWith('etut_rotate_room_invite', {
        p_room_id: roomId,
        p_expected_token: inviteToken,
      });
    });

    it('warns that the original link may still work when rotation is unavailable', async () => {
      const gateway = await browserGateway();
      supabase.client.rpc.mockResolvedValueOnce({ data: null, error: { message: 'etut_invite_rotation_unavailable' } });
      await expect(gateway.rotateRoomInvite(studentSession.user.id, roomId, inviteToken))
        .rejects.toThrow(/Eski bağlantı hâlâ geçerli olabilir/);
    });

    it('rejects the original invitation even if the server returned success', async () => {
      const gateway = await browserGateway();
      supabase.client.rpc.mockResolvedValueOnce({ data: inviteToken, error: null });
      await expect(gateway.rotateRoomInvite(studentSession.user.id, roomId, inviteToken)).rejects.toThrow(failure);
    });

    it('rejects malformed room or token values before requesting rotation', async () => {
      const gateway = await browserGateway();

      await expect(gateway.rotateRoomInvite(studentSession.user.id, 'not-a-room-id', inviteToken)).rejects.toThrow(failure);
      await expect(gateway.rotateRoomInvite(studentSession.user.id, roomId, inviteToken.toUpperCase())).rejects.toThrow(failure);
      await expect(gateway.rotateRoomInvite(studentSession.user.id, roomId, inviteToken.slice(1))).rejects.toThrow(failure);
      expect(supabase.client.rpc).not.toHaveBeenCalled();
    });

    it('rejects an invalid token response and omits provider details from errors', async () => {
      const gateway = await browserGateway();
      supabase.client.rpc.mockResolvedValueOnce({ data: rotatedToken.toUpperCase(), error: null })
        .mockResolvedValueOnce({ data: { inviteToken: rotatedToken }, error: null })
        .mockResolvedValueOnce({ data: null, error: { message: `Provider detail: ${inviteToken}` } });

      await expect(gateway.rotateRoomInvite(studentSession.user.id, roomId, inviteToken)).rejects.toMatchObject({ message: failure });
      await expect(gateway.rotateRoomInvite(studentSession.user.id, roomId, inviteToken)).rejects.toMatchObject({ message: failure });
      await expect(gateway.rotateRoomInvite(studentSession.user.id, roomId, inviteToken)).rejects.toMatchObject({ message: failure });
    });

    it('preserves an account denial so the salon can clear its room data', async () => {
      const gateway = await browserGateway();
      const { isAccountAccessDenied } = await import('./access-error');
      supabase.client.rpc.mockResolvedValueOnce({ data: null, error: { message: 'etut_member_banned' } });

      const error = await gateway.rotateRoomInvite(studentSession.user.id, roomId, inviteToken).catch((reason: unknown) => reason);

      expect(isAccountAccessDenied(error)).toBe(true);
      expect(error).toMatchObject({
        code: 'etut_member_banned',
        message: 'Yönetici bu hesabın ETÜT erişimini engelledi.',
      });
    });

    it('conceals details from an unexpected response body', async () => {
      const gateway = await browserGateway();
      vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(rotatedToken, {
        headers: { 'Content-Type': 'application/json' },
      })).mockResolvedValueOnce(Response.json(null)));

      await expect(gateway.rotateRoomInvite(studentSession.user.id, roomId, inviteToken)).rejects.toMatchObject({ message: failure });
      await expect(gateway.rotateRoomInvite(studentSession.user.id, roomId, inviteToken)).rejects.toMatchObject({ message: failure });
    });
  });

  it('shows the room creation limit without classifying it as an access denial', async () => {
    const gateway = await browserGateway();
    const { isRoomAccessDenied } = await import('./access-error');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      data: null, error: { message: 'etut_room_creation_rate_limited' },
    }, { status: 429 })));

    const error = await gateway.createRoom(studentSession.user.id, {
      name: 'Yeni etüt', subject: 'Matematik', capacity: 4, visibility: 'public', workMinutes: 25, breakMinutes: 5,
    }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ message: 'Son 30 dakikada 5 oda açtın. Yeni oda açmak için biraz bekle.' });
    expect(isRoomAccessDenied(error)).toBe(false);
  });

  describe('account-scoped room requests', () => {
    const cursors = { publicCursor: null, privateCursor: null };
    const roomId = '6c9ed991-9ae5-4d15-b42b-c9209f1f8d90';
    const roomInput = {
      name: 'Özel etüt', subject: 'Matematik', capacity: 4, visibility: 'private' as const, workMinutes: 25, breakMinutes: 5,
    };
    const track = { provider: 'youtube' as const, mediaId: 'study-video', title: 'Odak müziği' };
    const otherSession = { access_token: 'other-access', user: { id: 'other-student' } };
    const accountId = studentSession.user.id;
    const operations: Array<{
      action: string;
      invoke: (gateway: RoomsGateway, signal: AbortSignal) => Promise<unknown>;
    }> = [
      { action: 'list-room-directory', invoke: (gateway, signal) => gateway.listRoomDirectory(accountId, cursors, signal) },
      { action: 'get-invite', invoke: (gateway, signal) => gateway.getInvite(accountId, inviteToken, signal) },
      { action: 'create-room', invoke: (gateway, signal) => gateway.createRoom(accountId, roomInput, signal) },
      { action: 'join-room', invoke: (gateway, signal) => gateway.joinRoom(accountId, { inviteToken }, signal) },
      { action: 'leave-room', invoke: (gateway, signal) => gateway.leaveRoom(accountId, roomId, signal) },
      { action: 'rotate-room-invite', invoke: (gateway, signal) => gateway.rotateRoomInvite(accountId, roomId, inviteToken, signal) },
      { action: 'get-round', invoke: (gateway, signal) => gateway.getRound(accountId, roomId, signal) },
      { action: 'start-round', invoke: (gateway, signal) => gateway.startRound(accountId, roomId, signal) },
      { action: 'get-chat', invoke: (gateway, signal) => gateway.getChat(accountId, roomId, signal) },
      { action: 'send-message', invoke: (gateway, signal) => gateway.sendMessage(accountId, roomId, 'İyi çalışmalar!', 'message-1', signal) },
      { action: 'report-message', invoke: (gateway, signal) => gateway.reportMessage(accountId, roomId, 'message-1', signal) },
      { action: 'set-chat-block', invoke: (gateway, signal) => gateway.setChatBlock(accountId, roomId, 'member-2', true, signal) },
      { action: 'get-playlist', invoke: (gateway, signal) => gateway.getPlaylist(accountId, roomId, signal) },
      { action: 'add-track', invoke: (gateway, signal) => gateway.addTrack(accountId, roomId, track, signal) },
      { action: 'select-track', invoke: (gateway, signal) => gateway.selectTrack(accountId, roomId, 'track-1', signal) },
      { action: 'remove-track', invoke: (gateway, signal) => gateway.removeTrack(accountId, roomId, 'track-1', signal) },
      { action: 'get-round-progress', invoke: (gateway, signal) => gateway.getRoundProgress(accountId, roomId, 2, signal) },
      { action: 'complete-round', invoke: (gateway, signal) => gateway.completeRound(accountId, roomId, 2, signal) },
      { action: 'review-peer', invoke: (gateway, signal) => gateway.reviewPeer(accountId, roomId, 2, 'member-2', 'focused', signal) },
    ];

    it('does not send directory, invite, or membership requests for a different account', async () => {
      const gateway = await browserGateway();
      const fetchRooms = vi.fn();
      vi.stubGlobal('fetch', fetchRooms);
      const accountId = otherSession.user.id;
      const denied = { name: 'AccountAccessDeniedError' };

      await expect(gateway.listRoomDirectory(accountId, cursors)).rejects.toMatchObject(denied);
      await expect(gateway.getInvite(accountId, inviteToken)).rejects.toMatchObject(denied);
      await expect(gateway.createRoom(accountId, roomInput)).rejects.toMatchObject(denied);
      await expect(gateway.joinRoom(accountId, { inviteToken })).rejects.toMatchObject(denied);
      await expect(gateway.leaveRoom(accountId, roomId)).rejects.toMatchObject(denied);
      await expect(gateway.rotateRoomInvite(accountId, roomId, inviteToken)).rejects.toMatchObject(denied);
      expect(fetchRooms).not.toHaveBeenCalled();
    });

    it.each(operations)('cancels $action before sending it if the session ends during verification', async ({ invoke }) => {
      const gateway = await browserGateway();
      const controller = new AbortController();
      const session = Promise.withResolvers<{ data: { session: typeof studentSession }; error: null }>();
      const fetchRooms = vi.fn();
      supabase.client.auth.getSession.mockReturnValueOnce(session.promise);
      vi.stubGlobal('fetch', fetchRooms);

      const request = invoke(gateway, controller.signal);
      expect(supabase.client.auth.getSession).toHaveBeenCalledOnce();
      controller.abort();
      session.resolve({ data: { session: studentSession }, error: null });

      await expect(request).rejects.toMatchObject({ name: 'AbortError' });
      expect(fetchRooms).not.toHaveBeenCalled();
    });

    it.each(operations)('forwards the signal and discards a late $action response after cancellation', async ({ action, invoke }) => {
      const gateway = await browserGateway();
      const controller = new AbortController();
      const started = Promise.withResolvers<void>();
      const response = Promise.withResolvers<Response>();
      const fetchRooms = vi.fn(() => {
        started.resolve();
        return response.promise;
      });
      vi.stubGlobal('fetch', fetchRooms);

      const request = invoke(gateway, controller.signal);
      await started.promise;
      expect(fetchRooms).toHaveBeenCalledExactlyOnceWith(`/api/etut/${action}`, expect.objectContaining({ signal: controller.signal }));
      controller.abort();
      response.resolve(Response.json({ data: null, error: null }));

      await expect(request).rejects.toMatchObject({ name: 'AbortError' });
      expect(supabase.client.auth.getSession).toHaveBeenCalledOnce();
    });

    it.each(['directory', 'invite'] as const)('discards a private %s response after the active account changes', async kind => {
      const gateway = await browserGateway();
      const accountId = studentSession.user.id;
      const privateRoom: ConnectedRoom = {
        ...roomInput, id: roomId, participants: 1, status: 'waiting', occupiedSeats: [1], ownerId: accountId, mySeat: 1, inviteToken,
      };
      const directory: RoomDirectory = {
        publicPage: { rooms: [], nextCursor: null },
        privatePage: { rooms: [privateRoom], nextCursor: null },
        activeRoom: privateRoom,
      };
      const invite: RoomInvite = { id: roomId, name: roomInput.name, subject: roomInput.subject, capacity: roomInput.capacity, requiresPassword: true };
      const started = Promise.withResolvers<void>();
      const response = Promise.withResolvers<{ data: RoomDirectory | RoomInvite; error: null }>();
      supabase.client.rpc.mockImplementationOnce(() => {
        started.resolve();
        return response.promise;
      });

      const request = kind === 'directory'
        ? gateway.listRoomDirectory(accountId, cursors)
        : gateway.getInvite(accountId, inviteToken);
      await started.promise;
      supabase.client.auth.getSession.mockResolvedValue({ data: { session: otherSession }, error: null });
      response.resolve({ data: kind === 'directory' ? directory : invite, error: null });

      await expect(request).rejects.toMatchObject({ name: 'AccountAccessDeniedError' });
      expect(supabase.client.rpc).toHaveBeenCalledOnce();
    });
  });

  describe('account-scoped study room operations', () => {
    const roomId = 'room-1';
    const round = 2;
    const otherSession = { access_token: 'other-access', user: { id: 'other-student' } };

    it('does not send timer, chat, music, or progress requests for a different account', async () => {
      const gateway = await browserGateway();
      const fetchRoom = vi.fn();
      vi.stubGlobal('fetch', fetchRoom);
      supabase.client.auth.getSession.mockResolvedValue({ data: { session: otherSession }, error: null });
      const accountId = studentSession.user.id;
      const denied = { name: 'AccountAccessDeniedError' };

      await expect(gateway.getRound(accountId, roomId)).rejects.toMatchObject(denied);
      await expect(gateway.startRound(accountId, roomId)).rejects.toMatchObject(denied);
      await expect(gateway.getChat(accountId, roomId)).rejects.toMatchObject(denied);
      await expect(gateway.sendMessage(accountId, roomId, 'İyi çalışmalar!', 'message-1')).rejects.toMatchObject(denied);
      await expect(gateway.reportMessage(accountId, roomId, 'message-1')).rejects.toMatchObject(denied);
      await expect(gateway.setChatBlock(accountId, roomId, 'member-2', true)).rejects.toMatchObject(denied);
      await expect(gateway.getPlaylist(accountId, roomId)).rejects.toMatchObject(denied);
      await expect(gateway.addTrack(accountId, roomId, {
        provider: 'youtube', mediaId: 'M7lc1UVf-VE', title: 'Odak müziği',
      })).rejects.toMatchObject(denied);
      await expect(gateway.selectTrack(accountId, roomId, null)).rejects.toMatchObject(denied);
      await expect(gateway.removeTrack(accountId, roomId, 'track-1')).rejects.toMatchObject(denied);
      await expect(gateway.getRoundProgress(accountId, roomId, round)).rejects.toMatchObject(denied);
      await expect(gateway.completeRound(accountId, roomId, round)).rejects.toMatchObject(denied);
      await expect(gateway.reviewPeer(accountId, roomId, round, 'member-2', 'focused')).rejects.toMatchObject(denied);
      expect(fetchRoom).not.toHaveBeenCalled();
    });

    it('discards a late chat response after the active account changes', async () => {
      const gateway = await browserGateway();
      const started = Promise.withResolvers<void>();
      const response = Promise.withResolvers<{ data: ChatFeed; error: null }>();
      supabase.client.rpc.mockImplementationOnce(() => {
        started.resolve();
        return response.promise;
      });

      const read = gateway.getChat(studentSession.user.id, roomId);
      await started.promise;
      supabase.client.auth.getSession.mockResolvedValue({ data: { session: otherSession }, error: null });
      response.resolve({ data: {
        messages: [{
          id: 'message-1', senderId: 'member-1', senderLabel: 'Üye A',
          body: 'İyi çalışmalar!', createdAt: '2026-12-01T12:00:00Z',
        }],
        blockedUsers: [],
      }, error: null });

      await expect(read).rejects.toMatchObject({ name: 'AccountAccessDeniedError' });
      expect(supabase.client.rpc).toHaveBeenCalledExactlyOnceWith('etut_get_chat', { p_room_id: roomId });
    });
  });

  describe('account-scoped profile and role', () => {
    const input = { username: 'ogrenci', age: 17, noticeVersion: '2026-12-03' };
    const profile = { ...input, acknowledgedAt: '2026-12-09T09:30:00.000001+00:00' };
    const otherSession = { access_token: 'other-access', user: { id: 'other-student' } };

    it('reads a missing profile and saves the submitted details for the current account', async () => {
      const gateway = await browserGateway();
      supabase.client.rpc
        .mockResolvedValueOnce({ data: null, error: null })
        .mockResolvedValueOnce({ data: profile, error: null })
        .mockResolvedValueOnce({ data: false, error: null });

      await expect(gateway.getProfile(studentSession.user.id)).resolves.toBeNull();
      await expect(gateway.completeProfile(studentSession.user.id, input)).resolves.toEqual(profile);
      await expect(gateway.isAdmin(studentSession.user.id)).resolves.toBe(false);
      expect(supabase.client.rpc.mock.calls).toEqual([
        ['etut_get_profile'],
        ['etut_complete_profile', { p_username: input.username, p_age: input.age, p_notice_version: input.noticeVersion }],
        ['etut_is_admin'],
      ]);
    });

    it('keeps profile reads, writes and role checks from using a different account session', async () => {
      const gateway = await browserGateway();
      supabase.client.auth.getSession.mockResolvedValue({ data: { session: otherSession }, error: null });

      const accountId = studentSession.user.id;
      const denied = { name: 'AccountAccessDeniedError' };
      await expect(gateway.getProfile(accountId)).rejects.toMatchObject(denied);
      await expect(gateway.completeProfile(accountId, input)).rejects.toMatchObject(denied);
      await expect(gateway.isAdmin(accountId)).rejects.toMatchObject(denied);
      expect(supabase.client.rpc).not.toHaveBeenCalled();
    });

    it('discards profile and role results after the active account changes', async () => {
      const gateway = await browserGateway();
      supabase.client.auth.getSession
        .mockResolvedValueOnce({ data: { session: studentSession }, error: null })
        .mockResolvedValueOnce({ data: { session: otherSession }, error: null })
        .mockResolvedValueOnce({ data: { session: studentSession }, error: null })
        .mockResolvedValueOnce({ data: { session: otherSession }, error: null });
      supabase.client.rpc
        .mockResolvedValueOnce({ data: profile, error: null })
        .mockResolvedValueOnce({ data: true, error: null });

      await expect(gateway.getProfile(studentSession.user.id)).rejects.toMatchObject({ name: 'AccountAccessDeniedError' });
      await expect(gateway.isAdmin(studentSession.user.id)).rejects.toMatchObject({ name: 'AccountAccessDeniedError' });
      expect(supabase.client.rpc.mock.calls).toEqual([['etut_get_profile'], ['etut_is_admin']]);
    });

    it('cancels a profile write before sending it if the session ends during verification', async () => {
      const gateway = await browserGateway();
      const controller = new AbortController();
      const currentSession = Promise.withResolvers<{ data: { session: typeof studentSession }; error: null }>();
      supabase.client.auth.getSession.mockReturnValueOnce(currentSession.promise);

      const write = gateway.completeProfile(studentSession.user.id, input, controller.signal);
      expect(supabase.client.auth.getSession).toHaveBeenCalledOnce();
      controller.abort();
      currentSession.resolve({ data: { session: studentSession }, error: null });

      await expect(write).rejects.toMatchObject({ name: 'AbortError' });
      expect(supabase.client.rpc).not.toHaveBeenCalled();
    });

    it('forwards the session signal and rejects a late profile response after cancellation', async () => {
      const gateway = await browserGateway();
      const controller = new AbortController();
      const started = Promise.withResolvers<void>();
      const response = Promise.withResolvers<Response>();
      const fetchProfile = vi.fn(() => {
        started.resolve();
        return response.promise;
      });
      vi.stubGlobal('fetch', fetchProfile);

      const read = gateway.getProfile(studentSession.user.id, controller.signal);
      await started.promise;
      expect(fetchProfile).toHaveBeenCalledExactlyOnceWith('/api/etut/get-profile', expect.objectContaining({ signal: controller.signal }));
      controller.abort();
      response.resolve(Response.json({ data: profile, error: null }));

      await expect(read).rejects.toMatchObject({ name: 'AbortError' });
      expect(supabase.client.auth.getSession).toHaveBeenCalledOnce();
    });
  });

  describe('personal data summary', () => {
    const session = { access_token: 'test-access', user: { id: 'student' } };
    const otherSession = { access_token: 'other-access', user: { id: 'other-student' } };
    const accountData: AccountData = {
      email: 'student@example.test',
      createdAt: '2026-12-09T09:30:00.000001+00:00',
      profile: {
        username: 'ogrenci',
        age: 17,
        noticeVersion: '2026-12-03',
        acknowledgedAt: '2026-12-09T09:30:00.000001+00:00',
      },
      dailyGoalMinutes: 45,
      completedRounds: [{ focusEndedAt: '2026-12-09T10:10:00.123456+00:00', creditedMinutes: 25 }],
    };

    it('sends an empty body with the expected account session and accepts a refresh of that account', async () => {
      const gateway = await browserGateway();
      const fetchSummary = vi.fn(globalThis.fetch);
      vi.stubGlobal('fetch', fetchSummary);
      supabase.client.auth.getSession
        .mockResolvedValueOnce({ data: { session }, error: null })
        .mockResolvedValueOnce({ data: { session: { ...session, access_token: 'refreshed-access' } }, error: null });
      supabase.client.rpc.mockResolvedValueOnce({ data: accountData, error: null });

      await expect(gateway.getAccountData(session.user.id)).resolves.toEqual(accountData);
      expect(fetchSummary).toHaveBeenCalledExactlyOnceWith('/api/etut/get-account-data', expect.objectContaining({
        body: '{}',
        headers: { Authorization: 'Bearer test-access', 'Content-Type': 'application/json' },
      }));
      expect(supabase.client.rpc).toHaveBeenCalledExactlyOnceWith('etut_get_account_data');
    });

    it.each([
      { state: 'there is no session', current: null },
      { state: 'another account is in session storage', current: otherSession },
    ])('does not request personal data when $state', async ({ current }) => {
      const gateway = await browserGateway();
      const fetchSummary = vi.fn();
      vi.stubGlobal('fetch', fetchSummary);
      supabase.client.auth.getSession.mockResolvedValueOnce({ data: { session: current }, error: null });

      await expect(gateway.getAccountData(session.user.id)).rejects.toThrow('Devam etmek için giriş yap.');
      expect(fetchSummary).not.toHaveBeenCalled();
    });

    it('discards returned data if the account changed in storage while the request was in flight', async () => {
      const gateway = await browserGateway();
      supabase.client.auth.getSession
        .mockResolvedValueOnce({ data: { session }, error: null })
        .mockResolvedValueOnce({ data: { session: otherSession }, error: null });
      supabase.client.rpc.mockResolvedValueOnce({ data: accountData, error: null });

      await expect(gateway.getAccountData(session.user.id)).rejects.toThrow('Devam etmek için giriş yap.');
      expect(supabase.client.rpc).toHaveBeenCalledExactlyOnceWith('etut_get_account_data');
      expect(supabase.client.auth.getSession).toHaveBeenCalledTimes(2);
    });

    it('does not start an export canceled during the first session read', async () => {
      const gateway = await browserGateway();
      const controller = new AbortController();
      const sessionRead = Promise.withResolvers<{ data: { session: typeof session }; error: null }>();
      const fetchSummary = vi.fn();
      vi.stubGlobal('fetch', fetchSummary);
      supabase.client.auth.getSession.mockReturnValueOnce(sessionRead.promise);

      const exportRequest = gateway.getAccountData(session.user.id, controller.signal);
      controller.abort();
      sessionRead.resolve({ data: { session }, error: null });

      await expect(exportRequest).rejects.toMatchObject({ name: 'AbortError' });
      expect(fetchSummary).not.toHaveBeenCalled();
    });

    it('passes cancellation to fetch and discards an export completed after cancellation', async () => {
      const gateway = await browserGateway();
      const controller = new AbortController();
      const requestStarted = Promise.withResolvers<void>();
      const response = Promise.withResolvers<Response>();
      const fetchSummary = vi.fn(() => {
        requestStarted.resolve();
        return response.promise;
      });
      vi.stubGlobal('fetch', fetchSummary);
      supabase.client.auth.getSession.mockResolvedValueOnce({ data: { session }, error: null });

      const exportRequest = gateway.getAccountData(session.user.id, controller.signal);
      await requestStarted.promise;
      expect(fetchSummary).toHaveBeenCalledExactlyOnceWith('/api/etut/get-account-data', expect.objectContaining({
        signal: controller.signal,
        cache: 'no-store',
      }));
      controller.abort();
      response.resolve(Response.json({ data: accountData, error: null }));

      await expect(exportRequest).rejects.toMatchObject({ name: 'AbortError' });
      expect(supabase.client.auth.getSession).toHaveBeenCalledOnce();
    });
  });

  describe('administrator actions and chat reports', () => {
    const accountId = studentSession.user.id;
    const otherSession = { access_token: 'other-access', user: { id: 'different-account' } };
    const messageId = '6c9ed991-9ae5-4d15-b42b-c9209f1f8d90';
    const sentAt = '2026-12-08T12:00:00.123456+03:00';
    const reviewedAt = '2026-12-08T12:01:00.654321+03:00';
    const operations: Array<{
      action: string;
      invoke: (gateway: RoomsGateway, signal: AbortSignal) => Promise<unknown>;
    }> = [
      { action: 'admin-summary', invoke: (gateway, signal) => gateway.getAdminSummary(accountId, signal) },
      { action: 'admin-members', invoke: (gateway, signal) => gateway.getAdminMembers(accountId, '', 0, signal) },
      { action: 'admin-set-ban', invoke: (gateway, signal) => gateway.setMemberBan(accountId, messageId, true, signal) },
      { action: 'admin-log', invoke: (gateway, signal) => gateway.getModerationLog(accountId, signal) },
      { action: 'admin-list-chat-reports', invoke: (gateway, signal) => gateway.listAdminChatReports(accountId, 'pending', null, signal) },
      { action: 'admin-review-chat-report', invoke: (gateway, signal) => gateway.reviewAdminChatReport(accountId, messageId, 'violation', signal) },
    ];

    it.each(operations)('cancels $action before sending it if the session ends during verification', async ({ invoke }) => {
      const gateway = await browserGateway();
      const controller = new AbortController();
      const session = Promise.withResolvers<{ data: { session: null }; error: null }>();
      const fetchAdmin = vi.fn();
      supabase.client.auth.getSession.mockReturnValueOnce(session.promise);
      vi.stubGlobal('fetch', fetchAdmin);

      const request = invoke(gateway, controller.signal);
      expect(supabase.client.auth.getSession).toHaveBeenCalledOnce();
      controller.abort();
      session.resolve({ data: { session: null }, error: null });

      await expect(request).rejects.toMatchObject({ name: 'AbortError' });
      expect(fetchAdmin).not.toHaveBeenCalled();
    });

    it.each(operations)('forwards the signal and ignores a late $action denial after cancellation', async ({ action, invoke }) => {
      const gateway = await browserGateway();
      const controller = new AbortController();
      const started = Promise.withResolvers<void>();
      const response = Promise.withResolvers<Response>();
      const fetchAdmin = vi.fn(() => {
        started.resolve();
        return response.promise;
      });
      vi.stubGlobal('fetch', fetchAdmin);

      const request = invoke(gateway, controller.signal);
      await started.promise;
      expect(fetchAdmin).toHaveBeenCalledExactlyOnceWith(`/api/etut/${action}`, expect.objectContaining({ signal: controller.signal }));
      controller.abort();
      response.resolve(Response.json({ data: null, error: { message: 'etut_admin_mfa_required' } }));

      await expect(request).rejects.toMatchObject({ name: 'AbortError' });
      expect(supabase.client.auth.getSession).toHaveBeenCalledOnce();
    });

    it('preserves the full cursor from the report list when requesting the next page', async () => {
      const gateway = await browserGateway();
      const report: ChatReport = {
        messageId,
        message: 'Bildirilen mesaj',
        sentAt,
        roomName: 'Matematik etüdü',
        senderLabel: 'Öğrenci 1234ABCD',
        reporterCount: 2,
        review: { decision: 'no_action', reviewedAt },
      };
      const firstPage: ChatReports = {
        reports: [report],
        nextCursor: { createdAt: sentAt, id: messageId },
      };
      const lastPage: ChatReports = { reports: [], nextCursor: null };
      supabase.client.rpc.mockResolvedValueOnce({ data: firstPage, error: null })
        .mockResolvedValueOnce({ data: lastPage, error: null });

      const page = await gateway.listAdminChatReports(accountId, 'reviewed');
      expect(page).toEqual(firstPage);
      await expect(gateway.listAdminChatReports(accountId, 'reviewed', page.nextCursor)).resolves.toEqual(lastPage);
      expect(supabase.client.rpc.mock.calls).toEqual([
        ['etut_admin_list_chat_reports', {
          p_status: 'reviewed',
          p_before_created_at: null,
          p_before_id: null,
        }],
        ['etut_admin_list_chat_reports', {
          p_status: 'reviewed',
          p_before_created_at: '2026-12-08T12:00:00.123456+03:00',
          p_before_id: messageId,
        }],
      ]);
    });

    it.each(['violation', 'no_action'] as const)('forwards and returns the %s decision', async decision => {
      const gateway = await browserGateway();
      const review = { decision, reviewedAt };
      supabase.client.rpc.mockResolvedValueOnce({ data: review, error: null });

      await expect(gateway.reviewAdminChatReport(accountId, messageId, decision)).resolves.toEqual(review);
      expect(supabase.client.rpc).toHaveBeenCalledExactlyOnceWith('etut_admin_review_chat_report', {
        p_message_id: messageId,
        p_decision: decision,
      });
    });

    it('maps invalid cursors and report decisions to Turkish', async () => {
      const gateway = await browserGateway();
      supabase.client.rpc.mockResolvedValueOnce({ data: null, error: { message: 'etut_invalid_report_cursor' } })
        .mockResolvedValueOnce({ data: null, error: { message: 'etut_invalid_report_review' } });

      await expect(gateway.listAdminChatReports(accountId, 'pending', { createdAt: sentAt, id: messageId }))
        .rejects.toThrow('Bildirim sayfası açılamadı. Listeyi yenile.');
      await expect(gateway.reviewAdminChatReport(accountId, messageId, 'violation'))
        .rejects.toThrow('Bildirim kararını kontrol edip tekrar dene.');
    });

    it.each([
      ['etut_auth_required', 'Devam etmek için giriş yap.'],
      ['etut_admin_required', 'Bu işlem için yönetici yetkisi gerekiyor.'],
      ['etut_admin_mfa_required', 'Yönetim panelini kullanmak için iki adımlı doğrulamayı tamamla.'],
    ])('preserves the %s access denial from an admin action', async (code, message) => {
      const gateway = await browserGateway();
      const { AdminAccessDeniedError } = await import('./access-error');
      supabase.client.rpc.mockResolvedValueOnce({ data: null, error: { message: code } });

      const result = gateway.reviewAdminChatReport(accountId, messageId, 'violation', new AbortController().signal);
      await expect(result).rejects.toBeInstanceOf(AdminAccessDeniedError);
      await expect(result).rejects.toMatchObject({ code, message });
    });

    it('signals a missing session before making an admin request', async () => {
      const gateway = await browserGateway();
      supabase.client.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: null });

      await expect(gateway.getAdminSummary(accountId)).rejects.toMatchObject({ name: 'AdminAccessDeniedError', code: 'etut_auth_required' });
      expect(supabase.client.rpc).not.toHaveBeenCalled();
    });

    it('does not send admin requests when a different account is active', async () => {
      const gateway = await browserGateway();
      const fetchAdmin = vi.fn();
      vi.stubGlobal('fetch', fetchAdmin);
      supabase.client.auth.getSession.mockResolvedValue({ data: { session: otherSession }, error: null });

      const denied = { name: 'AdminAccessDeniedError', code: 'etut_auth_required' };
      await expect(gateway.getAdminSummary(accountId)).rejects.toMatchObject(denied);
      await expect(gateway.getAdminMembers(accountId, '', 0)).rejects.toMatchObject(denied);
      await expect(gateway.setMemberBan(accountId, messageId, true)).rejects.toMatchObject(denied);
      await expect(gateway.getModerationLog(accountId)).rejects.toMatchObject(denied);
      await expect(gateway.listAdminChatReports(accountId, 'pending')).rejects.toMatchObject(denied);
      await expect(gateway.reviewAdminChatReport(accountId, messageId, 'violation')).rejects.toMatchObject(denied);
      expect(fetchAdmin).not.toHaveBeenCalled();
    });

    it('discards a pending report page after the active account changes', async () => {
      const gateway = await browserGateway();
      const requestStarted = Promise.withResolvers<void>();
      const response = Promise.withResolvers<{ data: ChatReports; error: null }>();
      supabase.client.rpc.mockImplementationOnce(() => {
        requestStarted.resolve();
        return response.promise;
      });

      const result = gateway.listAdminChatReports(accountId, 'pending');
      await requestStarted.promise;
      supabase.client.auth.getSession.mockResolvedValue({ data: { session: otherSession }, error: null });
      response.resolve({
        data: {
          reports: [{
            messageId,
            message: 'Bildirilen özel mesaj',
            sentAt,
            roomName: 'Özel etüt',
            senderLabel: 'Öğrenci 1234ABCD',
            reporterCount: 1,
            review: null,
          }],
          nextCursor: null,
        },
        error: null,
      });

      await expect(result).rejects.toMatchObject({ name: 'AdminAccessDeniedError', code: 'etut_auth_required' });
      expect(supabase.client.rpc).toHaveBeenCalledExactlyOnceWith('etut_admin_list_chat_reports', {
        p_status: 'pending', p_before_created_at: null, p_before_id: null,
      });
    });

    it('keeps protected member errors scoped to the attempted action', async () => {
      const gateway = await browserGateway();
      const { AdminAccessDeniedError } = await import('./access-error');
      supabase.client.rpc.mockResolvedValueOnce({ data: null, error: { message: 'etut_admin_protected' } });

      const result = gateway.setMemberBan(accountId, messageId, true);
      await expect(result).rejects.not.toBeInstanceOf(AdminAccessDeniedError);
      await expect(result).rejects.toThrow('Yönetici hesapları engellenemez.');
    });
  });

  it('passes normalized playlist mutations and maps owner permission errors', async () => {
    const gateway = await browserGateway();
    const rpc = supabase.client.rpc;
    const mediaId = 'M7lc1UVf-VE';
    const track = { id: 'track-1', provider: 'youtube' as const, mediaId, title: 'Odak müziği' };
    const playlist = { tracks: [track], selectedId: track.id, startedAt: 1_000, serverNow: 1_500 };
    rpc.mockResolvedValueOnce({ data: playlist, error: null })
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'etut_music_host_required' } });

    await expect(gateway.getPlaylist(studentSession.user.id, 'room-1')).resolves.toEqual(playlist);
    await gateway.addTrack(studentSession.user.id, 'room-1', { ...track, title: '  Odak müziği  ' });
    await gateway.selectTrack(studentSession.user.id, 'room-1', null);
    await expect(gateway.removeTrack(studentSession.user.id, 'room-1', track.id)).rejects.toThrow('Parça seçimini ve kaldırmayı oda sahibi yapabilir.');

    expect(rpc.mock.calls).toEqual([
      ['etut_get_playlist', { p_room_id: 'room-1' }],
      ['etut_add_track', { p_room_id: 'room-1', p_provider: 'youtube', p_media_id: mediaId, p_title: track.title }],
      ['etut_select_track', { p_room_id: 'room-1', p_track_id: null }],
      ['etut_remove_track', { p_room_id: 'room-1', p_track_id: track.id }],
    ]);
  });

  it('reuses its browser client and sends the exact verified room arguments', async () => {
    const gateway = await browserGateway();
    const room = {
      id: 'oda-1',
      name: 'Deneme',
      subject: 'Matematik',
      capacity: 4,
      visibility: 'private' as const,
      participants: 1,
      workMinutes: 25,
      breakMinutes: 5,
      status: 'waiting' as const,
      occupiedSeats: [1],
      ownerId: 'ogrenci-1',
      mySeat: 1,
      inviteToken: 'token-1',
    };

    expect(supabase.createClient).toHaveBeenCalledExactlyOnceWith(projectUrl, publishableKey);
    supabase.client.rpc.mockResolvedValueOnce({ data: room, error: null });
    await expect(gateway.createRoom(studentSession.user.id, { ...room, password: ' sifre123 ' })).resolves.toEqual(room);
    expect(supabase.client.rpc).toHaveBeenLastCalledWith('etut_create_room', {
      p_name: 'Deneme',
      p_subject: 'Matematik',
      p_capacity: 4,
      p_visibility: 'private',
      p_work_minutes: 25,
      p_break_minutes: 5,
      p_password: ' sifre123 ',
    });

    const { SeatUnavailableError } = await import('./access-error');
    for (const code of ['etut_seat_taken', 'etut_invalid_seat', 'etut_room_full']) {
      supabase.client.rpc.mockResolvedValueOnce({ data: null, error: { message: code } });
      const join = gateway.joinRoom(studentSession.user.id, { roomId: room.id, seat: 1 });
      await expect(join).rejects.toBeInstanceOf(SeatUnavailableError);
      if (code === 'etut_seat_taken') await expect(join).rejects.toThrow('Bu sandalye doldu.');
    }
    expect(supabase.client.rpc).toHaveBeenLastCalledWith('etut_join_room', {
      p_room_id: room.id,
      p_seat: 1,
      p_invite_token: null,
      p_password: null,
    });

    supabase.client.rpc.mockResolvedValueOnce({ data: room, error: null });
    await expect(gateway.joinRoom(studentSession.user.id, { inviteToken: 'token-1', password: ' Şifre123 ' })).resolves.toEqual(room);
    expect(supabase.client.rpc).toHaveBeenLastCalledWith('etut_join_room', {
      p_room_id: null,
      p_seat: null,
      p_invite_token: 'token-1',
      p_password: ' Şifre123 ',
    });

    supabase.client.rpc.mockResolvedValueOnce({ data: { error: 'etut_bad_password' }, error: null });
    await expect(gateway.joinRoom(studentSession.user.id, { inviteToken: 'token-1', password: 'yanlis' })).rejects.toThrow('Oda şifresi yanlış.');
    supabase.client.rpc.mockResolvedValueOnce({ data: { error: 'etut_password_rate_limited' }, error: null });
    await expect(gateway.joinRoom(studentSession.user.id, { inviteToken: 'token-1', password: 'yanlis' })).rejects.toThrow('Çok fazla yanlış şifre denedin.');

    supabase.client.rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(gateway.getInvite(studentSession.user.id, 'expired')).resolves.toBeNull();

    supabase.client.rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(gateway.leaveRoom(studentSession.user.id, room.id)).resolves.toBeUndefined();
    expect(supabase.client.rpc).toHaveBeenLastCalledWith('etut_leave_room', { p_room_id: room.id });
  });

  it('signs out the requesting account with local scope', async () => {
    const gateway = await browserGateway();
    supabase.client.auth.signOut.mockResolvedValueOnce({ error: null });

    await expect(gateway.signOut(studentSession.user.id, new AbortController().signal)).resolves.toBe(true);
    expect(supabase.client.auth.signOut).toHaveBeenCalledExactlyOnceWith({ scope: 'local' });
  });

  it('does not sign out a different account found in session storage', async () => {
    const gateway = await browserGateway();

    await expect(gateway.signOut('other-student', new AbortController().signal)).resolves.toBe(false);
    expect(supabase.client.auth.signOut).not.toHaveBeenCalled();
  });

  it('cancels sign-out when the initiating session changes during verification', async () => {
    const gateway = await browserGateway();
    const controller = new AbortController();
    const lookup = Promise.withResolvers<{ data: { session: typeof studentSession }; error: null }>();
    supabase.client.auth.getSession.mockReturnValueOnce(lookup.promise);
    const result = gateway.signOut(studentSession.user.id, controller.signal);
    controller.abort();
    lookup.resolve({ data: { session: studentSession }, error: null });

    await expect(result).resolves.toBe(false);
    expect(supabase.client.auth.signOut).not.toHaveBeenCalled();
  });

  it('distinguishes a login outage from an unconfirmed email and requires a session on success', async () => {
    const gateway = await browserGateway();
    const { auth } = supabase.client;
    auth.signInWithPassword
      .mockResolvedValueOnce({ error: new AuthRetryableFetchError('Internal details', 503) })
      .mockResolvedValueOnce({ error: new AuthApiError('Internal details', 400, 'email_not_confirmed') })
      .mockResolvedValueOnce({ data: { session: null }, error: null })
      .mockResolvedValueOnce({ data: { session: studentSession }, error: null });
    const login = () => gateway.authenticate('sign-in', 'okul@example.test', 'gece-odasi');

    await expect(login()).rejects.toThrow('Giriş hizmetine ulaşılamadı. Bağlantını kontrol edip biraz sonra tekrar dene.');
    await expect(login()).rejects.toThrow('Giriş yapmadan önce e-posta adresini doğrula.');
    await expect(login()).rejects.toThrow('Oturum açılamadı. Tekrar dene.');
    await expect(login()).resolves.toBe('signed-in');
  });

  it.each([
    ['over_email_send_rate_limit', 429, 'E-posta gönderim sınırına'],
    ['email_address_invalid', 400, 'E-posta hizmeti bu adresi kabul etmedi'],
    ['unexpected_failure', 500, 'Hesap oluşturulamadı. Bilgilerini kontrol edip'],
  ] as const)('maps signup failure %s without exposing provider details or blaming a username', async (code, status, message) => {
    const gateway = await browserGateway();
    const error = new AuthApiError('Private details', status, code);
    supabase.client.auth.signUp.mockResolvedValueOnce({ error });
    const result = gateway.authenticate('sign-up', 'student@example.test', 'secret', null, {
      username: 'student', age: 18, noticeVersion: '2026-12-03',
    });
    await expect(result).rejects.toThrow(message);
    await expect(result).rejects.not.toThrow(/Private details|kullanıcı adı/);
    expect(supabase.client.auth.resend).not.toHaveBeenCalled();
  });

  it.each([
    [inviteToken, '/salon?davet=' + inviteToken],
    [invalidInviteToken, '/salon'],
  ])('resends only signup confirmation with a safe redirect to %s', async (invite, path) => {
    const gateway = await browserGateway();
    const { auth } = supabase.client;
    auth.resend.mockResolvedValueOnce({ error: null });
    await gateway.resendConfirmation(' student@example.test ', invite);
    expect(auth.resend).toHaveBeenCalledExactlyOnceWith({
      type: 'signup', email: 'student@example.test', options: { emailRedirectTo: localSite.origin + path },
    });
    expect(auth.signUp).not.toHaveBeenCalled();
    expect(auth.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  it('distinguishes a resend quota from a successful request', async () => {
    const gateway = await browserGateway();
    supabase.client.auth.resend.mockResolvedValueOnce({
      error: new AuthApiError('Private details', 429, 'over_email_send_rate_limit'),
    });
    await expect(gateway.resendConfirmation('student@example.test')).rejects.toMatchObject({ reason: 'rate-limit' });
  });

  it('awaits account confirmation and maps sign-in errors', async () => {
    const gateway = await browserGateway();
    const { auth } = supabase.client;
    auth.signUp.mockResolvedValueOnce({ data: { session: null }, error: null });

    await expect(gateway.authenticate('sign-up', ' okul@example.test ', 'gucluSifre1')).resolves.toBe('confirm-email');
    expect(auth.signUp).toHaveBeenCalledExactlyOnceWith({
      email: 'okul@example.test',
      password: 'gucluSifre1',
      options: { emailRedirectTo: 'https://etut.test/salon' },
    });

    auth.signInWithPassword.mockResolvedValueOnce({ error: { code: 'invalid_credentials' } });
    await expect(gateway.authenticate('sign-in', 'okul@example.test', 'yanlis')).rejects.toThrow('E-posta adresi veya şifre yanlış.');

    auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: new AuthSessionMissingError() });
    await expect(gateway.getAccount()).resolves.toBeNull();
    const stop = gateway.subscribeAccount(vi.fn());
    stop();
    expect(supabase.unsubscribe).toHaveBeenCalledOnce();
  });

  it.each([
    { invite: null, path: '/salon' },
    { invite: inviteToken, path: `/salon?davet=${inviteToken}` },
    { invite: invalidInviteToken, path: '/salon' },
  ])('limits the dedicated signup redirect to $path', async ({ invite, path }) => {
    const gateway = await browserGateway();
    const { auth } = supabase.client;
    auth.signUp.mockResolvedValueOnce({ data: { session: null }, error: null });

    await gateway.authenticate('sign-up', 'okul@example.test', ' gucluSifre1 ', invite);
    expect(auth.signUp).toHaveBeenCalledExactlyOnceWith({
      email: 'okul@example.test',
      password: ' gucluSifre1 ',
      options: { emailRedirectTo: localSite.origin + path },
    });
  });

  it.each([
    { invite: undefined, path: '/sifre-yenile' },
    { invite: inviteToken, path: `/sifre-yenile?davet=${inviteToken}` },
    { invite: invalidInviteToken, path: '/sifre-yenile' },
  ])('sends a password reset link for $path', async ({ invite, path }) => {
    const gateway = await browserGateway();
    const { auth } = supabase.client;
    auth.resetPasswordForEmail.mockResolvedValueOnce({ error: null });

    await gateway.requestPasswordReset(' okul@example.test ', invite);
    expect(auth.resetPasswordForEmail).toHaveBeenCalledExactlyOnceWith(
      'okul@example.test',
      { redirectTo: localSite.origin + path },
    );
  });

  it('emits only the account from a password recovery session', async () => {
    const gateway = await browserGateway();
    const { auth } = supabase.client;
    const listener = vi.fn();
    const stop = gateway.subscribeRecovery(listener);
    const [[onAuthChange]] = auth.onAuthStateChange.mock.calls;
    onAuthChange('INITIAL_SESSION', null);
    onAuthChange('SIGNED_IN', studentSession as Session);
    onAuthChange('PASSWORD_RECOVERY', null);
    expect(listener).not.toHaveBeenCalled();

    onAuthChange('PASSWORD_RECOVERY', studentSession as Session);
    expect(listener).toHaveBeenCalledExactlyOnceWith(studentSession.user.id);
    stop();
    expect(supabase.unsubscribe).toHaveBeenCalledOnce();
  });

  it('updates the exact entered password in an isolated Auth client for the recovery account', async () => {
    const gateway = await browserGateway();
    await expect(gateway.updatePassword(studentSession.user.id, ' YeniSifre1 ')).resolves.toBeUndefined();
    expect(supabase.createAuthClient).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      url: `${projectUrl}/auth/v1`,
      headers: expect.objectContaining({ apikey: publishableKey, Authorization: `Bearer ${studentSession.access_token}` }),
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    }));
    expect(supabase.detachedAuth.setSession).toHaveBeenCalledExactlyOnceWith({
      access_token: studentSession.access_token, refresh_token: studentSession.refresh_token,
    });
    expect(supabase.detachedAuth.updateUser).toHaveBeenCalledExactlyOnceWith({ password: ' YeniSifre1 ' });
    expect(supabase.detachedAuth.dispose).toHaveBeenCalledOnce();
    expect(supabase.client.auth.updateUser).not.toHaveBeenCalled();
  });

  it('does not open the isolated Auth client when a different account is active', async () => {
    const gateway = await browserGateway();
    await expect(gateway.updatePassword('previous-student', 'YeniSifre1')).rejects.toThrow();
    expect(supabase.createAuthClient).not.toHaveBeenCalled();
    expect(supabase.client.auth.updateUser).not.toHaveBeenCalled();
  });

  it('does not open the isolated Auth client after the active session check is canceled', async () => {
    const gateway = await browserGateway();
    const controller = new AbortController();
    const pending = Promise.withResolvers<{ data: { session: typeof studentSession }; error: null }>();
    supabase.client.auth.getSession.mockReturnValueOnce(pending.promise);

    const outcome = gateway.updatePassword(studentSession.user.id, 'YeniSifre1', controller.signal);
    expect(supabase.client.auth.getSession).toHaveBeenCalledOnce();
    controller.abort();
    pending.resolve({ data: { session: studentSession }, error: null });

    await expect(outcome).rejects.toMatchObject({ name: 'AbortError' });
    expect(supabase.createAuthClient).not.toHaveBeenCalled();
  });

  it('does not update the password after pending isolated session validation is canceled', async () => {
    const gateway = await browserGateway();
    const controller = new AbortController();
    const started = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<{ data: { session: typeof studentSession }; error: null }>();
    supabase.detachedAuth.setSession.mockImplementationOnce(() => {
      started.resolve();
      return pending.promise;
    });

    const outcome = gateway.updatePassword(studentSession.user.id, 'YeniSifre1', controller.signal);
    await started.promise;
    expect(supabase.createAuthClient).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ fetch: expect.any(Function) }));
    controller.abort();
    pending.resolve({ data: { session: studentSession }, error: null });

    await expect(outcome).rejects.toMatchObject({ name: 'AbortError' });
    expect(supabase.detachedAuth.updateUser).not.toHaveBeenCalled();
    expect(supabase.detachedAuth.dispose).toHaveBeenCalledOnce();
  });

  it('discards a password update result that arrives after cancellation', async () => {
    const gateway = await browserGateway();
    const controller = new AbortController();
    const started = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<{ data: { user: typeof studentSession.user }; error: null }>();
    supabase.detachedAuth.updateUser.mockImplementationOnce(() => {
      started.resolve();
      return pending.promise;
    });

    const outcome = gateway.updatePassword(studentSession.user.id, 'YeniSifre1', controller.signal);
    await started.promise;
    controller.abort();
    pending.resolve({ data: { user: studentSession.user }, error: null });

    await expect(outcome).rejects.toMatchObject({ name: 'AbortError' });
    expect(supabase.detachedAuth.dispose).toHaveBeenCalledOnce();
    expect(supabase.client.auth.updateUser).not.toHaveBeenCalled();
  });

  it('does not update the password if the account changes during isolated session validation', async () => {
    const gateway = await browserGateway();
    supabase.detachedAuth.setSession.mockImplementationOnce(async () => {
      supabase.client.auth.getSession.mockResolvedValue({
        data: { session: { ...studentSession, user: { id: 'other-student' } } }, error: null,
      });
      return { data: { session: studentSession, user: studentSession.user }, error: null };
    });

    await expect(gateway.updatePassword(studentSession.user.id, 'YeniSifre1')).rejects.toThrow();
    expect(supabase.detachedAuth.updateUser).not.toHaveBeenCalled();
    expect(supabase.detachedAuth.dispose).toHaveBeenCalledOnce();
    expect(supabase.client.auth.updateUser).not.toHaveBeenCalled();
  });

  it('does not update the password if the provider identifies a different account', async () => {
    const gateway = await browserGateway();
    const otherSession = { ...studentSession, user: { id: 'other-student' } };
    supabase.detachedAuth.setSession.mockResolvedValueOnce({
      data: { session: otherSession, user: otherSession.user }, error: null,
    });

    await expect(gateway.updatePassword(studentSession.user.id, 'YeniSifre1')).rejects.toThrow();
    expect(supabase.detachedAuth.updateUser).not.toHaveBeenCalled();
    expect(supabase.detachedAuth.dispose).toHaveBeenCalledOnce();
  });

  it('rejects the completed password update after the account changes without writing shared Auth', async () => {
    const gateway = await browserGateway();
    supabase.detachedAuth.updateUser.mockImplementationOnce(async () => {
      supabase.client.auth.getSession.mockResolvedValue({
        data: { session: { ...studentSession, user: { id: 'other-student' } } }, error: null,
      });
      return { data: { user: studentSession.user }, error: null };
    });

    await expect(gateway.updatePassword(studentSession.user.id, 'YeniSifre1')).rejects.toThrow();
    expect(supabase.detachedAuth.dispose).toHaveBeenCalledOnce();
    expect(supabase.client.auth.updateUser).not.toHaveBeenCalled();
  });

  it('maps recovery errors to Turkish without exposing provider details', async () => {
    const gateway = await browserGateway();
    const { auth } = supabase.client;
    auth.resetPasswordForEmail.mockResolvedValueOnce({ error: { message: 'Provider error detail' } });
    await expect(gateway.requestPasswordReset('okul@example.test')).rejects.toThrow(
      'Şifre yenileme e-postası gönderilemedi. Tekrar dene.',
    );

    supabase.detachedAuth.updateUser.mockResolvedValueOnce({ error: { name: 'AuthSessionMissingError' } });
    await expect(gateway.updatePassword(studentSession.user.id, 'YeniSifre1')).rejects.toThrow(
      'Şifre yenileme oturumu sona erdi. Yeni bir bağlantı iste.',
    );
  });

  it('invalidates after room changes and reconnect, and stops after cleanup', async () => {
    const gateway = await browserGateway();
    const listener = vi.fn();
    const stop = gateway.subscribeRooms(listener);

    expect(supabase.channel.on).toHaveBeenCalledExactlyOnceWith('postgres_changes', {
      event: '*',
      schema: 'public',
      table: 'etut_rooms',
    }, expect.any(Function));
    const [[, , onUpdate]] = supabase.channel.on.mock.calls;
    const [[onStatus]] = supabase.channel.subscribe.mock.calls;
    onStatus('SUBSCRIBED');
    onUpdate();
    onStatus('CHANNEL_ERROR');
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    onUpdate();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(supabase.client.removeChannel).toHaveBeenCalledExactlyOnceWith(supabase.channel);
  });

  it('reads and starts server-timed rounds and converts permission errors', async () => {
    const gateway = await browserGateway();
    const waiting: SharedRound = {
      round: 0,
      startedAt: null,
      serverNow: 1796100000000,
      workMinutes: 25,
      breakMinutes: 5,
    };
    const started: SharedRound = { ...waiting, round: 1, startedAt: waiting.serverNow };
    supabase.client.rpc
      .mockResolvedValueOnce({ data: waiting, error: null })
      .mockResolvedValueOnce({ data: started, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'etut_host_required' } });

    await expect(gateway.getRound(studentSession.user.id, 'room-1')).resolves.toEqual(waiting);
    await expect(gateway.startRound(studentSession.user.id, 'room-1')).resolves.toEqual(started);
    expect(supabase.client.rpc).toHaveBeenNthCalledWith(1, 'etut_get_round', { p_room_id: 'room-1' });
    expect(supabase.client.rpc).toHaveBeenNthCalledWith(2, 'etut_start_round', { p_room_id: 'room-1' });
    await expect(gateway.startRound(studentSession.user.id, 'room-1')).rejects.toThrow('Çalışma turunu yalnızca oda sahibi başlatabilir.');
  });

  it('relays chat reads, idempotent sends, reports, and block changes', async () => {
    const gateway = await browserGateway();
    const feed: ChatFeed = {
      messages: [{
        id: 'message-1',
        senderId: 'member-1',
        senderLabel: 'Üye A',
        body: 'İyi çalışmalar!',
        createdAt: '2026-12-01T12:00:00Z',
      }],
      blockedUsers: [{ id: 'member-2', label: 'Üye B' }],
    };
    const success = { data: null, error: null };
    supabase.client.rpc
      .mockResolvedValueOnce({ data: feed, error: null })
      .mockResolvedValueOnce(success)
      .mockResolvedValueOnce(success)
      .mockResolvedValueOnce(success)
      .mockResolvedValueOnce({ data: null, error: { message: 'etut_chat_closed' } });

    await expect(gateway.getChat(studentSession.user.id, 'room-1')).resolves.toEqual(feed);
    await expect(gateway.sendMessage(studentSession.user.id, 'room-1', 'İyi çalışmalar!', 'message-2')).resolves.toBeUndefined();
    await expect(gateway.reportMessage(studentSession.user.id, 'room-1', 'message-1')).resolves.toBeUndefined();
    await expect(gateway.setChatBlock(studentSession.user.id, 'room-1', 'member-2', false)).resolves.toBeUndefined();
    expect(supabase.client.rpc.mock.calls).toEqual([
      ['etut_get_chat', { p_room_id: 'room-1' }],
      ['etut_send_message', { p_room_id: 'room-1', p_body: 'İyi çalışmalar!', p_message_id: 'message-2' }],
      ['etut_report_message', { p_room_id: 'room-1', p_message_id: 'message-1' }],
      ['etut_set_chat_block', { p_room_id: 'room-1', p_user_id: 'member-2', p_blocked: false }],
    ]);
    await expect(gateway.sendMessage(studentSession.user.id, 'room-1', 'Bir mesaj', 'message-3')).rejects.toThrow('Sohbet mola sırasında açık.');
  });

  it('listens only to updates for the specified room, including subscription recovery', async () => {
    const gateway = await browserGateway();
    const listener = vi.fn();
    const close = gateway.subscribeSession('room-1', listener);
    expect(supabase.channel.on).toHaveBeenCalledExactlyOnceWith('postgres_changes', {
      event: 'UPDATE',
      schema: 'public',
      table: 'etut_rooms',
      filter: 'id=eq.room-1',
    }, expect.any(Function));

    const [[, , onUpdate]] = supabase.channel.on.mock.calls;
    const [[onStatus]] = supabase.channel.subscribe.mock.calls;
    onStatus('SUBSCRIBED');
    onUpdate();
    onStatus('CHANNEL_ERROR');
    onStatus('SUBSCRIBED');
    expect(listener).toHaveBeenCalledTimes(3);
    close();
    onStatus('SUBSCRIBED');
    onUpdate();
    expect(listener).toHaveBeenCalledTimes(3);
    expect(supabase.client.removeChannel).toHaveBeenCalledExactlyOnceWith(supabase.channel);
  });

  it('reads progress and forwards the exact goal, completion, and peer review arguments', async () => {
    const gateway = await browserGateway();
    const summary: ProgressSummary = {
      targetMinutes: 120,
      todayMinutes: 25,
      weekStart: '2026-11-30',
      myRank: 2,
      myPoints: 25,
      leaderboard: [{ rank: 2, label: 'Etüt Üyesi', points: 25, isMe: true }],
      feedback: [{ tag: 'focused', count: 1 }],
    };
    const round: RoundProgress = {
      eligible: true,
      completed: false,
      minutes: 25,
      peers: [{ id: 'member-2', label: 'Üye B', reviewed: false }],
    };
    const newGoal = { ...summary, targetMinutes: 90 };
    const completed = { ...round, completed: true };
    supabase.client.rpc
      .mockResolvedValueOnce({ data: summary, error: null })
      .mockResolvedValueOnce({ data: newGoal, error: null })
      .mockResolvedValueOnce({ data: round, error: null })
      .mockResolvedValueOnce({ data: completed, error: null })
      .mockResolvedValueOnce({ data: null, error: null });

    await expect(gateway.getProgress(studentSession.user.id)).resolves.toEqual(summary);
    await expect(gateway.setGoal(studentSession.user.id, 90)).resolves.toEqual(newGoal);
    await expect(gateway.getRoundProgress(studentSession.user.id, 'room-1', 2)).resolves.toEqual(round);
    await expect(gateway.completeRound(studentSession.user.id, 'room-1', 2)).resolves.toEqual(completed);
    await expect(gateway.reviewPeer(studentSession.user.id, 'room-1', 2, 'member-2', 'focused')).resolves.toBeUndefined();
    expect(supabase.client.rpc.mock.calls).toEqual([
      ['etut_get_progress'],
      ['etut_set_goal', { p_target_minutes: 90 }],
      ['etut_get_round_progress', { p_room_id: 'room-1', p_round: 2 }],
      ['etut_complete_round', { p_room_id: 'room-1', p_round: 2 }],
      ['etut_review_peer', { p_room_id: 'room-1', p_round: 2, p_user_id: 'member-2', p_tag: 'focused' }],
    ]);
  });

  it('shows Turkish progress errors without leaking database details', async () => {
    const gateway = await browserGateway();
    supabase.client.rpc
      .mockResolvedValueOnce({ data: null, error: { message: 'etut_invalid_goal' } })
      .mockResolvedValueOnce({ data: null, error: { message: 'etut_round_ineligible' } })
      .mockResolvedValueOnce({ data: null, error: { message: 'etut_invalid_review' } })
      .mockResolvedValueOnce({ data: null, error: { message: 'database details' } });

    await expect(gateway.setGoal(studentSession.user.id, 0)).rejects.toThrow('Günlük hedef için geçerli bir dakika değeri gir.');
    await expect(gateway.completeRound(studentSession.user.id, 'room-1', 2)).rejects.toThrow('Bu çalışma turu hesabına eklenemiyor.');
    await expect(gateway.reviewPeer(studentSession.user.id, 'room-1', 2, 'member-2', 'focused')).rejects.toThrow('Bu tur için bu katılımcıya geri bildirim gönderilemiyor.');
    await expect(gateway.getProgress(studentSession.user.id)).rejects.toThrow('Çalışma özeti yüklenemedi. Tekrar dene.');
  });

  it('does not send progress reads or goal writes for a different account in session storage', async () => {
    const gateway = await browserGateway();
    const fetchProgress = vi.fn();
    vi.stubGlobal('fetch', fetchProgress);

    await expect(gateway.getProgress('previous-student')).rejects.toMatchObject({ name: 'AccountAccessDeniedError' });
    await expect(gateway.setGoal('previous-student', 90)).rejects.toMatchObject({ name: 'AccountAccessDeniedError' });
    expect(fetchProgress).not.toHaveBeenCalled();
  });

  it.each(['read', 'save'])('discards the result of a progress %s if the session changes during the request', async operation => {
    const gateway = await browserGateway();
    const summary: ProgressSummary = {
      targetMinutes: 90, todayMinutes: 25, weekStart: '2026-11-30', myRank: null, myPoints: 0, leaderboard: [], feedback: [],
    };
    supabase.client.auth.getSession
      .mockResolvedValueOnce({ data: { session: studentSession }, error: null })
      .mockResolvedValueOnce({ data: { session: { access_token: 'other-access', user: { id: 'other-student' } } }, error: null });
    supabase.client.rpc.mockResolvedValueOnce({ data: summary, error: null });

    const request = operation === 'read'
      ? gateway.getProgress(studentSession.user.id)
      : gateway.setGoal(studentSession.user.id, 90);
    await expect(request).rejects.toMatchObject({ name: 'AccountAccessDeniedError' });
    expect(supabase.client.rpc).toHaveBeenCalledOnce();
  });

  it('signals an authoritative refusal while requesting progress for the current account', async () => {
    const gateway = await browserGateway();
    supabase.client.rpc.mockResolvedValueOnce({ data: null, error: { message: 'etut_member_banned' } });

    await expect(gateway.getProgress(studentSession.user.id)).rejects.toMatchObject({
      name: 'AccountAccessDeniedError', message: 'Yönetici bu hesabın ETÜT erişimini engelledi.',
    });
  });
});
