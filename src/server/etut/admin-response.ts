import { z } from 'zod';
import type { AdminMembers, AdminSummary, ChatReportReview, ChatReports, ModerationEvent } from '@/features/admin/admin-model';
import { chatMessageBody, chatStudentLabel } from './chat-response';

const timestamp = z.iso.datetime({ offset: true });
const id = z.guid();
const count = z.int().nonnegative();

export const adminSummaryResponse = z.object({
  members: count,
  verifiedMembers: count,
  bannedMembers: count,
  rooms: count,
  occupiedSeats: count,
  reports: count,
}) satisfies z.ZodType<AdminSummary>;

export const adminMembersResponse = z.object({
  total: count,
  members: z.array(z.object({
    id,
    email: z.string().nullable(),
    username: z.string().nullable(),
    createdAt: timestamp.nullable(),
    verified: z.boolean(),
    bannedAt: timestamp.nullable(),
    isAdmin: z.boolean(),
  })).max(25),
}) satisfies z.ZodType<AdminMembers>;

export const adminModerationLogResponse = z.array(z.object({
  id: z.int().positive(),
  admin: z.string().nullable(),
  member: z.string().nullable(),
  banned: z.boolean(),
  occurredAt: timestamp,
})).max(20) satisfies z.ZodType<ModerationEvent[]>;

export const adminChatReportReviewResponse = z.object({
  decision: z.enum(['violation', 'no_action']),
  reviewedAt: timestamp,
}) satisfies z.ZodType<ChatReportReview>;

export const adminChatReportsResponse = z.object({
  reports: z.array(z.object({
    messageId: id,
    message: chatMessageBody,
    sentAt: timestamp,
    roomName: z.string().min(2).max(160),
    senderLabel: chatStudentLabel,
    reporterCount: z.int().positive(),
    review: adminChatReportReviewResponse.nullable(),
  })).max(20),
  nextCursor: z.object({ createdAt: timestamp, id }).nullable(),
}) satisfies z.ZodType<ChatReports>;
