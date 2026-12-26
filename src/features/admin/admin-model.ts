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
  createdAt: string | null;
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

export type ChatReportDecision = 'violation' | 'no_action';
export type ChatReportStatus = 'pending' | 'reviewed';
export type ChatReportCursor = { createdAt: string; id: string };
export type ChatReportReview = { decision: ChatReportDecision; reviewedAt: string };

export type ChatReport = {
  messageId: string;
  message: string;
  sentAt: string;
  roomName: string;
  senderLabel: string;
  reporterCount: number;
  review: ChatReportReview | null;
};

export type ChatReports = { reports: ChatReport[]; nextCursor: ChatReportCursor | null };
