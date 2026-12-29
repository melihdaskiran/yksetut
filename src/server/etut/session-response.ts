import { z } from 'zod';
import { playlistLimit } from '@/features/rooms/playlist-model';
import type { RoomPlaylist } from '@/features/rooms/playlist-model';
import type { SharedRound } from '@/features/rooms/rooms-contract';

const epochMilliseconds = z.int();
const trackId = z.guid();
const trackFields = {
  id: trackId,
  title: z.string().min(1).refine(title => [...title].length <= 80),
};

const trackResponse = z.discriminatedUnion('provider', [
  z.object({ ...trackFields, provider: z.literal('youtube'), mediaId: z.string().regex(/^[A-Za-z0-9_-]{11}$/) }),
  z.object({ ...trackFields, provider: z.literal('spotify'), mediaId: z.string().regex(/^[A-Za-z0-9]{22}$/) }),
]);

export const sharedRoundResponse = z.object({
  round: z.int().min(0).max(2_147_483_647),
  startedAt: epochMilliseconds.nullable(),
  serverNow: epochMilliseconds,
  workMinutes: z.int().min(5).max(120),
  breakMinutes: z.int().min(1).max(30),
}).refine(({ round, startedAt }) => (round === 0) === (startedAt === null)) satisfies z.ZodType<SharedRound>;

export const startedRoundResponse = sharedRoundResponse.refine(({ round }) => round > 0);

export const roomPlaylistResponse = z.object({
  tracks: z.array(trackResponse).max(playlistLimit),
  selectedId: trackId.nullable(),
  startedAt: epochMilliseconds.nullable(),
  serverNow: epochMilliseconds,
}).refine(({ tracks, selectedId, startedAt }) => selectedId === null
  ? startedAt === null
  : startedAt !== null && tracks.some(track => track.id === selectedId)) satisfies z.ZodType<RoomPlaylist>;
