// PostgreSQL counts characters for labels and UTF-8 bytes for room passwords.
export function validRoomLabel(value: string, minimum: number) {
  const length = Array.from(value.trim()).length;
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
