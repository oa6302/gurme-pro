import Link from 'next/link';
import { panel } from '@/server/web';
import { prepList } from '@/server/reports';
import { AutoSubmit, PrintButton } from '@/components/client';
import { Card, Empty, PageHead, Status } from '@/components/ui';
import { addDays, fmtDay, fmtQty, money, today } from '@/lib/domain';
export const metadata = { title: 'Hazırlık listesi' };
export default async function Page({ searchParams }: { searchParams: Promise<{ gun?: string }> }) {
  const c = await panel('siparis'), g = (await searchParams).gun, d = /^\d{4}-\d\d-\d\d$/.test(g ?? '') ? g! : today();
  const { items, orders } = await c.tx(async (t) => ({ items: await prepList(t, d, c.branchId), orders: await t.q(`select id, order_no, contact_name, contact_phone, address, zone_name, slot_label, slot_start, method, status, total, pay_status from orders where delivery_date=$1 and pay_due_at is null and status in ('alindi','onaylandi','hazirlaniyor','yolda') and ($2::uuid is null or branch_id=$2::uuid) order by slot_start, zone_name, order_no`, [d, c.branchId]) }));
  return <><PageHead title="Hazırlık listesi" sub={`${fmtDay(d)}: ${orders.length} sipariş`}><AutoSubmit><input type="date" name="gun" defaultValue={d} className="in" aria-label="Gün" /></AutoSubmit><Link className="btn btn-2" href={`?gun=${addDays(d, 1)}`}>Ertesi gün</Link><PrintButton>Yazdır</PrintButton></PageHead>
    {!orders.length ? <div className="panel"><Empty title="Bu gün için sipariş yok" /></div> : <div className="grid xl:grid-cols-2 gap-6 items-start"><Card title="Hazırlanacak toplam"><div className="scroll-x"><table className="tbl"><thead><tr><th>Ürün</th><th className="r">Toplam</th></tr></thead><tbody>{items.map((i) => <tr key={i.name + i.variant_name + i.unit}><td><b>{i.name}{i.variant_name && `, ${i.variant_name}`}</b><span className="block text-mute text-[.95rem]">{i.parts.map((p: any) => `#${p.no}: ${fmtQty(Number(p.qty), i.unit, i.unit_label)}`).join(', ')}</span></td><td className="r text-lg font-bold whitespace-nowrap">{fmtQty(i.qty, i.unit, i.unit_label)}</td></tr>)}</tbody></table></div></Card>
      <Card title="Teslimat sırası"><ul className="divide-y">{orders.map((o) => <li key={o.id} className="py-3"><div className="flex justify-between gap-3"><Link href={`/panel/siparisler/${o.id}`} className="font-bold hover:underline">{o.slot_label}, #{o.order_no} {o.contact_name}</Link><Status s={o.status} method={o.method} /></div><p className="text-mute">{o.method === 'pickup' ? 'Mağazadan alacak' : `${o.zone_name}. ${o.address}`}</p><p>{o.contact_phone}, {o.pay_status === 'odendi' ? 'ödendi' : `alınacak ${money(o.total)}`}</p></li>)}</ul></Card></div>}</>;
}
