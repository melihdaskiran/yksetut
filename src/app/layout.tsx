import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'ETÜT | Gece Haritası',
  description: 'YKS çalışma salonunu keşfet, bir masaya otur ve kendi çalışma turunu başlat.',
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="tr">
      <body>{children}</body>
    </html>
  );
}
