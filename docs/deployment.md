# ETÜT’ü Vercel’de yayımlama

## Supabase

1. Üretim projesini seç. [`supabase/migrations/`](../supabase/migrations) altındaki SQL dosyalarını ad sırasıyla uygula. Yeni projede tüm dosyaları, mevcut projede yalnızca henüz uygulanmamış dosyaları çalıştır. Supabase SQL Editor’da her dosyayı ayrı çalıştırabilir veya migration geçmişini yöneten bağlı bir CLI çalışma alanında `supabase db push` kullanabilirsin.
2. Realtime yayını `supabase_realtime` içinde `public.etut_rooms` tablosunun yer aldığını doğrula. Oda hareketleri bu tablo üzerinden diğer istemcilere bildirilir. [Supabase Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes)
3. **Authentication → URL Configuration** altında **Site URL** değerini herkese açacağın HTTPS adresiyle, örneğin `https://etut.example.com` ile eşleştir. **Redirect URLs** listesine aynı adresin `/salon` ve `/sifre-yenile` yollarını ekle. Üyelik onayı salona, parola kurtarma e-postası parola yenileme ekranına döner. Davetle başlayan akışlar `?davet=` değerini korur. [Supabase yönlendirme adresleri](https://supabase.com/docs/guides/auth/redirect-urls)
4. Supabase, **Site URL** ile aynı alan adına dönen bağlantıları kabul eder. Üretim alan adıyla kullanılan `?davet=` sorgu parametresi de bu kapsamda kalır. Yerel geliştirme veya önizlemede Auth’u sınamak için test projesinin **Site URL** ayarını test adresiyle eşleştir. [Supabase yönlendirme eşleştirmesi](https://github.com/supabase/auth/blob/master/internal/utilities/request.go)
5. **Authentication** altında e-posta sağlayıcısını ve e-posta doğrulamasını etkinleştir. Öğrencilere onay ve kurtarma e-postası göndermek için özel SMTP ayarla. Supabase’in varsayılan e-posta gönderimi proje ekibinin adresleriyle sınırlıdır. E-posta şablonlarında Auth’un ürettiği `{{ .ConfirmationURL }}` bağlantısını kullan. [Supabase özel SMTP](https://supabase.com/docs/guides/auth/auth-smtp)

## Vercel

1. **Add New → Project** üzerinden mevcut özel ETÜT GitHub deposunu içe aktar. Depo görünmüyorsa GitHub’daki Vercel uygulamasına bu depo için erişim ver. Üretim dalı olarak `main`, proje kökü olarak depo kökü ve framework olarak **Next.js** seç. [Vercel GitHub entegrasyonu](https://vercel.com/docs/git/vercel-for-github)
2. Node.js 24.15 veya daha yeni bir 24.x ya da desteklenen 26.x kullan. Vercel, `package.json` içindeki Node sürüm aralığını kullanabilir. Derleme kaydından seçilen sürümü kontrol et. Projenin kurulum komutu `npm ci`, derleme komutu `npm run build`. [Vercel Node.js sürümleri](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions)
3. **Settings → Environment Variables** altında Production için iki değeri gir. Önizleme de Supabase kullanacaksa Preview değerlerini ilgili test projesinden al. Bu değerler derleme sırasında istemciye eklenir. Değişiklikten sonra yeniden dağıtım başlat. [Vercel ortam değişkenleri](https://vercel.com/docs/environment-variables)

   | Değişken | Değer |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | Supabase projesinin HTTPS URL’si |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Projenin yayınlanabilir anahtarı veya eski `anon` anahtarı |

   İstemci değişkenlerinde yalnızca yayınlanabilir erişim anahtarlarını kullan.
4. Vercel üretim derlemesi eksik veya geçersiz Supabase yapılandırmasında durur. Örnek salon, Supabase’siz yerel geliştirme ve önizleme için kullanılabilir. Üretim dağıtımını aç ve Supabase **Site URL** ayarının kullanıcıların eriştiği son alan adıyla eşleştiğini kontrol et.

## Üretim kontrolü

- Kullanıcılara açmadan önce gizlilik sayfasına işletmecinin iletişim bilgilerini ve hesap silme başvurularının nasıl alınacağını ekle.
- Dağıtımdaki `/`, `/salon`, `/giris`, `/uye-ol`, `/sifremi-unuttum`, `/sifre-yenile`, `/gizlilik` ve `/yonetim` yollarını aç. Oturumsuz `POST /api/etut/list-rooms` isteğinin `401` döndürdüğünü kontrol et.
- İki ayrı tarayıcı oturumunda üyelik e-postasını onayla ve giriş yap. Bir hesapla parola kurtarmayı dene. E-postadaki bağlantı `/sifre-yenile` ekranını açmalı ve yeni parolayla giriş yapılabilmeli.
- İlk hesapla özel bir oda aç ve daveti ikinci hesapta kullan. Geçerli eski `/?davet=…` bağlantısı aynı davetle `/salon` yoluna gitmeli. Katılan hesap sayfayı yenilediğinde koltuğunu ve ortak turu görmeli. Ayrıldığında diğer ekranda doluluk güncellenmeli.
- Davet yenilemeyi yayımlamadan önce `20261208000200_etut_invite_rotation.sql` göçünü uygula. İlk özel oda sayfasının dışında kalan aktif bir odada sahip olarak bağlantıyı yenile. Eski bağlantıyla yeni katılımın reddedildiğini, yeni bağlantının aynı parolayla çalıştığını ve mevcut katılımcıların masada kaldığını doğrula.
- Ortak tur başlat. Molada iki hesaptan da mesaj gönder, bir mesajı bildir ve iki hesabın karşılıklı mesaj görünürlüğünü engelleme ayarıyla kontrol et. Yeterli süre katılan hesapla etüdü kaydet ve ilerleme ekranını doğrula.
- İkinci hesap odadayken bağlantısını kes ve oda sahibiyle yeni bir çalışma turu başlat. İkinci hesap yeniden bağlandığında sayfayı yenilemeden güncel turu ve kalan süreyi görmeli.
- Müzik kuyruğuna iki hesaptan parça ekle. Oda sahibinin seçimi diğer ekranda da görünmeli. Gömülmesine izin verilen bir YouTube parçasını her hesapta oynatıcıyı açarak dene. Bir hesapta oynatmayı duraklat, birkaç saniye sonra **Oda müziğine eşitle** ile oynatıcıyı güncel oda süresinden aç. Spotify bağlantısını, seçimi durdurmayı ve oda sahibinin silme işlemini kontrol et. Bu özellik için `20261203000100_etut_playlist.sql` göçü gereklidir.
- Özel oda oynatıcısı açıkken test üyesinin oda erişimini kaldır. Müzik API’si erişimi reddettiğinde kuyruk ve oynatıcı üye ekranından kalkmalı.
- Profil ve yönetim ekranlarını yayımlamadan önce `20261203000200_etut_profiles.sql` ve `20261203000300_etut_admin.sql` göçlerini sırayla uygula. Eski bir doğrulanmış hesapla giriş yapıp profil tamamlama ekranını, yeni bir hesapla kullanıcı adı, yaş ve aydınlatma kaydını doğrula.
- `20261212000200_etut_signup_metadata_cleanup.sql` göçü, e-postası doğrulanmış ve profili kaydedilmiş hesaplardan geçici Supabase Auth kayıt kopyasını kaldırır. Test projesinde onay bekleyen hesabın geçici kayıt verisini koruduğunu, onay sonrası profilin görüntülenebildiğini ve yeni oturum açıldığında Auth yanıtında geçici kopyanın bulunmadığını doğrula. Kullanıcı adı, yaş ve aydınlatma kaydı ETÜT profilinde saklanır. Otomatik onay kullanılan testte ilk kayıt yanıtı ve oturum jetonu sağlayıcının kayıt anındaki kopyasını içerdi. Oturum yenileme, temizlenmiş Auth kaydını döndürdü.
- Canlı bir sitede arayüz güncellemesi hazır olduğunda `20261203000400_etut_room_access.sql` göçünü uygula. Böylece odaya ilişkin API ve Realtime erişimi e-postası doğrulanmış, profili tamamlanmış hesaplarla sınırlanır. Hesap onayı ve profil tamamlama bu erişim öncesinde kullanılabilir.
- Sayfalı salonu yayımlamadan önce `20261208000100_etut_room_directory.sql` göçünü uygula. Test projesinde açık ve özel listelerde 24 odayı geçen verilerle ileri ve geri geçişi kontrol et. Listelenen sayfanın dışında kalan aktif bir odaya yeniden girişte oturumun geri geldiğini doğrula.
- Yönetici atamasını Supabase SQL Editor üzerinden, açıkça seçilen doğrulanmış hesabın kimliğini `public.etut_admins` tablosuna ekleyerek yap. Normal üyenin `/yonetim` ekranındaki bilgileri okuyamadığını doğrula. Özel odadaki test üyesini engelle ve odanın, sohbetin ve müziğin üyenin tarayıcısından kalktığını kontrol et. Engel kaldırıldığında üye salona dönebilmeli ve eski sandalyesine yeniden katılabilmeli.
- Hesap özeti indirmeyi kayıt verisi temizliğiyle birlikte yayımlarken `20261209000100_etut_account_data.sql` ve `20261212000200_etut_signup_metadata_cleanup.sql` göçlerini bu sırayla uygula. `/gizlilik#hesap-verileri` bölümünde, mevcut bir hesapla ve e-postasını yeni doğrulayan bir hesapla ayrı ayrı JSON dosyası indir. Her dosyada oturumdaki hesabın profili, kaydedilmiş günlük hedefi ve son 100’e kadar tamamlanmış turu yer almalı. Oturumsuz API isteği `401` döndürmeli.
- Hesap özeti hazırlanırken aynı tarayıcının başka bir sekmesinde çıkış yap. İlk sekme bekleyen indirme isteğini iptal etmeli, giriş bağlantısını göstermeli ve dosya oluşturmamalı.
- Bir hesapla **İlerleme** ekranını aç ve günlük hedefi kaydederken aynı tarayıcının başka sekmesinde farklı bir hesaba geç. Eski ekran kapanmalı. Yeni hesap, ilerleme ekranını açtığında kendi günlük hedefini ve güncel özetini görmeli.

`npm run quality` içinde çalışan veritabanı senaryoları PGlite üzerindedir. Canlı Auth, e-posta teslimatı ve Realtime doğrulaması için yukarıdaki kontrolleri yayımlanan adreste tamamla. SonarQube taraması için GitHub Actions’ta erişilebilir `SONAR_HOST_URL` ve `SONAR_TOKEN` tanımlı olmalı.

## Uygulama API’si

Oda, çalışma turu, sohbet, ilerleme, profil ve yönetim istekleri `/api/etut/[action]` üzerinden `src/server/etut` katmanına gider. Bu katman isteğin biçimini ve Supabase oturumunu doğrular. Veritabanı fonksiyonları ve satır erişim politikaları, gönderen hesabın yetkisini kendi işlem bağlamında denetler. Hesap oturumları ve Realtime abonelikleri için Supabase SDK’sı kullanılır. Uygulamanın çalışması için `service_role` anahtarı gerekmez.

`20261207000200_etut_room_creation_quota.sql` göçü, bir hesabın son 30 dakikada en fazla beş oda açmasına izin verir. Herkese açık ve özel odalar aynı kotaya dâhildir. Kotayı aşan açma isteği API üzerinden `429` döndürür. Açık odalara katılma ve odaları kullanma kotadan etkilenmez.

Test projesinde açık ve özel toplam beş oda açıp her birinden ayrıl. Altıncı istekte form değerleri korunmalı, salon listeleri ve aktif oda değişmemeli. Ayrı bir hesap kendi kotasıyla oda açabilmeli. Davet yenileme işlemi mevcut odanın oluşturulma zamanını değiştirmeden güncel bağlantıyı göstermeli.

Test projesinde özel oda davetini ayrı bir hesapta açıp katılım formunu beklet. Oda sahibi bağlantıyı yenilediğinde ikinci sekmeye dön. Eski davet formu kapanmalı ve geçersiz bağlantı uyarısı görünmeli. Yeni davetle aynı oda parolası kullanılabilmeli. Odaya daha önce katılan hesabın koltuğu korunmalı.

## Sohbet bildirimlerini inceleme

Proje yöneticileri bildirimleri Supabase SQL Editor’da `public.etut_chat_reports` tablosundan inceler. Mesaj metni gerektiğinde `message_id` üzerinden `public.etut_chat_messages.id` ile eşleştirilir. Bildirim inceleme akışı şu anda veritabanı üzerinden yürütülür.
