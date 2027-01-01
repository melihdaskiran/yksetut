import { expect, it } from 'vitest';
import type { ConnectedRoom } from '@/features/rooms/rooms-contract';
import { readLegacyRooms, readRoomDirectory, readRoomForViewer } from './room-response';

const viewerId = '00000000-0000-4000-8000-000000000010';
const fullRoom: ConnectedRoom = {
  id: '00000000-0000-4000-8000-000000000020',
  name: 'Matematik etüdü',
  subject: 'Matematik',
  capacity: 2,
  participants: 2,
  visibility: 'public',
  workMinutes: 25,
  breakMinutes: 5,
  status: 'waiting',
  occupiedSeats: [1, 2],
  ownerId: viewerId,
  mySeat: 2,
  inviteToken: null,
};

const emptyPage = { rooms: [], nextCursor: null };

it('accepts both a full room with the viewer in the last seat and an empty directory room', () => {
  const emptyRoom = {
    ...fullRoom,
    id: '00000000-0000-4000-8000-000000000021',
    participants: 0,
    occupiedSeats: [],
    mySeat: null,
  };
  const directory = {
    publicPage: { rooms: [emptyRoom, fullRoom], nextCursor: null },
    privatePage: emptyPage,
    activeRoom: fullRoom,
  };

  expect(readRoomForViewer(fullRoom, viewerId)).toEqual(fullRoom);
  expect(readLegacyRooms([emptyRoom, fullRoom], viewerId)).toEqual([emptyRoom, fullRoom]);
  expect(readRoomDirectory(directory, viewerId)).toEqual(directory);
});

it('counts room labels in PostgreSQL characters, including supplementary characters', () => {
  const room = { ...fullRoom, name: '📚'.repeat(80), subject: '🧪' };
  expect(readRoomForViewer(room, viewerId)).toEqual(room);
});

it.each([
  { reason: 'single character name', overrides: { name: '📚' } },
  { reason: 'oversized name', overrides: { name: 'A'.repeat(81) } },
  { reason: 'empty subject', overrides: { subject: '' } },
  { reason: 'oversized subject', overrides: { subject: '📚'.repeat(81) } },
  { reason: 'null byte in subject', overrides: { subject: 'a\0b' } },
  { reason: 'mismatched participant count', overrides: { participants: 1 } },
  { reason: 'duplicate seat numbers', overrides: { occupiedSeats: [2, 2] } },
  { reason: 'seat above capacity', overrides: { occupiedSeats: [2, 3] } },
  { reason: 'viewer seat missing from occupancy', overrides: { participants: 1, occupiedSeats: [1] } },
])('rejects $reason in room and directory responses', ({ overrides }) => {
  const room = { ...fullRoom, ...overrides };

  expect(readRoomForViewer(room, viewerId)).toBeNull();
  expect(readLegacyRooms([room], viewerId)).toBeNull();
  expect(readRoomDirectory({
    publicPage: { rooms: [room], nextCursor: null }, privatePage: emptyPage, activeRoom: null,
  }, viewerId)).toBeNull();
  expect(readRoomDirectory({
    publicPage: emptyPage, privatePage: emptyPage, activeRoom: room,
  }, viewerId)).toBeNull();
});
