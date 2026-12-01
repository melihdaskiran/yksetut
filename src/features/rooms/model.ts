export type Room = {
  id: string;
  name: string;
  subject: string;
  capacity: number;
  participants: number;
  visibility: 'public' | 'private';
  workMinutes: number;
  breakMinutes: number;
  status: 'waiting' | 'focus' | 'break';
  occupiedSeats?: readonly number[];
};

export type RoomInput = Pick<Room, 'name' | 'subject' | 'capacity' | 'visibility' | 'workMinutes' | 'breakMinutes'> & {
  password?: string;
};

export const initialRooms: Room[] = [
  {
    id: 'tyt-matematik',
    name: 'TYT Matematik',
    subject: 'Matematik',
    capacity: 12,
    participants: 8,
    visibility: 'public',
    workMinutes: 25,
    breakMinutes: 5,
    status: 'focus',
  },
  {
    id: 'ayt-fizik',
    name: 'AYT Fizik',
    subject: 'Fizik',
    capacity: 8,
    participants: 4,
    visibility: 'public',
    workMinutes: 30,
    breakMinutes: 5,
    status: 'waiting',
  },
  {
    id: 'turkce-paragraf',
    name: 'Türkçe Paragraf',
    subject: 'Türkçe',
    capacity: 10,
    participants: 5,
    visibility: 'public',
    workMinutes: 25,
    breakMinutes: 5,
    status: 'break',
  },
  {
    id: 'ayt-kimya',
    name: 'AYT Kimya',
    subject: 'Kimya',
    capacity: 6,
    participants: 3,
    visibility: 'private',
    workMinutes: 40,
    breakMinutes: 10,
    status: 'waiting',
  },
  {
    id: 'sessiz-kutuphane',
    name: 'Sessiz Kütüphane',
    subject: 'Genel',
    capacity: 16,
    participants: 16,
    visibility: 'public',
    workMinutes: 50,
    breakMinutes: 10,
    status: 'focus',
  },
];

const minuteMs = 60_000;

type RoundState = {
  phase: 'waiting' | 'focus' | 'break' | 'finished';
  remainingMs: number;
};

export function validateRoom(input: RoomInput): string | null {
  const name = input.name.trim();
  if (name.length < 2 || name.length > 80) {
    return 'Oda adı 2–80 karakter arasında olmalı.';
  }
  if (!input.subject.trim()) {
    return 'Bir ders seç.';
  }
  if (input.subject.trim().length > 80) {
    return 'Ders adı en fazla 80 karakter olabilir.';
  }
  if (!Number.isInteger(input.capacity) || input.capacity < 2 || input.capacity > 50) {
    return 'Oda kapasitesi 2–50 kişi arasında olmalı.';
  }
  if (!Number.isInteger(input.workMinutes) || input.workMinutes < 5 || input.workMinutes > 120) {
    return 'Odak süresi 5–120 dakika arasında olmalı.';
  }
  if (!Number.isInteger(input.breakMinutes) || input.breakMinutes < 1 || input.breakMinutes > 30) {
    return 'Mola süresi 1–30 dakika arasında olmalı.';
  }
  if (input.visibility === 'private' && input.password) {
    const passwordLength = new TextEncoder().encode(input.password).length;
    if (passwordLength < 6 || passwordLength > 72) {
      return 'Oda şifresi 6–72 bayt arasında olmalı.';
    }
  }
  return null;
}

export function isSeatTaken(room: Room, seat: number): boolean {
  return room.occupiedSeats ? room.occupiedSeats.includes(seat) : seat <= room.participants;
}

export function openSeatsFor(room: Room): number[] {
  return Array.from({ length: room.capacity }, (_, index) => index + 1)
    .filter((seat) => !isSeatTaken(room, seat));
}

export function getRoundState(
  startedAtMs: number | null,
  nowMs: number,
  workMinutes: number,
  breakMinutes: number,
): RoundState {
  const workMs = workMinutes * minuteMs;
  if (startedAtMs === null) {
    return { phase: 'waiting', remainingMs: workMs };
  }

  const elapsedMs = Math.max(0, nowMs - startedAtMs);
  if (elapsedMs < workMs) {
    return { phase: 'focus', remainingMs: workMs - elapsedMs };
  }

  const remainingMs = workMs + breakMinutes * minuteMs - elapsedMs;
  if (remainingMs > 0) {
    return { phase: 'break', remainingMs };
  }
  return { phase: 'finished', remainingMs: 0 };
}

export function formatRemaining(remainingMs: number): string {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return '00:00';

  const totalSeconds = Math.ceil(remainingMs / 1_000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
