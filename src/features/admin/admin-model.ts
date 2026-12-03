export type AdminSummary = {
  members: number;
  verifiedMembers: number;
  bannedMembers: number;
  rooms: number;
  occupiedSeats: number;
  reports: number;
};

export type AdminMember = {
  id: string;
  email: string | null;
  username: string | null;
  createdAt: string;
  verified: boolean;
  bannedAt: string | null;
  isAdmin: boolean;
};

export type AdminMembers = { total: number; members: AdminMember[] };

export type ModerationEvent = {
  id: number;
  admin: string | null;
  member: string | null;
  banned: boolean;
  occurredAt: string;
};
