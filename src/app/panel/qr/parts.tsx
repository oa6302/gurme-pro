/** Müşteri kodlarının ne işe yaradığı; kart, sihirbaz ve yazdırılan kartta aynı metin. */
export const WHAT: Record<string, { title: string; text: string; scan: string }> = {
  magaza: { title: 'Mağaza QR kodu', text: 'Bu kodu okutan müşteriler doğrudan online mağazanıza ulaşır.', scan: 'Okutun, mağazamıza ulaşın.' },
  menu: { title: 'Menü QR kodu', text: 'Müşterileriniz menünüzü telefonlarından görüntüleyebilir ve desteklenen sipariş türlerinde sipariş verebilir.', scan: 'Okutun, menümüzü görün.' },
  vitrin: { title: 'Ürün QR kodu', text: 'Seçtiğiniz ürünün fotoğrafı, açıklaması, güncel fiyatı ve mağaza bağlantısı açılır.', scan: 'Okutun, ürünü inceleyin.' },
  kampanya: { title: 'Kampanya QR kodu', text: 'Müşterileriniz QR kodu okutarak kampanyanızı ve indirimlerinizi görüntüleyebilir. Kampanya biterse kod eski indirimi göstermez.', scan: 'Okutun, fırsatı kaçırmayın.' },
  sube: { title: 'Şube QR kodu', text: 'Okutan müşteri seçtiğiniz şubenin mağazasına gider.', scan: 'Okutun, şubemize ulaşın.' },
  tanitim: { title: 'Tanıtım QR kodu', text: 'Okutan müşteri işletmenizin tanıtım sayfasına gider.', scan: 'Okutun, bizi tanıyın.' },
};
export const Steps = ({ at }: { at: 1 | 2 | 3 }) => <ol className="flex gap-2 mb-5 text-[.93rem]" aria-label="Adımlar">{['Ne için?', 'Hangi kayıt?', 'Kodunuz hazır'].map((l, i) => <li key={l} aria-current={at === i + 1 ? 'step' : undefined} className={`flex-1 rounded-full px-3 py-1.5 text-center font-semibold ${at === i + 1 ? 'bg-navy text-white' : at > i + 1 ? 'bg-[#e6f2ea] text-good' : 'bg-ground text-mute'}`}>{i + 1}. {l}</li>)}</ol>;
