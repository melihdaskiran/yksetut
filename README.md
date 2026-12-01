# ETÜT

YKS öğrencileri için ortak çalışma odaları. Gece Haritası, odaları bir salon planında gösterir. Bir masa seçerek oturumun süresini, kapasitesini ve durumunu görebilirsin.

## Uygulanan özellikler

- **Gece Haritası** ile masa keşfi ve oda listesi.
- Altı renk paleti ve aynı tarayıcıda hatırlanan tema tercihi.
- Oda adı, kapasite, görünürlük ve çalışma/mola süreleriyle oda oluşturma.
- Etüt başlatma, otomatik mola ve sonraki tur. Sayaç bitiş anından kalan süreyi hesaplar.
- Çalışma odasında isteğe bağlı yağmur sesi.
- Bağlantılı odalarda sunucu saatine dayanan ortak sayaç ve yalnızca molada açık sohbet.
- Günlük çalışma hedefi, tur sonu pozitif ekip değerlendirmesi ve haftalık puan tablosu.

Supabase ayarları olmadan uygulama örnek odalarla açılır. Bu modda oda oluşturma ve katılım sayfa oturumunda tutulur.

Supabase bağlandığında e-posta ile kayıt ve giriş, kalıcı odalar, sunucuda doğrulanan koltuk seçimi ve özel davetler açılır. Her hesap bir odada aktif koltuk tutar. Sayfa yenilenince mevcut üyelik yeniden açılır. Üyelikten çıkmak koltuğu tekrar kullanılabilir yapar.

Oda sahibi turu başlatır. Veritabanı başlangıç anını ve çalışma/mola sürelerini kaydeder. Üyeler Realtime güncellemeleriyle aynı turu görür. Sahibin bağlantısı koptuğunda başlayan tur devam eder. Sohbet mesajları yalnızca veritabanının doğruladığı mola sırasında gönderilebilir. Öğrenciler mesaj bildirebilir ve sohbet için birbirini engelleyebilir. Bildirimler, proje yöneticilerinin inceleyebileceği `etut_chat_reports` tablosunda tutulur.

Çalışma süresi bittikten sonra, turun en az %80’i boyunca kesintisiz koltuk üyeliği olan öğrenci etüdü kaydedebilir. Günlük hedefe sunucunun hesapladığı tam dakikalar eklenir. Aynı turu kaydeden öğrenciler birbirine **Zamanında geldi**, **Oturuma odaklandı** veya **Molada yardımcı oldu** etiketi verebilir.

Haftalık sıralama, tamamlanan ilk 10 tur için tur başına 10 puan verir. Alınan ilk beş puan kazandıran teşekkür ikişer puandır. Bir öğrenci çifti haftada bir teşekkür bonusu kazanır. Sıralama takma adları gösterir. Gün ve hafta sınırları İstanbul saatine göre hesaplanır.

## Yerelde çalıştırma

Node.js 24.15 veya daha yeni bir Node.js 24 sürümü kullan.

```sh
npm ci
npm run dev
```

Uygulama `http://localhost:3000` adresinde çalışır.

## Supabase bağlantısı

1. Bir Supabase projesi oluştur. `supabase/migrations/` altındaki göçleri tarih sırasıyla SQL Editor veya Supabase CLI ile uygula. Önceden bağlanmış projede yalnızca henüz uygulanmamış göçleri çalıştır.
2. `.env.example` dosyasını `.env.local` olarak kopyala. `NEXT_PUBLIC_SUPABASE_URL` alanına proje URL’sini, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` alanına yayınlanabilir anahtarı yaz. Eski `anon` anahtarı da kullanılabilir. `service_role` anahtarını istemci ortamına ekleme.
3. Supabase Auth ayarlarında **Email** sağlayıcısını etkinleştir. **Site URL** ve izinli yönlendirme adreslerini uygulamanın adresine göre yapılandır. Özel davetten gelen öğrencilerin e-posta onayından sonra aynı davete dönebilmesi için uygulamanın ana sayfa adresini izinli yönlendirmelere ekle.
4. Geliştirme sunucusunu yeniden başlat. Üretimde bu iki değişkeni derlemeden önce tanımla.

Bağlantıyı iki ayrı hesapla kontrol et. İlk hesap özel oda açıp turu başlatır. İkinci hesap davet üzerinden katılır ve sayfayı yenilediğinde aynı turu görür. Mola başladığında iki hesap da mesaj gönderebilir. İkinci hesap ayrıldığında ilk hesabın ekranındaki doluluk düşer.

## Kodlama planı

| Aşama | Teslimat | Kabul ölçütü |
| --- | --- | --- |
| 1 · İlk oda akışı | Gece Haritası, tema seçimi, oda oluşturma ve çalışma/mola sayacı | Bir masa seçilebilir, oda oluşturulabilir ve bir çalışma turu tamamlanabilir. Masaüstü ve mobilde ana akış kullanılabilir. |
| 2 · Gerçek zamanlı odalar | Supabase Auth, PostgreSQL, herkese açık oda listesi, özel davet ve isteğe bağlı şifre | Kapasite katılım işlemi içinde doğrulanır. Son yere eşzamanlı iki istekten biri kabul edilir. Özel odalar keşifte yer almaz, parolalar hash olarak saklanır. |
| 3 · Ortak etüt | Supabase Realtime, sunucu saatine bağlı ortak sayaç ve mola sohbeti | İki tarayıcıda kalan süre tutarlı görünür. Yenileme ve oda sahibinin bağlantısının kesilmesi başlamış turu durdurmaz. Mesaj engelleme ve bildirme uygulanır. |
| 4 · Sosyal ilerleme | Oturum sonu olumlu ekip değerlendirmesi, günlük hedef ve haftalık sıralama | Puan sunucuda hesaplanır. Aynı oturumda tekrarlanan değerlendirme ve aynı çiftin haftalık ek puan tekrarı veritabanında engellenir. |
| 5 · Oda medyası | Senkron oda sesleri, YouTube ve Spotify önerileri, canlı soru çözümü oturumları | Ses isteğe bağlıdır. YouTube görünür resmi oynatıcıyla açılır. Spotify önerisi kullanıcıyı Spotify’a yönlendirir. |

Arayüz Next.js, TypeScript, Tailwind CSS ve Motion for React kullanır. Oda doğrulama ve sayaç hesapları React bileşenlerinden bağımsızdır.

## Kod kalitesi

```sh
npm run quality
```

Bu komut ESLint, TypeScript tip kontrolü, Vitest kapsam raporu, oda ve oturum kurallarının yerel PostgreSQL testleri ve üretim derlemesini çalıştırır. PostgreSQL testleri (`npm run test:db`) ayrı Supabase projesi gerektirmez. İlk kapsama eşiği oda modülleri için %80. GitHub Actions aynı kontrolleri PR ve `main` güncellemelerinde çalıştırır.

SonarQube için depoda `SONAR_HOST_URL` ve `SONAR_TOKEN` Actions secret değerleri tanımlanır. Yapılandırıldığında `main` taraması LCOV raporunu kullanır ve iş akışı Quality Gate sonucunu bekler. Quality Gate hedefi yeni kodda sıfır yeni bulgu, en az %80 test kapsamı ve en fazla %3 tekrar. Uygulanacak profil SonarQube projesinde ayarlanır.
