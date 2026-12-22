import Link from 'next/link';
import { panel } from '@/server/web';
import { customerStats, refresh } from '@/server/analytics';
import { Card, Empty, PageHead, Stat } from '@/components/ui';
import { range, RangeForm, StatTabs } from '../nav';
import { fmtDay, money } from '@/lib/domain';
export const metadata = { title: 'Müşterilerim' };
export default async function Page({ searchParams }: { searchParams: Promise<{ bas?: string; son?: string; d?: string }> }) {
  const c = await panel('rapor'); if (!c.perms.has('musteri')) await panel('musteri'); const { from, to, preset } = range(await searchParams);
  if (!c.ent.gelismis_rapor) return <><PageHead title="Müşterilerim" /><StatTabs c={c} active="/musteriler" /><div className="panel"><Empty title="Müşteri analizi Profesyonel pakette"><Link className="btn" href="/panel/abonelik">Paketleri incele</Link></Empty></div></>;
  const x = await c.tx(async (t) => { await refresh(t, c.tenantId); return customerStats(t, from, to, { branchId: c.branchId }); });
  return <><PageHead title="Müşterilerim" sub="Müşteriler telefon numarasına göre tekilleştirilir. Bu bilgileri yalnızca yetkili personel görür." /><StatTabs c={c} active="/musteriler" /><RangeForm from={from} to={to} preset={preset} />
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3"><Stat label="Toplam müşteri" value={x.total} note="başlangıçtan bugüne" /><Stat label="Bu aralıkta alan" value={x.active} /><Stat label="Yeni müşteri" value={x.fresh} note="ilk siparişi bu aralıkta" /><Stat label="Tekrar alan" value={x.repeat} note={x.active ? `%${x.repeatRate.toFixed(0)} tekrar alışveriş oranı` : undefined} /><Stat label="Ortalama sipariş" value={x.orders ? money(Math.round(x.basket)) : '–'} /><Stat label="Müşteri başına sipariş" value={x.active ? x.perCustomer.toFixed(1).replace('.', ',') : '–'} /></div>
    <Card title="En sık alışveriş yapanlar" className="mt-6"><div className="scroll-x">{x.top.length ? <table className="tbl"><thead><tr><th>Müşteri</th><th className="r">Sipariş</th><th className="r">Toplam</th><th>En çok aldığı</th><th>Son sipariş</th></tr></thead><tbody>{x.top.map((m: any) => <tr key={m.phone}><td><b>{m.name}</b><span className="block text-mute text-[.95rem]">{m.phone.slice(0, 4)} *** ** {m.phone.slice(-2)}</span></td><td className="r">{m.n}</td><td className="r">{money(m.total)}</td><td>{m.favorite}</td><td>{fmtDay(m.last, { day: 'numeric', month: 'short' })}</td></tr>)}</tbody></table> : <Empty title="Bu aralıkta sipariş yok" />}</div></Card></>;
}
