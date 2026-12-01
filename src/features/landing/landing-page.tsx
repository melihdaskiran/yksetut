'use client';

import Image from 'next/image';
import Link from 'next/link';
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Armchair,
  Clock3,
  Coffee,
  Compass,
  Focus,
  Heart,
  Layers3,
  Target,
  Timer,
} from 'lucide-react';
import { useState } from 'react';

import './landing.css';

const sampleDesks = [
  { id: 'math', label: 'A', name: 'TYT Matematik', workMinutes: 25, breakMinutes: 5, capacity: 12 },
  { id: 'physics', label: 'B', name: 'AYT Fizik', workMinutes: 30, breakMinutes: 5, capacity: 8 },
  { id: 'reading', label: 'C', name: 'Türkçe Paragraf', workMinutes: 25, breakMinutes: 5, capacity: 10 },
] as const;

const sessionSteps = [
  { icon: Armchair, title: 'Bir masa seç', description: 'Gece Haritası’ndan bir oda seç ya da kendi sürelerinle özel bir oda kur.' },
  { icon: Focus, title: 'Birlikte odaklan', description: 'Oda sahibi turu başlatır. Herkesin sayacı aynı anda ilerler.' },
  { icon: Coffee, title: 'Molada buluş', description: 'Mola başlayınca oda sohbeti açılır. Sonraki tura kadar soluklan.' },
];

function Wordmark() {
  return (
    <Link href="/" className="landing-wordmark" aria-label="ETÜT ana sayfa">
      <span className="landing-wordmark-icon"><Layers3 size={19} strokeWidth={2.4} aria-hidden="true" /></span>
      <span>ETÜT<span className="landing-accent">.</span></span>
    </Link>
  );
}

function Hero() {
  return (
    <section className="landing-hero landing-wrap" aria-labelledby="landing-title">
      <div className="landing-hero-copy">
        <p className="landing-kicker"><span /> YKS çalışma salonu</p>
        <h1 id="landing-title">
          <span>Bu akşam</span>{' '}
          <span>hangi</span>{' '}
          <em>masadasın?</em>
        </h1>
        <p className="landing-hero-description">Bir çalışma odası seç. Aynı sayaçta odaklan, molada arkadaşlarınla buluş.</p>
        <div className="landing-hero-actions">
          <Link className="landing-btn landing-btn-primary" href="/uye-ol">Üye ol <ArrowUpRight size={18} aria-hidden="true" /></Link>
          <Link className="landing-btn landing-btn-outline" href="/salon">Etüt salonunu gör <ArrowRight size={17} aria-hidden="true" /></Link>
        </div>
      </div>

      <figure className="landing-hero-collage">
        <div className="landing-hero-image">
          <Image
            src="/etut-desk.webp"
            alt="Mavi ışıkta bir çalışma masası, defter ve kulaklık"
            fill
            loading="eager"
            fetchPriority="high"
            sizes="(max-width: 760px) 100vw, (max-width: 1180px) 49vw, 590px"
          />
        </div>
        <figcaption className="landing-collage-caption">
          <Compass size={18} aria-hidden="true" /> Gece Haritası
        </figcaption>
        <div className="landing-collage-rhythm">
          <Timer size={25} strokeWidth={1.75} aria-hidden="true" />
          <div><strong>25 + 5</strong><span>dk · odak ve mola</span></div>
        </div>
      </figure>
    </section>
  );
}

function FloorPlanPreview() {
  const [deskIndex, setDeskIndex] = useState(0);
  const desk = sampleDesks[deskIndex];

  return (
    <section className="landing-map-section landing-wrap" aria-labelledby="landing-map-title">
      <div className="landing-section-header">
        <div>
          <p className="landing-kicker"><span /> Gece Haritası</p>
          <h2 id="landing-map-title">Salon planı</h2>
        </div>
        <p>Bir masaya dokunup örnek turun çalışma ve mola sürelerine bak.</p>
      </div>

      <div className="landing-map-composition">
        <div className="landing-map-panel">
          <p className="landing-map-label"><Compass size={15} aria-hidden="true" /> Örnek salon planı</p>
          <div className="landing-floor" role="group" aria-label="Örnek çalışma masaları">
            <div className="landing-floor-aisle" aria-hidden="true" />
            {sampleDesks.map((room, index) => (
              <button
                type="button"
                key={room.id}
                className="landing-desk"
                data-desk={room.id}
                aria-pressed={deskIndex === index}
                onClick={() => setDeskIndex(index)}
              >
                <span aria-hidden="true" className="landing-desk-seats"><i /><i /><i /></span>
                <span className="landing-desk-table">
                  <span className="landing-desk-tag" aria-hidden="true">{room.label}</span>
                  <strong>{room.name}</strong>
                </span>
                <span aria-hidden="true" className="landing-desk-seats"><i /><i /><i /></span>
              </button>
            ))}
            <span className="landing-floor-entrance" aria-hidden="true"><ArrowDown size={13} /> Giriş</span>
          </div>
        </div>

        <div className="landing-map-details">
          <div className="landing-map-copy" aria-live="polite" aria-atomic="true">
            <span className="landing-kicker"><span /> Masa {desk.label}</span>
            <h3>{desk.name}</h3>
            <dl>
              <div><dt><Clock3 size={15} aria-hidden="true" /> Çalışma</dt><dd>{desk.workMinutes} dk</dd></div>
              <div><dt><Coffee size={15} aria-hidden="true" /> Mola</dt><dd>{desk.breakMinutes} dk</dd></div>
              <div><dt><Armchair size={15} aria-hidden="true" /> Kapasite</dt><dd>{desk.capacity} kişi</dd></div>
            </dl>
          </div>
          <Link href="/salon" className="landing-detail-link">Salonu aç <ArrowUpRight size={16} aria-hidden="true" /></Link>
        </div>
      </div>
    </section>
  );
}

function SessionFlow() {
  return (
    <section id="nasil-calisir" className="landing-flow-section" aria-labelledby="landing-flow-title">
      <div className="landing-wrap landing-flow">
        <div>
          <p className="landing-kicker"><span /> Ortak etüt</p>
          <h2 id="landing-flow-title">Bir turun ritmi</h2>
        </div>
        <ol className="landing-flow-steps">
          {sessionSteps.map(({ icon: Icon, title, description }) => (
            <li key={title}>
              <span className="landing-flow-icon"><Icon size={21} strokeWidth={1.7} aria-hidden="true" /></span>
              <div><h3>{title}</h3><p>{description}</p></div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function ProgressPreview() {
  return (
    <section className="landing-progress landing-wrap" aria-labelledby="landing-progress-title">
      <div className="landing-progress-visual">
        <div className="landing-progress-caption"><Target size={19} aria-hidden="true" /> Örnek çalışma günü</div>
        <div className="landing-progress-target">
          <div><span>Günlük odak hedefi</span><p><strong>25</strong> / 60 dk</p></div>
          <progress value={25} max={60} aria-label="Örnek günlük hedef ilerlemesi" />
        </div>
        <div className="landing-progress-feedback">
          <Heart size={19} aria-hidden="true" />
          <span>Tur sonu teşekkürleri</span>
          <ul role="list"><li>Dakik</li><li>Odaklı</li><li>Yardımsever</li></ul>
        </div>
      </div>
      <div className="landing-progress-copy">
        <p className="landing-kicker"><span /> İlerleme</p>
        <h2 id="landing-progress-title">Etüdünü kaydet, ekibine teşekkür et.</h2>
        <ul role="list">
          <li><Target size={19} aria-hidden="true" /><span><strong>Günlük hedef</strong> · Kaydettiğin turlarla kaç dakika çalıştığını gör.</span></li>
          <li><Heart size={19} aria-hidden="true" /><span><strong>Olumlu geri bildirim</strong> · Aynı turu tamamladığın bir arkadaşına teşekkür et.</span></li>
          <li><Layers3 size={19} aria-hidden="true" /><span><strong>Haftalık sıralama</strong> · Puan tablosunda takma adınla yer al.</span></li>
        </ul>
      </div>
    </section>
  );
}

export default function LandingPage() {
  return (
    <div className="landing-page">
      <header className="landing-header">
        <div className="landing-wrap landing-header-inner">
          <Wordmark />
          <nav aria-label="Ana gezinme">
            <Link className="landing-header-salon" href="/salon">Salon</Link>
            <a className="landing-header-how" href="#nasil-calisir">Nasıl çalışır?</a>
            <Link href="/giris">Giriş yap</Link>
            <Link className="landing-header-signup" href="/uye-ol">Üye ol <ArrowUpRight size={14} aria-hidden="true" /></Link>
          </nav>
        </div>
      </header>
      <main>
        <Hero />
        <FloorPlanPreview />
        <SessionFlow />
        <ProgressPreview />
        <div className="landing-wrap landing-bottom-cta">
          <p>Kendi etüt turuna başla.</p>
          <Link className="landing-btn landing-btn-primary" href="/salon">Etüt salonunu aç <ArrowRight size={17} aria-hidden="true" /></Link>
        </div>
      </main>
      <footer className="landing-footer">
        <div className="landing-wrap landing-footer-inner">
          <Wordmark />
          <nav aria-label="Alt gezinme">
            <Link href="/salon">Etüt salonu</Link>
            <Link href="/gizlilik">Gizlilik</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
