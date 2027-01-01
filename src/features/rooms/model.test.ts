import { describe, expect, it } from 'vitest';
import { formatRemaining, getRoundState, initialRooms, validateRoom, type RoomInput } from './model';

const validRoom: RoomInput = {
  name: 'TYT Matematik',
  subject: 'Matematik',
  capacity: 12,
  visibility: 'public',
  workMinutes: 25,
  breakMinutes: 5,
};

it('includes distinct rooms with valid settings and occupancy', () => {
  expect(new Set(initialRooms.map(room => room.id)).size).toBe(initialRooms.length);
  for (const room of initialRooms) {
    expect(validateRoom(room)).toBeNull();
    expect(room.participants).toBeGreaterThanOrEqual(0);
    expect(room.participants).toBeLessThanOrEqual(room.capacity);
  }
});

describe('validateRoom', () => {
  it('accepts a valid room and the supported capacity and duration boundaries', () => {
    expect(validateRoom(validRoom)).toBeNull();
    expect(validateRoom({ ...validRoom, name: '🌙'.repeat(80), subject: '🌙'.repeat(80) })).toBeNull();
    expect(validateRoom({ ...validRoom, capacity: 2, workMinutes: 5, breakMinutes: 1 })).toBeNull();
    expect(validateRoom({ ...validRoom, capacity: 50, workMinutes: 120, breakMinutes: 30 })).toBeNull();
  });

  it.each([
    [{ name: '🌙' }, 'Oda adı'],
    [{ name: ' A ' }, 'Oda adı'],
    [{ name: 'A'.repeat(81) }, 'Oda adı'],
    [{ subject: ' ' }, 'Bir ders'],
    [{ subject: 'A'.repeat(81) }, 'Ders adı'],
    [{ capacity: 1 }, 'Oda kapasitesi'],
    [{ capacity: 51 }, 'Oda kapasitesi'],
    [{ capacity: 8.5 }, 'Oda kapasitesi'],
    [{ workMinutes: 4 }, 'Odak süresi'],
    [{ workMinutes: 121 }, 'Odak süresi'],
    [{ workMinutes: Number.NaN }, 'Odak süresi'],
    [{ breakMinutes: 0 }, 'Mola süresi'],
    [{ breakMinutes: 31 }, 'Mola süresi'],
    [{ breakMinutes: 2.5 }, 'Mola süresi'],
  ] satisfies Array<[Partial<RoomInput>, string]>)('rejects invalid input %o', (changes, message) => {
    expect(validateRoom({ ...validRoom, ...changes })).toMatch(message);
  });

  it('accepts a private room with valid settings', () => {
    expect(validateRoom({ ...validRoom, visibility: 'private' })).toBeNull();
  });

  it('checks the UTF-8 byte limit of a private room password', () => {
    const privateRoom = { ...validRoom, visibility: 'private' } as const;
    expect(validateRoom({ ...privateRoom, password: 'ş'.repeat(3) })).toBeNull();
    expect(validateRoom({ ...privateRoom, password: 'kısa' })).toContain('Oda şifresi');
    expect(validateRoom({ ...privateRoom, password: 'ş'.repeat(37) })).toContain('Oda şifresi');
  });
});

describe('getRoundState', () => {
  const startedAtMs = 10_000;
  const workMs = 1_500_000;
  const breakMs = 300_000;

  it('uses the whole focus duration before starting and at the start', () => {
    expect(getRoundState(null, startedAtMs, 25, 5)).toEqual({ phase: 'waiting', remainingMs: workMs });
    expect(getRoundState(startedAtMs, startedAtMs, 25, 5)).toEqual({ phase: 'focus', remainingMs: workMs });
    expect(getRoundState(startedAtMs, startedAtMs - 1, 25, 5)).toEqual({ phase: 'focus', remainingMs: workMs });
  });

  it('enters break at the exact focus boundary', () => {
    expect(getRoundState(startedAtMs, startedAtMs + workMs - 1, 25, 5)).toEqual({
      phase: 'focus',
      remainingMs: 1,
    });
    expect(getRoundState(startedAtMs, startedAtMs + workMs, 25, 5)).toEqual({
      phase: 'break',
      remainingMs: breakMs,
    });
  });

  it('finishes at the exact break boundary and stays finished after it', () => {
    const end = startedAtMs + workMs + breakMs;
    expect(getRoundState(startedAtMs, end - 1, 25, 5)).toEqual({ phase: 'break', remainingMs: 1 });
    expect(getRoundState(startedAtMs, end, 25, 5)).toEqual({ phase: 'finished', remainingMs: 0 });
    expect(getRoundState(startedAtMs, end + 30_000, 25, 5)).toEqual({ phase: 'finished', remainingMs: 0 });
  });
});

describe('formatRemaining', () => {
  it.each([
    [Number.NaN, '00:00'],
    [-1, '00:00'],
    [0, '00:00'],
    [1, '00:01'],
    [59_999, '01:00'],
    [60_001, '01:01'],
    [3_605_000, '60:05'],
  ])('formats %d milliseconds as %s', (remainingMs, expected) => {
    expect(formatRemaining(remainingMs)).toBe(expected);
  });
});
