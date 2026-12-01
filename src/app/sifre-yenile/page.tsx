import type { Metadata } from 'next';
import { AuthRoute } from '../../features/auth/auth-route';

export const metadata: Metadata = {
  title: 'Yeni şifre belirle',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <AuthRoute mode="reset" />;
}
