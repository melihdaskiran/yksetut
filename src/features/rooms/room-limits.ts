// PostgreSQL counts characters for labels and UTF-8 bytes for room passwords.
export function validRoomLabel(value: string, minimum: number) {
  return validStoredRoomLabel(value.trim(), minimum);
}

export function validStoredRoomLabel(value: string, minimum: number) {
  // A PostgreSQL character can occupy two UTF-16 code units.
  if (value.length > 160) return false;
  const length = Array.from(value).length;
  return !value.includes('\0') && length >= minimum && length <= 80;
}

export function passwordBytes(value: string) {
  return new TextEncoder().encode(value).length;
}

export function validRoomPassword(value: string, minimum = 6) {
  if (value.length > 72 || value.includes('\0')) return false;
  const bytes = passwordBytes(value);
  return bytes >= minimum && bytes <= 72;
}

export function validRoomCapacity(value: number) {
  return Number.isInteger(value) && value >= 2 && value <= 50;
}
