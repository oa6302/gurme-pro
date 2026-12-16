# Mobil uygulamalar

Üç kullanım vardır ve hepsi aynı veritabanına bağlıdır.

| Uygulama | Kim kullanır | Nasıl |
|---|---|---|
| Ana ekrana eklenen site (PWA) | Müşteri, işletme, kurye | Bugün çalışır, mağaza onayı gerekmez |
| **GURME PRO İşletme** (Android) | Bütün işletmelerin sahibi ve personeli | Tek APK / AAB |
| İşletmenin kendi müşteri uygulaması (Android) | O işletmenin müşterileri | İşletme başına ayrı ad, simge, kimlik ve sürüm |

Android uygulaması canlı siteyi kendi penceresinde açan bir kabuktur; kamera, konum, anlık bildirim ve sistemin paylaşım menüsü yerel olarak çalışır. Sitedeki güncelleme uygulamaya anında yansır, yalnızca ad, simge veya izin değişince yeni sürüm gerekir.

## A. GitHub üzerinden derleme (bilgisayara kurulum gerekmez)

1. Projeyi özel (private) bir GitHub deposuna yükleyin.
2. **Settings → Secrets and variables → Actions** bölümüne ekleyin:

| Ad | Değer |
|---|---|
| `APP_URL` | `https://alan-adiniz.com` |
| `APP_BUILD_TOKEN` | Sunucudaki `APP_BUILD_TOKEN` ile aynı |
| `KEYSTORE_B64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD` | İmza bilgileri (aşağıda) |
| `GOOGLE_SERVICES_JSON` | Firebase dosyasının içeriği, bildirim için |

3. **Actions → Android uygulaması → Run workflow**. Hedefe `isletme` ya da mağazanın kısa adını (`gurme-a`) yazın.
4. Bitince **Artifacts** bölümünden APK ve AAB'yi indirin.

## B. Kendi bilgisayarınızda

Node.js 24, JDK 21 ve Android Studio (SDK) gerekir.

```bash
cd mobile
npm ci
# GURME PRO İşletme
APP_URL=https://alan-adiniz.com node scripts/prepare.mjs --isletme --derle apk
# Bir işletmenin müşteri uygulaması
APP_URL=https://alan-adiniz.com APP_BUILD_TOKEN=... node scripts/prepare.mjs --magaza gurme-a --derle aab
```

Dosyalar `mobile/cikti` klasörüne yazılır. `KEYSTORE_FILE` tanımlı değilse APK deneme imzasıyla çıkar; telefonda denenebilir, Google Play'e yüklenemez.

## İmza anahtarı

```bash
keytool -genkey -v -keystore imza.jks -alias gurme -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 imza.jks   # KEYSTORE_B64 değeri
```

Bu dosyayı ve şifresini kaybetmeyin. Kaybolursa yayındaki uygulama güncellenemez.

## Bildirim (Firebase)

Her uygulama kimliği Firebase projesine Android uygulaması olarak eklenir. İndirilen dosyayı `mobile/ayar/isletme.google-services.json` (mağaza için `gurme-a.google-services.json`) adıyla koyun. Dosya yoksa uygulama açılır ama bildirim gelmez; hazırlama komutu bunu söyler.

## İşletmeye özel uygulama

1. İşletme, panelde **Mobil uygulama** ekranında ad, kimlik (`com.firma.magaza`), sürüm ve açılış rengini girer (Kurumsal paket).
2. Platform yöneticisi **Mobil uygulamalar** ekranında onaylar.
3. Yukarıdaki iki yoldan biriyle derlenir. Simge, işletmenin logosundan üretilir.

## Google Play

Geliştirici hesabı, gizlilik politikası adresi (`/magaza/.../sayfa/kvkk`), veri güvenliği formu ve ekran görüntüleri istenir. İnceleme ve onay Google'a aittir, garanti edilemez. Yalnızca bir siteyi açan uygulamalar reddedilebilir; bildirim, kamera ve paylaşım özelliklerini mağaza açıklamasında belirtin.

## iPhone

Bugün: Safari'de **Paylaş → Ana Ekrana Ekle**. İleride mağaza uygulaması için `npx cap add ios` aynı ayardan Xcode projesi üretir; derlemek için Mac ve Apple geliştirici hesabı gerekir.
