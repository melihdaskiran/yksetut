# ETÜT

YKS öğrencileri için ortak çalışma odaları. Gece Haritası, odaları bir salon planında gösterir. Bir masa seçerek oturumun süresini, kapasitesini ve durumunu görebilirsin.

## İlk sürüm

- **Gece Haritası** ile masa keşfi ve oda listesi.
- Altı renk paleti ve aynı tarayıcıda hatırlanan tema tercihi.
- Oda adı, kapasite, görünürlük ve çalışma/mola süreleriyle oda oluşturma.
- Etüt başlatma, otomatik mola ve sonraki tur. Sayaç bitiş anından kalan süreyi hesaplar.
- Çalışma odasında isteğe bağlı yağmur sesi.

Bu sürüm tek tarayıcıda çalışan bir prototip. Ekrandaki hazır odalar örnek veridir. Oda oluşturma ve katılım sayfa oturumunda tutulur. Davet bağlantıları, oda şifresi doğrulaması ve ortak oturum senkronizasyonu sunucu aşamasında tamamlanacak.

## Yerelde çalıştırma

Node.js 24.15 veya daha yeni bir Node.js 24 sürümü kullan.

```sh
npm ci
npm run dev
```

Uygulama `http://localhost:3000` adresinde çalışır.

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

Bu komut ESLint, TypeScript tip kontrolü, Vitest kapsam raporu ve üretim derlemesini çalıştırır. İlk kapsama eşiği oda modülleri için %80. GitHub Actions aynı kontrolleri PR ve `main` güncellemelerinde çalıştırır.

SonarQube için depoda `SONAR_HOST_URL` ve `SONAR_TOKEN` Actions secret değerleri tanımlanır. Yapılandırıldığında `main` taraması LCOV raporunu kullanır ve iş akışı Quality Gate sonucunu bekler. Quality Gate hedefi yeni kodda sıfır yeni bulgu, en az %80 test kapsamı ve en fazla %3 tekrar. Uygulanacak profil SonarQube projesinde ayarlanır.
