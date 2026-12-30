import type { Metadata } from 'next';
import { AuthLinkRedirect } from '../../features/auth/auth-link-redirect';
import EtutApp from '../../features/rooms/etut-app';

export const metadata: Metadata = {
  title: 'Etüt salonu',
  description: 'Gece Haritası üzerinden YKS çalışma odalarını keşfet.',
};

export default function SalonPage() {
  return (
    <>
      <AuthLinkRedirect />
      <EtutApp />
    </>
  );
}
