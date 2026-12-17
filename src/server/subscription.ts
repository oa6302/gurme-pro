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
    (select grace_days from platform_settings) as grace from subscriptions s join tenants t on t.id=s.tenant_id where s.status<>'suspended' and s.current_end < $1::timestamptz + interval '3 days'`, [now]));
  for (const s of rows) {
    const end = new Date(s.current_end), graceEnd = new Date(end.getTime() + s.grace * 864e5);
    await withPlatform(async (t) => {
      const tell = async (subj: string, body: string) => { const k = `abonelik:${subj}:${end.toISOString().slice(0, 10)}`; await emitBusiness(t, s.tenant_id, { type: 'abonelik', key: k, title: subj, body, link: '/panel/abonelik' }); await emitPlatform(t, { type: 'abonelik', key: `${s.tenant_id}:${k}`, title: `${s.name}: ${subj.toLocaleLowerCase('tr')}`, body: `Dönem sonu: ${fmtDate(end)}`, link: `/yonetim/isletmeler/${s.tenant_id}` }); };
      if (now >= graceEnd) {
        await t.q(`update subscriptions set status='suspended', updated_at=now() where tenant_id=$1`, [s.tenant_id]);
        await log(t, s.tenant_id, { name: 'sistem' }, 'abonelik.durduruldu', {});
        await tell('Aboneliğiniz durduruldu', 'Mağazanız görünmeye devam ediyor ama yeni sipariş alamıyor. Verileriniz duruyor. Ödeme yapıldığında mağazanız hemen açılır.'); out.durdurulan++;
      } else if (now >= end) {
        if (s.status === 'past_due') return;
        await t.q(`update subscriptions set status='past_due', updated_at=now() where tenant_id=$1`, [s.tenant_id]);
        await tell('Abonelik süreniz doldu', `Mağazanız ${fmtDate(graceEnd)} tarihine kadar açık kalır. Kesinti olmaması için ödemenizi bu tarihten önce yapın.`); out.ekSure++;
      } else if (!s.notified_at || new Date(s.notified_at) < new Date(end.getTime() - 4 * 864e5)) {
        await t.q('update subscriptions set notified_at=$2 where tenant_id=$1', [s.tenant_id, now]);
        await tell('Abonelik süreniz doluyor', `Süreniz ${fmtDate(end)} tarihinde doluyor.`); out.uyarilan++;
      }
    });
  }
  return out;
}
export { recordSubscriptionPayment } from './billing';
