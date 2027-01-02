import 'server-only';

import { createClient, isAuthApiError } from '@supabase/supabase-js';
import { z } from 'zod';
import { isMissingAuthSession } from '@/features/auth/auth-session-error';
import type { AccountProfile } from '@/features/auth/profile-model';
import { getSupabaseConfig } from '@/features/auth/supabase-config';
import type { AccountData, ConnectedRoom, EtutAction, EtutFunctions, RoomsDatabase } from '@/features/rooms/rooms-contract';
import {
  adminChatReportReviewResponse, adminChatReportsResponse, adminMembersResponse, adminModerationLogResponse, adminSummaryResponse, matchesReportPage,
} from './admin-response';
import { RequestBodyError, readJson } from './body';
import { chatFeedResponse } from './chat-response';
import { progressSummaryResponse, roundProgressResponse } from './progress-response';
import {
  readLegacyDirectory, readLegacyRooms, readRoomDirectory, readRoomForViewer, roomInviteResponse, roomInviteTokenResponse,
} from './room-response';
import { roomPlaylistResponse, sharedRoundResponse, startedRoundResponse } from './session-response';
import { getAction, validators } from './validation';

const securityHeaders = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' };
const rpcErrorStatuses = new Map([
  ['etut_active_room', 400],
  ['etut_admin_invalid_member', 400],
  ['etut_admin_mfa_required', 403],
  ['etut_admin_protected', 403],
  ['etut_admin_required', 403],
  ['etut_auth_required', 401],
  ['etut_bad_password', 400],
  ['etut_chat_closed', 400],
  ['etut_chat_rate_limited', 429],
  ['etut_email_unverified', 403],
  ['etut_host_required', 400],
  ['etut_invalid_block', 400],
  ['etut_invalid_goal', 400],
  ['etut_invalid_message', 400],
  ['etut_invalid_profile', 400],
  ['etut_invalid_report_cursor', 400],
  ['etut_invalid_report_review', 400],
  ['etut_invalid_review', 400],
  ['etut_invalid_room', 400],
  ['etut_invalid_room_cursor', 400],
  ['etut_invalid_seat', 400],
  ['etut_invalid_track', 400],
  ['etut_member_banned', 403],
  ['etut_message_not_found', 400],
  ['etut_music_host_required', 400],
  ['etut_password_rate_limited', 429],
  ['etut_playlist_full', 400],
  ['etut_profile_required', 403],
  ['etut_room_creation_rate_limited', 429],
  ['etut_room_full', 400],
  ['etut_room_not_found', 400],
  ['etut_round_active', 400],
  ['etut_round_ineligible', 400],
  ['etut_round_not_found', 400],
  ['etut_seat_taken', 400],
  ['etut_track_not_found', 400],
  ['etut_username_taken', 400],
]);
const authHeader = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;
const emptyWriteResponse = z.unknown().transform(() => null);

const profileResponse = z.object({
  username: z.string().regex(/^[a-z0-9_]{3,24}$/),
  age: z.int().min(1).max(120),
  noticeVersion: z.string().min(1),
  acknowledgedAt: z.iso.datetime({ offset: true }),
}) satisfies z.ZodType<AccountProfile>;

const accountDataResponse = z.object({
  email: z.string(),
  createdAt: z.string(),
  profile: profileResponse.nullable(),
  dailyGoalMinutes: z.int().min(5).max(600).nullable(),
  completedRounds: z.array(z.object({
    focusEndedAt: z.string(),
    creditedMinutes: z.int().min(1).max(120),
  })).max(100),
}) satisfies z.ZodType<AccountData>;

type ViewerBoundRoomAction = 'etut_list_room_directory' | 'etut_list_rooms' | 'etut_create_room' | 'etut_join_room';
type ActionArguments = EtutFunctions[EtutAction]['Args'];

const responseSchemas = {
  etut_add_track: emptyWriteResponse,
  etut_admin_list_chat_reports: adminChatReportsResponse,
  etut_admin_log: adminModerationLogResponse,
  etut_admin_members: adminMembersResponse,
  etut_admin_review_chat_report: adminChatReportReviewResponse,
  etut_admin_set_ban: emptyWriteResponse,
  etut_admin_summary: adminSummaryResponse,
  etut_complete_profile: profileResponse,
  etut_complete_round: roundProgressResponse.refine(round => round.completed),
  etut_get_account_data: accountDataResponse,
  etut_get_chat: chatFeedResponse,
  etut_get_invite: roomInviteResponse,
  etut_get_playlist: roomPlaylistResponse,
  etut_get_profile: profileResponse.nullable(),
  etut_get_progress: progressSummaryResponse,
  etut_get_round: sharedRoundResponse,
  etut_get_round_progress: roundProgressResponse,
  etut_is_admin: z.boolean(),
  etut_leave_room: emptyWriteResponse,
  etut_remove_track: emptyWriteResponse,
  etut_report_message: emptyWriteResponse,
  etut_review_peer: emptyWriteResponse,
  etut_rotate_room_invite: roomInviteTokenResponse,
  etut_select_track: emptyWriteResponse,
  etut_send_message: emptyWriteResponse,
  etut_set_chat_block: emptyWriteResponse,
  etut_set_goal: progressSummaryResponse,
  etut_start_round: startedRoundResponse,
} satisfies {
  [Action in Exclude<EtutAction, ViewerBoundRoomAction>]: z.ZodType<EtutFunctions[Action]['Returns']>;
};

function reply(data: unknown, message: string | null = null, status = 200) {
  return Response.json({ data, error: message ? { message } : null }, { status, headers: securityHeaders });
}

function replyToRpcError(error: { message: string; code?: string }, status: number) {
  if (status === 0 || status === 408 || status === 429 || status >= 500 || error.code === 'PGRST202') {
    return reply(null, 'etut_api_unavailable', 503);
  }
  const errorStatus = rpcErrorStatuses.get(error.message);
  return errorStatus === undefined
    ? reply(null, 'etut_request_failed', 400)
    : reply(null, error.message, errorStatus);
}

function matchesRoomRequest(room: ConnectedRoom, args: ActionArguments, viewerId: string | undefined) {
  if ('p_visibility' in args) {
    return room.ownerId === viewerId && room.visibility === args.p_visibility
      && room.name === args.p_name && room.subject === args.p_subject
      && room.capacity === args.p_capacity
      && room.workMinutes === args.p_work_minutes && room.breakMinutes === args.p_break_minutes
      && room.participants === 1 && room.mySeat === 1
      && (room.visibility === 'public' || room.inviteToken !== null);
  }
  if (!('p_invite_token' in args)) return false;
  return (args.p_room_id === null || room.id.toLowerCase() === args.p_room_id.toLowerCase())
    && (args.p_invite_token === null || room.visibility === 'private');
}

function replyToSuccess(action: EtutAction, data: unknown, viewerId: string | undefined, args: ActionArguments) {
  if (action === 'etut_join_room' && data && typeof data === 'object' && 'error' in data) {
    if (data.error === 'etut_password_rate_limited') return reply(null, data.error, 429);
    if (data.error === 'etut_bad_password') return reply({ error: data.error });
  }
  if (action === 'etut_list_room_directory' || action === 'etut_list_rooms') {
    const rooms = action === 'etut_list_rooms'
      ? readLegacyRooms(data, viewerId)
      : 'p_public_id' in args && readRoomDirectory(data, viewerId, args);
    return rooms ? reply(rooms) : reply(null, 'etut_api_unavailable', 503);
  }
  if (action === 'etut_admin_list_chat_reports') {
    const page = responseSchemas[action].safeParse(data);
    return page.success && 'p_before_id' in args && matchesReportPage(page.data, args)
      ? reply(page.data) : reply(null, 'etut_api_unavailable', 503);
  }
  if (action === 'etut_create_room' || action === 'etut_join_room') {
    const room = readRoomForViewer(data, viewerId);
    if (!room || !matchesRoomRequest(room, args, viewerId)) return reply(null, 'etut_api_unavailable', 503);
    return reply(room);
  }

  // A concurrent rotation can return an existing replacement, but never the revoked token.
  if (action === 'etut_rotate_room_invite' && (!('p_expected_token' in args) || data === args.p_expected_token)) {
    return reply(null, 'etut_api_unavailable', 503);
  }
  if (action === 'etut_set_goal') {
    const saved = responseSchemas[action].safeParse(data);
    return saved.success && 'p_target_minutes' in args && saved.data.targetMinutes === args.p_target_minutes
      ? reply(saved.data) : reply(null, 'etut_api_unavailable', 503);
  }
  if (action === 'etut_get_round_progress' || action === 'etut_complete_round') {
    const round = responseSchemas[action].safeParse(data);
    if (!round.success || !viewerId || round.data.peers.some(peer => peer.id.toLowerCase() === viewerId.toLowerCase())) {
      return reply(null, 'etut_api_unavailable', 503);
    }
    return reply(round.data);
  }

  const result = responseSchemas[action].safeParse(data);
  return result.success ? reply(result.data) : reply(null, 'etut_api_unavailable', 503);
}

function authFailure(error: unknown) {
  const legacyDenial = isAuthApiError(error) && error.code === undefined && (error.status === 401 || error.status === 403);
  if (legacyDenial || isMissingAuthSession(error)) return reply(null, 'etut_auth_required', 401);
  return reply(null, 'etut_api_unavailable', 503);
}

function permitsRequestOrigin(request: Request) {
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite !== null && fetchSite !== 'same-origin') return false;
  const origin = request.headers.get('origin');
  if (origin === null) return true;

  const url = new URL(request.url);
  // Next.js can normalize the request URL to its internal listener address.
  const host = request.headers.get('host') ?? url.host;
  const forwardedProtocol = request.headers.get('x-forwarded-proto');
  const protocol = process.env.VERCEL === '1' || forwardedProtocol === 'https' ? 'https:' : url.protocol;
  if (!host || /[^a-z\d.:[\]-]/i.test(host)) return false;
  return URL.parse(`${protocol}//${host}`)?.origin === origin;
}

export async function runAction(request: Request, segment: string): Promise<Response> {
  const action = getAction(segment);
  if (!action) return reply(null, 'etut_action_not_found', 404);

  if (!permitsRequestOrigin(request)) {
    return reply(null, 'etut_origin_forbidden', 403);
  }

  const authorization = request.headers.get('authorization') ?? '';
  const token = authorization.length <= 8_192 ? authHeader.exec(authorization)?.[1] : undefined;
  if (!token) return reply(null, 'etut_auth_required', 401);

  let input: unknown;
  try {
    input = await readJson(request);
  } catch (error) {
    return reply(null, 'etut_invalid_request', error instanceof RequestBodyError ? error.status : 400);
  }
  const parsed = validators[action].safeParse(input);
  if (!parsed.success) return reply(null, 'etut_invalid_request', 400);

  const config = getSupabaseConfig(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
  if (!config) return reply(null, 'etut_api_unavailable', 503);

  try {
    const db = createClient<RoomsDatabase>(config.url, config.key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { Authorization: authorization } },
    });
    const adminAction = action.startsWith('etut_admin_');
    const auth = adminAction
      ? await db.auth.mfa.getAuthenticatorAssuranceLevel(token)
      : await db.auth.getUser(token);
    if (auth.error) return authFailure(auth.error);
    if (!auth.data || ('user' in auth.data && !auth.data.user)) {
      return reply(null, 'etut_auth_required', 401);
    }

    if (adminAction) {
      const admin = await db.rpc('etut_is_admin');
      if (admin.error) return reply(null, 'etut_api_unavailable', 503);
      if (admin.data !== true) return reply(null, 'etut_admin_required', 403);
      if (!('currentLevel' in auth.data) || auth.data.currentLevel !== 'aal2') {
        return reply(null, 'etut_admin_mfa_required', 403);
      }
      // An AAL2 token can outlive a removed factor. The SDK's assurance
      // result does not expose which verified factors are still enrolled.
      const { data, error } = await db.auth.getUser(token);
      if (error) return authFailure(error);
      if (!data?.user) return reply(null, 'etut_auth_required', 401);
      if (!data.user.factors?.some(factor => factor.factor_type === 'totp' && factor.status === 'verified')) {
        return reply(null, 'etut_admin_mfa_required', 403);
      }
    }

    const args = parsed.data as ActionArguments;
    const { data, error, status } = await db.rpc(action, args);
    const viewerId = 'user' in auth.data ? auth.data.user?.id : undefined;
    if (!error) return replyToSuccess(action, data, viewerId, args);

    if (action === 'etut_rotate_room_invite' && status === 404 && error.code === 'PGRST202') {
      return reply(null, 'etut_invite_rotation_unavailable', 503);
    }
    // Only a missing RPC on the initial page can use the older, viewer-scoped list.
    if (action === 'etut_list_room_directory' && viewerId && status === 404 && error.code === 'PGRST202'
      && Object.values(args).every(value => value === null)) {
      const legacy = await db.rpc('etut_list_rooms');
      if (legacy.error) return replyToRpcError(legacy.error, legacy.status);
      const directory = readLegacyDirectory(legacy.data, viewerId);
      return directory ? reply(directory) : reply(null, 'etut_api_unavailable', 503);
    }
    return replyToRpcError(error, status);
  } catch (error) {
    return authFailure(error);
  }
}
