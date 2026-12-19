import Link from 'next/link';
import { Check, Circle, ExternalLink } from 'lucide-react';
import { panel } from '@/server/web';
import { onboarding, storeUrl } from '@/server/tenants';
import { ActionButton, CopyButton } from '@/components/client';
import { Badge, Card, Note, PageHead } from '@/components/ui';
import { storePublish } from '../odeme-actions';
import { fmtTime } from '@/lib/domain';
export const metadata = { title: 'Mağaza yayını' };

/** Üç ayrı kavram: başvuru onayı, yayın hazırlığı ve mağazanın gerçekten yayında olması. */
export default async function Page() {
  const c = await panel('ayar'), x = await c.tx(async (t) => ({ o: await onboarding(t), logo: (await t.one('select logo_id from tenant_branding'))?.logo_id as string | null }));
  const o = x.o, url = storeUrl(c.tenant.slug), miss = o.steps.filter((s) => s.need && !s.done), live = o.live && o.status === 'active', suspended = c.sub.status === 'suspended';
  const st: [string, string, string] = o.status === 'stopped' ? ['Askıya alındı', 'red', `Mağazanız platform yönetimi tarafından geçici olarak kapatıldı.${o.note ? ` Gerekçe: ${o.note}` : ''} Bilgi için destek talebi açın.`]
    : o.status === 'pending' ? ['İnceleniyor', 'amber', 'Başvurunuz inceleniyor. Bu sırada ürünlerinizi ekleyebilir, mağazanızı düzenleyebilir ve müşterilerinize sunulacak görünümü önizleyebilirsiniz. Başvurunuz onaylandığında ve zorunlu hazırlık adımları tamamlandığında mağazanızı yayınlayabilirsiniz.']
    : live ? (suspended ? ['Yayında, sipariş almıyor', 'amber', 'Mağazanız görünür ama aboneliğiniz durduğu için yeni sipariş almıyor. Ödeme işlenince sipariş almaya devam eder.'] : ['Yayında', 'green', 'Mağazanız müşterilere açık ve sipariş alıyor.'])
    : miss.length ? ['Onaylandı, hazırlık eksik', 'navy', 'Başvurunuz onaylandı. Aşağıdaki zorunlu adımları tamamlayınca mağazanızı yayınlayabilirsiniz.'] : ['Yayına hazır', 'navy', 'Başvurunuz onaylandı ve zorunlu adımlar tamam. Mağazanızı istediğiniz zaman yayınlayabilirsiniz.'];
  const block = o.status === 'pending' ? 'Başvurunuz onaylanınca yayınlayabilirsiniz.' : o.status === 'stopped' ? 'Mağazanız askıda olduğu için yayınlanamaz.' : miss.length ? `${miss.length} zorunlu adım kaldı.` : '';
  const done = o.steps.filter((s) => s.done).length, last = live ? o.publishedAt : o.approvedAt;
  return <>
    <PageHead title="Mağaza yayını" sub="Başvuru onayı, yayın hazırlığı ve mağazanızın müşterilere açılması." />
    <section className="panel grid md:grid-cols-[auto_1fr_auto] gap-5 items-center mb-6" aria-label="Mağaza durumu">
      <span className="size-20 rounded-xl bg-ground grid place-items-center overflow-hidden">{x.logo ? <img src={`/medya/${c.tenantId}/${x.logo}`} alt={`${c.tenant.name} logosu`} className="max-h-full max-w-full object-contain" /> : <span className="font-display font-extrabold text-3xl text-navy">{c.tenant.name.slice(0, 1)}</span>}</span>
      <div className="min-w-0"><p className="flex flex-wrap items-center gap-2"><span className="font-display font-extrabold text-2xl text-navy">{c.tenant.name}</span><Badge tone={st[1]}>{st[0]}</Badge></p><p className="mt-1 max-w-[70ch]">{st[2]}</p>
        <p className="text-mute text-[.93rem] mt-1 break-all">{url.replace(/^https?:\/\//, '')}{last && <> · {live ? 'Yayın' : 'Onay'}: {fmtTime(last)}</>}</p></div>
      <div className="flex flex-col gap-2 min-w-[210px]">
        <Link className="btn btn-2" href={`/magaza/${c.tenant.slug}`} target="_blank"><ExternalLink size={18} aria-hidden />{live ? 'Mağazamı görüntüle' : 'Mağazamı önizle'}</Link>
        {live ? <ActionButton className="btn btn-2" action={storePublish} hidden={{ on: '' }} confirm="Mağaza yayından kalksın mı? Müşteriler yeni sipariş veremez. Ürünleriniz, siparişleriniz ve verileriniz silinmez.">Yayından kaldır</ActionButton>
          : block ? <><button type="button" className="btn" disabled aria-describedby="yayin-neden">Mağazamı yayınla</button><p id="yayin-neden" className="text-[.93rem] text-mute">{block}</p></>
          : <ActionButton className="btn" action={storePublish} hidden={{ on: 1 }} confirm={`${c.tenant.name} müşterilere açılsın mı? Adresinizi bilen herkes ürünlerinizi görüp sipariş verebilecek.`}>Mağazamı yayınla</ActionButton>}
      </div>
    </section>
    {!live && o.status !== 'stopped' && <div className="mb-5"><Note tone="amber">Mağazanız taslak. Adresi bilen biri açsa bile ürünlerinizi ve sipariş ekranını göremez; yalnızca siz önizleyebilirsiniz. Önizleme bağlantısı mağazayı herkese açmaz.</Note></div>}
    <div className="grid xl:grid-cols-[1.4fr_1fr] gap-6 items-start">
      <Card title="Yayın hazırlığı" aside={<span className={miss.length ? 'text-red-2 font-semibold' : 'text-good font-semibold'}>{miss.length ? `${miss.length} zorunlu adım kaldı` : 'Zorunlu adımlar tamam'}</span>}>
        <div className="flex items-center gap-3 mb-2"><div className="flex-1 h-2.5 rounded bg-line overflow-hidden" role="progressbar" aria-label="Yayın hazırlığı" aria-valuenow={done} aria-valuemin={0} aria-valuemax={o.steps.length}><div className="h-full bg-good" style={{ width: `${(done / o.steps.length) * 100}%` }} /></div><b>{done}/{o.steps.length}</b></div>
        <ul className="divide-y">{o.steps.map((s) => <li key={s.key} className="py-3 flex flex-wrap items-start gap-3">
          {s.done ? <Check size={22} className="text-good flex-none mt-0.5" aria-label="Tamamlandı" /> : <Circle size={22} className="text-mute flex-none mt-0.5" aria-label="Eksik" />}
          <div className="flex-1 min-w-[200px]"><p className={s.done ? 'text-mute' : 'font-semibold'}>{s.text}</p>{!s.done && s.why && <p className="text-[.93rem] text-red-2">{s.why}</p>}</div>
          <Badge tone={s.need ? 'navy' : 'gray'}>{s.need ? 'Zorunlu' : 'İsteğe bağlı'}</Badge>
          {s.done ? <Link className="btn-text" href={s.href}>Düzenle</Link> : <Link className="btn btn-2 btn-sm" href={s.href}>{s.cta}</Link>}
        </li>)}</ul>
        <p className="text-mute text-[.93rem] mt-2">Durumlar her açılışta kayıtlarınızdan yeniden hesaplanır; yayınlama sırasında sunucu da aynı kontrolleri yapar.</p>
      </Card>
      <div className="space-y-6">
        <Card title="Mağaza adresiniz"><p className="text-lg font-bold break-all">{url.replace(/^https?:\/\//, '')}</p><div className="mt-3 flex flex-wrap gap-2"><CopyButton text={url}>Adresi kopyala</CopyButton></div>
          <p className="text-mute mt-3">{live ? 'Bu adresi müşterilerinizle paylaşabilirsiniz.' : 'Mağazanız yayında olmadığı için bu adresi paylaşırsanız müşterileriniz ürünlerinizi göremez.'}</p></Card>
        <Card title="Kendi alan adınız">{c.ent.alan_adi ? <p>www.isletmeniz.com gibi kendi alan adınızı <Link className="link" href="/panel/ayarlar#alan-adi">Ayarlar</Link> sayfasından bağlayabilirsiniz.</p> : <p>Kendi alan adınızla açılan mağaza Kurumsal pakette sunulur. <Link className="link" href="/panel/abonelik#paketler">Paketleri inceleyin</Link>.</p>}</Card>
        <Card title="Üç ayrı adım"><ol className="space-y-2 list-decimal pl-5"><li><b>Başvuru onayı:</b> GURME PRO ekibi işletmenizi inceler.</li><li><b>Yayın hazırlığı:</b> zorunlu adımları siz tamamlarsınız.</li><li><b>Yayına alma:</b> mağazanızı müşterilere siz açarsınız. Ödeme yapmak veya adımları tamamlamak mağazayı kendiliğinden açmaz.</li></ol></Card>
      </div>
    </div>
  </>;
}
