import type { Metadata } from 'next';
import Link from 'next/link';
import { AccountDataDownload } from '@/features/auth/account-data-download';
import './privacy.css';

export const metadata: Metadata = {
  title: 'Kişisel verilere ilişkin aydınlatma',
  description: 'ETÜT’te hangi hesap ve çalışma bilgilerinin kullanıldığını öğren.',
};

export default function PrivacyPage() {
  return (
    <main className="privacy-page">
      <Link href="/" className="privacy-home">ETÜT ana sayfası</Link>
      <h1>Kişisel verilere ilişkin aydınlatma</h1>
      <AccountDataDownload />
      <section>
        <h2>Hesap ve oda bilgileri</h2>
        <p>ETÜT, giriş ve hesap doğrulaması için e-posta adresini kullanır. Kullanıcı adın ve yaşın hesap profilini oluşturmak için kaydedilir. Aydınlatma metnini okuduğunu işaretlediğinde metnin sürümü ve kayıt zamanı saklanır.</p>
        <p>Üyelik, seçtiğin sandalye ve tamamladığın turlar, etüt odalarını ve ilerlemeni göstermek için kaydedilir. Kullanıcı adını kendi masa görünümünde görebilirsin. Yaş bilgisi diğer üyelere gösterilmez.</p>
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
        <h2>Üye yönetimi</h2>
        <p>Yetkili yöneticiler hesapları bulmak ve erişim durumunu yönetmek için e-posta adresini, kullanıcı adını ve üyelik durumunu görebilir. Engelleme ve engeli kaldırma işlemleri hesap ve zaman bilgisiyle kaydedilir.</p>
      </section>
      <section>
        <h2>Altyapı hizmetleri</h2>
        <p>ETÜT arayüzü Vercel’de sunulur. Hesap doğrulama ve uygulama verileri Supabase üzerinden yönetilir.</p>
      </section>
      <section>
        <h2>Tarayıcıda saklanan bilgiler</h2>
        <p>Tarayıcın giriş oturumunu ve seçtiğin renk temasını hatırlar. Oda sahibi, özel odaya kimin katılabileceğini davet bağlantısı ve isteğe bağlı oda parolasıyla belirler.</p>
      </section>
    </main>
  );
}
