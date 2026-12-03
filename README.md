# ETÜT

YKS öğrencileri için ortak çalışma odaları. Gece Haritası, odaları bir salon planında gösterir. Bir masa seçerek oturumun süresini, kapasitesini ve durumunu görebilirsin.

## Uygulanan özellikler

- **Gece Haritası** ile masa keşfi ve oda listesi.
- Altı renk paleti ve aynı tarayıcıda hatırlanan tema tercihi.
- Oda adı, kapasite, görünürlük ve çalışma/mola süreleriyle oda oluşturma.
- Etüt başlatma, otomatik mola ve sonraki tur. Sayaç bitiş anından kalan süreyi hesaplar.
- Çalışma odasında isteğe bağlı yağmur sesi.
- Bağlantılı odalarda sunucu saatine dayanan ortak sayaç ve yalnızca molada açık sohbet.
- Oda üyelerinin YouTube ve Spotify parçaları ekleyebildiği ortak müzik kuyruğu. Oda sahibi dinlenecek parçayı seçer.
- Günlük çalışma hedefi, tur sonu pozitif ekip değerlendirmesi ve haftalık puan tablosu.

`/salon`, Supabase ayarları olmadan örnek odalarla açılır. Örnek salonda oda oluşturma ve katılım sayfa oturumunda tutulur.

Supabase bağlandığında e-posta ile kayıt ve giriş, kalıcı odalar, sunucuda doğrulanan koltuk seçimi ve özel davetler açılır. Her hesap bir odada aktif koltuk tutar. Sayfa yenilenince mevcut üyelik yeniden açılır. Üyelikten çıkmak koltuğu tekrar kullanılabilir yapar.

Oda sahibi turu başlatır. Veritabanı başlangıç anını ve çalışma/mola sürelerini kaydeder. Üyeler Realtime güncellemeleriyle aynı turu görür. Sahibin bağlantısı koptuğunda başlayan tur devam eder. Sohbet mesajları yalnızca veritabanının doğruladığı mola sırasında gönderilebilir. Öğrenciler mesaj bildirebilir ve sohbet için birbirini engelleyebilir. Proje yöneticileri bildirimleri SQL Editor’da `etut_chat_reports` tablosundan inceler.

Oda üyeleri en fazla 12 parçayı sıraya ekleyebilir. Seçilen YouTube parçasını her dinleyici resmi oynatıcıdan açar. ETÜT, oynatıcı açılırken oda seçiminin yaklaşık başlangıç konumunu iletir. Ses ve duraklatma dinleyicinin tarayıcısında kontrol edilir. Spotify parçaları Spotify’da açılır.

Çalışma süresi bittikten sonra, turun en az %80’i boyunca kesintisiz koltuk üyeliği olan öğrenci etüdü kaydedebilir. Günlük hedefe sunucunun hesapladığı tam dakikalar eklenir. Aynı turu kaydeden öğrenciler birbirine **Zamanında geldi**, **Oturuma odaklandı** veya **Molada yardımcı oldu** etiketi verebilir.

Haftalık sıralama, tamamlanan ilk 10 tur için tur başına 10 puan verir. Alınan ilk beş puan kazandıran teşekkür ikişer puandır. Bir öğrenci çifti haftada bir teşekkür bonusu kazanır. Sıralama takma adları gösterir. Gün ve hafta sınırları İstanbul saatine göre hesaplanır.

## Yerelde çalıştırma

Node.js 24.15 veya daha yeni bir 24.x ya da desteklenen 26.x kullan.

```sh
npm ci
npm run dev
```

Tanıtım sayfası `http://localhost:3000` adresinde, Gece Haritası `/salon` yolunda açılır. Geçerli eski `/?davet=…` bağlantıları daveti koruyarak salona yönlenir.

## Sayfalar

| Yol | İçerik |
| --- | --- |
| `/` | ETÜT tanıtımı |
| `/salon` | Gece Haritası ve çalışma odaları |
| `/giris` ve `/uye-ol` | Giriş ve üyelik |
| `/sifremi-unuttum` ve `/sifre-yenile` | Parola kurtarma ve yenileme |
| `/gizlilik` | Gizlilik bilgileri |

## Supabase ve üretim

Bağlantıyı yerelde açmak için `.env.example` dosyasını `.env.local` olarak kopyala. `NEXT_PUBLIC_SUPABASE_URL` alanına proje URL’sini, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` alanına yayınlanabilir anahtarı veya eski `anon` anahtarını yaz. Ayarları değiştirdiğinde geliştirme sunucusunu yeniden başlat.

Supabase göçleri, Auth e-posta ve parola kurtarma ayarları, özel GitHub deposunu Vercel’e bağlama ve iki hesapla üretim doğrulaması [yayımlama rehberinde](docs/deployment.md).

## Kodlama planı

| Aşama | Teslimat | Kabul ölçütü |
| --- | --- | --- |
| 1 · İlk oda akışı | Gece Haritası, tema seçimi, oda oluşturma ve çalışma/mola sayacı | Bir masa seçilebilir, oda oluşturulabilir ve bir çalışma turu tamamlanabilir. Masaüstü ve mobilde ana akış kullanılabilir. |
| 2 · Gerçek zamanlı odalar | Supabase Auth, PostgreSQL, herkese açık oda listesi, özel davet ve isteğe bağlı şifre | Kapasite katılım işlemi içinde doğrulanır. Son yere eşzamanlı iki istekten biri kabul edilir. Özel odalar keşifte yer almaz, parolalar hash olarak saklanır. |
| 3 · Ortak etüt | Supabase Realtime, sunucu saatine bağlı ortak sayaç ve mola sohbeti | İki tarayıcıda kalan süre tutarlı görünür. Yenileme ve oda sahibinin bağlantısının kesilmesi başlamış turu durdurmaz. Mesaj engelleme ve bildirme uygulanır. |
| 4 · Sosyal ilerleme | Oturum sonu olumlu ekip değerlendirmesi, günlük hedef ve haftalık sıralama | Puan sunucuda hesaplanır. Aynı oturumda tekrarlanan değerlendirme ve aynı çiftin haftalık ek puan tekrarı veritabanında engellenir. |
| 5 · Oda medyası | Ortak YouTube ve Spotify kuyruğu, oda sahibinin parça seçimi | Oda üyeleri aynı seçimi görür. YouTube görünür resmi oynatıcıyla açılır. Spotify önerisi kullanıcıyı Spotify’a yönlendirir. |
| 6 · Canlı soru çözümü | Çalışma odalarında ortak soru çözümü | Üyeler aynı etütte soru paylaşır ve çözümü birlikte tartışır. |

Arayüz Next.js, TypeScript, Tailwind CSS ve Motion for React kullanır. Oda doğrulama ve sayaç hesapları React bileşenlerinden bağımsızdır.

## Kod kalitesi

```sh
npm run quality
```

Bu komut ESLint, TypeScript tip kontrolü, Vitest kapsam raporu, PGlite üzerinde PostgreSQL testleri ve üretim derlemesini çalıştırır. `npm run test:db` veritabanı senaryolarını yerelde çalıştırır. Hesap ve oda modülleri için kapsam eşiği %80. GitHub Actions aynı kontrolleri PR ve `main` güncellemelerinde çalıştırır.

SonarQube için depoda `SONAR_HOST_URL` ve `SONAR_TOKEN` Actions secret değerleri tanımlanır. Yapılandırıldığında `main` taraması LCOV raporunu kullanır ve iş akışı Quality Gate sonucunu bekler. Quality Gate hedefi yeni kodda sıfır yeni bulgu, en az %80 test kapsamı ve en fazla %3 tekrar. Uygulanacak profil SonarQube projesinde ayarlanır.
