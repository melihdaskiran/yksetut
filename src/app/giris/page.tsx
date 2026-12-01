import type { Metadata } from 'next';
import { AuthRoute } from '../../features/auth/auth-route';

export const metadata: Metadata = {
  title: 'Giriş yap',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <AuthRoute mode="sign-in" />;
}
