type AccountPath = "/giris" | "/uye-ol" | "/sifremi-unuttum" | "/sifre-yenile";

function isInvite(inviteToken?: string | null): inviteToken is string {
  return typeof inviteToken === "string" && /^[0-9a-f]{48}$/.test(inviteToken);
}

function inviteQuery(inviteToken?: string | null) {
  return isInvite(inviteToken) ? `?davet=${inviteToken}` : "";
}

export function salonPath(inviteToken?: string | null) {
  return `/salon${inviteQuery(inviteToken)}`;
}

export function accountPath(path: AccountPath, inviteToken?: string | null) {
  return `${path}${inviteQuery(inviteToken)}`;
}

export function readInvite(query: string) {
  const invite = new URLSearchParams(query).get("davet");
  return isInvite(invite) ? invite : null;
}

export function legacySalonPath(query: string, hash: string) {
  const invite = readInvite(query);
  const callback = new URLSearchParams(hash.slice(1));
  const signup = callback.get("type") === "signup" && callback.has("access_token");
  return invite || signup ? salonPath(invite) + (signup ? hash : "") : null;
}

// Callback parameters are untrusted. Only carry a validated invite and a fixed
// display hint to login. A fresh password check still gates confirmation resend.
export function failedConfirmationPath(query: string, hash: string) {
  const failed = [new URLSearchParams(query), new URLSearchParams(hash.slice(1))]
    .some(params => params.get("error") === "access_denied" || params.get("error_code") === "otp_expired");
  if (!failed) return null;
  const invite = readInvite(query);
  return accountPath("/giris", invite) + (invite ? "&" : "?") + "onay=gecersiz";
}
