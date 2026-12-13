import type { NextConfig } from 'next';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import { getSupabaseConfig } from './src/features/auth/supabase-config';
import { baseContentSecurityPolicy } from './src/server/security/content-security-policy';

const config: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Content-Security-Policy', value: baseContentSecurityPolicy(process.env.VERCEL_ENV === 'production') },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
      ],
    }];
  },
};

export default function nextConfig(phase: string) {
  if (phase === PHASE_PRODUCTION_BUILD && process.env.VERCEL_ENV === 'production') {
    const supabase = getSupabaseConfig(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    );
    if (!supabase) {
      throw new Error('ETÜT üretim derlemesi için NEXT_PUBLIC_SUPABASE_URL ve NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ayarlanmalı.');
    }
  }
  return config;
}
