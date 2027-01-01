const accountDenials = ['etut_auth_required', 'etut_member_banned', 'etut_email_unverified', 'etut_profile_required'] as const;

export type AccountAccessDeniedCode = (typeof accountDenials)[number];
export type RoomAccessDeniedCode = AccountAccessDeniedCode | 'etut_room_not_found';
export type RoomSessionScope = { accountId: string; roomId: string; revoked: boolean; signal: AbortSignal };

export class SeatUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeatUnavailableError';
  }
}

export class RoomAccessDeniedError extends Error {
  constructor(readonly code: RoomAccessDeniedCode, message: string) {
    super(message);
    this.name = 'RoomAccessDeniedError';
  }
}

export function isAccountAccessDeniedCode(code: string): code is AccountAccessDeniedCode {
  return accountDenials.some(denial => denial === code);
}

export function isRoomAccessDeniedCode(code: string): code is RoomAccessDeniedCode {
  return isAccountAccessDeniedCode(code) || code === 'etut_room_not_found';
}

export function isRoomAccessDenied(error: unknown): error is RoomAccessDeniedError {
  return error instanceof RoomAccessDeniedError;
}

export function isAccountAccessDenied(
  error: unknown,
): error is RoomAccessDeniedError & { code: AccountAccessDeniedCode } {
  return isRoomAccessDenied(error) && isAccountAccessDeniedCode(error.code);
}

export class AccountAccessDeniedError extends RoomAccessDeniedError {
  constructor(message: string, code: AccountAccessDeniedCode = 'etut_auth_required') {
    super(code, message);
    this.name = 'AccountAccessDeniedError';
  }
}

const adminAccessDenials = ['etut_auth_required', 'etut_admin_required', 'etut_admin_mfa_required'] as const;
type AdminAccessDeniedCode = (typeof adminAccessDenials)[number];

export class AdminAccessDeniedError extends Error {
  constructor(readonly code: AdminAccessDeniedCode, message: string) {
    super(message);
    this.name = 'AdminAccessDeniedError';
  }
}

export function isAdminAccessDeniedCode(code: string): code is AdminAccessDeniedCode {
  return adminAccessDenials.some(denial => denial === code);
}

export function accessError(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  return fallback;
}
