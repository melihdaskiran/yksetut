import type { NextConfig } from 'next';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import { getSupabaseConfig } from './src/features/auth/supabase-config';

const config: NextConfig = {
  poweredByHeader: false,
  async headers() {
    const policy = [
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
      'frame-src https://www.youtube-nocookie.com',
    ];
    if (process.env.VERCEL_ENV === 'production') policy.push("frame-ancestors 'none'");
    return [{
      source: '/:path*',
      headers: [
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Content-Security-Policy', value: policy.join('; ') },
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
