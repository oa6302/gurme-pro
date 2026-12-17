# Test sonuçları ve bilinen eksiklikler

Tarih: 17 Aralık 2026

## Özet

| Denetim | Sonuç |
|---|---|
| Birim ve bütünleştirme testleri (PGlite) | 142 / 142 |
| Aynı testler gerçek PostgreSQL 19 üzerinde | 142 / 142 |
| Aynı testler PostgreSQL 16 üzerinde | 142 / 142 |
| Tarayıcı testleri (Chrome) | 29 / 29 |
| Sayfa taraması, telefon genişliği, 5 ayrı hesap ve 2 mağaza | 292 açılışta hata veya yatay taşma yok |
| Dolu eski veritabanının yeni sürüme yükseltilmesi (PostgreSQL 16) | Ürün, sipariş ve tahsilat tutarları kuruşu kuruşuna aynı kaldı |
| İki sunucunun aynı anda ilk açılışı (PostgreSQL) | Tablolar bir kez kuruldu, iki sunucu da yanıt verdi |
| Yedek alma ve boş veritabanına geri yükleme (PostgreSQL 16) | 167 tablo, toplam satır sayısı aynı |
| Aynı testlerin GitHub üzerinde çalışması | Geçti |
| Android derlemesi (GitHub, örnek adresle) | APK ve AAB üretildi |
| Bağımlılık güvenlik taraması (`npm audit`) | Bilinen açık yok |

**Durumların anlamı**
- **Geçti:** gerçek veritabanı veya tarayıcıyla sınandı.
- **Taklit sunucuyla geçti:** dış hizmetin yerine test sunucusu kullanıldı. Gerçek hesapla sınanmadı.
- **Yapılmadı:** sürümde yok veya denenemedi.

## Ana platform

| Senaryo | Sonuç |
|---|---|
| Yeni işletme oluşturma | Geçti |
| Her işletmenin kendi mağazası | Geçti |
| Logo ve renk değiştirme | Geçti |
| Ürün ve fotoğrafların bağımsız yönetimi | Geçti (ekleme, kırpma, aydınlatma, açıklama ve silme tarayıcıda) |
| Fiyat değişikliğinin diğer işletmeyi etkilememesi | Geçti |
| İşletmelerin birbirinin siparişini görememesi | Geçti (veritabanı ve tarayıcı) |
| Yetkisiz erişimin engellenmesi | Geçti (işletme numarası taşıyan her tabloda) |
| Abonelik sınırları | Geçti |
| Abonelik durunca verinin korunması | Geçti |
| İleri tarihli sipariş | Geçti |
| İşletmeye özel mobil uygulama yapılandırması | Geçti (iki ayrı uygulama projesi üretildi) |
| Mobil uygulamanın doğru mağazaya bağlanması | Yalnızca yapılandırma denetlendi, telefonda denenmedi |
| Raporların ayrılması | Geçti |

## Çok sektörlü yemek modülü

| Senaryo | Sonuç |
|---|---|
| 1. Birden çok sektör seçme | Geçti (kayıt ekranında tarayıcıda) |
| 2. Sonradan sektör ekleme | Geçti (tarayıcıda) |
| 3. Çiğ köfte kategorisi | Geçti |
| 4. Döner kategorisi | Geçti |
| 5. Aynı işletmede çiğ köfte ve döner | Geçti, ortak kategori iki kez açılmaz |
| 6. Gramaj ve porsiyon fiyatı | Geçti |
| 7. Ücretli ve ücretsiz ekstralar | Geçti, zorunlu ve en çok seçim dahil |
| 8. Menü satışında stok | Geçti, içindekiler ve malzemeleri düşer |
| 9. Reçeteye göre malzeme tüketimi | Geçti, boy, verim ve tartım farkı dahil |
| 10. Sipariş notu mutfakta | Geçti (tarayıcıda) |
| 11. Paket servis ve gel-al | Geçti |
| 12. Masa siparişi | Geçti (karekod, garson onayı, hesap kapatma, tarayıcıda) |
| 13. Mobil işletme yönetimi | Panel sayfaları telefon genişliğinde denetlendi. Android uygulaması gerçek telefonda denenmedi |
| 14. İşletmelerin ürün ve reçetelerinin karışmaması | Geçti |
| 15. Sektör değişince eski kayıtlar | Geçti, ürün ve siparişler kalır |

Ayrıca sınandı: son malzeme için aynı anda gelen iki siparişten yalnız biri geçer; hazırlık başladıktan sonra iptalde malzeme stoka dönmez, fire yazılır; bilinmeyen alerjen güvenli gösterilmez; çakışan rezervasyon onaylanmaz.

## Yayınlama, ödeme ve abonelik

Kart ödemesi, iyzico ve PayTR'nin yayımladığı imza kurallarını uygulayan **taklit sunucuyla** sınandı. Gerçek üye işyeri hesabıyla hiç denenmedi; canlıya geçmeden önce kuruluşun deneme ortamında bir ödeme ve bir iade yapılmalıdır.

| Senaryo | Sonuç |
|---|---|
| 1. Kayıtta panel ve mağaza oluşması | Geçti (tarayıcıda) |
| 2. Yayınlanmadan herkese açılmaması | Geçti, yalnız işletmenin ekibi önizler |
| 3. Fiyat değişikliğinin mağazaya yansıması | Geçti, eski sipariş değişmez |
| 4. Sepette doğru fiyat | Geçti, tutar sunucuda hesaplanır |
| 5. Ekstra fiyatları | Geçti |
| 6. Kampanyanın toplama uygulanması | Geçti, KDV indirimden sonra hesaplanır |
| 7. Kapıda nakit | Geçti, teslimde "aldım / alamadım" ayrıca sorulur |
| 8. Online ödeme sonucunun doğrulanması | Taklit sunucuyla geçti |
| 9. Havale onayı | Geçti (dekont, ret, eksik tutar, onay) |
| 10. Sipariş ve ödeme durumunun ayrılığı | Geçti |
| 11. Abonelik yenileme | Geçti, ödeme kendiliğinden çekilmez |
| 12. Paket sınırları | Geçti |
| 13. Abonelik ve sipariş parasının ayrılığı | Geçti, ayrı tablolarda |
| 14. İşletmelerin birbirini görememesi | Geçti, yeni tablolar dahil |
| 15. Mobil ve web aynı veriler | Aynı sunucu ve veritabanı; telefon genişliğinde sınandı, Android uygulaması gerçek telefonda denenmedi |

Ayrıca sınandı: sahte ve tekrarlanan bildirim, eksik tutar, kaybolan bildirim, süresi dolan ödeme ve stoğun dönmesi, iptalden sonra gelen para, incelemeye alınan ödeme, kısmi ve tam iade, yanıtı gelmeyen iadenin ikinci kez gönderilmemesi, tahsilat kaydının değiştirilememesi.

## Satış istatistikleri

Ciro, tahsilat, iptal ve iade ayrımı, brüt kâr, dönem karşılaştırması, tahmin ve rapor hesapları geçti. Özet tablolar ham siparişlerle karşılaştırıldı.

## Bildirimler

| No | Senaryo | Sonuç |
|---|---|---|
| 1 | Siparişte iki tarafın bildirim alması | Geçti (panel içi ve kuyruk) |
| 2 | Onayda müşteriye bildirim | Geçti |
| 3 | İptalde iki tarafa bildirim | Geçti |
| 4 | İleri tarihli sipariş hatırlatması | Geçti |
| 5 | Stok uyarısının doğru işletmeye gitmesi | Geçti |
| 6 | Günlük raporun doğruluğu | Geçti |
| 7 | Personelin yalnızca yetkili olduğu bildirimi alması | Geçti |
| 8 | Pazarlama bildiriminin kapatılması | Geçti |
| 9 | Yanlış işletmeye bildirim gitmemesi | Geçti |
| 10 | Mükerrer bildirimin engellenmesi | Geçti |
| 11 | Gönderim hatalarının kaydedilmesi | Geçti (hata üreten test sağlayıcısıyla) |
| 12 | Bağlantıların yetkisiz erişime kapalı olması | Geçti |

Gerçek e-posta, SMS, tarayıcı ve Android bildirimi gönderilmedi.

## Depo

| No | Senaryo | Sonuç |
|---|---|---|
| 1 | Yeni depo | Geçti |
| 2 | Depoların bağımsızlığı | Geçti |
| 3 | Girişin stoğu artırması | Geçti |
| 4 | Çıkışın stoğu azaltması | Geçti |
| 5 | Depolar arası transfer | Geçti |
| 6 | Son kullanma uyarıları | Geçti |
| 7 | Önce tarihi yakın partinin çıkması | Geçti |
| 8 | Fire kaydı | Geçti |
| 9 | Sayım ve düzeltme | Geçti |
| 10 | Tedarikçi ve satın alma | Geçti |
| 11 | Siparişin stok ayırması | Geçti |
| 12 | İptalde ayrılan stoğun dönmesi | Geçti |
| 13 | Son ürünün iki kişiye satılmaması | Geçti |
| 14 | Başka işletmenin deposuna erişememe | Geçti |
| 15 | Personel yetkileri | Geçti |
| 16 | Raporların hareketlerle eşleşmesi | Geçti |

## Kampanyalar

| No | Senaryo | Sonuç |
|---|---|---|
| 1 | Oluşturma | Geçti |
| 2 | Düzenleme ve durdurma | Geçti |
| 3 | Doğru tarihte başlama ve bitme | Geçti |
| 4 | Ürün ve kategori indirimi | Geçti |
| 5 | Sepet indirimi | Geçti |
| 6 | Kupon | Geçti |
| 7 | Kupon sınırları | Geçti |
| 8 | Çakışmanın önlenmesi | Geçti (3000 rastgele sepet dahil) |
| 9 | Kampanya stoğu | Geçti |
| 10 | Web ve mobilde doğru fiyat | Geçti (aynı hesap; telefon boyutunda tarayıcı) |
| 11 | Bildirimin doğru müşteriye gitmesi | Geçti (kuyruk düzeyinde) |
| 12 | Performans raporu | Geçti |
| 13 | İşletmeler arası ayrım | Geçti |

## Diğer modüller

| Modül | Senaryo | Sonuç |
|---|---|---|
| Teslimat | Kurye ekleme, atama, yalnızca kendi işini görme, durum güncelleme, başarısız teslimat | Geçti |
| Teslimat | Rota | Geçti (kuş uçuşu mesafe). Gerçek yol sağlayıcısıyla denenmedi |
| Yorum | Yalnızca teslim alanın yorumu, cevap, tekrarın engellenmesi, istatistik | Geçti |
| WhatsApp | Hesap bağlama, doğru işletmeye yönlendirme, izin, hata kaydı | Taklit sunucuyla geçti |
| WhatsApp | Gerçek mesaj gönderimi | Yapılmadı, hesap gerekir |
| Tahmin | Geçmiş veri analizi, stok ihtiyacı, yetersiz veri, gerçekleşenle ayrım | Geçti |
| İade | Müşteri talebi, işletme yönetimi, stok hareketi, para iadesi dekontsuz tamamlanmaz | Geçti |
| Düzenli sipariş | Takvim, duraklatma, stok ve fiyat denetimi, otomatik ücret çekilmemesi | Geçti |
| Fiyatlandırma | Maliyet, marj, birim dönüşümü, onaysız değişikliğin engellenmesi | Geçti |
| Danışman | Gerçek veri, işletme ayrımı, hesap, gerçek/tahmin ayrımı, gerekçe, onay, eksik veri | Geçti |
| Danışman | Dil modeliyle anlatım | Taklit sunucuyla geçti, gerçek anahtarla denenmedi |
| Finans | Tahsilat, kasa, tedarikçi borcu, kaydın silinememesi | Geçti |

## Sosyal medya

| No | Senaryo | Sonuç |
|---|---|---|
| 1 | Instagram hesabı bağlama | Taklit sunucuyla geçti |
| 2 | Facebook sayfası bağlama | Taklit sunucuyla geçti |
| 3 | Yetkilendirme güvenliği | Taklit sunucuyla geçti |
| 4 | Bağlantıyı kaldırma | İşlev var, ayrı otomatik testi yok |
| 5 | Ürün fotoğrafından içerik | Geçti |
| 6 | Doğru ürün ve fiyat bilgisi | Geçti |
| 7 | Paylaşım planlama | Taklit sunucuyla geçti |
| 8 | Gerçek gönderi yayınlama | Yapılmadı, Meta hesabı ve uygulama incelemesi gerekir |
| 9 | Başarısız gönderinin raporlanması | Taklit sunucuyla geçti |
| 10 | Ziyaret ölçümü | Geçti |
| 11 | Siparişin izlenmesi | Geçti (yalnızca ölçüm izni veren ziyaretçide) |
| 12 | Performans raporu | Bağlantı ve satış ölçümü geçti. Platformun beğeni ve erişim verisi gerçek hesapla denenmedi |
| 13 | İşletmelerin hesaplarının ayrılması | Geçti |
| 14 | Yetki sona erince uyarı | Taklit sunucuyla geçti |
| 15 | Bağlantının doğru mağazayı açması | Geçti |

Ürün ve kampanya ekranındaki **Paylaş** düğmeleri ile müşterinin mağazadan paylaşımı tarayıcıda sınandı. Telefondaki sistem paylaşım menüsü gerçek cihazda denenmedi.

## Bilinen eksiklikler

1. **Android uygulaması telefonda denenmedi.** GURME PRO İşletme için APK ve AAB, GitHub üzerinde örnek bir adresle hatasız derlendi. Gerçek site adresiyle yeniden derlenmeli, kamera, bildirim ve paylaşım gerçek telefonda sınanmalıdır. İşletmeye özel müşteri uygulamasının projesi üretildi, derlemesi çalıştırılmadı. AAB, imza anahtarı eklenene kadar Google Play'e yüklenemez.
2. **Online kart ödemesi gerçek hesapla denenmedi.** iyzico ve PayTR bağlantısı hazırdır; üye işyeri anlaşması ve anahtarlar gerekir. Taksit kapalıdır, kart saklanmaz. iyzico'nun zorunlu kimlik numarası alanına müşteriden numara istenmeden dolgu değeri gönderilir; iyzico gerçek numara isterse uyarlanmalıdır. e-Arşiv ve e-Fatura bağlantısı yoktur, makbuz bilgi amaçlıdır. SMS sağlayıcısı olmadığı için SMS paketi satışa konmadı.
3. **Instagram ve Facebook mesaj kutusu yok.** TikTok, YouTube, Pinterest, X ve LinkedIn'de yayını kullanıcı yapar. Reels video dosyası üretilmez; senaryo ve kapak hazırlanır.
4. **Ticari ileti yönetim sistemi (İYS) bağlantısı yok.** İzinler kaydedilir, toplu ticari ileti göndermeden önce İYS yükümlülüğünüzü denetleyin.
5. **Yasal metinler taslaktır.** Aydınlatma metni ve sözleşmeler hukukçuya okutulmalıdır.
6. **Fotoğraflar veritabanında tutulur.** Kurulumu kolaylaştırır; çok sayıda işletmede ayrı bir dosya deposuna taşınması gerekir.
7. **Yük testi yapılmadı.** Yüzlerce işletmeyle eşzamanlı kullanım ölçülmedi.
8. **Tek seferlik bir donma görüldü.** Deneme veritabanıyla (PGlite) bir ekran testinde sunucu yanıt vermeyi bıraktı. Nedeni kesinleşmedi; iç içe veritabanı işlemini engelleyen koruma eklendi ve sonraki yinelemelerde tekrarlamadı. PGlite yalnızca deneme içindir.
9. **Yemek modülünün sınırları.** Kilogramla satılan ürüne ücretli seçenek bağlanamaz. Stoka bağlanmamış bir seçeneğin maliyeti kâra yansımaz. Zorunlu seçimi olan ürün düzenli siparişe eklenemez. Rezervasyon yanıtı müşterinin açtığı sayfada görünür, SMS gitmez. Mutfak ekranının sesli uyarısı her cihazda bir kez elle açılır.
10. **Örnek mağazada gerçek fotoğraf yok.** Fotoğrafsız üründe çizim görünür.
