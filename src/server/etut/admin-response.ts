import { z } from 'zod';
import type { AdminMembers, AdminSummary, ChatReportReview, ChatReports, ModerationEvent } from '@/features/admin/admin-model';
import { cursorTimestamp, isOlder, pageCursor } from './page-cursor';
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

const reportPageSize = 20;
export const adminChatReportsResponse = z.object({
  reports: z.array(z.object({
    messageId: id,
    message: chatMessageBody,
    sentAt: cursorTimestamp,
    roomName: z.string().min(2).max(160),
    senderLabel: chatStudentLabel,
    reporterCount: z.int().positive(),
    review: adminChatReportReviewResponse.nullable(),
  })).max(reportPageSize),
  nextCursor: pageCursor.nullable(),
}) satisfies z.ZodType<ChatReports>;

export function matchesReportPage(page: ChatReports, request: {
  p_status: 'pending' | 'reviewed';
  p_before_created_at: string | null;
  p_before_id: string | null;
}) {
  const ids = new Set<string>();
  if (request.p_before_id) ids.add(request.p_before_id.toLowerCase());
  let previous = request.p_before_created_at && request.p_before_id
    ? { createdAt: request.p_before_created_at, id: request.p_before_id }
    : null;
  for (const report of page.reports) {
    const id = report.messageId.toLowerCase();
    const current = { createdAt: report.sentAt, id };
    if (ids.has(id) || (previous && !isOlder(current, previous))
      || (request.p_status === 'pending') !== (report.review === null)) return false;
    ids.add(id);
    previous = current;
  }
  return !page.nextCursor || (page.reports.length === reportPageSize
    && previous?.id === page.nextCursor.id.toLowerCase()
    && previous.createdAt === page.nextCursor.createdAt);
}
