import type { Metadata } from 'next';
import EtutApp from '../../features/rooms/etut-app';

export const metadata: Metadata = {
  title: 'Etüt salonu',
  description: 'Gece Haritası üzerinden YKS çalışma odalarını keşfet.',
};

export default function SalonPage() {
  return <EtutApp />;
}
