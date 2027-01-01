import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { isOlder, pageCursor } from './page-cursor';
import { validRoomLabel, validStoredRoomLabel } from '@/features/rooms/room-limits';
import type { ConnectedRoom, RoomDirectory, RoomInvite, RoomPage } from '@/features/rooms/rooms-contract';

const capacity = z.int().min(2).max(50);
const seat = z.int().min(1).max(50);
export const roomInviteTokenResponse = z.string().regex(/^[0-9a-f]{48}$/);
const roomDetails = {
  id: z.guid(),
  name: z.string().refine(value => validStoredRoomLabel(value, 2)),
  subject: z.string().refine(value => validStoredRoomLabel(value, 1)),
  capacity,
};

export const roomInviteResponse = z.object({
  ...roomDetails,
  name: roomDetails.name.refine(value => validRoomLabel(value, 2)),
  subject: roomDetails.subject.refine(value => validRoomLabel(value, 1)),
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

const pageSize = 24;
const legacyRoomsResponse = z.array(roomResponse);

function hasDuplicateRooms(rooms: ConnectedRoom[]) {
  return new Set(rooms.map(room => room.id.toLowerCase())).size !== rooms.length;
}

const roomPageResponse = z.object({
  rooms: z.array(roomResponse).max(pageSize),
  nextCursor: pageCursor.nullable(),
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
  if (hasDuplicateRooms(parsed.data) || parsed.data.filter(room => room.mySeat !== null).length > 1) return null;
  if (parsed.data.some(room => room.visibility === 'private' && room.ownerId !== viewerId && room.mySeat === null)) return null;
  return parsed.data.map(room => redactInviteToken(room, viewerId));
}

// Older databases return a single list without creation timestamps. Never invent
// a cursor or silently truncate it. A guest seat can sit outside both pages.
export function readLegacyDirectory(data: unknown, viewerId: string): RoomDirectory | null {
  if (!Array.isArray(data) || data.length > pageSize * 2 + 1) return null;
  const rooms = readLegacyRooms(data, viewerId);
  if (!rooms) return null;

  const active = rooms.find(room => room.mySeat !== null);
  const publicRooms = rooms.filter(room => room.visibility === 'public');
  const ownedRooms = rooms.filter(room => room.visibility === 'private' && room.ownerId === viewerId);
  if (publicRooms.length > pageSize || ownedRooms.length > pageSize) return null;
  return {
    publicPage: { rooms: publicRooms, nextCursor: null },
    privatePage: { rooms: ownedRooms, nextCursor: null },
    activeRoom: active ?? null,
  };
}

// The SQL page excludes its input cursor and only advances from the final
// visible row of a full page. An active seat can legitimately be off-page.
function validPage(page: RoomPage, previousId?: string | null, previousTime?: string | null) {
  if (previousId && page.rooms.some(room => room.id.toLowerCase() === previousId.toLowerCase())) return false;
  if (!page.nextCursor) return true;
  if (page.rooms.length !== pageSize || page.rooms[pageSize - 1].id.toLowerCase() !== page.nextCursor.id.toLowerCase()) return false;
  if (!previousId || !previousTime) return true;
  return isOlder(page.nextCursor, { id: previousId, createdAt: previousTime });
}

export function readRoomDirectory(
  data: unknown, viewerId: string | undefined,
  cursors?: {
    p_public_id: string | null; p_public_created_at: string | null;
    p_private_id: string | null; p_private_created_at: string | null;
  },
): RoomDirectory | null {
  if (!viewerId) return null;
  const parsed = roomDirectoryResponse.safeParse(data);
  if (!parsed.success) return null;

  const { publicPage, privatePage, activeRoom } = parsed.data;
  if (publicPage.rooms.some(room => room.visibility !== 'public')
    || privatePage.rooms.some(room => room.visibility !== 'private' || room.ownerId !== viewerId)
    || (activeRoom && activeRoom.mySeat === null)) return null;

  if (!validPage(publicPage, cursors?.p_public_id, cursors?.p_public_created_at)
    || !validPage(privatePage, cursors?.p_private_id, cursors?.p_private_created_at)) return null;
  const listed = [...publicPage.rooms, ...privatePage.rooms];
  if (hasDuplicateRooms(listed)) return null;
  for (const room of listed) {
    if (room.id.toLowerCase() === activeRoom?.id.toLowerCase()) {
      if (!isDeepStrictEqual(room, activeRoom)) return null;
    } else if (room.mySeat !== null) return null;
  }

  return {
    publicPage: { ...publicPage, rooms: publicPage.rooms.map(room => redactInviteToken(room, viewerId)) },
    privatePage,
    activeRoom: activeRoom && redactInviteToken(activeRoom, viewerId),
  };
}
