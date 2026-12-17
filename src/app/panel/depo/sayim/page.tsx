import { PackLock } from '@/components/pack-lock';
import Link from 'next/link';
import { panel } from '@/server/web';
import { ActionForm } from '@/components/client';
import { Badge, Empty, PageHead, Select } from '@/components/ui';
import { DepoTabs, houses } from '../common';
import { countStart } from '../../actions';
import { fmtTime } from '@/lib/domain';
export const metadata = { title: 'Stok sayımı' };
const CS: Record<string, [string, string]> = { sayiliyor: ['Sayılıyor', 'navy'], onay_bekliyor: ['Onay bekliyor', 'amber'], onaylandi: ['Onaylandı', 'green'], iptal: ['İptal edildi', 'gray'] };
export default async function Page() {
  const c = await panel('stok'); if (!c.ent.depo) return <PackLock title="Gelişmiş depo" text="Depolar arası transfer, sayım, tedarikçi ve satın alma bu bölümdedir. Paketinizde stok girişi, çıkışı ve son kullanma takibi açıktır." />; const ws = (await houses(c)), rows = await c.tx((t) => t.q(`select s.*, w.name as wh, (select count(*)::int from inventory_count_items i where i.count_id=s.id) as n, (select count(*)::int from inventory_count_items i where i.count_id=s.id and counted_qty<>system_qty) as diff from inventory_counts s join warehouses w on w.id=s.warehouse_id where s.warehouse_id=any($1::uuid[]) order by no desc limit 100`, [ws.map((w) => w.id)]));
  return <><PageHead title="Stok sayımı"><ActionForm action={countStart} className="flex gap-2" inline><Select name="warehouse" aria-label="Depo" options={ws.filter((w) => w.active).map((w) => [w.id, w.name] as [string, string])} /><button className="btn whitespace-nowrap">Sayım başlat</button></ActionForm></PageHead><DepoTabs c={c} active="/sayim" /><div className="panel !p-0">{rows.length ? <ul className="divide-y">{rows.map((r) => <li key={r.id}><Link href={`/panel/depo/sayim/${r.id}`} className="flex flex-wrap items-center gap-4 px-4 py-3.5 hover:bg-ground"><b className="w-12">#{r.no}</b><span className="flex-1">{r.wh}<span className="block text-mute text-[.95rem]">{r.created_by}, {fmtTime(r.created_at)}, {r.n} satır</span></span>{r.status !== 'sayiliyor' && <span>{r.diff ? `${r.diff} satırda fark` : 'Fark yok'}</span>}<Badge tone={CS[r.status][1]}>{CS[r.status][0]}</Badge></Link></li>)}</ul> : <Empty title="Henüz sayım yapılmadı" text="Depoyu seçip sayımı başlatın; raftaki miktarları telefonunuzdan girebilirsiniz." />}</div></>;
}
