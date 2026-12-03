import type { Metadata } from 'next';
import Link from 'next/link';
import './privacy.css';

export const metadata: Metadata = {
  title: 'Gizlilik',
  description: 'ETÜT’te hangi hesap ve çalışma bilgilerinin kullanıldığını öğren.',
};

export default function PrivacyPage() {
  return (
    <main className="privacy-page">
      <Link href="/" className="privacy-home">ETÜT ana sayfası</Link>
      <h1>Gizlilik</h1>
      <section>
        <h2>Hesap ve oda bilgileri</h2>
        <p>ETÜT, giriş ve hesap doğrulaması için e-posta adresini kullanır. Üyelik, seçtiğin sandalye ve tamamladığın turlar, etüt odalarını ve ilerlemeni göstermek için kaydedilir.</p>
      </section>
      <section>
        <h2>Sohbet ve sıralama</h2>
        <p>Mola mesajların o odanın üyelerine görünür. Bildirilen mesajı proje yöneticisi inceleyebilir. Haftalık sıralama, takma adını ve puanını gösterir.</p>
      </section>
      <section>
        <h2>Oda müziği</h2>
        <p>Kuyruğa eklediğin parça adı ve platform bağlantısı oda üyelerine görünür. YouTube oynatıcısını veya Spotify bağlantısını açtığında tarayıcın ilgili platforma bağlanır.</p>
      </section>
      <section>
        <h2>Tarayıcıda saklanan bilgiler</h2>
        <p>Tarayıcın giriş oturumunu ve seçtiğin renk temasını hatırlar. Oda sahibi, özel odaya kimin katılabileceğini davet bağlantısı ve isteğe bağlı oda parolasıyla belirler.</p>
      </section>
    </main>
  );
}
