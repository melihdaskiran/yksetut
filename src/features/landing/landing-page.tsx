'use client';

import Link from 'next/link';
import { ArrowRight, Clock3, Coffee, Compass, Headphones, Layers3, Target, UserRound } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { initialRooms, isSeatTaken, openSeatsFor } from '../rooms/model';
import { SeatTicket } from '../rooms/seat-ticket';
import { themeStyle, useEtutTheme } from '../theme';
import './landing.css';

const desks = initialRooms.filter(room => room.visibility === 'public').slice(0, 3);
const features = [
  { icon: Clock3, name: 'Ortak sayaç', detail: 'Oda sahibi sayacı başlatır. Masadaki herkes aynı anda molaya çıkar.' },
  { icon: Headphones, name: 'Müzik sırası', detail: 'YouTube ve Spotify bağlantılarını masanın ortak listesine ekle.' },
  { icon: Target, name: 'Haftalık ilerleme', detail: 'Çalışma süreni kaydet, hafta boyunca hedeflerine ne kadar yaklaştığını gör.' },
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
  const [choice, setChoice] = useState<number | null>(null);
  const desk = desks[selected];
  const letter = String.fromCharCode(65 + selected);
  const available = openSeatsFor(desk);
  const seat = choice ?? available[0];
  const seats = Array.from({ length: desk.capacity }, (_, index) => index + 1);

  function seatRow(numbers: number[]) {
    return (
      <div className="night-chairs">
        {numbers.map(number => {
          const taken = isSeatTaken(desk, number);
          return (
            <button
              key={number}
              type="button"
              disabled={taken}
              aria-label={`${letter}${number} sandalyesi${taken ? ', dolu' : ''}`}
              aria-pressed={taken ? undefined : number === seat}
              onClick={() => setChoice(number)}
            >
              {taken ? <UserRound size={16} aria-hidden="true" /> : number}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <section className="night-map" aria-labelledby="night-map-title">
      <header>
        <h2 id="night-map-title">Örnek salon</h2>
        <p>Boş bir sandalye seç.</p>
      </header>
      <div className="night-desks" aria-label="Örnek çalışma masaları" role="group">
        {desks.map(({ subject }, index) => (
          <button
            key={subject}
            type="button"
            aria-pressed={selected === index}
            onClick={() => {
              if (selected === index) return;
              setSelected(index);
              setChoice(null);
            }}
          >
            {subject}
          </button>
        ))}
      </div>
      <div className="night-plan">
        {seatRow(seats.filter(number => number % 2 === 1))}
        <div className="night-table">
          <span aria-hidden="true">{letter}</span>
          <div>
            <h3>{desk.name}</h3>
            <p>{desk.capacity} sandalye · {available.length} boş</p>
          </div>
        </div>
        {seatRow(seats.filter(number => number % 2 === 0))}
      </div>
      <div className="night-stub">
        <SeatTicket label={letter + seat} className="night-ticket" />
        <div className="night-times">
          <span><Clock3 size={16} aria-hidden="true" /> {desk.workMinutes} dk odak</span>
          <span><Coffee size={16} aria-hidden="true" /> {desk.breakMinutes} dk mola</span>
        </div>
        <p className="sr-only" role="status">
          {desk.name}, {letter}{seat} sandalyesi seçildi. {desk.workMinutes} dk odak, {desk.breakMinutes} dk mola.
        </p>
      </div>
    </section>
  );
}

export default function LandingPage({ entryPath }: { entryPath: '/giris' | '/salon' }) {
  const theme = useEtutTheme();
  return (
    <div className="night-page" style={themeStyle(theme)}>
      <header className="night-nav night-wrap">
        <Brand />
        <nav aria-label="Ana gezinme">
          <a href="#nasil-calisir" className="night-nav-section">Nasıl çalışır?</a>
          <Button asChild variant="ghost"><Link href="/giris">Giriş yap</Link></Button>
          <Button asChild><Link href="/uye-ol">Üye ol</Link></Button>
        </nav>
      </header>
      <main>
        <section className="night-hero night-wrap" aria-labelledby="landing-title">
          <div className="night-intro">
            <span className="night-kicker"><Compass size={18} aria-hidden="true" /> Gece Haritası</span>
            <h1 id="landing-title">YKS çalışma <em>salonu.</em></h1>
            <p>Dersini seç, masaya katıl. Ortak sayaçla çalış, molada arkadaşlarınla sohbet et.</p>
            <Button asChild size="lg"><Link href={entryPath}>Salona gir <ArrowRight aria-hidden="true" /></Link></Button>
          </div>
          <SampleTable />
        </section>
        <section id="nasil-calisir" className="night-features night-wrap" aria-label="Nasıl çalışır?">
          {features.map(({ icon: Icon, name, detail }) => (
            <div key={name}>
              <h2><Icon size={20} aria-hidden="true" />{name}</h2>
              <p>{detail}</p>
            </div>
          ))}
        </section>
      </main>
      <footer className="night-footer night-wrap">
        <Brand />
        <Link href="/gizlilik">Gizlilik</Link>
      </footer>
    </div>
  );
}
