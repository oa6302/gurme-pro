import { PackLock } from '@/components/pack-lock';
import { panel } from '@/server/web';
import { deliveryStats, FAIL } from '@/server/couriers';
import { HBars, TimeChart } from '@/components/charts';
import { Card, PageHead, Stat } from '@/components/ui';
import { range, RangeForm } from '../../istatistik/nav';
import { KNav } from '../nav';
import { fmtDay, money } from '@/lib/domain';
export const metadata = { title: 'Teslimat performansı' };
const P = (a: number, b: number) => (b ? `%${Math.round((a / b) * 1000) / 10}`.replace('.', ',') : '-');
export default async function Page({ searchParams }: { searchParams: Promise<{ bas?: string; son?: string }> }) {
  const c = await panel('kurye_yonetim'), r = range(await searchParams), s = await c.tx((t) => deliveryStats(t, r.from, r.to, c.branchId)), a = s.all, av = a.n - a.nocost; if (!c.ent.kurye) return <PackLock title="Kurye yönetimi" text="Kurye hesapları, otomatik dağıtım ve teslimat takibi bu bölümdedir. Paketinizde siparişi kendiniz teslim edip durumunu işaretleyebilirsiniz." />;
  return <><PageHead title="Teslimat performansı" /><KNav a="/rapor" /><RangeForm {...r} /><div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-6"><Stat label="Toplam teslimat" value={a.n} note={s.open ? `${s.open} teslimat şu an gecikmiş` : undefined} /><Stat label="Başarılı" value={a.ok} note={P(a.ok, a.n)} /><Stat label="Başarısız" value={a.bad} /><Stat label="Geciken" value={a.late} note={`Teslimlerin ${P(a.late, a.ok)} kadarı`} /><Stat label="Ortalama süre" value={a.mins ? `${Math.round(a.mins)} dk` : '-'} note="Yola çıkıştan teslime" /></div>
    <div className="grid xl:grid-cols-2 gap-6 items-start"><Card title="Güne göre teslimat"><TimeChart name="Güne göre teslimat" measure="orders" data={s.days.map((d) => ({ key: d.d, label: fmtDay(d.d, { day: 'numeric', month: 'short' }), full: fmtDay(d.d), revenue: 0, orders: d.n }))} /></Card><Card title="Teslim edilememe nedenleri"><HBars rows={s.fails.map((f) => ({ label: FAIL[f.k] ?? f.k, value: f.n, text: String(f.n) }))} empty="Bu aralıkta başarısız teslimat yok." /></Card>
      <Card title="Kuryeye göre" className="xl:col-span-2"><div className="scroll-x"><table className="tbl"><thead><tr><th>Kurye</th><th className="r">Teslimat</th><th className="r">Başarı</th><th className="r">Geciken</th><th className="r">Ortalama süre</th><th className="r">Maliyet</th></tr></thead><tbody>{s.by.map((k) => <tr key={k.id}><td><b>{k.name}</b></td><td className="r">{k.n}</td><td className="r">{P(k.ok, k.n)}</td><td className="r">{k.late}</td><td className="r">{k.mins ? `${Math.round(k.mins)} dk` : '-'}</td><td className="r">{k.cost ? money(k.cost) : 'girilmemiş'}</td></tr>)}</tbody></table></div>{a.cost ? <p className="hint">Maliyeti girilen {av} teslimatın ortalaması {money(Math.round(a.cost / av))}.</p> : null}</Card></div></>;
}
