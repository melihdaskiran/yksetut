const baseline = [
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  'frame-src https://www.youtube-nocookie.com',
].join('; ');
const nonceValue = /^[A-Za-z0-9+/_-]+={0,2}$/;
const cspHostname = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[a-f0-9:]+\])$/;
const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

export function baseContentSecurityPolicy(frameAncestorsBlocked: boolean): string {
  return frameAncestorsBlocked ? `${baseline}; frame-ancestors 'none'` : baseline;
}

function supabaseConnectionSources(value: string | undefined): string[] {
  if (!value || !/^https?:\/\/[^/?#]/i.test(value) || /[\s\\]/.test(value)) return [];
  const url = URL.parse(value);
  // URL parsing also accepts host characters that have meaning in a CSP source list.
  if (!url || !cspHostname.test(url.hostname) || url.username || url.password || url.search || url.hash) return [];
  if (url.protocol === 'https:') return [url.origin, `wss://${url.host}`];
  if (url.protocol === 'http:' && loopbackHosts.has(url.hostname)) return [url.origin, `ws://${url.host}`];
  return [];
}

type ContentSecurityPolicyOptions = {
  nonce: string;
  supabaseUrl?: string;
  frameAncestorsBlocked: boolean;
};

export function contentSecurityPolicy({
  nonce, supabaseUrl, frameAncestorsBlocked,
}: ContentSecurityPolicyOptions): string {
  if (!nonceValue.test(nonce)) throw new TypeError('Invalid CSP nonce.');
  const nonceSource = `'nonce-${nonce}'`;
  const connections = ["'self'", ...supabaseConnectionSources(supabaseUrl)].join(' ');

  return [
    baseContentSecurityPolicy(frameAncestorsBlocked),
    "default-src 'none'",
    `script-src 'self' ${nonceSource} 'strict-dynamic'`,
    "script-src-attr 'none'",
    `style-src 'self' ${nonceSource}`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "worker-src 'none'",
    `connect-src ${connections}`,
  ].join('; ');
}
