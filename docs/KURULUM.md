# Kurulum ve yayınlama

## 1. Ne gerekir?

| Gerekli | Açıklama |
|---|---|
| PostgreSQL 15+ | Supabase, Neon, kendi sunucunuz. Bağlantı hesabı rol oluşturabilmeli (`CREATEROLE`). |
| Node.js 22+ çalıştıran sunucu | Kendi sunucunuz (Docker) veya Vercel |
| Alan adı | Örnek: `gurmepro.com` |
| SMTP hesabı | Şifre yenileme ve bildirim e-postaları için |

WhatsApp, Meta, Firebase, harita ve yapay zekâ isteğe bağlıdır. Ayarlanmamış hizmet ekranda “ayarlanmamış” yazar, gönderilmiş gibi görünmez.

`.env.example` dosyasını `.env` adıyla kopyalayın. Her satırın açıklaması içindedir. `.env` dosyasını kimseyle paylaşmayın, kod deposuna koymayın.

## 2. Kendi sunucunuzda (önerilen, en basit)

```bash
cp .env.example .env
# .env içinde: APP_URL, APP_SECRET, CRON_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
echo "DB_PASSWORD=$(openssl rand -hex 16)" >> .env
docker compose up -d
```

- `docker-compose.yml` veritabanını da kurar. Uygulama yalnızca sunucunun içinden `3000` numaralı kapıyı dinler.
- Önüne HTTPS sağlayan bir ters vekil koyun. Caddy ile iki satır yeter:

```
gurmepro.com {
    reverse_proxy 127.0.0.1:3000
}
```

- İlk açılışta tablolar ve `ADMIN_EMAIL` hesabı oluşur. `/giris` adresinden girin, **Hesap güvenliği** bölümünden iki adımlı doğrulamayı açın. Sonra `.env` dosyasından `ADMIN_EMAIL` ve `ADMIN_PASSWORD` satırlarını silin.
- Zamanlanmış işler (hatırlatma, rapor, düzenli sipariş, zamanlanmış paylaşım) bu kurulumda kendiliğinden çalışır.

## 3. Vercel ve Supabase

1. Supabase'de proje açın. **Connect** bölümünden *Transaction pooler* adresini alın, `DATABASE_URL` olarak yazın.
2. Projeyi Vercel'e aktarın. `.env.example` içindeki zorunlu değişkenleri girin; `AUTO_MIGRATE=1`, `DB_POOL=3` yapın, `INTERNAL_CRON` boş kalsın.
3. `vercel.json` günlük işi tanımlar; Vercel `CRON_SECRET` değerini kendisi gönderir. `TRAFFIC_CRON=1` yapın: hatırlatma, düzenli sipariş ve zamanlanmış paylaşım, mağaza veya panel açıldıkça en çok beş dakikada bir çalışır. Kimse siteye girmezse gecikir. Dakikası önemliyse dışarıdan bir zamanlayıcı da ekleyin. Vercel'in ücretsiz planı ticari kullanıma kapalıdır, satışa başlamadan ücretli plana geçin:

```
GET https://alan-adiniz.com/api/cron?is=sik      (5 dakikada bir)
GET https://alan-adiniz.com/api/cron?is=gunluk   (günde bir)
Başlık: Authorization: Bearer CRON_SECRET değeri
```

## 4. Alan adları

### Her işletmeye alt alan adı

`PLATFORM_DOMAIN=gurmepro.com` yazarsanız mağazalar `donercim.gurmepro.com`, işletme paneli `panel.gurmepro.com`, yönetici ekranı `yonetim.gurmepro.com` adresinde açılır. Bunun için alan adında `*.gurmepro.com` (joker) kaydı ve joker HTTPS sertifikası gerekir. `APP_URL` değerini `https://panel.gurmepro.com` yapın. Ayar boşken mağazalar `/magaza/donercim` adresinde çalışır.

### İşletmenin kendi alan adı

1. İşletme, panelde **Ayarlar** bölümünden alan adını yazar; ekranda doğrulama kaydı gösterilir.
2. Alan adının yönetiminde bu kayıt ve sunucunuza yönlendirme eklenir.
3. Platform yöneticisi alan adını sunucuya da tanıtır (Vercel'de *Domains*, Caddy'de yeni blok). HTTPS sertifikası bu adımda çıkar.

Doğrulanmamış alan adı hiçbir mağazayı açmaz.

## 5. Dış hizmetler

### E-posta
`SMTP_URL=smtps://kullanici:sifre@sunucu:465` ve `MAIL_FROM`. Gönderim hataları **Bildirimler** ekranında nedeniyle görünür ve artan aralıklarla yeniden denenir.

### Online kart ödemesi

Önce `APP_SECRET` tanımlı olmalı; ödeme anahtarları bununla şifrelenir. İşletmeler kendi iyzico veya PayTR hesabını panellerinden, siz abonelik için kendi hesabınızı **Ödeme ve komisyon** ekranından bağlarsınız. PayTR panelinde Bildirim URL: `https://siteniz/api/odeme/paytr`. Canlıya geçmeden önce deneme ortamında bir ödeme ve bir iade yapın.

### Tarayıcı bildirimi
`npx web-push generate-vapid-keys` çıktısını `VAPID_PUBLIC_KEY` ve `VAPID_PRIVATE_KEY` olarak yazın.

### Android bildirimi
Firebase'de proje açın, hizmet hesabı anahtarını tek satır JSON olarak `FCM_SERVICE_ACCOUNT` değişkenine koyun. Uygulama tarafı için [MOBIL-UYGULAMA.md](MOBIL-UYGULAMA.md).

### WhatsApp Business
Her işletme kendi numarasını bağlar; platformun ortak hesabı yoktur.
1. İşletme Meta'da WhatsApp Business hesabı açar, numarasını doğrular, kalıcı erişim anahtarı üretir.
2. Panelde **WhatsApp → Bağlantı ayarları** ekranına numara kimliği, hesap kimliği, erişim anahtarı ve uygulama gizli anahtarı girilir. Anahtarlar şifreli saklanır, bir daha gösterilmez.
3. Aynı ekrandaki geri çağırma adresi ve doğrulama kodu Meta uygulamasına yazılır.
4. **Bağlantıyı sına** başarılı olmadan durum “bağlı” olmaz. Hazır iletiler Meta onayına gönderilir; onay süresi Meta'ya aittir.

Meta, pazarlama iletilerini ayrı bir gönderim yoluna taşıyor. Yol değişirse `WHATSAPP_MARKETING_PATH` ve `WHATSAPP_API_URL` ile kod değiştirmeden uyarlanır. Bağlamadan önce Meta'nın güncel duyurusuna bakın.

### Instagram ve Facebook
1. Meta'da bir uygulama açın; kimliğini ve gizli anahtarını `META_APP_ID`, `META_APP_SECRET` olarak yazın.
2. Yönlendirme adresi: `https://alan-adiniz.com/api/sosyal/meta`.
3. Başka işletmelerin hesaplarını bağlamak için Meta'nın uygulama incelemesinden geçmek gerekir. İnceleme bitene kadar yalnızca uygulamada rolü olan hesaplar bağlanabilir.

### Yapay zekâ danışmanı
`ANTHROPIC_API_KEY` yoksa danışman kendi hesap motoruyla yanıtlar. Anahtar varsa hesaplanmış sayılar dil modeline açıklatılır; modelin yazdığı her sayı kayıtlarla karşılaştırılır, uymayan yanıt gösterilmez. Müşteri adı, telefonu ve adresi gönderilmez.

### Harita
`ROUTING_URL` (OSRM) veya `GOOGLE_MAPS_KEY` yoksa rota sıralaması kuş uçuşu mesafeyle yapılır ve ekranda “yaklaşık” yazar. `MAP_TILE_URL` için kullanım izni olan bir karo sağlayıcısı seçin.

## 6. Yedekleme

```bash
npm run backup                      # yedek/ klasörüne yazar, son 14 yedeği tutar
npm run restore -- yedek/dosya.dump # yalnızca BOŞ veritabanına yükler
```

- `pg_dump` sürümü veritabanı sürümünden eski olmamalı.
- Yedeğe fotoğraflar dahildir. `APP_SECRET` yedekte yoktur, ayrıca ve güvenli saklayın; kaybolursa WhatsApp, Meta ve iki adımlı doğrulama yeniden kurulur.
- Her gece çalışacak biçimde zamanlayın, yedeği başka bir yerde tutun ve üç ayda bir geri yüklemeyi deneyin.

## 7. Yayına almadan önce

- [ ] `APP_URL` https ile başlıyor, `GP_DEMO` tanımlı değil
- [ ] `APP_SECRET` ve `CRON_SECRET` rastgele üretildi
- [ ] Platform yöneticisi iki adımlı doğrulamayı açtı, `REQUIRE_ADMIN_MFA=1`
- [ ] Deneme e-postası geldi, deneme siparişi bildirimi düştü
- [ ] Yedek alındı ve boş bir veritabanına geri yüklendi
- [ ] Aydınlatma metni, mesafeli satış sözleşmesi ve iade metinleri bir hukukçuya okutuldu (mağazadaki metinler taslaktır)
- [ ] Paket fiyatları `/yonetim/paketler` ekranında girildi
