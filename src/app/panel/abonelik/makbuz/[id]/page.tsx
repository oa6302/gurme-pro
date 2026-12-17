import { notFound } from 'next/navigation';
import { isUuid, withPlatform } from '@/server/db';
import { panel } from '@/server/web';
import { PrintButton } from '@/components/client';
import { PageHead } from '@/components/ui';
import { fmtTime, money, payName } from '@/lib/domain';
export const metadata = { title: 'Makbuz' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const c = await panel('abonelik'), { id } = await params; if (!isUuid(id)) notFound(); const d = await c.tx(async (t) => ({ p: await t.one('select * from subscription_payments where id=$1', [id]), s: (await t.one('select legal, address from tenant_settings'))! })), f = (await withPlatform((t) => t.one('select name, support_email, support_phone from platform_settings')))!; if (!d.p) notFound(); const { p } = d;
  return <><PageHead title={`Makbuz ${p.doc_no}`}><PrintButton>Yazdır veya PDF kaydet</PrintButton></PageHead><div className="panel max-w-2xl space-y-5"><div className="flex justify-between gap-4"><p className="font-display font-extrabold text-2xl">{f.name}<span className="block font-body text-base font-normal text-mute">{[f.support_phone, f.support_email].filter(Boolean).join(', ')}</span></p><p className="text-right">{fmtTime(p.paid_at)}</p></div><div><p className="text-mute">Ödeyen</p><p className="font-bold">{d.s.legal?.unvan || c.tenant.name}</p>{d.s.legal?.vergi_no && <p>{d.s.legal.vergi_dairesi} V.D. {d.s.legal.vergi_no}</p>}<p>{d.s.address}</p></div>
    <dl className="divide-y border-y">{[['Hizmet', p.title || `${p.plan_name} paketi`], ['Ödeme şekli', payName(p.method)], ...(p.invoice_no ? [['Fatura no', p.invoice_no]] : []), ['Tutar', money(p.amount)]].map(([k, v]) => <div key={k} className="flex justify-between py-2.5"><dt className="text-mute">{k}</dt><dd className="font-bold">{v}</dd></div>)}</dl><p className="text-mute">Bu belge ödemenizin alındığını gösteren bilgi makbuzudur, fatura yerine geçmez.</p></div></>;
}
