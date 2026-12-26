import { z } from 'zod';
import type { ChatFeed } from '@/features/rooms/rooms-contract';

const id = z.guid();
export const chatStudentLabel = z.string().regex(/^Öğrenci [0-9A-F]{8}$/);
export const chatMessageBody = z.string().min(1).max(1_000);

export const chatFeedResponse = z.object({
  messages: z.array(z.object({
    id,
    senderId: id,
    senderLabel: chatStudentLabel,
    body: chatMessageBody,
    createdAt: z.iso.datetime({ offset: true }),
  })).max(100),
  blockedUsers: z.array(z.object({ id, label: chatStudentLabel })),
}) satisfies z.ZodType<ChatFeed>;
