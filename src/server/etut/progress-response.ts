import { z } from 'zod';
import type { ProgressSummary, RoundProgress } from '@/features/rooms/rooms-contract';
import { chatStudentLabel } from './chat-response';

const rank = z.int().positive();

export const progressSummaryResponse = z.object({
  targetMinutes: z.int().min(5).max(600),
  todayMinutes: z.int().nonnegative(),
  weekStart: z.iso.date(),
  myRank: rank.nullable(),
  myPoints: z.int().min(0).max(110),
  leaderboard: z.array(z.object({
    rank,
    label: chatStudentLabel,
    points: z.int().min(1).max(110),
    isMe: z.boolean(),
  })).max(20),
  feedback: z.array(z.object({
    tag: z.enum(['on-time', 'focused', 'helpful']),
    count: z.int().positive(),
  })).max(3),
}) satisfies z.ZodType<ProgressSummary>;

export const roundProgressResponse = z.object({
  eligible: z.boolean(),
  completed: z.boolean(),
  minutes: z.int().min(0).max(120),
  peers: z.array(z.object({
    id: z.guid(),
    label: chatStudentLabel,
    reviewed: z.boolean(),
  })),
}).refine(round => round.completed || round.peers.length === 0) satisfies z.ZodType<RoundProgress>;
