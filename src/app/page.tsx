import { getSupabaseConfig } from '../features/auth/supabase-config';
import { AuthLinkRedirect } from '../features/auth/auth-link-redirect';
import LandingPage from '../features/landing/landing-page';

export default function HomePage() {
  const config = getSupabaseConfig(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
  return (
    <>
      <AuthLinkRedirect home />
      <LandingPage entryPath={config ? '/giris' : '/salon'} />
    </>
  );
}
