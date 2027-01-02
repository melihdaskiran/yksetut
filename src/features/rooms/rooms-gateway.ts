import { createClient, isAuthError, isAuthRetryableFetchError } from '@supabase/supabase-js';
import type { AuthError, Session, SupabaseClient, User } from '@supabase/supabase-js';

import { accountPath, salonPath } from '../auth/auth-navigation';
import { EmailDeliveryError } from '../auth/email-delivery';
import { isMissingAuthSession } from '../auth/auth-session-error';
import { createIsolatedSupabaseAuth } from '../auth/isolated-supabase-auth';
import type {
  AdminMembers, AdminSummary, ChatReportCursor, ChatReportDecision, ChatReportReview, ChatReports, ChatReportStatus,
  ModerationEvent,
} from '../admin/admin-model';
import type { AccountProfile, ProfileInput } from '../auth/profile-model';
import { getSupabaseConfig } from '../auth/supabase-config';
import { AccountAccessDeniedError, AdminAccessDeniedError, isAccountAccessDeniedCode, isAdminAccessDeniedCode, isRoomAccessDeniedCode, RoomAccessDeniedError, SeatUnavailableError } from './access-error';
import type { RoomInput } from './model';
import type { RoomPlaylist, TrackInput } from './playlist-model';
import { actionPath } from './rooms-contract';
import type {
  Account, AccountData, ChatFeed, ConnectedRoom, EtutAction, EtutFunctions, PeerTag, ProgressSummary,
  RoomDirectory, RoomDirectoryCursors, RoomInvite, RoomsDatabase, RoundProgress, SharedRound,
} from './rooms-contract';

export type {
  Account, AccountData, ChatFeed, ChatMessage, ConnectedRoom, PeerTag, ProgressSummary,
  RoomCursor, RoomDirectory, RoomDirectoryCursors, RoomInvite, RoomPage, RoundProgress, SharedRound,
} from './rooms-contract';

type AuthMode = 'sign-in' | 'sign-up';
type JoinRoomInput = { roomId?: string; seat?: number; inviteToken?: string; password?: string };
type RpcArguments<Action extends EtutAction> = EtutFunctions[Action]['Args'] extends never
  ? []
  : [EtutFunctions[Action]['Args']];
type RpcResult<Action extends EtutAction> = {
  data: EtutFunctions[Action]['Returns'] | null;
  error: { message: string } | null;
};
type AccountAction = 'etut_get_account_data' | 'etut_get_profile' | 'etut_complete_profile' |
  'etut_is_admin' | 'etut_get_progress' | 'etut_set_goal';
type AdminAction = Extract<EtutAction, `etut_admin_${string}`>;

export type RoomsGateway = {
  getAccount(): Promise<Account | null>;
  getAccountData(expectedAccountId: string, signal?: AbortSignal): Promise<AccountData>;
  subscribeAccount(listener: (account: Account | null) => void): () => void;
  authenticate(mode: AuthMode, email: string, password: string, inviteToken?: string | null, profile?: ProfileInput): Promise<'signed-in' | 'confirm-email'>;
  getProfile(expectedAccountId: string, signal?: AbortSignal): Promise<AccountProfile | null>;
  completeProfile(expectedAccountId: string, profile: ProfileInput, signal?: AbortSignal): Promise<AccountProfile>;
  isAdmin(expectedAccountId: string, signal?: AbortSignal): Promise<boolean>;
  getAdminSummary(expectedAccountId: string, signal?: AbortSignal): Promise<AdminSummary>;
  getAdminMembers(expectedAccountId: string, search: string, offset: number, signal?: AbortSignal): Promise<AdminMembers>;
  setMemberBan(expectedAccountId: string, userId: string, banned: boolean, signal?: AbortSignal): Promise<void>;
  getModerationLog(expectedAccountId: string, signal?: AbortSignal): Promise<ModerationEvent[]>;
  listAdminChatReports(expectedAccountId: string, status: ChatReportStatus, cursor?: ChatReportCursor | null, signal?: AbortSignal): Promise<ChatReports>;
  reviewAdminChatReport(expectedAccountId: string, messageId: string, decision: ChatReportDecision, signal?: AbortSignal): Promise<ChatReportReview>;
  resendConfirmation(email: string, inviteToken?: string | null): Promise<void>;
  requestPasswordReset(email: string, inviteToken?: string | null): Promise<void>;
  subscribeRecovery(listener: (accountId: string) => void): () => void;
  updatePassword(expectedAccountId: string, password: string, signal?: AbortSignal): Promise<void>;
  signOut(expectedAccountId: string, signal: AbortSignal): Promise<boolean>;
  listRooms(): Promise<ConnectedRoom[]>;
  listRoomDirectory(expectedAccountId: string, cursors: RoomDirectoryCursors, signal?: AbortSignal): Promise<RoomDirectory>;
  createRoom(expectedAccountId: string, input: RoomInput, signal?: AbortSignal): Promise<ConnectedRoom>;
  joinRoom(expectedAccountId: string, input: JoinRoomInput, signal?: AbortSignal): Promise<ConnectedRoom>;
  leaveRoom(expectedAccountId: string, roomId: string, signal?: AbortSignal): Promise<void>;
  getInvite(expectedAccountId: string, token: string, signal?: AbortSignal): Promise<RoomInvite | null>;
  rotateRoomInvite(expectedAccountId: string, roomId: string, expectedToken: string, signal?: AbortSignal): Promise<string>;
  subscribeRooms(listener: () => void): () => void;
  getRound(expectedAccountId: string, roomId: string, signal?: AbortSignal): Promise<SharedRound>;
  startRound(expectedAccountId: string, roomId: string, signal?: AbortSignal): Promise<SharedRound>;
  getChat(expectedAccountId: string, roomId: string, signal?: AbortSignal): Promise<ChatFeed>;
  sendMessage(expectedAccountId: string, roomId: string, body: string, messageId: string, signal?: AbortSignal): Promise<void>;
  reportMessage(expectedAccountId: string, roomId: string, messageId: string, signal?: AbortSignal): Promise<void>;
  setChatBlock(expectedAccountId: string, roomId: string, userId: string, blocked: boolean, signal?: AbortSignal): Promise<void>;
  getPlaylist(expectedAccountId: string, roomId: string, signal?: AbortSignal): Promise<RoomPlaylist>;
  addTrack(expectedAccountId: string, roomId: string, input: TrackInput, signal?: AbortSignal): Promise<void>;
  selectTrack(expectedAccountId: string, roomId: string, trackId: string | null, signal?: AbortSignal): Promise<void>;
  removeTrack(expectedAccountId: string, roomId: string, trackId: string, signal?: AbortSignal): Promise<void>;
  subscribeSession(roomId: string, listener: () => void): () => void;
  getProgress(expectedAccountId: string, signal?: AbortSignal): Promise<ProgressSummary>;
  setGoal(expectedAccountId: string, targetMinutes: number, signal?: AbortSignal): Promise<ProgressSummary>;
  getRoundProgress(expectedAccountId: string, roomId: string, round: number, signal?: AbortSignal): Promise<RoundProgress>;
  completeRound(expectedAccountId: string, roomId: string, round: number, signal?: AbortSignal): Promise<RoundProgress>;
  reviewPeer(expectedAccountId: string, roomId: string, round: number, userId: string, tag: PeerTag, signal?: AbortSignal): Promise<void>;
};

const roomErrors: Readonly<Record<string, string>> = {
  etut_invalid_profile: 'Kullanıcı adını, yaşını ve aydınlatma metni onayını kontrol et.',
  etut_profile_required: 'Salonu kullanmak için önce profilini tamamla.',
  etut_email_unverified: 'Devam etmek için e-posta adresini doğrula.',
  etut_username_taken: 'Bu kullanıcı adı alınmış. Başka bir kullanıcı adı seç.',
  etut_member_banned: 'Yönetici bu hesabın ETÜT erişimini engelledi.',
  etut_admin_required: 'Bu işlem için yönetici yetkisi gerekiyor.',
  etut_admin_mfa_required: 'Yönetim panelini kullanmak için iki adımlı doğrulamayı tamamla.',
  etut_admin_protected: 'Yönetici hesapları engellenemez.',
  etut_admin_invalid_member: 'Üye bulunamadı.',
  etut_invalid_report_review: 'Bildirim kararını kontrol edip tekrar dene.',
  etut_invalid_report_cursor: 'Bildirim sayfası açılamadı. Listeyi yenile.',
  etut_auth_required: 'Devam etmek için giriş yap.',
  etut_invalid_room: 'Oda bilgilerini kontrol edip tekrar dene.',
  etut_invite_rotation_unavailable: 'Davet yenileme şu anda kullanılamıyor. Eski bağlantı hâlâ geçerli olabilir.',
  etut_invalid_room_cursor: 'Oda listesindeki sayfa geçersiz. Listeyi yenile.',
  etut_room_creation_rate_limited: 'Son 30 dakikada 5 oda açtın. Yeni oda açmak için biraz bekle.',
  etut_invalid_seat: 'Bu sandalye bu odada bulunmuyor. Başka bir sandalye seç.',
  etut_bad_password: 'Oda şifresi yanlış. Tekrar dene.',
  etut_password_rate_limited: 'Çok fazla yanlış şifre denedin. Birkaç dakika bekleyip tekrar dene.',
  etut_room_not_found: 'Oda bulunamadı veya davet bağlantısı artık geçerli değil.',
  etut_room_full: 'Oda doldu. Başka bir oda seçebilirsin.',
  etut_seat_taken: 'Bu sandalye doldu. Başka bir sandalye seç.',
  etut_active_room: 'Başka bir odaya katılmadan önce bulunduğun odadan ayrıl.',
  etut_host_required: 'Çalışma turunu yalnızca oda sahibi başlatabilir.',
  etut_round_active: 'Bu odada bir tur zaten devam ediyor.',
  etut_chat_closed: 'Sohbet mola sırasında açık.',
  etut_invalid_message: 'Mesajı kontrol edip tekrar dene.',
  etut_message_not_found: 'Bu mesaj artık bulunamıyor.',
  etut_invalid_block: 'Bu kullanıcı için engelleme ayarı değiştirilemedi.',
  etut_chat_rate_limited: 'Kısa bir süre bekleyip tekrar mesaj gönder.',
  etut_invalid_track: 'Parça bağlantısını ve adını kontrol edip tekrar dene.',
  etut_playlist_full: 'Oda kuyruğu dolu. Oda sahibi bir parça kaldırabilir.',
  etut_track_not_found: 'Bu parça artık oda kuyruğunda bulunmuyor.',
  etut_music_host_required: 'Parça seçimini ve kaldırmayı oda sahibi yapabilir.',
  etut_invalid_goal: 'Günlük hedef için geçerli bir dakika değeri gir.',
  etut_round_not_found: 'Bu çalışma turu bulunamadı.',
  etut_round_ineligible: 'Bu çalışma turu hesabına eklenemiyor.',
  etut_invalid_review: 'Bu tur için bu katılımcıya geri bildirim gönderilemiyor.',
};

const authErrors: Readonly<Record<string, string>> = {
  email_address_invalid: 'E-posta hizmeti bu adresi kabul etmedi. Adresi kontrol et. Doğruysa site yöneticisine bildir.',
  email_address_not_authorized: 'Bu adrese e-posta gönderilemiyor. Site yöneticisine bildir.',
  email_exists: 'Bu e-posta adresiyle bir hesap var. Giriş yapmayı dene.',
  invalid_credentials: 'E-posta adresi veya şifre yanlış.',
  over_request_rate_limit: 'Kısa bir süre bekleyip tekrar dene.',
  same_password: 'Mevcut şifrenden farklı bir şifre seç.',
  signup_disabled: 'Şu anda yeni hesap açılamıyor.',
  user_already_exists: 'Bu e-posta adresiyle bir hesap var. Giriş yapmayı dene.',
  weak_password: 'Daha güçlü bir şifre seç.',
};

let gateway: RoomsGateway | undefined;
let browserClient: SupabaseClient<RoomsDatabase> | undefined;

function readConfiguration() {
  return getSupabaseConfig(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
}

export function isRoomsGatewayConfigured(): boolean {
  return readConfiguration() !== null;
}

export function getBrowserSupabaseClient(): SupabaseClient<RoomsDatabase> | null {
  if (typeof window === 'undefined') return null;
  if (browserClient) return browserClient;

  const configuration = readConfiguration();
  if (!configuration) return null;

  browserClient = createClient<RoomsDatabase>(configuration.url, configuration.key);
  return browserClient;
}

export function getRoomsGateway(): RoomsGateway | null {
  if (typeof window === 'undefined') return null;
  if (gateway) return gateway;
  const client = getBrowserSupabaseClient();
  if (!client) return null;
  gateway = createRoomsGateway(client);
  return gateway;
}

function toAccount(user: User | null | undefined): Account | null {
  return user?.email ? { id: user.id, email: user.email } : null;
}

function toAuthError(error: AuthError, fallback: string): Error {
  const code = error.code;
  if (code === 'email_not_confirmed') return new EmailDeliveryError('unconfirmed');
  if (code === 'over_email_send_rate_limit') return new EmailDeliveryError('rate-limit');
  return new Error(code && Object.hasOwn(authErrors, code) ? authErrors[code] : fallback);
}

function checkRoomError(error: { message: string } | null, fallback: string) {
  if (error) throw toRoomError(error.message, fallback);
}

function toRoomError(code: string, fallback: string): Error {
  const message = Object.hasOwn(roomErrors, code) ? roomErrors[code] : fallback;
  if (code === 'etut_seat_taken' || code === 'etut_invalid_seat' || code === 'etut_room_full') {
    return new SeatUnavailableError(message);
  }
  return isRoomAccessDeniedCode(code) ? new RoomAccessDeniedError(code, message) : new Error(message);
}

function requireResult<T>(data: T | null, error: { message: string } | null, fallback: string): T {
  checkRoomError(error, fallback);
  if (data === null) throw new Error(fallback);
  return data;
}

const roomIdPattern = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const recoveryExpired = 'Şifre yenileme oturumu sona erdi. Yeni bir bağlantı iste.';
const sessionUnavailable = 'Oturum kontrol edilemedi. Tekrar dene.';

async function readAuthSession<Data>(request: Promise<{ data: Data; error: AuthError | null }>) {
  try {
    const { data, error } = await request;
    if (error) throw error;
    return data;
  } catch (error) {
    if (isMissingAuthSession(error)) return null;
    if (isAuthError(error)) throw toAuthError(error, sessionUnavailable);
    throw new Error(sessionUnavailable);
  }
}

function checkRecoveryError(error: AuthError | null) {
  if (error?.name === 'AuthSessionMissingError') throw new Error(recoveryExpired);
  if (error) throw toAuthError(error, 'Şifre güncellenemedi. Tekrar dene.');
}

function isRoomInviteToken(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{48}$/.test(value);
}

function createRoomsGateway(client: SupabaseClient<RoomsDatabase>): RoomsGateway {
  let subscriptionId = 0;

  async function currentSession() {
    const data = await readAuthSession<{ session: Session | null }>(client.auth.getSession());
    return data?.session ?? null;
  }

  async function requireAccountSession(expectedAccountId: string) {
    const session = await currentSession();
    if (!session || session.user?.id !== expectedAccountId) throw new AccountAccessDeniedError(roomErrors.etut_auth_required);
    return session;
  }

  async function requestRpc<Action extends EtutAction>(
    action: Action, accessToken: string, args: RpcArguments<Action>, signal?: AbortSignal,
  ): Promise<RpcResult<Action>> {
    const result = await fetch(actionPath(action), {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(args[0] ?? {}),
      signal,
    });
    if (!result.headers.get('content-type')?.startsWith('application/json')) {
      return { data: null, error: { message: 'etut_api_unavailable' } };
    }
    return await result.json() as RpcResult<Action>;
  }

  async function rpc<Action extends EtutAction>(action: Action, ...args: RpcArguments<Action>): Promise<RpcResult<Action>> {
    const session = await currentSession();
    if (!session) return { data: null, error: { message: 'etut_auth_required' } };
    return requestRpc(action, session.access_token, args);
  }

  async function scopedRpc<Action extends EtutAction>(
    action: Action, accountId: string, args: RpcArguments<Action>, signal?: AbortSignal,
  ): Promise<RpcResult<Action>> {
    // Session storage may change before the cross-tab auth notification arrives.
    signal?.throwIfAborted();
    const session = await requireAccountSession(accountId);
    signal?.throwIfAborted();
    const result = await requestRpc(action, session.access_token, args, signal);
    signal?.throwIfAborted();
    await requireAccountSession(accountId);
    signal?.throwIfAborted();
    return result;
  }

  async function accountRpc<Action extends AccountAction>(
    action: Action, accountId: string, args: RpcArguments<Action>, signal?: AbortSignal,
  ) {
    const result = await scopedRpc(action, accountId, args, signal);
    const { error } = result;
    if (error && isAccountAccessDeniedCode(error.message)) {
      throw new AccountAccessDeniedError(roomErrors[error.message], error.message);
    }
    return result;
  }

  async function adminRpc<Action extends AdminAction>(
    action: Action, accountId: string, args: RpcArguments<Action>, signal?: AbortSignal,
  ) {
    const result = await scopedRpc(action, accountId, args, signal).catch((error: unknown) => {
      signal?.throwIfAborted();
      if (error instanceof AccountAccessDeniedError) {
        throw new AdminAccessDeniedError('etut_auth_required', error.message);
      }
      throw error;
    });
    signal?.throwIfAborted();
    if (result.error && isAdminAccessDeniedCode(result.error.message)) {
      const code = result.error.message;
      throw new AdminAccessDeniedError(code, roomErrors[code]);
    }
    return result;
  }

  function subscribeRoomChanges(listener: () => void, roomId?: string) {
    let active = true;
    function invalidate() {
      if (active) listener();
    }

    const filter = roomId === undefined ? { event: '*' as const } : { event: 'UPDATE' as const, filter: `id=eq.${roomId}` };
    const channel = client.channel(`etut-room-events-${++subscriptionId}`)
      .on('postgres_changes', { schema: 'public', table: 'etut_rooms', ...filter }, invalidate)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') invalidate();
      });

    return () => {
      active = false;
      void client.removeChannel(channel).catch(() => {});
    };
  }

  return {
    async getAccount() {
      const data = await readAuthSession<{ user: User | null }>(client.auth.getUser());
      return toAccount(data?.user);
    },

    async getAccountData(expectedAccountId, signal) {
      const { data, error } = await accountRpc('etut_get_account_data', expectedAccountId, [], signal);
      return requireResult(data, error, 'Kişisel veri özeti yüklenemedi. Tekrar dene.');
    },

    subscribeAccount(listener) {
      const { data } = client.auth.onAuthStateChange((_event, session) => {
        listener(toAccount(session?.user));
      });
      return () => data.subscription.unsubscribe();
    },

    async authenticate(mode, email, password, inviteToken, profile) {
      const credentials = { email: email.trim(), password };
      if (mode === 'sign-in') {
        const { data, error } = await client.auth.signInWithPassword(credentials);
        if (isAuthRetryableFetchError(error)) {
          throw new Error('Giriş hizmetine ulaşılamadı. Bağlantını kontrol edip biraz sonra tekrar dene.');
        }
        if (error) throw toAuthError(error, 'Giriş yapılamadı. Tekrar dene.');
        if (!data.session) throw new Error('Oturum açılamadı. Tekrar dene.');
        return 'signed-in';
      }

      const emailRedirectTo = window.location.origin + salonPath(inviteToken);
      const { data, error } = await client.auth.signUp({
        ...credentials,
        options: profile
          ? { emailRedirectTo, data: { etut_profile: profile } }
          : { emailRedirectTo },
      });
      if (error) {
        if (isAuthRetryableFetchError(error)) {
          throw new Error('Kayıt hizmetine ulaşılamadı. E-postanı kontrol et ve gerekirse tekrar dene.');
        }
        throw toAuthError(error, 'Hesap oluşturulamadı. Bilgilerini kontrol edip daha sonra tekrar dene.');
      }
      return data.session ? 'signed-in' : 'confirm-email';
    },

    async resendConfirmation(email, inviteToken) {
      const { error } = await client.auth.resend({
        type: 'signup',
        email: email.trim(),
        options: { emailRedirectTo: window.location.origin + salonPath(inviteToken) },
      });
      if (error) throw toAuthError(error, 'Onay e-postası istenemedi. Bağlantını kontrol edip tekrar dene.');
    },

    async getProfile(expectedAccountId, signal) {
      const { data, error } = await accountRpc('etut_get_profile', expectedAccountId, [], signal);
      checkRoomError(error, 'Profil bilgisi yüklenemedi.');
      return data;
    },

    async completeProfile(expectedAccountId, profile, signal) {
      const { data, error } = await accountRpc('etut_complete_profile', expectedAccountId, [{
        p_username: profile.username,
        p_age: profile.age,
        p_notice_version: profile.noticeVersion,
      }], signal);
      return requireResult(data, error, 'Profil bilgisi kaydedilemedi.');
    },

    async isAdmin(expectedAccountId, signal) {
      const { data, error } = await accountRpc('etut_is_admin', expectedAccountId, [], signal);
      return requireResult(data, error, 'Yönetici yetkisi kontrol edilemedi.');
    },

    async getAdminSummary(expectedAccountId, signal) {
      const { data, error } = await adminRpc('etut_admin_summary', expectedAccountId, [], signal);
      return requireResult(data, error, 'Site istatistikleri yüklenemedi.');
    },

    async getAdminMembers(expectedAccountId, search, offset, signal) {
      const { data, error } = await adminRpc('etut_admin_members', expectedAccountId, [{ p_search: search, p_offset: offset }], signal);
      return requireResult(data, error, 'Üyeler yüklenemedi.');
    },

    async setMemberBan(expectedAccountId, userId, banned, signal) {
      const { error } = await adminRpc('etut_admin_set_ban', expectedAccountId, [{ p_user_id: userId, p_banned: banned }], signal);
      checkRoomError(error, 'Üyenin erişimi güncellenemedi.');
    },

    async getModerationLog(expectedAccountId, signal) {
      const { data, error } = await adminRpc('etut_admin_log', expectedAccountId, [], signal);
      return requireResult(data, error, 'İşlem geçmişi yüklenemedi.');
    },

    async listAdminChatReports(expectedAccountId, status, cursor = null, signal) {
      const { data, error } = await adminRpc('etut_admin_list_chat_reports', expectedAccountId, [{
        p_status: status,
        p_before_created_at: cursor?.createdAt ?? null,
        p_before_id: cursor?.id ?? null,
      }], signal);
      return requireResult(data, error, 'Sohbet bildirimleri yüklenemedi. Tekrar dene.');
    },

    async reviewAdminChatReport(expectedAccountId, messageId, decision, signal) {
      const { data, error } = await adminRpc('etut_admin_review_chat_report', expectedAccountId, [{
        p_message_id: messageId,
        p_decision: decision,
      }], signal);
      return requireResult(data, error, 'Bildirim kararı kaydedilemedi. Tekrar dene.');
    },

    async requestPasswordReset(email, inviteToken) {
      const redirectTo = window.location.origin + accountPath('/sifre-yenile', inviteToken);
      const { error } = await client.auth.resetPasswordForEmail(email.trim(), { redirectTo });
      if (error) throw toAuthError(error, 'Şifre yenileme e-postası gönderilemedi. Tekrar dene.');
    },

    subscribeRecovery(listener) {
      const { data } = client.auth.onAuthStateChange((event, session) => {
        if (event === 'PASSWORD_RECOVERY' && session?.user.id) listener(session.user.id);
      });
      return () => data.subscription.unsubscribe();
    },

    async updatePassword(expectedAccountId, password, signal) {
      async function recoverySession() {
        signal?.throwIfAborted();
        const session = await currentSession();
        signal?.throwIfAborted();
        if (session?.user.id !== expectedAccountId) throw new Error(recoveryExpired);
        return session;
      }

      const session = await recoverySession();
      signal?.throwIfAborted();
      const config = readConfiguration();
      if (!config) throw new Error(recoveryExpired);
      // Auth updates its stored session on success. Keep that write out of the shared browser session.
      const auth = createIsolatedSupabaseAuth(config, session.access_token, signal);
      try {
        const { data, error } = await auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token });
        signal?.throwIfAborted();
        checkRecoveryError(error);
        if (data.session?.user.id !== expectedAccountId) throw new Error(recoveryExpired);
        await recoverySession();
        signal?.throwIfAborted();
        const update = await auth.updateUser({ password });
        signal?.throwIfAborted();
        checkRecoveryError(update.error);
      } finally {
        await auth.dispose();
      }
      await recoverySession();
      signal?.throwIfAborted();
    },

    async signOut(expectedAccountId, signal) {
      if (signal.aborted) return false;
      const session = await currentSession();
      if (signal.aborted || session?.user?.id !== expectedAccountId) return false;
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (error) throw toAuthError(error, 'Oturum kapatılamadı. Tekrar dene.');
      return true;
    },

    async listRooms() {
      const { data, error } = await rpc('etut_list_rooms');
      return requireResult(data, error, 'Odalar yüklenemedi. Tekrar dene.');
    },

    async listRoomDirectory(expectedAccountId, { publicCursor, privateCursor }, signal) {
      const { data, error } = await scopedRpc('etut_list_room_directory', expectedAccountId, [{
        p_public_created_at: publicCursor?.createdAt ?? null,
        p_public_id: publicCursor?.id ?? null,
        p_private_created_at: privateCursor?.createdAt ?? null,
        p_private_id: privateCursor?.id ?? null,
      }], signal);
      return requireResult(data, error, 'Oda listesine şu anda ulaşılamıyor.');
    },

    async createRoom(expectedAccountId, input, signal) {
      const { data, error } = await scopedRpc('etut_create_room', expectedAccountId, [{
        p_name: input.name.trim(),
        p_subject: input.subject.trim(),
        p_capacity: input.capacity,
        p_visibility: input.visibility,
        p_work_minutes: input.workMinutes,
        p_break_minutes: input.breakMinutes,
        p_password: input.visibility === 'private' ? input.password || null : null,
      }], signal);
      return requireResult(data, error, 'Oda oluşturulamadı. Tekrar dene.');
    },

    async joinRoom(expectedAccountId, input, signal) {
      const { data, error } = await scopedRpc('etut_join_room', expectedAccountId, [{
        p_room_id: input.roomId ?? null,
        p_seat: input.seat ?? null,
        p_invite_token: input.inviteToken ?? null,
        p_password: input.password || null,
      }], signal);
      const fallback = 'Odaya katılınamadı. Tekrar dene.';
      const result = requireResult(data, error, fallback);
      if ('error' in result) throw toRoomError(result.error, fallback);
      return result;
    },

    async leaveRoom(expectedAccountId, roomId, signal) {
      const { error } = await scopedRpc('etut_leave_room', expectedAccountId, [{ p_room_id: roomId }], signal);
      checkRoomError(error, 'Odadan ayrılamadın. Tekrar dene.');
    },

    async getInvite(expectedAccountId, token, signal) {
      const { data, error } = await scopedRpc('etut_get_invite', expectedAccountId, [{ p_token: token }], signal);
      checkRoomError(error, 'Davet bağlantısı kontrol edilemedi. Tekrar dene.');
      return data;
    },

    async rotateRoomInvite(expectedAccountId, roomId, expectedToken, signal) {
      const fallback = 'Davet bağlantısı yenilenemedi. Tekrar dene.';
      if (!roomIdPattern.test(roomId) || !isRoomInviteToken(expectedToken)) throw new Error(fallback);

      const result = await scopedRpc('etut_rotate_room_invite', expectedAccountId, [{
        p_room_id: roomId,
        p_expected_token: expectedToken,
      }], signal).catch((error: unknown) => {
        signal?.throwIfAborted();
        if (error instanceof AccountAccessDeniedError) throw error;
        return null;
      });
      checkRoomError(result?.error ?? null, fallback);
      if (!isRoomInviteToken(result?.data) || result.data === expectedToken) throw new Error(fallback);
      return result.data;
    },

    subscribeRooms(listener) {
      return subscribeRoomChanges(listener);
    },

    async getRound(expectedAccountId, roomId, signal) {
      const { data, error } = await scopedRpc('etut_get_round', expectedAccountId, [{ p_room_id: roomId }], signal);
      return requireResult(data, error, 'Çalışma turu yüklenemedi. Tekrar dene.');
    },

    async startRound(expectedAccountId, roomId, signal) {
      const { data, error } = await scopedRpc('etut_start_round', expectedAccountId, [{ p_room_id: roomId }], signal);
      return requireResult(data, error, 'Çalışma turu başlatılamadı. Tekrar dene.');
    },

    async getChat(expectedAccountId, roomId, signal) {
      const { data, error } = await scopedRpc('etut_get_chat', expectedAccountId, [{ p_room_id: roomId }], signal);
      return requireResult(data, error, 'Sohbet yüklenemedi. Tekrar dene.');
    },

    async sendMessage(expectedAccountId, roomId, body, messageId, signal) {
      const { error } = await scopedRpc('etut_send_message', expectedAccountId, [{
        p_room_id: roomId,
        p_body: body,
        p_message_id: messageId,
      }], signal);
      checkRoomError(error, 'Mesaj gönderilemedi. Tekrar dene.');
    },

    async reportMessage(expectedAccountId, roomId, messageId, signal) {
      const { error } = await scopedRpc('etut_report_message', expectedAccountId, [{
        p_room_id: roomId,
        p_message_id: messageId,
      }], signal);
      checkRoomError(error, 'Mesaj bildirilemedi. Tekrar dene.');
    },

    async setChatBlock(expectedAccountId, roomId, userId, blocked, signal) {
      const { error } = await scopedRpc('etut_set_chat_block', expectedAccountId, [{
        p_room_id: roomId,
        p_user_id: userId,
        p_blocked: blocked,
      }], signal);
      checkRoomError(error, 'Engelleme ayarı değiştirilemedi. Tekrar dene.');
    },

    async getPlaylist(expectedAccountId, roomId, signal) {
      const { data, error } = await scopedRpc('etut_get_playlist', expectedAccountId, [{ p_room_id: roomId }], signal);
      return requireResult(data, error, 'Müzik kuyruğu yüklenemedi. Tekrar dene.');
    },

    async addTrack(expectedAccountId, roomId, input, signal) {
      const { error } = await scopedRpc('etut_add_track', expectedAccountId, [{
        p_room_id: roomId,
        p_provider: input.provider,
        p_media_id: input.mediaId,
        p_title: input.title.trim(),
      }], signal);
      checkRoomError(error, 'Parça eklenemedi. Tekrar dene.');
    },

    async selectTrack(expectedAccountId, roomId, trackId, signal) {
      const { error } = await scopedRpc('etut_select_track', expectedAccountId, [{ p_room_id: roomId, p_track_id: trackId }], signal);
      checkRoomError(error, 'Oda parçası değiştirilemedi. Tekrar dene.');
    },

    async removeTrack(expectedAccountId, roomId, trackId, signal) {
      const { error } = await scopedRpc('etut_remove_track', expectedAccountId, [{ p_room_id: roomId, p_track_id: trackId }], signal);
      checkRoomError(error, 'Parça kaldırılamadı. Tekrar dene.');
    },

    subscribeSession(roomId, listener) {
      return subscribeRoomChanges(listener, roomId);
    },

    async getProgress(expectedAccountId, signal) {
      const { data, error } = await accountRpc('etut_get_progress', expectedAccountId, [], signal);
      return requireResult(data, error, 'Çalışma özeti yüklenemedi. Tekrar dene.');
    },

    async setGoal(expectedAccountId, targetMinutes, signal) {
      const { data, error } = await accountRpc('etut_set_goal', expectedAccountId, [{ p_target_minutes: targetMinutes }], signal);
      return requireResult(data, error, 'Çalışma hedefi kaydedilemedi. Tekrar dene.');
    },

    async getRoundProgress(expectedAccountId, roomId, round, signal) {
      const { data, error } = await scopedRpc('etut_get_round_progress', expectedAccountId, [{
        p_room_id: roomId,
        p_round: round,
      }], signal);
      return requireResult(data, error, 'Tur özeti yüklenemedi. Tekrar dene.');
    },

    async completeRound(expectedAccountId, roomId, round, signal) {
      const { data, error } = await scopedRpc('etut_complete_round', expectedAccountId, [{
        p_room_id: roomId,
        p_round: round,
      }], signal);
      return requireResult(data, error, 'Çalışma turu kaydedilemedi. Tekrar dene.');
    },

    async reviewPeer(expectedAccountId, roomId, round, userId, tag, signal) {
      const { error } = await scopedRpc('etut_review_peer', expectedAccountId, [{
        p_room_id: roomId,
        p_round: round,
        p_user_id: userId,
        p_tag: tag,
      }], signal);
      checkRoomError(error, 'Geri bildirim gönderilemedi. Tekrar dene.');
    },
  };
}
