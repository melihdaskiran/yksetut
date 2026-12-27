import { z } from 'zod';
import type { ConnectedRoom, RoomDirectory, RoomInvite } from '@/features/rooms/rooms-contract';

const capacity = z.int().min(2).max(50);
const seat = z.int().min(1).max(50);
export const roomInviteTokenResponse = z.string().regex(/^[0-9a-f]{48}$/);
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
  inviteToken: roomInviteTokenResponse.nullable(),
}).refine(({ participants, occupiedSeats, capacity: roomCapacity, mySeat }) => (
  participants === occupiedSeats.length
  && new Set(occupiedSeats).size === occupiedSeats.length
  && occupiedSeats.every(seatNumber => seatNumber <= roomCapacity)
  && (mySeat === null || occupiedSeats.includes(mySeat))
)) satisfies z.ZodType<ConnectedRoom>;

const legacyRoomsResponse = z.array(roomResponse);

const roomPageResponse = z.object({
  rooms: z.array(roomResponse).max(24),
  nextCursor: z.object({ createdAt: z.iso.datetime({ offset: true }).max(40), id: z.guid() }).nullable(),
});

const roomDirectoryResponse = z.object({
  publicPage: roomPageResponse,
  privatePage: roomPageResponse,
  activeRoom: roomResponse.nullable(),
}) satisfies z.ZodType<RoomDirectory>;

function redactInviteToken(room: ConnectedRoom, viewerId: string): ConnectedRoom {
  if (room.visibility === 'private' && room.ownerId === viewerId) return room;
  return { ...room, inviteToken: null };
}

export function readRoomForViewer(data: unknown, viewerId: string | undefined): ConnectedRoom | null {
  if (!viewerId) return null;
  const parsed = roomResponse.safeParse(data);
  if (!parsed.success || parsed.data.mySeat === null) return null;
  return redactInviteToken(parsed.data, viewerId);
}

export function readLegacyRooms(data: unknown, viewerId: string | undefined): ConnectedRoom[] | null {
  if (!viewerId) return null;
  const parsed = legacyRoomsResponse.safeParse(data);
  if (!parsed.success) return null;
  if (parsed.data.some(room => room.visibility === 'private' && room.ownerId !== viewerId && room.mySeat === null)) return null;
  return parsed.data.map(room => redactInviteToken(room, viewerId));
}

export function readRoomDirectory(data: unknown, viewerId: string | undefined): RoomDirectory | null {
  if (!viewerId) return null;
  const parsed = roomDirectoryResponse.safeParse(data);
  if (!parsed.success) return null;

  const { publicPage, privatePage, activeRoom } = parsed.data;
  if (publicPage.rooms.some(room => room.visibility !== 'public')
    || privatePage.rooms.some(room => room.visibility !== 'private' || room.ownerId !== viewerId)
    || (activeRoom && activeRoom.mySeat === null)) return null;

  return {
    publicPage: { ...publicPage, rooms: publicPage.rooms.map(room => redactInviteToken(room, viewerId)) },
    privatePage,
    activeRoom: activeRoom && redactInviteToken(activeRoom, viewerId),
  };
}
