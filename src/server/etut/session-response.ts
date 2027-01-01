import { z } from 'zod';
import { maxTrackTitleLength, playlistLimit, spotifyIdPattern, youtubeIdPattern } from '@/features/rooms/playlist-model';
import type { RoomPlaylist } from '@/features/rooms/playlist-model';
import type { SharedRound } from '@/features/rooms/rooms-contract';

const epochMilliseconds = z.int();
const trackId = z.guid().toLowerCase();
export const trackTitle = z.string().trim().min(1).max(maxTrackTitleLength * 2)
  .refine(title => [...title].length <= maxTrackTitleLength);
export const youtubeMediaId = z.string().regex(youtubeIdPattern);
export const spotifyMediaId = z.string().regex(spotifyIdPattern);
const trackFields = {
  id: trackId,
  title: trackTitle,
};

const trackResponse = z.discriminatedUnion('provider', [
  z.object({ ...trackFields, provider: z.literal('youtube'), mediaId: youtubeMediaId }),
  z.object({ ...trackFields, provider: z.literal('spotify'), mediaId: spotifyMediaId }),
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
  startedAt: epochMilliseconds.nonnegative().nullable(),
  serverNow: epochMilliseconds.nonnegative(),
}).refine(({ tracks, selectedId, startedAt, serverNow }) => {
  const ids = new Set(tracks.map(track => track.id));
  const sources = new Set(tracks.map(track => `${track.provider}:${track.mediaId}`));
  if (ids.size !== tracks.length || sources.size !== tracks.length) return false;
  if (selectedId === null) return startedAt === null;
  return startedAt !== null && startedAt <= serverNow && ids.has(selectedId);
}) satisfies z.ZodType<RoomPlaylist>;
