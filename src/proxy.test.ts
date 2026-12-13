import { NextRequest } from 'next/server';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { config, proxy } from './proxy';

const policyHeader = 'content-security-policy';
const reportingHeader = 'content-security-policy-report-only';

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('ETUT_CSP_MODE', undefined);
  vi.stubEnv('VERCEL_ENV', undefined);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://etut.example.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_etut_test');
});
afterEach(() => vi.unstubAllEnvs());

it('uses one fresh nonce for the response and HTML render request', () => {
  const request = new NextRequest('https://etut.example/salon', { headers: { [policyHeader]: "script-src 'self'" } });
  const first = proxy(request);
  const second = proxy(request);
  const report = first.headers.get(reportingHeader);
  const nonce = report?.match(/'nonce-([a-zA-Z0-9+/]+={0,2})'/)?.[1];

  expect(nonce).toBeDefined();
  expect(second.headers.get(reportingHeader)).not.toContain(`'nonce-${nonce}'`);
  expect(first.headers.get(`x-middleware-request-${policyHeader}`)).toBe(report);
  expect(first.headers.has(policyHeader)).toBe(false);
});

it('switches to enforcement on explicit opt-in and denies production framing', () => {
  vi.stubEnv('ETUT_CSP_MODE', 'enforce');
  vi.stubEnv('VERCEL_ENV', 'production');
  const response = proxy(new NextRequest('https://etut.example/yonetim'));

  expect(response.headers.get(policyHeader)).toContain("frame-ancestors 'none'");
  expect(response.headers.has(reportingHeader)).toBe(false);
});

it('leaves development rendering and hot reload on the baseline policy', () => {
  vi.stubEnv('NODE_ENV', 'development');
  const response = proxy(new NextRequest('http://localhost:3000'));

  expect(response.headers.has(policyHeader)).toBe(false);
  expect(response.headers.has(reportingHeader)).toBe(false);
});

it('applies to pages, HTML fallback paths and their prefetches', () => {
  for (const url of ['/', '/salon?davet=demo', '/yonetim', '/sifre-yenile', '/giris.html', '/etut-desk.webp/preview']) {
    expect(unstable_doesMiddlewareMatch({ config, url, headers: { purpose: 'prefetch' } }), url).toBe(true);
  }
});

it('skips the API, Next internals and the known public asset', () => {
  for (const url of ['/api/etut/list-rooms', '/_next/static/app.js', '/_next/image', '/etut-desk.webp?v=1']) {
    expect(unstable_doesMiddlewareMatch({ config, url }), url).toBe(false);
  }
});
