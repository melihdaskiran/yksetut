import { z } from 'zod';
import { spotifyMediaId, trackTitle, youtubeMediaId } from './session-response';
import { cursorTimestamp } from './page-cursor';
import { chatMessageBody } from './chat-response';
import { privacyNoticeVersion } from '@/features/auth/profile-model';
import { validRoomLabel, validRoomPassword } from '@/features/rooms/room-limits';
import type { EtutAction } from '@/features/rooms/rooms-contract';

const empty = z.strictObject({});
const id = z.uuid();
const token = z.string().regex(/^[0-9a-f]{48}$/);
const room = { p_room_id: id };
const round = { ...room, p_round: z.int().min(1).max(2_147_483_647) };
const roomLabel = (minimum: number) => z.string().trim().refine(value => validRoomLabel(value, minimum));
const cursorDate = cursorTimestamp.nullable();

export const validators = {
  etut_get_account_data: empty,
  etut_get_profile: empty,
  etut_complete_profile: z.strictObject({
    p_username: z.string().regex(/^[a-z0-9_]{3,24}$/),
    p_age: z.int().min(1).max(120),
    p_notice_version: z.literal(privacyNoticeVersion),
  }),
  etut_is_admin: empty,
  etut_admin_summary: empty,
  etut_admin_members: z.strictObject({ p_search: z.string().max(160), p_offset: z.int().min(0).max(2_147_483_647) }),
  etut_admin_set_ban: z.strictObject({ p_user_id: id, p_banned: z.boolean() }),
  etut_admin_log: empty,
  etut_admin_list_chat_reports: z.strictObject({
    p_status: z.enum(['pending', 'reviewed']),
    p_before_created_at: cursorDate,
    p_before_id: id.nullable(),
  }).refine(input => (input.p_before_created_at === null) === (input.p_before_id === null)),
  etut_admin_review_chat_report: z.strictObject({
    p_message_id: id,
    p_decision: z.enum(['violation', 'no_action']),
  }),
  etut_list_rooms: empty,
  etut_list_room_directory: z.strictObject({
    p_public_created_at: cursorDate,
    p_public_id: id.nullable(),
    p_private_created_at: cursorDate,
    p_private_id: id.nullable(),
  }).refine(input => (input.p_public_created_at === null) === (input.p_public_id === null)
    && (input.p_private_created_at === null) === (input.p_private_id === null)),
  etut_create_room: z.strictObject({
    p_name: roomLabel(2),
    p_subject: roomLabel(1),
    p_capacity: z.int().min(2).max(50),
    p_visibility: z.enum(['private', 'public']),
    p_work_minutes: z.int().min(5).max(120),
    p_break_minutes: z.int().min(1).max(30),
    p_password: z.string().refine(value => validRoomPassword(value)).nullable(),
  }).refine(input => input.p_visibility === 'private' || input.p_password === null),
  etut_join_room: z.strictObject({
    p_room_id: id.nullable(),
    p_seat: z.int().min(1).max(50).nullable(),
    p_invite_token: token.nullable(),
    // Short attempts still go through the database's password throttling.
    p_password: z.string().refine(value => validRoomPassword(value, 0)).nullable(),
  }).refine(input => input.p_room_id !== null || input.p_invite_token !== null),
  etut_leave_room: z.strictObject(room),
  etut_get_invite: z.strictObject({ p_token: token }),
  etut_rotate_room_invite: z.strictObject({ ...room, p_expected_token: token }),
  etut_get_round: z.strictObject(room),
  etut_start_round: z.strictObject(room),
  etut_get_chat: z.strictObject(room),
  etut_send_message: z.strictObject({ ...room, p_body: chatMessageBody.refine(body => body.trim().length > 0), p_message_id: id }),
  etut_report_message: z.strictObject({ ...room, p_message_id: id }),
  etut_set_chat_block: z.strictObject({ ...room, p_user_id: id, p_blocked: z.boolean() }),
  etut_get_playlist: z.strictObject(room),
  etut_add_track: z.discriminatedUnion('p_provider', [
    z.strictObject({ ...room, p_provider: z.literal('youtube'), p_media_id: youtubeMediaId, p_title: trackTitle }),
    z.strictObject({ ...room, p_provider: z.literal('spotify'), p_media_id: spotifyMediaId, p_title: trackTitle }),
  ]),
  etut_select_track: z.strictObject({ ...room, p_track_id: id.nullable() }),
  etut_remove_track: z.strictObject({ ...room, p_track_id: id }),
  etut_get_progress: empty,
  etut_set_goal: z.strictObject({ p_target_minutes: z.int().min(5).max(600) }),
  etut_get_round_progress: z.strictObject(round),
  etut_complete_round: z.strictObject(round),
  etut_review_peer: z.strictObject({ ...round, p_user_id: id, p_tag: z.enum(['on-time', 'focused', 'helpful']) }),
} satisfies Record<EtutAction, z.ZodType>;

export function getAction(segment: string): EtutAction | null {
  const action = 'etut_' + segment.replaceAll('-', '_');
  return /^[a-z]+(-[a-z]+)*$/.test(segment) && Object.hasOwn(validators, action) ? action as EtutAction : null;
}
