import { describe, expect, it } from 'vitest';
import { baseContentSecurityPolicy, contentSecurityPolicy } from './content-security-policy';

const nonce = 'MTIzNDU2Nzg5MGFiY2RlZg==';
const baseline = [
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  'frame-src https://www.youtube-nocookie.com',
];

describe('Content Security Policy', () => {
  it('preserves the existing baseline and restricts ancestors only when asked', () => {
    expect(baseContentSecurityPolicy(false)).toBe(baseline.join('; '));
    expect(baseContentSecurityPolicy(true)).toBe([...baseline, "frame-ancestors 'none'"].join('; '));
  });

  it('allows the nonce, local assets, and only the configured Supabase and YouTube hosts', () => {
    const policy = contentSecurityPolicy({
      nonce,
      supabaseUrl: 'https://project.supabase.co:8443/deployment',
      frameAncestorsBlocked: true,
    });

    expect(policy.split('; ')).toEqual([
      ...baseline,
      "frame-ancestors 'none'",
      "default-src 'none'",
      `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
      "script-src-attr 'none'",
      `style-src 'self' 'nonce-${nonce}'`,
      "style-src-attr 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self'",
      "worker-src 'none'",
      "connect-src 'self' https://project.supabase.co:8443 wss://project.supabase.co:8443",
    ]);
  });

  it.each(['localhost', '127.0.0.1', '[::1]'])('allows local HTTP and websocket connections on %s', host => {
    const policy = contentSecurityPolicy({
      nonce: 'csp_nonce-A08',
      supabaseUrl: `http://${host}:54321`,
      frameAncestorsBlocked: false,
    });

    expect(policy.split('; ')).toContain("script-src 'self' 'nonce-csp_nonce-A08' 'strict-dynamic'");
    expect(policy.split('; ')).toContain(`connect-src 'self' http://${host}:54321 ws://${host}:54321`);
    expect(policy).not.toContain('frame-ancestors');
  });

  it.each([
    undefined,
    '',
    'not-a-url',
    'https://',
    'https:///project.supabase.co',
    'https://project.supabase.co:99999',
    'wss://project.supabase.co',
    'http://project.supabase.co',
    'https://user:pass@project.supabase.co',
    'https://project.supabase.co/?test=1',
    'https://project.supabase.co/#room',
    'https://*.supabase.co',
    'https://malformed;hostname.example',
  ])('omits an absent or invalid connection source %s', supabaseUrl => {
    const policy = contentSecurityPolicy({ nonce, supabaseUrl, frameAncestorsBlocked: false });
    expect(policy.split('; ').filter(directive => directive.startsWith('connect-src'))).toEqual(["connect-src 'self'"]);
  });

  it.each(['', 'contains space', 'abc==='])('rejects a value that is not a nonce %s', invalidNonce => {
    expect(() => contentSecurityPolicy({ nonce: invalidNonce, frameAncestorsBlocked: true }))
      .toThrow('Invalid CSP nonce.');
  });
});
