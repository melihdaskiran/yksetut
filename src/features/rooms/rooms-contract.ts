import type {
  AdminMembers, AdminSummary, ChatReportDecision, ChatReportReview, ChatReports, ChatReportStatus, ModerationEvent,
} from '../admin/admin-model';
import type { AccountProfile } from '../auth/profile-model';
import type { Room } from './model';
import type { RoomPlaylist, TrackInput } from './playlist-model';

export type Account = { id: string; email: string };

export type AccountData = {
  email: string;
  createdAt: string;
  profile: AccountProfile | null;
  dailyGoalMinutes: number | null;
  completedRounds: { focusEndedAt: string; creditedMinutes: number }[];
};

export type ConnectedRoom = Room & {
  occupiedSeats: number[];
  ownerId: string;
  mySeat: number | null;
  inviteToken: string | null;
};

export type RoomCursor = { createdAt: string; id: string };
export type RoomDirectoryCursors = { publicCursor: RoomCursor | null; privateCursor: RoomCursor | null };
export type RoomPage = { rooms: ConnectedRoom[]; nextCursor: RoomCursor | null };
export type RoomDirectory = { publicPage: RoomPage; privatePage: RoomPage; activeRoom: ConnectedRoom | null };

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

export const maxMessageLength = 500;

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

type JoinRoomResult = ConnectedRoom | { error: string };

export type RoomsDatabase = {
  public: {
    Tables: Record<string, never>;
    Views: Record<string, never>;
    Functions: {
      etut_get_account_data: { Args: never; Returns: AccountData };
      etut_get_profile: { Args: never; Returns: AccountProfile | null };
      etut_complete_profile: {
        Args: { p_username: string; p_age: number; p_notice_version: string };
        Returns: AccountProfile;
      };
      etut_is_admin: { Args: never; Returns: boolean };
      etut_admin_summary: { Args: never; Returns: AdminSummary };
      etut_admin_members: { Args: { p_search: string; p_offset: number }; Returns: AdminMembers };
      etut_admin_set_ban: { Args: { p_user_id: string; p_banned: boolean }; Returns: null };
      etut_admin_log: { Args: never; Returns: ModerationEvent[] };
      etut_admin_list_chat_reports: {
        Args: { p_status: ChatReportStatus; p_before_created_at: string | null; p_before_id: string | null };
        Returns: ChatReports;
      };
      etut_admin_review_chat_report: {
        Args: { p_message_id: string; p_decision: ChatReportDecision };
        Returns: ChatReportReview;
      };
      etut_list_rooms: { Args: never; Returns: ConnectedRoom[] };
      etut_list_room_directory: {
        Args: {
          p_public_created_at: string | null;
          p_public_id: string | null;
          p_private_created_at: string | null;
          p_private_id: string | null;
        };
        Returns: RoomDirectory;
      };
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
      etut_rotate_room_invite: { Args: { p_room_id: string; p_expected_token: string }; Returns: string };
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

export type EtutFunctions = RoomsDatabase['public']['Functions'];
export type EtutAction = keyof EtutFunctions;

export function actionPath(action: EtutAction): string {
  return '/api/etut/' + action.slice(5).replaceAll('_', '-');
}
