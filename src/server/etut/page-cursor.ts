import { z } from 'zod';

export const cursorTimestamp = z.iso.datetime({ offset: true }).max(32).refine(value =>
  Number.isFinite(Date.parse(value)) && !/\.\d{7}/.test(value));

export const pageCursor = z.object({ createdAt: cursorTimestamp, id: z.uuid() });
type Cursor = z.infer<typeof pageCursor>;

// PostgreSQL orders by (created_at DESC, id DESC). Date.parse normalizes the
// offset but drops the final three digits of a microsecond timestamp.
function submillisecondDigits(value: string) {
  const fraction = value.match(/\.(\d+)/)?.[1] ?? '';
  return Number(fraction.padEnd(6, '0').slice(3));
}

export function isOlder(next: Cursor, previous: Cursor) {
  const delta = Date.parse(next.createdAt) - Date.parse(previous.createdAt)
    || submillisecondDigits(next.createdAt) - submillisecondDigits(previous.createdAt);
  return delta < 0 || (delta === 0 && next.id.toLowerCase() < previous.id.toLowerCase());
}
