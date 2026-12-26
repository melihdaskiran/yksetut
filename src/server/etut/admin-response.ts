import { z } from 'zod';
import type { ChatReportReview, ChatReports } from '@/features/admin/admin-model';
import { chatMessageBody, chatStudentLabel } from './chat-response';

const timestamp = z.iso.datetime({ offset: true });
const id = z.guid();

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
