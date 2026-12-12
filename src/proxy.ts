import { randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getSupabaseConfig } from '@/features/auth/supabase-config';
import { contentSecurityPolicy } from '@/server/security/content-security-policy';

export function proxy(request: NextRequest) {
  if (process.env.NODE_ENV !== 'production') return NextResponse.next();

  const supabase = getSupabaseConfig(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
  const policy = contentSecurityPolicy({
    nonce: randomBytes(16).toString('base64'),
    supabaseUrl: supabase?.url,
    frameAncestorsBlocked: process.env.VERCEL_ENV === 'production',
  });

  const requestHeaders = new Headers(request.headers);
  // Next reads the server-generated nonce from the policy on the render request.
  requestHeaders.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  const header = process.env.ETUT_CSP_MODE === 'enforce'
    ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only';
  response.headers.set(header, policy);
  return response;
}

export const config = {
  matcher: ['/((?!api(?:/|$)|_next(?:/|$)|etut-desk\\.webp$).*)'],
};
