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
