import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { withTenant } from '@/server/db';
import { store } from '@/server/web';
import { ActionForm } from '@/components/client';
import { PayFrame } from '@/components/pay-online';
import { Live } from '@/components/store';
import { payOnline } from '../../../actions';
import { fmtTime, money } from '@/lib/domain';
export const metadata: Metadata = { title: 'Kartla ödeme', robots: { index: false }, referrer: 'no-referrer' };
export default async function Page({ params, searchParams }: { params: Promise<{ slug: string; token: string }>; searchParams: Promise<{ kart?: string }> }) {
  const p = await params, s = await store(p.slug), q = await searchParams, d = await withTenant(s.id, async (t) => { const o = await t.one('select * from orders where track_token=$1', [p.token]); return o && { o, last: await t.one('select * from online_payments where order_id=$1 order by created_at desc limit 1', [o.id]) }; });
  if (!d || d.o.pay_method !== 'online') notFound(); const { o, last } = d, to = `${s.base}/siparis/${o.track_token}`, left = o.total - o.paid_amount; if (left <= 0 || ['iptal', 'iade'].includes(o.status) || last?.status === 'inceleme') redirect(to);
  const frame = q.kart && last?.status === 'bekliyor' && last.frame_url ? (last.frame_url as string) : '';
  return <div className="max-w-[640px] mx-auto px-4 pt-8"><h1>Kartla ödeme</h1><p className="mt-2 text-lg">Sipariş #{o.order_no}, ödenecek tutar <b>{money(left)}</b></p>{o.pay_due_at && <p className="text-mute mt-1">Ürünleriniz {fmtTime(o.pay_due_at)} saatine kadar sizin için ayrıldı.</p>}
    {last?.status === 'basarisiz' && !frame && <p className="mt-5 rounded-md bg-bad-bg text-red-2 px-4 py-3" role="alert"><b>Önceki ödeme alınamadı.</b> {last.error} Kartınızdan çekim görünüyorsa bankanız geri bırakır.</p>}
    {frame ? <div className="mt-6"><Live seconds={6} /><PayFrame url={frame} /><p className="text-mute mt-3">Ödeme tamamlanınca bu sayfa kendiliğinden siparişinize geçer.</p></div> : <ActionForm action={payOnline} hidden={{ _m: s.key, token: o.track_token }} submit={`Güvenli ödemeye geç, ${money(left)}`} submitClass="btn w-full !min-h-[56px] text-lg mt-6" ><p className="mt-5">Kart bilgilerinizi ödeme kuruluşunun güvenli sayfasında girersiniz. {s.name} ve {s.platformName} kart bilgilerinizi görmez.</p></ActionForm>}
    <p className="mt-6"><Link className="link" href={to}>Siparişe dön</Link></p></div>;
}
