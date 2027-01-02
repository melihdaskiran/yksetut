# ETÜT’ü Vercel’de yayımlama

## Supabase

1. Üretim projesini seç. [`supabase/migrations/`](../supabase/migrations) altındaki SQL dosyalarını ad sırasıyla uygula. Yeni projede tüm dosyaları, mevcut projede yalnızca henüz uygulanmamış dosyaları çalıştır. Supabase SQL Editor’da her dosyayı ayrı çalıştırabilir veya migration geçmişini yöneten bağlı bir CLI çalışma alanında `supabase db push` kullanabilirsin.
2. Realtime yayını `supabase_realtime` içinde `public.etut_rooms` tablosunun yer aldığını doğrula. Oda hareketleri bu tablo üzerinden diğer istemcilere bildirilir. [Supabase Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes)
3. **Authentication → URL Configuration** altında **Site URL** değerini herkese açacağın HTTPS adresiyle, örneğin `https://etut.example.com` ile eşleştir. **Redirect URLs** listesine aynı adresin `/salon` ve `/sifre-yenile` yollarını ekle. Üyelik onayı salona, parola kurtarma e-postası parola yenileme ekranına döner. Davetle başlayan akışlar `?davet=` değerini korur. [Supabase yönlendirme adresleri](https://supabase.com/docs/guides/auth/redirect-urls)
4. Supabase, **Site URL** ile aynı alan adına dönen bağlantıları kabul eder. Üretim alan adıyla kullanılan `?davet=` sorgu parametresi de bu kapsamda kalır. Yerel geliştirme veya önizlemede Auth’u sınamak için test projesinin **Site URL** ayarını test adresiyle eşleştir. [Supabase yönlendirme eşleştirmesi](https://github.com/supabase/auth/blob/master/internal/utilities/request.go)
5. **Authentication** altında e-posta sağlayıcısını ve e-posta doğrulamasını etkinleştir. Öğrencilere onay ve kurtarma e-postası göndermek için özel SMTP ayarla. Supabase’in varsayılan e-posta gönderimi proje ekibinin adresleriyle sınırlıdır. E-posta şablonlarında Auth’un ürettiği `{{ .ConfirmationURL }}` bağlantısını kullan. [Supabase özel SMTP](https://supabase.com/docs/guides/auth/auth-smtp)

### Üyelik e-postası ulaşmıyorsa

Supabase Auth günlüklerinde `/signup` ve `/resend` için HTTP durumunu ve hata kodunu kontrol et. Tanılama sırasında e-posta adreslerini, onay bağlantılarını ve anahtarları paylaşma.

- `over_email_send_rate_limit` gönderim sınırına işaret eder. **Authentication → Rate Limits** bölümündeki saatlik e-posta kotasını ve posta sağlayıcısının sınırını birlikte kontrol et. Varsayılan Supabase göndericisinin kotası proje başına saatte iki iletidir. [Güncel sınırlar](https://supabase.com/docs/guides/auth/rate-limits)
- `email_address_invalid` için adresin yazımını ve gönderici kısıtlarını kontrol et. Ekip dışındaki adreslere teslimat için özel SMTP kullanıyorsan gönderici alan adının doğrulandığından emin ol. E-posta doğrulamasını açık tut.
- Onay bekleyen kullanıcı giriş ekranından yeni bağlantı isteyebilir. Aynı sekmede arka arkaya istekleri azaltmak için 60 saniyelik bekleme uygulanır. Sağlayıcının kotası daha uzun sürebilir. Uygulama otomatik e-posta göndermez.
- Test ortamında ekip dışındaki bir posta kutusuyla kayıt, yeni bağlantı isteme, son bağlantıyı açma, profil ve davetin korunması ile yeniden giriş adımlarını doğrula. Yerel Mailpit testi dışarıya teslimatı ölçmez.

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
- İki ayrı tarayıcı oturumunda üyelik e-postasını onayla ve giriş yap. Bir hesapla parola kurtarmayı dene. E-postadaki bağlantı `/sifre-yenile` ekranını açmalı ve yeni parolayla giriş yapılabilmeli. Yenileme formu açıkken aynı tarayıcının başka bir sekmesinden hesap değiştir. Önceki form kapanmalı ve yeni bağlantı isteme seçeneği görünmeli.
- İlk hesapla özel bir oda aç ve daveti ikinci hesapta kullan. Geçerli eski `/?davet=…` bağlantısı aynı davetle `/salon` yoluna gitmeli. Katılan hesap sayfayı yenilediğinde koltuğunu ve ortak turu görmeli. Ayrıldığında diğer ekranda doluluk güncellenmeli.
- Davet yenilemeyi yayımlamadan önce `20261208000200_etut_invite_rotation.sql` göçünü uygula. İlk özel oda sayfasının dışında kalan aktif bir odada sahip olarak bağlantıyı yenile. Eski bağlantıyla yeni katılımın reddedildiğini, yeni bağlantının aynı parolayla çalıştığını ve mevcut katılımcıların masada kaldığını doğrula.
- Oda sahibi ayrıldıktan sonra salonda **Özel odaların → Davet** üzerinden aynı işlemi tekrarla. Yenileme sandalye ayırmamalı veya oda sayfasını değiştirmemeli. Sunucuda yenileme işlevi eksikse eski bağlantı hâlâ geçerli olabilir. Bu durumda arayüz uyarı vermeli ve başarı mesajı göstermemeli.
- Ortak tur başlat. Molada iki hesaptan da mesaj gönder, bir mesajı bildir ve iki hesabın karşılıklı mesaj görünürlüğünü engelleme ayarıyla kontrol et. Yeterli süre katılan hesapla etüdü kaydet ve ilerleme ekranını doğrula. Tur özeti, kayıt veya akran değerlendirmesi erişim reddi aldığında oda ekranı kapanmalı.
- İkinci hesap odadayken bağlantısını kes ve oda sahibiyle yeni bir çalışma turu başlat. İkinci hesap yeniden bağlandığında sayfayı yenilemeden güncel turu ve kalan süreyi görmeli.
- Müzik kuyruğuna iki hesaptan parça ekle. Oda sahibinin seçimi diğer ekranda da görünmeli. Gömülmesine izin verilen bir YouTube parçasını her hesapta oynatıcıyı açarak dene. Bir hesapta oynatmayı duraklat, birkaç saniye sonra **Oda müziğine eşitle** ile oynatıcıyı güncel oda süresinden aç. Spotify bağlantısını, seçimi durdurmayı ve oda sahibinin silme işlemini kontrol et. Bu özellik için `20261203000100_etut_playlist.sql` göçü gereklidir.
- Özel oda oynatıcısı açıkken test üyesinin oda erişimini kaldır. Üye yeniden bağlandığında salon sayfayı yenilemeden açılmalı. Özel kuyruk ve oynatıcı ekrandan kalkmalı. Aynı erişim reddi, mola sohbetine mesaj gönderirken, bildirirken veya engelleme ayarını değiştirirken gelirse oda ekranı hemen kapanmalı.
- Profil ve yönetim ekranlarını yayımlamadan önce `20261203000200_etut_profiles.sql` ve `20261203000300_etut_admin.sql` göçlerini sırayla uygula. Eski bir doğrulanmış hesapla giriş yapıp profil tamamlama ekranını, yeni bir hesapla kullanıcı adı, yaş ve aydınlatma kaydını doğrula.
- `20261212000200_etut_signup_metadata_cleanup.sql` göçü, e-postası doğrulanmış ve profili kaydedilmiş hesaplardan geçici Supabase Auth kayıt kopyasını kaldırır. Test projesinde onay bekleyen hesabın geçici kayıt verisini koruduğunu, onay sonrası profilin görüntülenebildiğini ve yeni oturum açıldığında Auth yanıtında geçici kopyanın bulunmadığını doğrula. Kullanıcı adı, yaş ve aydınlatma kaydı ETÜT profilinde saklanır. Otomatik onay kullanılan testte ilk kayıt yanıtı ve oturum jetonu sağlayıcının kayıt anındaki kopyasını içerdi. Oturum yenileme, temizlenmiş Auth kaydını döndürdü.
- Canlı bir sitede arayüz güncellemesi hazır olduğunda `20261203000400_etut_room_access.sql` göçünü uygula. Böylece odaya ilişkin API ve Realtime erişimi e-postası doğrulanmış, profili tamamlanmış hesaplarla sınırlanır. Hesap onayı ve profil tamamlama bu erişim öncesinde kullanılabilir.
- Sayfalı salonu yayımlamadan önce `20261208000100_etut_room_directory.sql` göçünü uygula. Test projesinde açık ve özel listelerde 24 odayı geçen verilerle ileri ve geri geçişi kontrol et. Listelenen sayfanın dışında kalan aktif bir odaya yeniden girişte oturumun geri geldiğini doğrula.
- Yönetici atamasını Supabase SQL Editor üzerinden, açıkça seçilen doğrulanmış hesabın kimliğini `public.etut_admins` tablosuna ekleyerek yap. Normal üyenin `/yonetim` ekranındaki bilgileri okuyamadığını doğrula. Özel odadaki test üyesini engelle ve odanın, sohbetin ve müziğin üyenin tarayıcısından kalktığını kontrol et. Engel kaldırıldığında üye salona dönebilmeli ve geçerli davetle özel odaya yeniden katılabilmeli.
- Yönetim panelini kullanıma açmadan önce Supabase Authentication ayarlarında TOTP kaydı ve doğrulamasının etkin olduğunu doğrula. `20261207000100_etut_admin_mfa.sql` göçü yönetim işlemlerine `aal2` oturumu ve geçerli TOTP faktörü şartı ekler. Yönetici hesabıyla ilk kurulumu güvenilir bir oturumda tamamla. Test projesinde normal üye ve `aal1` yönetici için yönetim ve moderasyon isteklerinin reddedildiğini, TOTP ile doğrulanmış yönetici için çalıştığını ve son doğrulanmış TOTP kaldırıldıktan sonra erişimin kesildiğini kontrol et.
- Hesap özeti indirmeyi kayıt verisi temizliğiyle birlikte yayımlarken `20261209000100_etut_account_data.sql` ve `20261212000200_etut_signup_metadata_cleanup.sql` göçlerini bu sırayla uygula. `/gizlilik#hesap-verileri` bölümünde, mevcut bir hesapla ve e-postasını yeni doğrulayan bir hesapla ayrı ayrı JSON dosyası indir. Her dosyada oturumdaki hesabın profili, kaydedilmiş günlük hedefi ve son 100’e kadar tamamlanmış turu yer almalı. Oturumsuz API isteği `401` döndürmeli.
- Hesap özeti hazırlanırken aynı tarayıcının başka bir sekmesinde çıkış yap. İlk sekme bekleyen indirme isteğini iptal etmeli, giriş bağlantısını göstermeli ve dosya oluşturmamalı.
- Bir hesapla **İlerleme** ekranını aç ve günlük hedefi kaydederken aynı tarayıcının başka sekmesinde farklı bir hesaba geç. Eski ekran kapanmalı. Yeni hesap, ilerleme ekranını açtığında kendi günlük hedefini ve güncel özetini görmeli.

`npm run quality` içinde çalışan veritabanı senaryoları PGlite üzerindedir. Canlı Auth, e-posta teslimatı ve Realtime doğrulaması için yukarıdaki kontrolleri yayımlanan adreste tamamla. SonarQube taraması için GitHub Actions’ta erişilebilir `SONAR_HOST_URL` ve `SONAR_TOKEN` tanımlı olmalı.

### Yönetici MFA göçünü doğrulama

Hedef projenin SQL Editor ekranında üç salt okunur sorguyu çalıştır. Sorgular PostgreSQL kataloğunu okur. Kullanıcı kayıtlarına erişmez ve yönetim işlemi başlatmaz.

- [MFA denetimi](../supabase/checks/admin-mfa.sql) için `admin_mfa_matches_release` değerinin `true` olduğunu doğrula. [MFA göçündeki](../supabase/migrations/20261207000100_etut_admin_mfa.sql) yardımcı işlevi `anon` ve `authenticated` doğrudan çağıramamalı.
- [Yönetim işlevleri denetimi](../supabase/checks/admin-rpcs.sql) için `admin_rpcs_match_release` değerinin `true` olduğunu doğrula. Sorgu yönetici rolünü denetleyen işlevi, dört yönetim işlemini ve iki sohbet moderasyonu işlemini kontrol eder. Eksik veya fazladan imzaları, işlev gövdesindeki değişiklikleri ve rol izinlerindeki farklılıkları incele. Beklenen tanımlar [yönetim](../supabase/migrations/20261203000300_etut_admin.sql) ve [sohbet moderasyonu](../supabase/migrations/20261208000300_etut_chat_moderation.sql) göçlerinde yer alır.
- [Sohbet görünürlüğü denetiminde](../supabase/checks/chat-visibility.sql) `chat_visibility_matches_release` değeri `true` olmalı. [İhlal kararı verilen mesajları gizleyen göç](../supabase/migrations/20261212000100_etut_hide_reviewed_chat.sql) hem sohbet sorgusunu hem de açık odalara güncelleme gönderen tetikleyiciyi kurar. Test ortamında açık bir mola sohbetinde ihlal kararı verilen mesajın sayfa yenilenmeden kaldırıldığını doğrula.

Herhangi bir sonuç `false` ise yönetim katmanını doğrulanmış sayma. Yetkili veritabanı güncellemesinden sonra sorguları yeniden çalıştır. İşlevin gövdesi değişirse değişikliği inceleyip UTF-8 gövdenin SHA-256 değerini güncelle. Hesaba `$$` ayraçları arasındaki ilk ve son satır sonları girer, satır başı karakterleri (`CR`) çıkarılır.

Next.js yönetici işlemlerinde rolü, `aal2` oturumunu ve Auth üzerindeki güncel doğrulanmış TOTP kaydını denetler. Doğrudan RPC erişimi için veritabanının kendi denetimi de gereklidir. TOTP ayarlarını ve yönetici işlemlerini ayrıca sına. `npm run test:supabase-browser` bu üç sorguyu, oda erişimi ve oda kotası denetimlerini geçici PostgreSQL ortamında göçlerden sonra çalıştırır. Canlı veritabanının durumunu ayrıca kontrol et.

### E-posta, yönetici doğrulaması ve oda bildirimlerini sınama

GitHub Actions, **Administrator MFA browser test** işinde yönetici doğrulamasını ve özel oda bildirimlerini sıkı CSP altında sınar. Yerel Supabase Auth, üyelik onayı ve parola yenileme e-postalarını geçici Mailpit kutusuna gönderir. Chromium e-postadaki bağlantıları açar, hesabı doğrular ve yeni parolayla giriş yapar. İş, tüm veritabanı göçlerini sırayla uygular ve Chromium’un yönetim sayfasındaki TOTP kurulum QR kodunu yüklediğini doğrular. İki test hesabı kendi hesap özetini alabilir. Başka bir sekmede çıkış yapıldığında bekleyen indirme iptal edilir. Yeni oturumla aynı sekmede yalnızca yeni hesabın özeti indirilir. PostgreSQL değişikliklerinin yetkili oda üyesine ulaştığını ve üyeliği biten hesaba sonraki güncellemenin gönderilmediğini kontrol eder. Barındırılan test projesinde özel SMTP teslimatını, TOTP ayarlarını, yönetici girişini ve Realtime bağlantısını ayrıca doğrula.

Docker ve `curl` hazırken geliştirme bağımlılıklarını ve Chromium’u kur, ardından `npm run test:supabase-browser` çalıştır. Test, PostgreSQL’in WAL çözümleyicisini sabit bir sürümden indirir ve sağlama toplamını denetler.

```sh
npm ci
npx playwright-core install chromium
npm run test:supabase-browser
```

Sistemde Chromium kuruluysa `ETUT_CHROMIUM_PATH` ile tarayıcının çalıştırılabilir dosyasını seçebilirsin. Test, geçici PostgreSQL, Supabase Auth, PostgREST ve Realtime hizmetleriyle yerel bir Next.js üretim derlemesi başlatır. İlk MFA kurulumu, mevcut faktörle giriş ve erişim iptali de aynı çalışmada sınanır. Kullanılan hizmetler ve test hesapları çalışma sonunda kaldırılır.

Yönetim ekranı MFA durumunu, kurulumu, iptali ve kod isteğini açık olan hesabın erişim belirteciyle yürütür. Bu istekler için kullanılan Auth istemcisi tarayıcı oturumunu saklamaz. Kod doğrulaması, oturumu yükselten Supabase SDK çağrısına geçmeden önce açık hesabı yeniden kontrol eder. Hesap değişiminde önceki kurulum bilgileri ve doğrulama sonucu panelden kaldırılır.

Parola yenileme formu, Supabase’in kurtarma bağlantısında doğruladığı hesaba bağlıdır. Parola güncellemesi ayrı bir Auth istemcisinde çalışır. Chromium testi, diğer sekmeden çıkış yapılıp başka bir hesap açıldığında yenileme formunun kapalı kaldığını da doğrular.

Yerel tarayıcı paketi, tamamlanmış bir test turunu kaydetmeyi ve akran değerlendirmesinin sayfa yenilendikten sonra görünmesini de sınar.

## Uygulama API’si

Oda, çalışma turu, sohbet, ilerleme, profil ve yönetim istekleri `/api/etut/[action]` üzerinden `src/server/etut` katmanına gider. Bu katman isteğin biçimini ve Supabase oturumunu doğrular. Veritabanı fonksiyonları ve satır erişim politikaları, gönderen hesabın yetkisini kendi işlem bağlamında denetler. Hesap oturumları ve Realtime abonelikleri için Supabase SDK’sı kullanılır. Uygulamanın çalışması için `service_role` anahtarı gerekmez.

`20261207000200_etut_room_creation_quota.sql` göçü, bir hesabın son 30 dakikada en fazla beş oda açmasına izin verir. Herkese açık ve özel odalar aynı kotaya dâhildir. Kotayı aşan açma isteği API üzerinden `429` döndürür. Açık odalara katılma ve odaları kullanma kotadan etkilenmez.

[Oda erişimi denetimini](../supabase/checks/room-access.sql) hedef ortamda çalıştır. `room_access_matches_release` değeri, katalogdaki on işlevin imzasını, tanımını ve çağrı izinlerini kontrol eder. Denetim kullanıcı verisi okumaz ve davet oluşturmaz. Sonuç `false` ise özellikle [oda erişimi](../supabase/migrations/20261203000400_etut_room_access.sql), [sayfalama](../supabase/migrations/20261208000100_etut_room_directory.sql) ve [davet yenileme](../supabase/migrations/20261208000200_etut_invite_rotation.sql) göçlerini karşılaştır. Davet yenileme göçü, katılım sırasında oda kilidi alındıktan sonra daveti tekrar doğrulayan kodu da kurar. Yalnızca yenileme işlevinin varlığı eski bağlantının reddedildiğini kanıtlamaz.

Yayın öncesinde [salt okunur oda kotası kontrolünü](../supabase/checks/room-creation-quota.sql) çalıştır. Sorgu oda oluşturmaz ve üye kayıtlarını okumaz. Aynı adlı ek imzaları ve çağrı izinlerini de denetler. İşlevi yalnızca oturum açmış üyelerin çağırabildiğini doğrula. `room_creation_matches_release` değeri `false` ise işlev eksik veya [beklenen sürümden](../supabase/migrations/20261207000200_etut_room_creation_quota.sql) farklıdır. Kota doğrulanana kadar sonucu başarılı sayma. İşlev gövdesindeki biçim değişiklikleri de sonucu etkiler. Yeni bir sürümde gövdeyi inceleyip kontrol dosyasındaki SHA-256 değerini güncelle ve `npm run test:db` çalıştır.

Test projesinde açık ve özel toplam beş oda açıp her birinden ayrıl. Altıncı istekte form değerleri korunmalı, salon listeleri ve aktif oda değişmemeli. Ayrı bir hesap kendi kotasıyla oda açabilmeli. Davet yenileme işlemi mevcut odanın oluşturulma zamanını değiştirmeden güncel bağlantıyı göstermeli.

`npm run test:supabase-browser`, mobil genişlikte açık ve özel oda sayfalarını bağımsız gezmeyi ve başka hesabın özel odasının listede görünmemesini sınar. Aynı hesapla beş oda açıldıktan sonra altıncı isteğin `429` döndürdüğünü, formun ve seçili sayfaların korunduğunu doğrular.

`npm run test:supabase-browser`, misafir çevrimdışıyken oda sahibinin daveti yenilemesini sınar. Misafirin bağlantısı geri geldiğinde eski form kapanır ve yeni davet aynı parolayla çalışır. Oda sahibi ortak turu oda ekranından başlatır ve kuyruğa parça önerir. Barındırılan test projesinde açık davet formuna dönüldüğünde aynı kontrolü yap. Davet yenilendiğinde mevcut katılımcının koltuğu korunmalı.

## İçerik güvenlik politikası

- Üretim derlemesi varsayılan olarak `Content-Security-Policy-Report-Only` başlığını ekler. Yeni kuralların ihlallerini test tarayıcısının konsolundan izleyebilirsin. Mevcut çerçeve, form ve nesne kuralları `Content-Security-Policy` başlığında uygulanır.
- Her sayfa yanıtı kendi betik anahtarıyla dinamik oluşturulur. Bu yanıtları CDN’de ortak önbelleğe alma. Supabase için izin verilen HTTPS ve WSS adresleri uygulamanın yapılandırmasından gelir. Özel çerçeve izni YouTube’un `youtube-nocookie.com` oynatıcısını kapsar.
- Test projesinde üyelik, giriş, parola yenileme, salon, Realtime ve müzik akışlarında ihlal olmadığını doğruladıktan sonra ilgili Vercel ortamında `ETUT_CSP_MODE=enforce` ayarla ve yeni dağıtım oluştur. Bu değer sıkı politikayı uygulamaya alır. Tarayıcıda aynı akışları tekrar doğrula. Önizlemede Vercel araç çubuğu kullanılıyorsa politika uyumluluğunu araç çubuğu devre dışıyken sınayabilirsin.

### İçerik güvenlik politikasını sınama

GitHub Actions, **Content security policy browser test** işiyle çekme isteklerinde ve `main` güncellemelerinde aynı tarayıcı testini çalıştırır.

```sh
npm ci
npx playwright-core install chromium
npm run test:csp
```

Komut geçici bir Next.js üretim derlemesinde raporlama ve engelleme modlarını kontrol eder. HTML hata sayfası, statik görsel, oturum, oda ve WebSocket akışları yerel test hizmetiyle çalışır. Parola yenileme testi, kurtarma bağlantısının açılmasını ve yeni parolayla boş bir tarayıcı oturumunda giriş yapılmasını doğrular. İzin verilen YouTube çerçevesinde yerel test içeriği yüklenir. Sistemde Chromium kuruluysa `ETUT_CHROMIUM_PATH` ile çalıştırılabilir dosyayı seçebilirsin.

## Sohbet bildirimlerini inceleme

Molada bir mesajı bildirmeden veya göndereni engellemeden önce açılan pencerede mesajı kontrol et. Escape ile kapatınca odak önceki düğmeye dönmeli ve sunucuya istek gitmemeli. Bildirim yalnızca seçilen mesajı kapsar. Engelleme tüm odalarda geçerlidir.

Yönetim paneli, iki adımlı doğrulamayı tamamlayan yöneticilere **Sohbet bildirimleri** bölümünü açar. Aynı mesaj için gelen bildirimler birleşir. İncelemede bildirilen mesaj, takma ad, oda ve bildirim sayısı görünür. Kararı veren yönetici ve işlem zamanı veritabanında kayıt altına alınır.

**İhlal olarak işaretle ve gizle** kararı, mesajı mola sohbetinden çıkarır ve metni **İncelenen** listesinde saklar. **İşlem gerekmez** kararı sohbet görünümünü korur. İlk karar ve onu veren yönetici kayda geçer.

`npm run test:mfa`, yönetici kararının **İncelenen** listesine işlendiğini ve gizlenen mesajın oda sohbetinden çıkarıldığını sınar. Son TOTP faktörü kaldırıldığında başka bir bildirime ilişkin karar reddedilir. Yüklenmiş bildirim metni ve üye listesi ekrandan kalkar. Yeniden deneme yönetici rolünü ve doğrulamayı tekrar kontrol eder.

Yayın için `20261207000100_etut_admin_mfa.sql`, `20261208000300_etut_chat_moderation.sql` ve `20261212000100_etut_hide_reviewed_chat.sql` göçlerini ad sırasıyla uygula. Test projesinde normal üyenin ve tek adımlı yönetici oturumunun bildirim listesini ve karar işlemini kullanamadığını doğrula. Tam doğrulamalı yöneticiyle bir mesajı gizle. Sonraki sohbet yenilemesinde mesajın hem gönderende hem diğer oda üyelerinde kalktığını ve yönetim panelinde inceleme kaydının açıldığını kontrol et.
