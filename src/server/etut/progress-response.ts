import { z } from 'zod';
import type { ProgressSummary, RoundProgress } from '@/features/rooms/rooms-contract';
import { chatStudentLabel } from './chat-response';

const rank = z.int().positive();
const leaderboardLimit = 20;

// _etut_progress_at uses dense_rank over points, then limits rows (not ranks).
// A student tied with the last visible row may be outside the top 20.
function validStandings({ leaderboard, myRank, myPoints }: ProgressSummary) {
  if ((myRank === null) !== (myPoints === 0)) return false;
  let foundViewer = false;
  let expectedRank = 0;
  let previousPoints = Infinity;
  for (const entry of leaderboard) {
    if (entry.points > previousPoints) return false;
    if (entry.points < previousPoints) expectedRank++;
    if (entry.rank !== expectedRank) return false;
    previousPoints = entry.points;
    if (entry.isMe) {
      if (foundViewer || myRank !== entry.rank || myPoints !== entry.points) return false;
      foundViewer = true;
    }
  }
  if (foundViewer || myRank === null) return true;
  if (leaderboard.length < leaderboardLimit) return false;
  return myPoints === previousPoints
    ? myRank === expectedRank
    : myPoints < previousPoints && myRank > expectedRank;
}

export const progressSummaryResponse = z.object({
  targetMinutes: z.int().min(5).max(600),
  todayMinutes: z.int().nonnegative(),
  weekStart: z.iso.date().refine(date => new Date(date).getUTCDay() === 1),
  myRank: rank.nullable(),
  myPoints: z.int().min(0).max(110),
  leaderboard: z.array(z.object({
    rank,
    label: chatStudentLabel,
    points: z.int().min(1).max(110),
    isMe: z.boolean(),
  })).max(leaderboardLimit),
  feedback: z.array(z.object({
    tag: z.enum(['on-time', 'focused', 'helpful']),
    count: z.int().positive(),
  })).max(3).refine(items => new Set(items.map(item => item.tag)).size === items.length),
}).refine(validStandings) satisfies z.ZodType<ProgressSummary>;

export const roundProgressResponse = z.object({
  eligible: z.boolean(),
  completed: z.boolean(),
  minutes: z.int().min(0).max(120),
  peers: z.array(z.object({
    id: z.guid(),
    label: chatStudentLabel,
    reviewed: z.boolean(),
  })).refine(peers => new Set(peers.map(peer => peer.id.toLowerCase())).size === peers.length),
}).refine(round => (
  round.eligible === (round.minutes > 0)
  && (round.completed ? round.eligible : round.peers.length === 0)
)) satisfies z.ZodType<RoundProgress>;
