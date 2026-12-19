'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

/** Başvuru incelenirken her sayfada o sayfada ne yapılabileceğini anlatan bilgi. Durum adımları her yerde aynıdır. */
const TEXT: [string, string, string?][] = [
  ['/panel/finans', 'İşletme başvurunuz inceleniyor. Bu sırada ürünlerinizi ekleyebilir, fiyatlarınızı belirleyebilir, gelir ve gider kayıtlarınızı oluşturabilirsiniz. Başvurunuz onaylandığında mağazanız müşterilerin alışverişine açılacaktır.'],
  ['/panel/kampanyalar', 'Başvurunuz incelenirken ürünlerinizi ekleyebilir ve indirimli fiyatlarınızı belirleyebilirsiniz. Mağazanız onaylandığında müşterileriniz bu fırsatlardan yararlanabilir.'],
  ['/panel/istatistik', 'Başvurunuz incelenirken ürünlerinizi, fiyatlarınızı ve işletme ayarlarınızı hazırlayabilirsiniz. Başvurunuz onaylandığında mağazanız müşterilere açılacaktır.'],
  ['/panel/qr', 'Başvurunuz incelenirken QR kodlarınızı ve depo etiketlerinizi hazırlayabilirsiniz. Mağazanız onaylandığında müşteri QR kodlarınız kullanılabilir hâle gelecektir.'],
  ['/panel/tedarik', 'Mağazanız onaylanmadan da tedarikçilerinizi ekleyebilir, ürün alışlarınızı kaydedebilir ve ödeme planınızı hazırlayabilirsiniz.'],
  ['/panel/depo', 'Mağazanız onaylanmadan da ürünlerinizi ve malzemelerinizi depoya ekleyebilir, stoklarınızı hazırlayabilirsiniz.'],
  ['/panel/urunler', 'Başvurunuz incelenirken ürünlerinizi ve menülerinizi hazırlayabilirsiniz. Mağazanız onaylandığında ürünleriniz müşterilerinize gösterilecektir.'],
  ['/panel/fiyatlar', 'Başvurunuz incelenirken ürünlerinizi ekleyebilir ve fiyatlarınızı belirleyebilirsiniz. Mağazanız onaylandığında müşterileriniz bu fiyatları görür.'],
  ['/panel/hazirlik', 'Mağazanız onaylanırken hazırlık ekranınızı inceleyebilir ve işletmenizin çalışma düzenini oluşturabilirsiniz. İlk siparişleriniz geldiğinde hazırlık listeniz burada görüntülenecektir.'],
  ['/panel/masalar', 'İşletme başvurunuz incelenirken masalarınızı tanımlayabilir, rezervasyon ayarlarınızı yapabilir ve QR menülerinizi hazırlayabilirsiniz. Mağazanız onaylandığında müşterileriniz masalardan sipariş verebilir.', 'Restoranınız hazırlanıyor!'],
  ['/panel/mutfak', 'Mağazanız onaylanırken mutfak istasyonlarınızı ve hazırlık sürelerinizi ayarlayabilirsiniz. İlk siparişleriniz geldiğinde burada anında görünür.'],
  ['/panel/siparisler', 'Mağazanız müşterilere açıldığında siparişleriniz burada görünür. Bu sırada ürünlerinizi ve teslimat ayarlarınızı hazırlayabilirsiniz.'],
  ['/panel/ayarlar', 'Başvurunuz incelenirken iletişim ve yasal bilgilerinizi tamamlayabilirsiniz. Bu bilgiler mağazanızı yayına almak için gereklidir; onay sonrası müşterileriniz bu bilgileri mağazanızda görür.'],
  ['/panel/destek', 'Başvurunuz incelenirken de destek talebi açabilirsiniz. Başvurunuzla ilgili sorularınızı buradan iletebilir, yanıtları bu sayfadan takip edebilirsiniz.'],
  ['/panel/abonelik', 'Başvurunuz incelenirken paketinizi inceleyebilirsiniz. Başvuru onayı ile aboneliğiniz birbirinden bağımsızdır: ödeme yapmak mağazanızı kendiliğinden yayına açmaz.'],
];
const DEFAULT = 'İşletme başvurunuz ekibimiz tarafından inceleniyor. Bu sırada ürünlerinizi ekleyebilir, fiyatlarınızı belirleyebilir ve mağazanızın görünümünü hazırlayabilirsiniz.';

export function PendingNotice() {
  const path = usePathname() ?? '/panel', hit = TEXT.find(([p]) => path === p || path.startsWith(`${p}/`));
  return <section className="rounded-md bg-warn-bg px-4 py-3 mb-5" aria-label="Başvuru durumu"><p className="font-bold text-lg">{hit?.[2] ?? 'Mağazanız hazırlanıyor!'}</p><p className="mt-1">{hit?.[1] ?? DEFAULT}</p>
    <ol className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[.95rem]"><li>✓ Başvuru alındı</li><li><b>● İnceleniyor</b></li><li className="text-mute">○ Onay: size bildirim gelir</li><li className="text-mute">○ Mağazanızı yayına alırsınız</li></ol>
    <p className="mt-2 text-[.95rem]">Mağazanız şu anda müşterilere <b>kapalı</b>; yalnızca siz önizleyebilirsiniz. Onaylandığında panelde bildirim görürsünüz (e-posta gönderimi ayarlıysa e-posta da gelir); ardından Yayın bölümünden mağazanızı açarsınız. <Link className="link" href="/panel/yayin">Başvuru durumunu gör</Link></p></section>;
}
