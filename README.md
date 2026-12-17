# GURME PRO

Çiğ köfteci, dönerci, restoran, kafe, fırın, kasap, gurme market ve diğer yiyecek içecek işletmeleri için çok işletmeli online mağaza, sipariş, depo ve işletme yönetimi. Bir kez kurulur, her işletme kendi adı, rengi ve mağazasıyla çalışır.

## Bilgisayarda denemek

Node.js 22 veya üstü gerekir. Veritabanı kurmanız gerekmez.

- **Windows:** `baslat.bat` dosyasına çift tıklayın.
- **Mac / Linux:** `./baslat.sh`

İlk açılış birkaç dakika sürer. Sonra tarayıcıda `http://localhost:3000`.

Bütün deneme hesaplarının şifresi: **GurmeDeneme2026**

| Hesap | Ne görür |
|---|---|
| `a@deneme.local` | Anadolu Sofrası sahibi, en dolu örnek (Kurumsal paket) |
| `b@deneme.local`, `c@deneme.local` | Diğer iki işletme |
| `usta@deneme.local` | Dürümcü: mutfak, masalar, reçeteler, menüler |
| `mutfak@deneme.local`, `bar@deneme.local`, `garson@deneme.local` | Dürümcünün mutfak personeli ve garsonu |
| `d@deneme.local` | Onay bekleyen yeni işletme |
| `siparis@deneme.local`, `urun@deneme.local` | Kısıtlı personel hesapları |
| `yonetim@deneme.local` | Platform yöneticisi (`/yonetim`) |
| `musteri@deneme.local` | Müşteri: `/magaza/gurme-a/hesap` |

Örnek mağazalar: `/magaza/gurme-a`, `/magaza/gurme-b`, `/magaza/sarkuteri-c`, `/magaza/durumcu-d`. Bütün işletme, fiyat, sipariş ve yorumlar uydurmadır. Baştan başlamak için uygulamayı kapatıp `.data` klasörünü silin.

## Belgeler

| Dosya | İçerik |
|---|---|
| [docs/KURULUM.md](docs/KURULUM.md) | Yayına alma, alan adı, WhatsApp, Meta, e-posta, bildirim, yedekleme |
| [docs/PLATFORM-YONETICISI.md](docs/PLATFORM-YONETICISI.md) | Platformu işleten kişi için |
| [docs/ISLETME-KILAVUZU.md](docs/ISLETME-KILAVUZU.md) | İşletme sahibi ve personeli için |
| [docs/MOBIL-UYGULAMA.md](docs/MOBIL-UYGULAMA.md) | Android APK / AAB, Google Play, iPhone |
| [docs/TEST-SONUCLARI.md](docs/TEST-SONUCLARI.md) | Her test senaryosunun sonucu ve bilinen eksiklikler |

## Teknik özet

Next.js 16, React 19, TypeScript, PostgreSQL, Tailwind. İşletme ayrımı veritabanında satır düzeyinde güvenlikle (RLS) zorunlu kılınır; uygulama kodundaki bir hata başka işletmenin satırını göstermez. Para kuruş, miktar üç ondalık olarak saklanır.

```
db/migrations   veritabanı, sırayla uygulanır
src/lib         hesap kuralları (kampanya, tahmin, rota, birimler)
src/server      iş kuralları ve veri erişimi
src/app         ekranlar: magaza, panel, kurye, yonetim, api
mobile          Android ve iPhone kabuğu
tests           birim ve uçtan uca testler
```

| Komut | İş |
|---|---|
| `npm run dev` | Geliştirme sunucusu |
| `npm run build` / `npm start` | Üretim derlemesi ve çalıştırma |
| `npm run migrate` | Veritabanı güncellemeleri |
| `npm test` | Birim testleri |
| `npm run test:pg` | Aynı testler gerçek PostgreSQL üzerinde |
| `npm run test:e2e` | Tarayıcı testleri (önce `npm run build`) |
| `npm run backup` / `npm run restore -- dosya` | Yedek alma, boş veritabanına geri yükleme |
