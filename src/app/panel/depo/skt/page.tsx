import { panel } from '@/server/web';
import { expiring } from '@/server/warehouse';
import { ActionButton } from '@/components/client';
import { Badge, Empty, PageHead } from '@/components/ui';
import { DepoTabs, houses } from '../common';
import { batchWaste } from '../../actions';
import { fmtDay, fmtQty } from '@/lib/domain';
export const metadata = { title: 'Son kullanma tarihleri' };
export default async function Page() {
  const c = await panel('stok'), ws = await houses(c), { rows, days } = await c.tx(async (t) => { const days = (await t.one('select expiry_days as d from tenant_settings'))!.d as number[]; return { days, rows: await expiring(t, ws.map((w) => w.id), Math.max(30, ...days)) }; });
  return <><PageHead title="Son kullanma tarihleri" sub={`Uyarı günleri: ${days.join(', ') || 'tanımlı değil'}. Bildirim ayarlarından değiştirebilirsiniz.`} /><DepoTabs c={c} active="/skt" /><div className="panel !p-0 scroll-x">{rows.length ? <table className="tbl"><thead><tr><th>Ürün</th><th>Kalan süre</th><th className="r">Miktar</th><th>Depo</th><th>Parti</th><th /></tr></thead><tbody>{rows.map((r) => <tr key={r.batch_id + r.warehouse_id}><td className="font-bold">{r.name}{r.variant && `, ${r.variant}`}</td><td className="whitespace-nowrap"><Badge tone={r.left < 0 ? 'red' : r.left <= 7 ? 'amber' : 'navy'}>{r.left < 0 ? `${-r.left} gün geçti` : r.left === 0 ? 'Bugün son gün' : `${r.left} gün`}</Badge><span className="block text-mute text-[.93rem] mt-1">{fmtDay(r.expires_on, { day: 'numeric', month: 'long', year: 'numeric' })}</span></td><td className="r whitespace-nowrap">{fmtQty(r.qty, r.unit, r.unit_label)}</td><td>{r.warehouse}</td><td>{r.lot || '–'}</td><td className="r">{r.left < 0 && <ActionButton action={batchWaste} hidden={{ warehouse: r.warehouse_id, product: r.product_id, variant: r.variant_id, batch: r.batch_id, qty: r.qty }} confirm={`${fmtQty(r.qty, r.unit, r.unit_label)} ${r.name} fire olarak kaydedilsin mi?`}>Fire yaz</ActionButton>}</td></tr>)}</tbody></table> : <Empty title="Tarihi yaklaşan ürün yok" text="Ürün girişinde son kullanma tarihini yazarsanız burada takip edilir." />}</div></>;
}
