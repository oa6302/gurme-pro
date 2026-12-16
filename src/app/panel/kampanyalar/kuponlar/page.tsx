import Link from 'next/link';
import { panel } from '@/server/web';
import { listCampaigns } from '@/server/campaigns';
import { ActionButton, ActionForm, Dialog } from '@/components/client';
import { CampaignFields } from '@/components/campaign-form';
import { Badge, Card, Empty, PageHead } from '@/components/ui';
import { couponSave, couponToggle } from '../../actions';
import { Locked, Nav, pickData, what, when } from '../parts';
export const metadata = { title: 'Kuponlar' };
export default async function Page() {
  const c = await panel('kampanya'); if (!c.ent.kampanya) return <Locked />; const d = await pickData(c), l = await c.tx((t) => listCampaigns(t, true));
  return <><PageHead title="Kuponlar"><Dialog label="Kupon oluştur" title="Yeni kupon" wide><ActionForm action={couponSave} submit="Kuponu oluştur" submitClass="btn btn-lg mt-5"><CampaignFields {...d} init={{}} coupon /></ActionForm></Dialog></PageHead><Nav a="/kuponlar" /><Card>{l.length ? <ul className="divide-y">{l.map((k) => { const over = k.ends_at && new Date(k.ends_at) <= new Date(), full = k.max_uses && k.coupon_used >= k.max_uses; return <li key={k.id} className="py-3 flex flex-wrap items-center gap-x-4 gap-y-2"><span className="font-display font-extrabold text-2xl min-w-[150px]">{k.code}</span><span className="flex-1 min-w-[220px]"><Link className="link" href={`/panel/kampanyalar/${k.id}`}>{k.name}</Link><span className="block">{what(k)}</span><span className="block text-mute text-[.95rem]">{when(k)}, {k.coupon_used}{k.max_uses ? ` / ${k.max_uses}` : ''} kullanım{k.per_customer ? `, müşteri başına ${k.per_customer}` : ''}</span></span><Badge tone={over || full || !k.coupon_active ? 'gray' : 'green'}>{over ? 'Süresi doldu' : full ? 'Hakkı doldu' : k.coupon_active ? 'Geçerli' : 'Kapalı'}</Badge><ActionButton action={couponToggle} hidden={{ id: k.coupon_id }} className="btn-text">{k.coupon_active ? 'Kapat' : 'Aç'}</ActionButton></li>; })}</ul> : <Empty title="Henüz kupon yok" text="Müşteri kodu sepette yazar, indirim sunucuda doğrulanır." />}</Card></>;
}
