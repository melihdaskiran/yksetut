import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '@fontsource-variable/bricolage-grotesque/wght.css';
import '@fontsource-variable/instrument-sans/wght.css';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'ETÜT | Birlikte çalış', template: '%s | ETÜT' },
  description: 'YKS’ye hazırlanırken ekibini kur. Gece Haritası’ndan bir oda seç, aynı sayaçla çalış ve günlük hedeflerini takip et.',
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="tr" className="dark">
      <body>{children}</body>
    </html>
  );
}
