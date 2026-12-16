// Yeni mağazanın başlangıç sayfaları. {{alan}} ifadeleri Ayarlar > Yasal bilgiler bölümünden doldurulur.
// Yasal metinler TASLAKTIR; yayına almadan önce işletmenin hukuk danışmanı gözden geçirmelidir.
export const DEFAULT_PAGES: { slug: string; title: string; body: string; legal: boolean }[] = [
  { slug: 'hakkimizda', title: 'Hakkımızda', legal: false, body: '' },
  { slug: 'sss', title: 'Sık sorulan sorular', legal: false, body: `## Siparişimi ne zaman alırım?
Sepetinizi tamamlarken uygun gün ve saat aralığını siz seçersiniz. Dolu saatler listede görünmez.

## Tartılı üründe tutar değişir mi?
Kiloyla satılan ürünler hazırlanırken tartılır. Gerçek gramaj farklı çıkarsa tutar buna göre güncellenir ve yeni tutar sipariş sayfanızda görünür.

## Siparişimi değiştirebilir miyim?
Teslimat saatine belirli bir süre kalana kadar sipariş sayfanızdan gün değiştirebilir veya siparişi iptal edebilirsiniz.` },
  { slug: 'teslimat-ve-iade', title: 'Teslimat ve iade', legal: true, body: `## Teslimat
Siparişiniz, seçtiğiniz gün ve saat aralığında {{magaza}} tarafından teslim edilir. Teslimat bölgeleri, ücretleri ve en düşük sipariş tutarı ödeme adımında gösterilir.

## İptal
{{iptal_kosullari}}

## İade
Ayıplı, eksik veya yanlış gelen ürün için {{telefon}} numarasından ya da {{eposta}} adresinden bize ulaşın.

Çabuk bozulabilen veya son kullanma tarihi geçebilecek mallar ile tesliminden sonra ambalajı açılmış, iadesi sağlık ve hijyen açısından uygun olmayan mallarda cayma hakkı kullanılamaz. Diğer ürünlerde teslimden itibaren 14 gün içinde cayma hakkınız vardır.` },
  { slug: 'on-bilgilendirme', title: 'Ön bilgilendirme formu', legal: true, body: `## Satıcı
{{unvan}}
Adres: {{adres}}
Telefon: {{telefon}}
E-posta: {{eposta}}
Vergi dairesi ve numarası: {{vergi}}
MERSİS: {{mersis}}

## Ürün, bedel ve teslimat
Seçtiğiniz ürünlerin nitelikleri, vergiler dahil bedeli, teslimat ücreti ve teslimat zamanı siparişi onaylamadan önce özet ekranında gösterilir.

## Cayma hakkı
Çabuk bozulabilen veya son kullanma tarihi geçebilecek mallarda cayma hakkı kullanılamaz. Diğer ürünlerde teslimden itibaren 14 gün içinde gerekçe göstermeden cayabilirsiniz. Bildiriminizi {{eposta}} adresine iletebilirsiniz.

## Uyuşmazlık
Uyuşmazlıklarda tüketici hakem heyetlerine ve tüketici mahkemelerine başvurabilirsiniz.` },
  { slug: 'mesafeli-satis', title: 'Mesafeli satış sözleşmesi', legal: true, body: `## Taraflar
Satıcı: {{unvan}}, {{adres}}
Alıcı: Siparişte adı ve iletişim bilgileri yer alan kişi.

## Konu
Bu sözleşme, alıcının {{magaza}} online mağazasından verdiği siparişe konu ürünlerin satışı ve teslimine ilişkin hak ve yükümlülükleri düzenler. Ürünler, miktarlar, birim fiyatlar ve toplam bedel sipariş kaydında yer alır ve sözleşmenin parçasıdır.

## Tartılı ürünler
Kiloyla satılan ürünlerde kesin bedel, hazırlık sırasında tartılan miktara göre belirlenir. Tartım farkı, sipariş miktarının en fazla yüzde {{tarti_toleransi}} üzerinde olabilir.

## Teslimat, iptal ve cayma
Teslimat ve iade sayfasındaki koşullar ile ön bilgilendirme formu bu sözleşmenin ayrılmaz parçasıdır.` },
  { slug: 'kvkk', title: 'KVKK aydınlatma metni', legal: true, body: `## Veri sorumlusu
{{unvan}}, {{adres}}. İletişim: {{eposta}}

## İşlenen veriler ve amaç
Ad soyad, telefon, e-posta, teslimat adresi ve sipariş bilgileriniz; siparişinizi hazırlamak, teslim etmek, sizi bilgilendirmek ve yasal yükümlülükleri yerine getirmek için işlenir.

## Hukuki sebep
Verileriniz, sözleşmenin kurulması ve ifası ile hukuki yükümlülüğün yerine getirilmesi sebeplerine dayanarak işlenir. Kampanya iletileri yalnızca ayrıca onay verirseniz gönderilir.

## Aktarım
Verileriniz, barındırma hizmeti veren teknik altyapı sağlayıcısı ve yasal olarak yetkili kurumlar dışında üçüncü kişilerle paylaşılmaz.

## Haklarınız
6698 sayılı Kanun'un 11. maddesindeki haklarınızı {{eposta}} adresine yazarak kullanabilirsiniz. Hesabım sayfasından verilerinizi indirebilir veya hesabınızı silebilirsiniz.` },
];

export function fillTokens(body: string, store: { name: string; settings: any }) {
  const s = store.settings, l = s.legal ?? {};
  const v: Record<string, string> = {
    magaza: store.name, unvan: l.unvan, adres: s.address, telefon: s.phone, eposta: s.email, vergi: [l.vergi_dairesi, l.vergi_no].filter(Boolean).join(' / '), mersis: l.mersis,
    iptal_kosullari: s.cancel_terms || `Teslimat saatine ${s.cancel_hours} saat kalana kadar sipariş sayfanızdan ücretsiz iptal edebilirsiniz.`, tarti_toleransi: String(s.weigh_tolerance),
  };
  return body.replace(/\{\{(\w+)\}\}/g, (_, k) => v[k] || '(henüz girilmedi)');
}
