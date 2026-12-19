import Link from 'next/link';
import { panel } from '@/server/web';
import { Badge, Empty, PageHead } from '@/components/ui';
import { RTONE, short, TedTabs } from '../common';
export const metadata = { title: 'Mal kabul' };
const V: Record<string, [string, string]> = { bekliyor: ['Onay bekleyen', `g.status='bekliyor'`], fark: ['Farklı gelen', `g.issues<>''`], tum: ['Tümü', 'true'] };
export default async function Page({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  const c = await panel('satinalma|stok|satinalma_onay|depo_onay'), q = await searchParams, v = V[q.d ?? ''] ? q.d! : 'tum';
  const rows = await c.tx((t) => t.q(`select g.*, s.name as supplier, w.name as wh, p.no as po_no, (select count(*)::int from goods_receipt_items i where i.receipt_id=g.id) as n from goods_receipts g left join suppliers s on s.id=g.supplier_id join warehouses w on w.id=g.warehouse_id left join purchase_orders p on p.id=g.purchase_id where ${V[v][1]} and (g.purchase_id is not null or g.status<>'onaylandi' or g.supplier_id is not null) order by g.status='bekliyor' desc, g.no desc limit 200`));
  return <><PageHead title="Mal kabul" sub="Tedarikçiden gelen ürünlerin sayımı. Onaylanana kadar ürün stokta görünmez; onaylı kayıt ikinci kez stoğa giremez." /><TedTabs c={c} active="/mal-kabul" />
    <nav className="flex flex-wrap gap-2 mb-3" aria-label="Görünüm">{Object.entries(V).map(([k, [l]]) => <Link key={k} href={`?d=${k}`} className={`btn btn-sm ${k === v ? '' : 'btn-2'}`} aria-current={k === v ? 'page' : undefined}>{l}</Link>)}</nav>
    <div className="panel !p-0">{rows.length ? <ul className="divide-y">{rows.map((g) => <li key={g.id}><Link href={`/panel/tedarik/mal-kabul/${g.id}`} className="flex flex-wrap items-center gap-4 px-4 py-3.5 hover:bg-ground"><b className="w-12">#{g.no}</b><span className="flex-1 min-w-[200px]">{g.supplier ?? 'Tedarikçisiz giriş'}{g.po_no && <span className="text-mute">, satın alma #{g.po_no}</span>}<span className="block text-mute text-[.95rem]">{short(g.day)}, {g.wh}{g.doc_no && `, irsaliye ${g.doc_no}`}</span>{g.issues && <span className="block text-red text-[.95rem]">{g.issues}</span>}</span><Badge tone={RTONE[g.status][0]}>{RTONE[g.status][1]}</Badge></Link></li>)}</ul> : <Empty title={v === 'bekliyor' ? 'Onay bekleyen mal kabul yok' : 'Kayıt yok'} text="Satın alma sayfasındaki 'Gelen ürünleri say' bölümünden teslimat kaydedilir." />}</div></>;
}
