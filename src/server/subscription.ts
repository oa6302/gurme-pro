import { AppError, withPlatform, type Tx } from './db';
import { log } from './tenants';
import { emitBusiness, emitPlatform } from './notify';
import { fmtDate } from '@/lib/domain';

/*  Abonelik durumları ve sonuçları (işletme kılavuzunda da aynı tablo vardır)
    trialing / active : her şey açık.
    past_due          : ek süre. Mağaza ve panel çalışır, panelde uyarı görünür.
    suspended         : mağaza vitrini açık kalır, yeni sipariş alınmaz. Panel salt okunurdur; var olan siparişler yönetilebilir,
                        veriler dışa aktarılabilir. HİÇBİR VERİ SİLİNMEZ; ödeme girildiğinde her şey kaldığı yerden sürer. */
export async function runSubscriptionCycle(now = new Date()) {
  const out = { uyarilan: 0, ekSure: 0, durdurulan: 0 };
  const rows = await withPlatform((t) => t.q(`select s.*, t.name,
    (select grace_days from platform_settings) as grace from subscriptions s join tenants t on t.id=s.tenant_id where s.status<>'suspended' and s.current_end < $1::timestamptz + interval '8 days'`, [now]));
  for (const s of rows) {
    const end = new Date(s.current_end), graceEnd = new Date(end.getTime() + s.grace * 864e5);
    await withPlatform(async (t) => {
      const tell = async (subj: string, body: string, tag = subj) => { const k = `abonelik:${tag}:${end.toISOString().slice(0, 10)}`; await emitBusiness(t, s.tenant_id, { type: 'abonelik', key: k, title: subj, body, link: '/panel/abonelik' }); await emitPlatform(t, { type: 'abonelik', key: `${s.tenant_id}:${k}`, title: `${s.name}: ${subj.toLocaleLowerCase('tr')}`, body: `Dönem sonu: ${fmtDate(end)}`, link: `/yonetim/isletmeler/${s.tenant_id}` }); };
      if (now >= graceEnd) {
        await t.q(`update subscriptions set status='suspended', updated_at=now() where tenant_id=$1`, [s.tenant_id]);
        await log(t, s.tenant_id, { name: 'sistem' }, 'abonelik.durduruldu', {});
        await tell('Aboneliğiniz durduruldu', 'Mağazanız görünmeye devam ediyor ama yeni sipariş alamıyor. Verileriniz duruyor. Ödeme yapıldığında mağazanız hemen açılır.'); out.durdurulan++;
      } else if (now >= end) {
        if (s.status === 'past_due') return;
        await t.q(`update subscriptions set status='past_due', updated_at=now() where tenant_id=$1`, [s.tenant_id]);
        await tell('Abonelik süreniz doldu', `Mağazanız ${fmtDate(graceEnd)} tarihine kadar açık kalır. Kesinti olmaması için ödemenizi bu tarihten önce yapın.`); out.ekSure++;
      } else {
        // 7, 3 ve 1 gün kala birer kez. Anahtar eşiği ve bitiş gününü içerir: aynı hatırlatma ikinci kez gitmez, süre uzarsa yeni dönem için yeniden çalışır.
        const left = Math.ceil((end.getTime() - now.getTime()) / 864e5), step = [1, 3, 7].find((x) => left <= x);
        if (!step) return; const trial = s.status === 'trialing', due = await t.one(`select 1 from notifications where tenant_id=$1 and event_key=$2`, [s.tenant_id, `abonelik:kalan-${step}:${end.toISOString().slice(0, 10)}`]); if (due) return;
        await t.q('update subscriptions set notified_at=$2 where tenant_id=$1', [s.tenant_id, now]);
        await tell(trial ? `Deneme sürenizin bitmesine ${left} gün kaldı` : `Abonelik sürenizin bitmesine ${left} gün kaldı`, trial ? `Deneme süreniz ${fmtDate(end)} tarihinde bitiyor. Kesintisiz devam etmek için Aboneliğim sayfasından paketinizi seçip ödemenizi yapın. Süre bitince önce ek süre başlar; verileriniz silinmez.` : `Süreniz ${fmtDate(end)} tarihinde doluyor. Yenileme ödemesini Aboneliğim sayfasından yapabilirsiniz; kartınızdan kendiliğinden para çekilmez.`, `kalan-${step}`); out.uyarilan++;
      }
    });
  }
  return out;
}
export { recordSubscriptionPayment } from './billing';

/** Kullanım durumu. Sınır -1 ise sınırsızdır; %80 ve üzeri "yaklaşıyor" sayılır. */
export type Usage = { used: number; limit: number; pct: number | null; left: number | null; state: 'sinirsiz' | 'normal' | 'yakin' | 'dolu' | 'asim' };
export function usageOf(used: number, limit: number): Usage {
  if (limit === -1) return { used, limit, pct: null, left: null, state: 'sinirsiz' };
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 100;
  return { used, limit, pct, left: Math.max(0, limit - used), state: used > limit ? 'asim' : used === limit ? 'dolu' : used >= limit * 0.8 ? 'yakin' : 'normal' };
}
/** Paket karşılaştırmasında özellik grupları. Tanımlanmamış yeni özellik "Diğer"e düşer; tanım tek yerde (FEATURES) kalır. */
export const FEATURE_GROUPS: [string, string[]][] = [
  ['Kullanım sınırları', ['urun', 'kullanici', 'sube', 'depolama_mb']],
  ['Mağaza ve tasarım', ['ozel_tasarim', 'marka_gizleme', 'alan_adi', 'mobil_uygulama']],
  ['Sipariş ve operasyon', ['online_odeme', 'kurye', 'tekrar_siparis']],
  ['Depo ve finans', ['depo', 'tedarik', 'odeme_plani', 'qr', 'fatura_okuma', 'efatura']],
  ['Pazarlama ve iletişim', ['kampanya', 'whatsapp', 'sosyal', 'sosyal_zamanli']],
  ['Raporlar ve yapay zekâ', ['gelismis_rapor', 'yapay_zeka', 'tedarik_ai']],
  ['Destek', ['oncelikli_destek']],
];
/** Paket açık olsa bile ayrıca bir hizmet sağlayıcı bağlantısı gerektiren özellikler. */
export const NEEDS_PROVIDER: Record<string, string> = { efatura: 'E-Fatura için yetkili bir entegratör bağlantısı gerekir; bağlantı kurulmadan fatura kesilmez.', online_odeme: 'Online kart için ödeme kuruluşu hesabınızı Ödeme Ayarları sayfasından bağlamanız gerekir.', whatsapp: 'WhatsApp Business hesabınızın resmî API ile bağlanması gerekir.' };
