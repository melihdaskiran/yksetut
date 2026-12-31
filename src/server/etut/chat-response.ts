import { z } from 'zod';
import { maxMessageLength, type ChatFeed } from '@/features/rooms/rooms-contract';

const id = z.guid().toLowerCase();
export const chatStudentLabel = z.string().regex(/^Öğrenci [0-9A-F]{8}$/);
export const chatMessageBody = z.string().min(1).max(maxMessageLength * 2)
  .refine(body => [...body].length <= maxMessageLength);

export const chatFeedResponse = z.object({
  messages: z.array(z.object({
    id,
    senderId: id,
    senderLabel: chatStudentLabel,
    body: chatMessageBody,
    createdAt: z.iso.datetime({ offset: true }),
  })).max(100),
  blockedUsers: z.array(z.object({ id, label: chatStudentLabel })),
}).refine(({ messages, blockedUsers }) =>
  new Set(messages.map(message => message.id)).size === messages.length &&
  new Set(blockedUsers.map(user => user.id)).size === blockedUsers.length
).transform(({ messages, blockedUsers }) => {
  // Never forward blocked content, even if a feed contains inconsistent rows.
  const blocked = new Set(blockedUsers.map(user => user.id));
  return { blockedUsers, messages: messages.filter(message => !blocked.has(message.senderId)) };
}) satisfies z.ZodType<ChatFeed>;
