export class AccountAccessDeniedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccountAccessDeniedError';
  }
}

export function accessError(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  return fallback;
}
