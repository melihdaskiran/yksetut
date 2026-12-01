function validUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (!(url.protocol === 'https:' || localHttp) || url.username || url.password || url.search || url.hash) {
      return null;
    }
    return url.href.replace(/\/$/, '');
  } catch {
    return null;
  }
}

function validPublicKey(key: string): boolean {
  if (/^sb_publishable_[A-Za-z\d_-]+$/.test(key)) return true;
  if (!/^[A-Za-z\d_-]+\.[A-Za-z\d_-]+\.[A-Za-z\d_-]+$/.test(key)) return false;

  try {
    const payload = atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'));
    return JSON.parse(payload)?.role === 'anon';
  } catch {
    return false;
  }
}

export function getSupabaseConfig(rawUrl: string | undefined, rawKey: string | undefined) {
  const url = validUrl(rawUrl);
  const key = rawKey?.trim();
  if (!url || !key || !validPublicKey(key)) return null;
  return { url, key };
}
