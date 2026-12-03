'use client';

import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, Armchair, Clock3, Coffee, Headphones, Layers3, Target } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import './landing.css';

const desks = [
  { name: 'TYT Matematik', capacity: 12, focus: 25, pause: 5 },
  { name: 'AYT Fizik', capacity: 8, focus: 30, pause: 5 },
  { name: 'Türkçe Paragraf', capacity: 10, focus: 25, pause: 5 },
];
const features = [
  { icon: Clock3, name: 'Ortak sayaç', detail: 'Oda sahibi turu başlatır. Herkes aynı çalışma ve mola süresini görür.' },
  { icon: Headphones, name: 'Oda müziği', detail: 'YouTube ve Spotify bağlantılarını ekibinle ortak kuyruğa ekle.' },
  { icon: Target, name: 'Etüt hedefi', detail: 'Çalışma süreni kaydet, ekip arkadaşına teşekkür et ve haftalık sıralamanı gör.' },
];

function Brand() {
  return (
    <Link className="night-brand" href="/" aria-label="ETÜT ana sayfa">
      <span className="night-brand-icon"><Layers3 size={18} aria-hidden="true" /></span>
      <span>ETÜT<span className="night-period">.</span></span>
    </Link>
  );
}

function SampleTable() {
  const [selected, setSelected] = useState(0);
  const desk = desks[selected];

  return (
    <Card className="night-map" aria-labelledby="night-map-title">
      <header className="night-map-header">
        <div>
          <p>Gece Haritası</p>
          <h2 id="night-map-title">Örnek salon planı</h2>
        </div>
        <Armchair size={23} aria-hidden="true" />
      </header>
      <div className="night-desks" aria-label="Örnek çalışma masaları" role="group">
        {desks.map(({ name }, index) => (
          <button
            className="night-desk"
            key={name}
            type="button"
            aria-pressed={selected === index}
            onClick={() => setSelected(index)}
          >
            <span className="night-desk-chairs" aria-hidden="true"><i /><i /><i /></span>
            <span className="night-desk-surface">{name}</span>
            <span className="night-desk-chairs" aria-hidden="true"><i /><i /><i /></span>
          </button>
        ))}
      </div>
      <div className="night-desk-details" aria-live="polite">
        <strong>{desk.name}</strong>
        <span><Clock3 size={15} aria-hidden="true" /> {desk.focus} dk odak</span>
        <span><Coffee size={15} aria-hidden="true" /> {desk.pause} dk mola</span>
        <span><Armchair size={15} aria-hidden="true" /> {desk.capacity} sandalye</span>
      </div>
    </Card>
  );
}

export default function LandingPage() {
  return (
    <div className="night-page">
      <header className="night-nav night-wrap">
        <Brand />
        <nav aria-label="Ana gezinme">
          <Link href="/salon" className="night-nav-section">Salon</Link>
          <a href="#nasil-calisir" className="night-nav-section">Nasıl çalışır?</a>
          <Button asChild variant="ghost"><Link href="/giris">Giriş yap</Link></Button>
          <Button asChild><Link href="/uye-ol">Üye ol</Link></Button>
        </nav>
      </header>
      <main>
        <section className="night-hero night-wrap" aria-labelledby="landing-title">
          <div className="night-hero-photo" aria-hidden="true">
            <Image src="/etut-desk.webp" alt="" fill sizes="(max-width: 800px) 90vw, 540px" priority />
          </div>
          <div className="night-intro">
            <Badge variant="outline"><span className="night-dot" /> YKS çalışma salonu</Badge>
            <h1 id="landing-title">Bu akşam hangi <em>masadasın?</em></h1>
            <p>Bir masaya otur. Oda arkadaşlarınla aynı sayaçta çalış, molada sohbet et.</p>
            <div className="night-actions">
              <Button asChild size="lg"><Link href="/salon">Etüt salonunu gör <ArrowRight aria-hidden="true" /></Link></Button>
              <Button asChild size="lg" variant="outline"><Link href="/uye-ol">Hesap oluştur</Link></Button>
            </div>
          </div>
          <SampleTable />
        </section>
        <section id="nasil-calisir" className="night-feature-section night-wrap" aria-labelledby="night-features">
          <h2 id="night-features">Birlikte çalış, ilerlemeni gör.</h2>
          <div className="night-features">
            {features.map(({ icon: Icon, name, detail }) => (
              <Card key={name} className="night-feature">
                <Icon size={23} aria-hidden="true" />
                <div><h3>{name}</h3><p>{detail}</p></div>
              </Card>
            ))}
          </div>
        </section>
      </main>
      <footer className="night-footer night-wrap">
        <Brand />
        <Link href="/gizlilik">Gizlilik</Link>
      </footer>
    </div>
  );
}
