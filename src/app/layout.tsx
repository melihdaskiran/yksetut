import type { Metadata } from 'next';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import '@fontsource-variable/bricolage-grotesque/wght.css';
import '@fontsource-variable/instrument-sans/wght.css';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'ETÜT | Birlikte çalış', template: '%s | ETÜT' },
  description: 'YKS’ye hazırlanırken ekibini kur. Gece Haritası’ndan bir oda seç, aynı sayaçla çalış ve günlük hedeflerini takip et.',
};

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  // Next.js attaches the current request's script nonce while rendering HTML.
  if (process.env.NODE_ENV === 'production') await connection();

  return (
    <html lang="tr" className="dark">
      <body>{children}</body>
    </html>
  );
}
