import { z } from 'zod';
import type { ConnectedRoom, RoomDirectory, RoomInvite } from '@/features/rooms/rooms-contract';

const capacity = z.int().min(2).max(50);
const seat = z.int().min(1).max(50);
const roomDetails = {
  id: z.guid(),
  name: z.string(),
  subject: z.string(),
  capacity,
};

export const roomInviteResponse = z.object({
  ...roomDetails,
  requiresPassword: z.boolean(),
}).nullable() satisfies z.ZodType<RoomInvite | null>;

const roomResponse = z.object({
  ...roomDetails,
  participants: z.int().min(0).max(50),
  visibility: z.enum(['public', 'private']),
  workMinutes: z.int().min(5).max(120),
  breakMinutes: z.int().min(1).max(30),
  status: z.enum(['waiting', 'focus', 'break']),
  occupiedSeats: z.array(seat).max(50),
  ownerId: z.guid(),
  mySeat: seat.nullable(),
  inviteToken: z.string().regex(/^[0-9a-f]{48}$/).nullable(),
}) satisfies z.ZodType<ConnectedRoom>;

const roomPageResponse = z.object({
  rooms: z.array(roomResponse).max(24),
  nextCursor: z.object({ createdAt: z.iso.datetime({ offset: true }).max(40), id: z.guid() }).nullable(),
});

const roomDirectoryResponse = z.object({
  publicPage: roomPageResponse,
  privatePage: roomPageResponse,
  activeRoom: roomResponse.nullable(),
}) satisfies z.ZodType<RoomDirectory>;

export function readRoomDirectory(data: unknown, viewerId: string | undefined): RoomDirectory | null {
  if (!viewerId) return null;
  const parsed = roomDirectoryResponse.safeParse(data);
  if (!parsed.success) return null;

  const { publicPage, privatePage, activeRoom } = parsed.data;
  if (publicPage.rooms.some(room => room.visibility !== 'public')
    || privatePage.rooms.some(room => room.visibility !== 'private' || room.ownerId !== viewerId)
    || (activeRoom && activeRoom.mySeat === null)) return null;

  return {
    publicPage: { ...publicPage, rooms: publicPage.rooms.map(room => ({ ...room, inviteToken: null })) },
    privatePage,
    activeRoom: activeRoom && (activeRoom.visibility === 'private' && activeRoom.ownerId === viewerId
      ? activeRoom
      : { ...activeRoom, inviteToken: null }),
  };
}
