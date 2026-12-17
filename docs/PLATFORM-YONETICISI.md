# Platform yöneticisi kılavuzu

Giriş: `/giris`, ardından `/yonetim`. Bu hesap bütün işletmelere eriştiği için iki adımlı doğrulamayı açın (**Hesap güvenliği**).

## Yeni işletme

Kod değişikliği gerekmez. İki yol vardır:
- **Başvuru:** İşletme `/basvuru` sayfasını doldurur, **İşletmeler** ekranında “bekleyen” olarak görünür. İnceleyip onaylayın. Onaya kadar panelini hazırlayabilir, mağazası sipariş almaz.
- **Elle:** **İşletmeler → İşletme ekle**. Sahibine şifre belirleme bağlantısı gider.

Onaylanan işletmenin mağazası, deposu ve yasal sayfaları kendiliğinden oluşur.

## İşletme ekranı

Paketi, süreyi ve durumu buradan yönetirsiniz. **Durdur** mağazayı kapatır, **abonelik askıya alma** yeni siparişi durdurur. İkisi de veri silmez; işletme var olan siparişlerini yönetip verilerini indirebilir.

## Sektörler

**İş kolları → İş kolu ekle** ile yeni iş kolunu, alt türlerini, açılacak kategorileri ve örnek seçenek gruplarını yazın. Kod değişikliği gerekmez; kayıt ekranında hemen görünür. Değişiklik var olan işletmelerin kategorilerini ve ürünlerini değiştirmez.

## Abonelik

**Abonelik paketleri** ekranında fiyatı, sınırları ve açık modülleri değiştirirsiniz. Değişiklik o paketteki bütün işletmelere uygulanır. Süre dolunca önce ek süre başlar, sonra mağaza siparişe kapanır. Ödeme dışarıda alınır (havale, fatura); işletme ekranından **ödeme kaydet** deyince süre uzar.

## Günlük işler

| Ekran | Ne yapılır |
|---|---|
| Genel bakış | Bekleyen başvuru, süresi dolan abonelik, açık destek talebi |
| Destek | İşletmelerin soruları |
| Bildirilen yorumlar | İşletmenin kural dışı bulduğu yorum. Gerekçe yazarak kaldırın ya da bırakın. Düşük puan kaldırma nedeni değildir. |
| Bağlantılar ve kullanım | Hangi dış hizmetin ayarlı olduğu, WhatsApp ve sosyal medya hataları, aylık yapay zekâ kullanımı. Bir sosyal platformu bütün işletmelere kapatabilirsiniz. Yazışma ve anahtarlar burada görünmez. |
| Ürün kütüphanesi | İşletmelerin kopyalayabileceği hazır ürünler. Fiyat içermez. |
| Mobil uygulamalar | İşletmeye özel Android uygulamasının bilgileri. Onayladıktan sonra derlenebilir. |
| Duyurular | Bütün panellerin üstünde görünen ileti |
| İşlem kayıtları | Kim, ne zaman, ne yaptı. Değiştirilemez. |

## Bir sorun olduğunda

- **Bildirimler** ekranı beklenmeyen hataları ve çok sayıda hatalı girişi gösterir.
- `/api/saglik` adresi veritabanına ulaşılabildiğini söyler; dış izleme hizmetine bu adresi verin.
- Bildirim gitmiyorsa önce **Bağlantılar ve kullanım** ekranında hizmetin ayarlı olduğuna bakın.
