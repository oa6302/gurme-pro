import { panel } from '@/server/web';
import { getCampaign } from '@/server/campaigns';
import { ActionForm } from '@/components/client';
import { CampaignFields } from '@/components/campaign-form';
import { Card, PageHead } from '@/components/ui';
import { campaignSave } from '../../actions';
import { Locked, Nav, pickData } from '../parts';
import { moneyInput, today } from '@/lib/domain';
export const metadata = { title: 'Kampanya düzenle' };
const hh = (d: any) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' }).format(new Date(d));
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const c = await panel('kampanya'), q = await searchParams; if (!c.ent.kampanya) return <Locked />;
  const d = await pickData(c), k = q.id ? await c.tx((t) => getCampaign(t, q.id)) : undefined, w = k?.windows[0];
  const init = k ? { id: k.id, kind: k.kind, type: k.discount_type, value: k.discount_type === 'percent' ? k.value : moneyInput(k.value), name: k.name, description: k.description, buy: k.buy_qty, get: k.get_qty, min: k.min_cart ? moneyInput(k.min_cart) : '', maxd: k.max_discount ? moneyInput(k.max_discount) : '', group: k.group_id ?? '', from: today(new Date(k.starts_at)), fromh: hh(k.starts_at), to: k.ends_at ? today(new Date(k.ends_at)) : '', toh: k.ends_at ? hh(k.ends_at) : '', priority: k.priority, stackable: k.stackable, with_coupon: k.with_coupon, limit: k.total_limit ?? '', climit: k.customer_limit ?? '', stock: k.stock_qty != null ? String(k.stock_qty).replace('.', ',') : '', onend: k.on_stock_end, products: k.products.map((p: any) => ({ id: p.id, qty: Number(p.qty) })), categories: k.categories, days: w && w.days.length < 7 ? w.days : [], hfrom: w && w.from !== '00:00' ? w.from : '', hto: w && w.to !== '24:00' ? w.to : '' }
    : { kind: ['urun', 'sepet', 'xaly', 'birlikte', 'teslimat'].includes(q.tur) ? q.tur : 'urun', value: q.deger ?? '', name: q.ad ?? '', min: q.min ?? '', to: q.bitis ?? '', stock: q.stok?.replace('.', ',') ?? '', days: q.gun ? [Number(q.gun)] : [], products: (q.urun ?? '').split(',').filter((id) => d.products.some((p) => p.id === id)).map((id) => ({ id, qty: 1 })) };
  return <><PageHead title={k ? 'Kampanyayı düzenle' : 'Yeni kampanya'} /><Nav a="" /><Card><ActionForm action={campaignSave} hidden={{ id: k?.id }} submit={k ? 'Değişiklikleri kaydet' : 'Kampanyayı kaydet'} submitClass="btn btn-lg mt-6"><CampaignFields {...d} init={init} /></ActionForm><p className="hint">Verilmiş siparişlerin fiyatı ve indirimi değişmez.</p></Card></>;
}
