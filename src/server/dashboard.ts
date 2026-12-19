import type { Tx } from './db';
import { today } from '@/lib/domain';

/** Ana sayfanın iş sayaçları. Her sayaç yalnızca o işe yetkisi olan ve o modülü kullanan işletmede hesaplanır; şube kısıtına uyar. */
export async function dayOps(t: Tx, perms: Set<string>, branchId: string | null) {
  const d = today(), can = (p: string) => perms.has(p);
  const o = can('siparis') ? (await t.one<Record<string, number>>(`select
      count(*) filter (where status='alindi' and pay_due_at is null)::int as yeni,
      count(*) filter (where status in ('onaylandi','hazirlaniyor'))::int as hazirlik,
      count(*) filter (where status='yolda')::int as hazir,
      count(*) filter (where status in ('alindi','onaylandi','hazirlaniyor') and delivery_date>$1)::int as ileri,
      count(*) filter (where status in ('alindi','onaylandi','hazirlaniyor','yolda') and delivery_date=$1)::int as bugun,
      count(*) filter (where status in ('alindi','onaylandi','hazirlaniyor','yolda') and delivery_date<$1)::int as geciken
    from orders where status in ('alindi','onaylandi','hazirlaniyor','yolda') and ($2::uuid is null or branch_id=$2::uuid)`, [d, branchId]))! : null;
  const pay = can('tahsilat') || can('siparis') ? (await t.one<Record<string, number>>(`select
      (select count(*)::int from payment_receipts r join orders o on o.id=r.order_id where r.status='bekliyor' and ($1::uuid is null or o.branch_id=$1::uuid)) as dekont,
      (select count(*)::int from orders where pay_status='iade_bekliyor' and ($1::uuid is null or branch_id=$1::uuid)) as para_iade`, [branchId]))! : null;
  const talep = can('talep') ? (await t.one<{ n: number }>(`select count(*)::int n from return_requests where status in ('yeni','inceleniyor','bilgi_bekleniyor','iade_bekliyor')`))!.n : null;
  const stok = can('stok') ? (await t.one<{ n: number }>(`select count(distinct product_id)::int as n from stock_alerts where resolved_at is null`))!.n : null;
  const kampanya = can('kampanya') ? (await t.one<{ n: number }>(`select count(*)::int as n from campaigns where not coupon_only and status='aktif' and starts_at<=now() and (ends_at is null or ends_at>now())`))!.n : null;
  const masa = can('masa') && (await t.one(`select 1 from dining_tables where active limit 1`)) ? (await t.one<Record<string, number>>(`select
      count(*) filter (where status='bekliyor')::int as bekleyen, count(*) filter (where status in ('bekliyor','onaylandi') and day=$1)::int as bugun from table_reservations where day >= $1 and ($2::uuid is null or branch_id=$2::uuid)`, [d, branchId]))! : null;
  return { o, pay, talep, stok, kampanya, masa };
}
export type Ops = Awaited<ReturnType<typeof dayOps>>;

/** Bugün yapılacaklar: yalnızca gerçekten bekleyen işlerden üretilir; iş bitince listeden kendiliğinden düşer. */
export function todos(x: Ops): { text: string; href: string; n: number; urgent?: boolean }[] {
  const out: { text: string; href: string; n: number; urgent?: boolean }[] = [], add = (n: number | null | undefined, text: string, href: string, urgent = false) => { if (n && n > 0) out.push({ n, text, href, urgent }); };
  add(x.o?.yeni, 'Onay bekleyen siparişleri onaylayın', '/panel/siparisler?d=yeni', true);
  add(x.o?.geciken, 'Teslim günü geçmiş açık siparişleri kontrol edin', '/panel/siparisler', true);
  add(x.pay?.dekont, 'Havale dekontlarını kontrol edip onaylayın', '/panel/siparisler?d=dekont', true);
  add(x.pay?.para_iade, 'Bekleyen para iadelerini tamamlayın', '/panel/siparisler?d=paraiade');
  add(x.talep, 'Müşteri iade ve şikâyet taleplerini yanıtlayın', '/panel/talepler');
  add(x.o?.bugun, 'Bugünkü teslimatları takip edin', '/panel/hazirlik');
  add(x.masa?.bekleyen, 'Onay bekleyen rezervasyonları inceleyin', '/panel/masalar/rezervasyon');
  add(x.stok, 'Kritik stokları kontrol edin', '/panel/depo/stok');
  return out;
}

/** Hiç satış olmamış işletme ile bugün satış olmamış işletme ekranda farklı anlatılır. */
export async function everSold(t: Tx, branchId: string | null) {
  return !!(await t.one(`select 1 from orders where status not in ('iptal') and ($1::uuid is null or branch_id=$1::uuid) limit 1`, [branchId]));
}
export const RANGES: Record<string, string> = { '7': 'Son 7 gün', '30': 'Son 30 gün', ay: 'Bu ay', gecen: 'Geçen ay', yil: 'Bu yıl' };
/** Grafik aralığı: İstanbul gününe göre başlangıç ve bitiş (ikisi dahil). */
export function rangeOf(k: string, d = today()): [string, string] {
  const [y, m] = d.split('-').map(Number), pad = (n: number) => String(n).padStart(2, '0'), add = (s: string, n: number) => new Date(Date.parse(`${s}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  if (k === '7') return [add(d, -6), d]; if (k === 'ay') return [`${y}-${pad(m)}-01`, d]; if (k === 'yil') return [`${y}-01-01`, d];
  if (k === 'gecen') { const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1; return [`${py}-${pad(pm)}-01`, add(`${y}-${pad(m)}-01`, -1)]; }
  return [add(d, -29), d];
}
