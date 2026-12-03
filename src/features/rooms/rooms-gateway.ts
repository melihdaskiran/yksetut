import { createClient } from '@supabase/supabase-js';
import type { AuthError, PostgrestError, SupabaseClient, User } from '@supabase/supabase-js';

import { accountPath, salonPath } from '../auth/auth-navigation';
import { getSupabaseConfig } from '../auth/supabase-config';
import type { Room, RoomInput } from './model';
import type { RoomPlaylist, TrackInput } from './playlist-model';

export type Account = { id: string; email: string };

export type ConnectedRoom = Room & {
  occupiedSeats: number[];
  ownerId: string;
  mySeat: number | null;
  inviteToken: string | null;
};

export type RoomInvite = Pick<Room, 'id' | 'name' | 'subject' | 'capacity'> & {
  requiresPassword: boolean;
};

export type SharedRound = {
  round: number;
  startedAt: number | null;
  serverNow: number;
  workMinutes: number;
  breakMinutes: number;
};

export type ChatMessage = {
  id: string;
  senderId: string;
  senderLabel: string;
  body: string;
  createdAt: string;
};

export type ChatFeed = {
  messages: ChatMessage[];
  blockedUsers: { id: string; label: string }[];
};

export type ProgressSummary = {
  targetMinutes: number;
  todayMinutes: number;
  weekStart: string;
  myRank: number | null;
  myPoints: number;
  leaderboard: { rank: number; label: string; points: number; isMe: boolean }[];
  feedback: { tag: PeerTag; count: number }[];
};

export type RoundProgress = {
  eligible: boolean;
  completed: boolean;
  minutes: number;
  peers: { id: string; label: string; reviewed: boolean }[];
};

export type PeerTag = 'on-time' | 'focused' | 'helpful';

type AuthMode = 'sign-in' | 'sign-up';
type JoinRoomInput = { roomId?: string; seat?: number; inviteToken?: string; password?: string };
type JoinRoomResult = ConnectedRoom | { error: string };

export type RoomsGateway = {
  getAccount(): Promise<Account | null>;
  subscribeAccount(listener: (account: Account | null) => void): () => void;
  authenticate(mode: AuthMode, email: string, password: string, inviteToken?: string | null): Promise<'signed-in' | 'confirm-email'>;
  requestPasswordReset(email: string, inviteToken?: string | null): Promise<void>;
  subscribeRecovery(listener: () => void): () => void;
  updatePassword(password: string): Promise<void>;
  signOut(): Promise<void>;
  listRooms(): Promise<ConnectedRoom[]>;
  createRoom(input: RoomInput): Promise<ConnectedRoom>;
  joinRoom(input: JoinRoomInput): Promise<ConnectedRoom>;
  leaveRoom(roomId: string): Promise<void>;
  getInvite(token: string): Promise<RoomInvite | null>;
  subscribeRooms(listener: () => void): () => void;
  getRound(roomId: string): Promise<SharedRound>;
  startRound(roomId: string): Promise<SharedRound>;
  getChat(roomId: string): Promise<ChatFeed>;
  sendMessage(roomId: string, body: string, messageId: string): Promise<void>;
  reportMessage(roomId: string, messageId: string): Promise<void>;
  setChatBlock(roomId: string, userId: string, blocked: boolean): Promise<void>;
  getPlaylist(roomId: string): Promise<RoomPlaylist>;
  addTrack(roomId: string, input: TrackInput): Promise<void>;
  selectTrack(roomId: string, trackId: string | null): Promise<void>;
  removeTrack(roomId: string, trackId: string): Promise<void>;
  subscribeSession(roomId: string, listener: () => void): () => void;
  getProgress(): Promise<ProgressSummary>;
  setGoal(targetMinutes: number): Promise<ProgressSummary>;
  getRoundProgress(roomId: string, round: number): Promise<RoundProgress>;
  completeRound(roomId: string, round: number): Promise<RoundProgress>;
  reviewPeer(roomId: string, round: number, userId: string, tag: PeerTag): Promise<void>;
};

type RoomsDatabase = {
  public: {
    Tables: Record<string, never>;
    Views: Record<string, never>;
    Functions: {
      etut_list_rooms: { Args: never; Returns: ConnectedRoom[] };
      etut_create_room: {
        Args: {
          p_name: string;
          p_subject: string;
          p_capacity: number;
          p_visibility: Room['visibility'];
          p_work_minutes: number;
          p_break_minutes: number;
          p_password: string | null;
        };
        Returns: ConnectedRoom;
      };
      etut_join_room: {
        Args: {
          p_room_id: string | null;
          p_seat: number | null;
          p_invite_token: string | null;
          p_password: string | null;
        };
        Returns: JoinRoomResult;
      };
      etut_leave_room: { Args: { p_room_id: string }; Returns: null };
      etut_get_invite: { Args: { p_token: string }; Returns: RoomInvite | null };
      etut_get_round: { Args: { p_room_id: string }; Returns: SharedRound };
      etut_start_round: { Args: { p_room_id: string }; Returns: SharedRound };
      etut_get_chat: { Args: { p_room_id: string }; Returns: ChatFeed };
      etut_send_message: {
        Args: { p_room_id: string; p_body: string; p_message_id: string };
        Returns: null;
      };
      etut_report_message: {
        Args: { p_room_id: string; p_message_id: string };
        Returns: null;
      };
      etut_set_chat_block: {
        Args: { p_room_id: string; p_user_id: string; p_blocked: boolean };
        Returns: null;
      };
      etut_get_playlist: { Args: { p_room_id: string }; Returns: RoomPlaylist };
      etut_add_track: {
        Args: { p_room_id: string; p_provider: TrackInput['provider']; p_media_id: string; p_title: string };
        Returns: null;
      };
      etut_select_track: { Args: { p_room_id: string; p_track_id: string | null }; Returns: null };
      etut_remove_track: { Args: { p_room_id: string; p_track_id: string }; Returns: null };
      etut_get_progress: { Args: never; Returns: ProgressSummary };
      etut_set_goal: { Args: { p_target_minutes: number }; Returns: ProgressSummary };
      etut_get_round_progress: {
        Args: { p_room_id: string; p_round: number };
        Returns: RoundProgress;
      };
      etut_complete_round: {
        Args: { p_room_id: string; p_round: number };
        Returns: RoundProgress;
      };
      etut_review_peer: {
        Args: { p_room_id: string; p_round: number; p_user_id: string; p_tag: PeerTag };
        Returns: null;
      };
    };
  };
};

const roomErrors: Readonly<Record<string, string>> = {
  etut_auth_required: 'Devam etmek için giriş yap.',
  etut_invalid_room: 'Oda bilgilerini kontrol edip tekrar dene.',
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
  email_address_invalid: 'Geçerli bir e-posta adresi gir.',
  email_exists: 'Bu e-posta adresiyle bir hesap var. Giriş yapmayı dene.',
  email_not_confirmed: 'Giriş yapmadan önce e-posta adresini doğrula.',
  invalid_credentials: 'E-posta adresi veya şifre yanlış.',
  over_email_send_rate_limit: 'Bir süre bekleyip e-postayı tekrar iste.',
  over_request_rate_limit: 'Kısa bir süre bekleyip tekrar dene.',
  same_password: 'Mevcut şifrenden farklı bir şifre seç.',
  signup_disabled: 'Şu anda yeni hesap açılamıyor.',
  user_already_exists: 'Bu e-posta adresiyle bir hesap var. Giriş yapmayı dene.',
  weak_password: 'Daha güçlü bir şifre seç.',
};

let gateway: RoomsGateway | undefined;

function readConfiguration() {
  return getSupabaseConfig(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
}

export function isRoomsGatewayConfigured(): boolean {
  return readConfiguration() !== null;
}

export function getRoomsGateway(): RoomsGateway | null {
  if (typeof window === 'undefined') return null;
  if (gateway) return gateway;

  const configuration = readConfiguration();
  if (!configuration) return null;

  gateway = createRoomsGateway(createClient<RoomsDatabase>(configuration.url, configuration.key));
  return gateway;
}

function toAccount(user: User | null | undefined): Account | null {
  return user?.email ? { id: user.id, email: user.email } : null;
}

function toAuthError(error: AuthError, fallback: string): Error {
  const code = error.code;
  return new Error(code && Object.hasOwn(authErrors, code) ? authErrors[code] : fallback);
}

function checkRoomError(error: PostgrestError | null, fallback: string) {
  if (error) throw toRoomError(error.message, fallback);
}

function toRoomError(code: string, fallback: string): Error {
  return new Error(Object.hasOwn(roomErrors, code) ? roomErrors[code] : fallback);
}

function requireResult<T>(data: T | null, error: PostgrestError | null, fallback: string): T {
  checkRoomError(error, fallback);
  if (data === null) throw new Error(fallback);
  return data;
}

function createRoomsGateway(client: SupabaseClient<RoomsDatabase>): RoomsGateway {
  let subscriptionId = 0;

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
      const { data, error } = await client.auth.getUser();
      if (error?.name === 'AuthSessionMissingError') return null;
      if (error) throw toAuthError(error, 'Oturum kontrol edilemedi. Tekrar dene.');
      return toAccount(data.user);
    },

    subscribeAccount(listener) {
      const { data } = client.auth.onAuthStateChange((_event, session) => {
        listener(toAccount(session?.user));
      });
      return () => data.subscription.unsubscribe();
    },

    async authenticate(mode, email, password, inviteToken) {
      const credentials = { email: email.trim(), password };
      if (mode === 'sign-in') {
        const { error } = await client.auth.signInWithPassword(credentials);
        if (error) throw toAuthError(error, 'Giriş yapılamadı. Tekrar dene.');
        return 'signed-in';
      }

      const emailRedirectTo = window.location.origin + salonPath(inviteToken);
      const { data, error } = await client.auth.signUp({
        ...credentials,
        options: { emailRedirectTo },
      });
      if (error) throw toAuthError(error, 'Hesap oluşturulamadı. Tekrar dene.');
      return data.session ? 'signed-in' : 'confirm-email';
    },

    async requestPasswordReset(email, inviteToken) {
      const redirectTo = window.location.origin + accountPath('/sifre-yenile', inviteToken);
      const { error } = await client.auth.resetPasswordForEmail(email.trim(), { redirectTo });
      if (error) throw toAuthError(error, 'Şifre yenileme e-postası gönderilemedi. Tekrar dene.');
    },

    subscribeRecovery(listener) {
      const { data } = client.auth.onAuthStateChange((event) => {
        if (event === 'PASSWORD_RECOVERY') listener();
      });
      return () => data.subscription.unsubscribe();
    },

    async updatePassword(password) {
      const { error } = await client.auth.updateUser({ password });
      if (error?.name === 'AuthSessionMissingError') {
        throw new Error('Şifre yenileme oturumu sona erdi. Yeni bir bağlantı iste.');
      }
      if (error) throw toAuthError(error, 'Şifre güncellenemedi. Tekrar dene.');
    },

    async signOut() {
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (error) throw toAuthError(error, 'Oturum kapatılamadı. Tekrar dene.');
    },

    async listRooms() {
      const { data, error } = await client.rpc('etut_list_rooms');
      return requireResult(data, error, 'Odalar yüklenemedi. Tekrar dene.');
    },

    async createRoom(input) {
      const { data, error } = await client.rpc('etut_create_room', {
        p_name: input.name.trim(),
        p_subject: input.subject.trim(),
        p_capacity: input.capacity,
        p_visibility: input.visibility,
        p_work_minutes: input.workMinutes,
        p_break_minutes: input.breakMinutes,
        p_password: input.visibility === 'private' ? input.password || null : null,
      });
      return requireResult(data, error, 'Oda oluşturulamadı. Tekrar dene.');
    },

    async joinRoom(input) {
      const { data, error } = await client.rpc('etut_join_room', {
        p_room_id: input.roomId ?? null,
        p_seat: input.seat ?? null,
        p_invite_token: input.inviteToken ?? null,
        p_password: input.password || null,
      });
      const fallback = 'Odaya katılınamadı. Tekrar dene.';
      const result = requireResult(data, error, fallback);
      if ('error' in result) throw toRoomError(result.error, fallback);
      return result;
    },

    async leaveRoom(roomId) {
      const { error } = await client.rpc('etut_leave_room', { p_room_id: roomId });
      checkRoomError(error, 'Odadan ayrılamadın. Tekrar dene.');
    },

    async getInvite(token) {
      const { data, error } = await client.rpc('etut_get_invite', { p_token: token });
      checkRoomError(error, 'Davet bağlantısı kontrol edilemedi. Tekrar dene.');
      return data;
    },

    subscribeRooms(listener) {
      return subscribeRoomChanges(listener);
    },

    async getRound(roomId) {
      const { data, error } = await client.rpc('etut_get_round', { p_room_id: roomId });
      return requireResult(data, error, 'Çalışma turu yüklenemedi. Tekrar dene.');
    },

    async startRound(roomId) {
      const { data, error } = await client.rpc('etut_start_round', { p_room_id: roomId });
      return requireResult(data, error, 'Çalışma turu başlatılamadı. Tekrar dene.');
    },

    async getChat(roomId) {
      const { data, error } = await client.rpc('etut_get_chat', { p_room_id: roomId });
      return requireResult(data, error, 'Sohbet yüklenemedi. Tekrar dene.');
    },

    async sendMessage(roomId, body, messageId) {
      const { error } = await client.rpc('etut_send_message', {
        p_room_id: roomId,
        p_body: body,
        p_message_id: messageId,
      });
      checkRoomError(error, 'Mesaj gönderilemedi. Tekrar dene.');
    },

    async reportMessage(roomId, messageId) {
      const { error } = await client.rpc('etut_report_message', {
        p_room_id: roomId,
        p_message_id: messageId,
      });
      checkRoomError(error, 'Mesaj bildirilemedi. Tekrar dene.');
    },

    async setChatBlock(roomId, userId, blocked) {
      const { error } = await client.rpc('etut_set_chat_block', {
        p_room_id: roomId,
        p_user_id: userId,
        p_blocked: blocked,
      });
      checkRoomError(error, 'Engelleme ayarı değiştirilemedi. Tekrar dene.');
    },

    async getPlaylist(roomId) {
      const { data, error } = await client.rpc('etut_get_playlist', { p_room_id: roomId });
      return requireResult(data, error, 'Müzik kuyruğu yüklenemedi. Tekrar dene.');
    },

    async addTrack(roomId, input) {
      const { error } = await client.rpc('etut_add_track', {
        p_room_id: roomId,
        p_provider: input.provider,
        p_media_id: input.mediaId,
        p_title: input.title.trim(),
      });
      checkRoomError(error, 'Parça eklenemedi. Tekrar dene.');
    },

    async selectTrack(roomId, trackId) {
      const { error } = await client.rpc('etut_select_track', { p_room_id: roomId, p_track_id: trackId });
      checkRoomError(error, 'Oda parçası değiştirilemedi. Tekrar dene.');
    },

    async removeTrack(roomId, trackId) {
      const { error } = await client.rpc('etut_remove_track', { p_room_id: roomId, p_track_id: trackId });
      checkRoomError(error, 'Parça kaldırılamadı. Tekrar dene.');
    },

    subscribeSession(roomId, listener) {
      return subscribeRoomChanges(listener, roomId);
    },

    async getProgress() {
      const { data, error } = await client.rpc('etut_get_progress');
      return requireResult(data, error, 'Çalışma özeti yüklenemedi. Tekrar dene.');
    },

    async setGoal(targetMinutes) {
      const { data, error } = await client.rpc('etut_set_goal', { p_target_minutes: targetMinutes });
      return requireResult(data, error, 'Çalışma hedefi kaydedilemedi. Tekrar dene.');
    },

    async getRoundProgress(roomId, round) {
      const { data, error } = await client.rpc('etut_get_round_progress', {
        p_room_id: roomId,
        p_round: round,
      });
      return requireResult(data, error, 'Tur özeti yüklenemedi. Tekrar dene.');
    },

    async completeRound(roomId, round) {
      const { data, error } = await client.rpc('etut_complete_round', {
        p_room_id: roomId,
        p_round: round,
      });
      return requireResult(data, error, 'Çalışma turu kaydedilemedi. Tekrar dene.');
    },

    async reviewPeer(roomId, round, userId, tag) {
      const { error } = await client.rpc('etut_review_peer', {
        p_room_id: roomId,
        p_round: round,
        p_user_id: userId,
        p_tag: tag,
      });
      checkRoomError(error, 'Geri bildirim gönderilemedi. Tekrar dene.');
    },
  };
}
