// Akıllı İşletme Analiz Modülü. Her fonksiyon withTenant işlemi içinde çalışır; RLS başka işletmenin satırını göstermez.
// Saf hesaplar (yüzde değişim, tahmin) ayrı fonksiyonlardadır ve tek başına test edilir.
import type { Tx } from './db';
import { addDays, fmtDay, fmtQty, money, today, weekday, WEEKDAYS, UNITS, type Unit } from '@/lib/domain';

export interface Filter { branchId?: string | null; categoryId?: string | null }
export const refresh = async (t: Tx, tenantId: string) => (await t.one<{ n: number }>('select refresh_sales($1) as n', [tenantId]))!.n;
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);
/** Önceki değer sıfırsa yüzde tanımsızdır; "%100 arttı" gibi yanıltıcı bir sonuç üretilmez. */
export const change = (cur: number, prev: number): number | null => (prev > 0 ? ((cur - prev) / prev) * 100 : null);

// ───────── Dönemler ─────────
export type PeriodKind = 'bugun' | 'hafta' | 'ay' | 'yil';
export interface Period { kind: PeriodKind; from: string; to: string; prevFrom: string; prevTo: string; name: string; prevName: string; cutoff: Date; prevCutoff: Date }
const monthStart = (d: string) => d.slice(0, 8) + '01';
const monthLen = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** Süren dönem, önceki dönemin aynı anına kadar olan bölümüyle karşılaştırılır (ayın 10'u ile geçen ayın tamamı kıyaslanmaz). */
export function period(kind: PeriodKind, now = new Date()): Period {
  const to = today(now), [y, m, d] = to.split('-').map(Number);
  let from = to, prevFrom = addDays(to, -1), prevTo = prevFrom;
  if (kind === 'hafta') { from = addDays(to, 1 - weekday(to)); prevFrom = addDays(from, -7); prevTo = addDays(to, -7); }
  if (kind === 'ay') { from = monthStart(to); prevFrom = monthStart(addDays(from, -1)); const [py, pm] = prevFrom.split('-').map(Number); prevTo = prevFrom.slice(0, 8) + String(Math.min(d, monthLen(py, pm))).padStart(2, '0'); }
  if (kind === 'yil') { from = `${y}-01-01`; prevFrom = `${y - 1}-01-01`; prevTo = `${y - 1}-${String(m).padStart(2, '0')}-${String(Math.min(d, monthLen(y - 1, m))).padStart(2, '0')}`; }
  const names = { bugun: ['Bugün', 'Dün'], hafta: ['Bu hafta', 'Geçen hafta'], ay: ['Bu ay', 'Geçen ay'], yil: ['Bu yıl', 'Geçen yıl'] }[kind];
  return { kind, from, to, prevFrom, prevTo, name: names[0], prevName: names[1], cutoff: now, prevCutoff: new Date(now.getTime() - daysBetween(prevTo, to) * 864e5) };
}

// ───────── Toplamlar ─────────
export interface Totals { orders: number; completed: number; pending: number; cancelled: number; returned: number; revenue: number; completed_total: number; cancelled_total: number; returned_total: number; collected: number; discount: number; delivery_fee: number; basket: number }
const SUMS = ['orders', 'completed', 'cancelled', 'returned', 'revenue', 'completed_total', 'cancelled_total', 'returned_total', 'collected', 'discount', 'delivery_fee'] as const;
const B = (n: number) => `($${n}::uuid is null or branch_id=$${n}::uuid)`;
export async function totals(t: Tx, from: string, to: string, f: Filter = {}): Promise<Totals> {
  const r = (await t.one(`select ${SUMS.map((c) => `coalesce(sum(${c}),0)::float8 as ${c}`).join(',')} from sales_hourly where day between $1 and $2 and ${B(3)}`, [from, to, f.branchId ?? null])) as any;
  return { ...r, pending: r.orders - r.completed, basket: r.orders ? r.revenue / r.orders : 0 };
}
/** [from, an] aralığı: bitmiş günler özet tablodan, son gün ise o saate kadar siparişlerden. */
async function until(t: Tx, from: string, lastDay: string, at: Date, f: Filter) {
  const a = lastDay > from ? await totals(t, from, addDays(lastDay, -1), f) : null;
  const b = (await t.one(`select count(*)::int as orders, coalesce(sum(total),0)::float8 as revenue from orders where status not in ('iptal','iade') and created_at >= $1::date::timestamp at time zone 'Europe/Istanbul' and created_at <= $2 and ${B(3)}`, [lastDay, at, f.branchId ?? null]))!;
  return { orders: (a?.orders ?? 0) + b.orders, revenue: (a?.revenue ?? 0) + b.revenue };
}
export async function comparison(t: Tx, kind: PeriodKind, now = new Date(), f: Filter = {}) {
  const p = period(kind, now), cur = await totals(t, p.from, p.to, f), prev = await until(t, p.prevFrom, p.prevTo, p.prevCutoff, f);
  return { ...p, cur, prev, pct: change(cur.revenue, prev.revenue), pctOrders: change(cur.orders, prev.orders) };
}

// ───────── Grafik serileri ─────────
export interface Point { key: string; label: string; full: string; revenue: number; orders: number | null }
/** Kategori filtresi varken ürün özetinden (teslimat ücreti hariç), yoksa sipariş özetinden okur. */
function source(f: Filter) {
  return f.categoryId
    ? { from: `(select day, hour, revenue, null::int as orders, branch_id from sales_product_hourly where category_id in (select id from categories where id='${f.categoryId.replace(/[^0-9a-f-]/gi, '')}' or parent_id='${f.categoryId.replace(/[^0-9a-f-]/gi, '')}')) s` }
    : { from: 'sales_hourly s' };
}
const num = (v: any) => (v == null ? null : Number(v));
export async function hourlySeries(t: Tx, from: string, to: string, f: Filter = {}): Promise<Point[]> {
  const r = await t.q(`select g.h, coalesce(sum(s.revenue),0)::float8 as revenue, sum(s.orders)::int as orders from generate_series(0,23) g(h) left join ${source(f).from} on s.hour=g.h and s.day between $1 and $2 and ($3::uuid is null or s.branch_id=$3::uuid) group by 1 order by 1`, [from, to, f.branchId ?? null]);
  return r.map((x) => ({ key: String(x.h), label: String(x.h).padStart(2, '0'), full: `${String(x.h).padStart(2, '0')}.00–${String(x.h).padStart(2, '0')}.59`, revenue: x.revenue, orders: f.categoryId ? null : num(x.orders) ?? 0 }));
}
export async function dailySeries(t: Tx, from: string, to: string, f: Filter = {}): Promise<Point[]> {
  const r = await t.q(`select g.d::date as d, coalesce(sum(s.revenue),0)::float8 as revenue, sum(s.orders)::int as orders from generate_series($1::date,$2::date,interval '1 day') g(d) left join ${source(f).from} on s.day=g.d::date and ($3::uuid is null or s.branch_id=$3::uuid) group by 1 order by 1`, [from, to, f.branchId ?? null]);
  return r.map((x) => ({ key: x.d, label: fmtDay(x.d, { day: 'numeric', month: 'short' }), full: fmtDay(x.d), revenue: x.revenue, orders: f.categoryId ? null : num(x.orders) ?? 0 }));
}
/** Haftanın günlerine göre ortalama: aralıkta kaç pazartesi varsa ona bölünür. */
export async function weekdaySeries(t: Tx, from: string, to: string, f: Filter = {}): Promise<Point[]> {
  const d = await dailySeries(t, from, to, f), out = WEEKDAYS.map((n, i) => ({ key: String(i + 1), label: ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'][i], full: n, revenue: 0, orders: f.categoryId ? null : 0, c: 0 }) as Point & { c: number });
  for (const p of d) { const o = out[weekday(p.key) - 1]; o.revenue += p.revenue; if (o.orders != null) o.orders += p.orders ?? 0; o.c++; }
  return out.map(({ c, ...o }) => ({ ...o, revenue: c ? o.revenue / c : 0, orders: o.orders == null ? null : c ? Math.round((o.orders / c) * 10) / 10 : 0 }));
}
export async function monthlySeries(t: Tx, year: number, f: Filter = {}): Promise<Point[]> {
  const r = await t.q(`select g.m, coalesce(sum(s.revenue),0)::float8 as revenue, sum(s.orders)::int as orders from generate_series(1,12) g(m) left join ${source(f).from} on extract(month from s.day)=g.m and s.day between $1 and $2 and ($3::uuid is null or s.branch_id=$3::uuid) group by 1 order by 1`, [`${year}-01-01`, `${year}-12-31`, f.branchId ?? null]);
  return r.map((x) => { const d = `${year}-${String(x.m).padStart(2, '0')}-15`; return { key: String(x.m), label: fmtDay(d, { month: 'short' }), full: fmtDay(d, { month: 'long', year: 'numeric' }), revenue: x.revenue, orders: f.categoryId ? null : num(x.orders) ?? 0 }; });
}
export async function heatmap(t: Tx, from: string, to: string, f: Filter = {}) {
  const r = await t.q<{ w: number; h: number; n: number }>(`select extract(isodow from day)::int as w, hour as h, sum(orders)::int as n from sales_hourly where day between $1 and $2 and ${B(3)} group by 1,2`, [from, to, f.branchId ?? null]);
  const g = WEEKDAYS.map(() => Array(24).fill(0) as number[]);
  for (const x of r) g[x.w - 1][x.h] = x.n;
  return g;
}

// ───────── Ürün ve kategori ─────────
export interface ProductStat {
  id: string; name: string; image: string | null; art: string; unit: Unit; unit_label: string; category_id: string | null; category: string; status: string;
  qty: number; orders: number; revenue: number; prevQty: number; prevRevenue: number; pct: number | null; cost: number | null; profit: number | null; margin: number | null; coverage: number; unitCost: number | null;
  stock: number | null; low: number; last: string | null; age: number;
}
export type ProductSort = 'miktar' | 'az' | 'ciro' | 'kar' | 'karaz' | 'dusen' | 'durgun' | 'cokaz' | 'azmarj';
export async function productStats(t: Tx, from: string, to: string, f: Filter = {}): Promise<ProductStat[]> {
  const len = daysBetween(from, to) + 1, pf = addDays(from, -len), pt = addDays(from, -1);
  const r = await t.q(`with c as (select product_id, sum(qty)::float8 q, sum(orders)::int o, sum(revenue)::float8 r, sum(cost)::float8 k, sum(costed_revenue)::float8 cr from sales_product_hourly where day between $1 and $2 and ${B(5)} group by 1),
      p0 as (select product_id, sum(qty)::float8 q, sum(revenue)::float8 r from sales_product_hourly where day between $3 and $4 and ${B(5)} group by 1),
      l as (select product_id, max(day) d from sales_product_hourly where ${B(5)} group by 1),
      s as (select i.product_id, sum(i.on_hand-i.expired)::float8 q, (select sum(l.min_qty)::float8 from warehouse_levels l join warehouses w on w.id=l.warehouse_id where l.product_id=i.product_id and w.active and ($5::uuid is null or w.branch_id=$5::uuid)) low from stock_status i where ($5::uuid is null or i.branch_id=$5::uuid) group by 1)
    select p.id, p.name, p.art, p.unit, p.unit_label, p.status, p.category_id, coalesce(g.name,'Kategorisiz') as category, p.track_stock, p.cost as unit_cost, p.extra_cost, (current_date - p.created_at::date)::int as age,
      (select media_id from product_images m where m.product_id=p.id order by position, id limit 1) as image, c.q, c.o, c.r, c.k, c.cr, p0.q as pq, p0.r as pr, l.d as last, s.q as stock, s.low
    from products p left join categories g on g.id=p.category_id left join c on c.product_id=p.id left join p0 on p0.product_id=p.id left join l on l.product_id=p.id left join s on s.product_id=p.id
    where p.kind<>'malzeme' and (p.status<>'archived' or c.r is not null) and ($6::uuid is null or p.category_id=$6::uuid or g.parent_id=$6::uuid) order by p.name`, [from, to, pf, pt, f.branchId ?? null, f.categoryId ?? null]);
  return r.map((x) => {
    const revenue = x.r ?? 0, costed = x.cr ?? 0, coverage = revenue > 0 ? costed / revenue : 0;
    // Brüt kâr yalnızca satışın tamamında maliyet kayıtlıysa gösterilir; eksikse uydurulmaz.
    const full = revenue > 0 && coverage > 0.9999, profit = full ? revenue - x.k : null;
    return { id: x.id, name: x.name, image: x.image, art: x.art, unit: x.unit, unit_label: x.unit_label, category_id: x.category_id, category: x.category, status: x.status, qty: x.q ?? 0, orders: x.o ?? 0, revenue, prevQty: x.pq ?? 0, prevRevenue: x.pr ?? 0, pct: change(x.q ?? 0, x.pq ?? 0),
      cost: full ? x.k : null, profit, margin: profit != null ? (profit / revenue) * 100 : null, coverage, unitCost: x.unit_cost == null ? null : x.unit_cost + (x.extra_cost ?? 0), stock: x.track_stock ? x.stock ?? 0 : null, low: x.low ?? 0, last: x.last, age: x.age };
  });
}
/** Farklı ölçü birimleri tek sayıda toplanamadığı için miktar sıralaması önce birime göre gruplanır. */
const UORD = Object.keys(UNITS);
export function sortProducts(list: ProductStat[], s: ProductSort): ProductStat[] {
  const by = (f: (a: ProductStat, b: ProductStat) => number) => [...list].sort((a, b) => f(a, b) || a.name.localeCompare(b.name, 'tr'));
  const u = (a: ProductStat, b: ProductStat) => UORD.indexOf(a.unit) - UORD.indexOf(b.unit);
  if (s === 'ciro') return by((a, b) => b.revenue - a.revenue);
  if (s === 'kar') return by((a, b) => (b.profit ?? -Infinity) - (a.profit ?? -Infinity) || 0).filter((p) => p.profit != null);
  if (s === 'karaz') return by((a, b) => (a.profit ?? Infinity) - (b.profit ?? Infinity) || 0).filter((p) => p.profit != null);
  // Çok satan ama az kazandıran / az satan ama yüksek marjlı: maliyeti tam olan ürünlerde, sipariş sayısı ve marj ortancasına göre.
  if (s === 'cokaz' || s === 'azmarj') { const m = list.filter((p) => p.margin != null && p.orders > 0), med = (xs: number[]) => { const v = [...xs].sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : 0; }, mo = med(m.map((p) => p.orders)), mm = med(m.map((p) => p.margin!));
    return s === 'cokaz' ? m.filter((p) => p.orders >= mo && p.margin! < mm).sort((a, b) => b.orders - a.orders || a.margin! - b.margin!) : m.filter((p) => p.orders < mo && p.margin! >= mm).sort((a, b) => b.margin! - a.margin! || a.orders - b.orders); }
  if (s === 'dusen') return by((a, b) => a.pct! - b.pct!).filter((p) => p.pct != null && p.pct < 0);
  if (s === 'durgun') return by((a, b) => (a.last ?? '').localeCompare(b.last ?? '')).filter((p) => p.status === 'active' && p.qty === 0);
  if (s === 'az') return by((a, b) => u(a, b) || a.qty - b.qty).filter((p) => p.status === 'active');
  return by((a, b) => u(a, b) || b.qty - a.qty).filter((p) => p.qty > 0);
}
export interface CategoryStat { id: string | null; name: string; revenue: number; orders: number; prev: number; pct: number | null; profit: number | null; margin: number | null; qtyText: string }
export async function categoryStats(t: Tx, from: string, to: string, f: Filter = {}): Promise<CategoryStat[]> {
  const ps = await productStats(t, from, to, f);
  const oc = new Map((await t.q(`select i.category_id as id, count(distinct o.id)::int as n from orders o join order_items i on i.order_id=o.id and i.tenant_id=o.tenant_id where o.status not in ('iptal','iade') and o.created_at >= $1::date::timestamp at time zone 'Europe/Istanbul' and o.created_at < ($2::date+1)::timestamp at time zone 'Europe/Istanbul' and ($3::uuid is null or o.branch_id=$3::uuid) group by 1`, [from, to, f.branchId ?? null])).map((r) => [r.id, r.n]));
  const g = new Map<string | null, ProductStat[]>();
  for (const p of ps) g.set(p.category_id, [...(g.get(p.category_id) ?? []), p]);
  return [...g].map(([id, l]) => {
    const revenue = l.reduce((a, p) => a + p.revenue, 0), prev = l.reduce((a, p) => a + p.prevRevenue, 0), sold = l.filter((p) => p.revenue > 0), full = sold.length > 0 && sold.every((p) => p.profit != null), profit = full ? sold.reduce((a, p) => a + p.profit!, 0) : null;
    return { id, name: l[0].category, revenue, prev, orders: oc.get(id) ?? 0, pct: change(revenue, prev), profit, margin: profit != null && revenue ? (profit / revenue) * 100 : null, qtyText: qtyByUnit(sold) };
  }).filter((c) => c.revenue > 0 || c.prev > 0).sort((a, b) => b.revenue - a.revenue);
}
/** "12,5 kg, 34 adet": kg ve gram birlikte kilograma çevrilir, diğer birimler karıştırılmaz. */
export function qtyByUnit(l: { unit: Unit; unit_label: string; qty: number }[]) {
  const m = new Map<string, { unit: Unit; label: string; qty: number }>();
  for (const p of l) { const [unit, q]: [Unit, number] = p.unit === 'gram' ? ['kg', p.qty / 1000] : p.unit === 'ml' ? ['litre', p.qty / 1000] : [p.unit, p.qty]; const k = unit + p.unit_label, o = m.get(k) ?? { unit, label: p.unit_label, qty: 0 }; o.qty += q; m.set(k, o); }
  return [...m.values()].map((x) => fmtQty(Math.round(x.qty * 1000) / 1000, x.unit, x.label)).join(', ');
}
export async function profitSummary(t: Tx, from: string, to: string, f: Filter = {}) {
  const r = (await t.one(`select coalesce(sum(revenue),0)::float8 as revenue, coalesce(sum(cost),0)::float8 as cost, coalesce(sum(costed_revenue),0)::float8 as costed from sales_product_hourly where day between $1 and $2 and ${B(3)}`, [from, to, f.branchId ?? null]))!;
  const tot = await totals(t, from, to, f), ex = (await t.one('select count(*)::int as n, coalesce(sum(amount),0)::float8 as total from finance_entries where kind=\'gider\' and void_at is null and day between $1 and $2', [from, to]))!;
  const full = r.revenue > 0 && r.costed / r.revenue > 0.9999, gross = r.costed > 0 ? r.costed - r.cost : null;
  // Giderler işletme geneline yazıldığı için net kâr şube filtresinde hesaplanmaz.
  return { revenue: r.revenue, coverage: r.revenue ? r.costed / r.revenue : 0, costed: r.costed, gross, margin: gross != null ? (gross / r.costed) * 100 : null, full, expenses: ex.total, expenseCount: ex.n, deliveryFee: tot.delivery_fee, net: full && ex.n > 0 && !f.branchId ? gross! + tot.delivery_fee - ex.total : null };
}

// ───────── Stok ─────────
export const TARGET_DAYS = 14;
export interface StockStat extends ProductStat { perDay: number; daysLeft: number | null; state: 'tukendi' | 'azaldi' | 'yeterli'; fast: boolean; idle: boolean; suggest: number; basis: number }
/** Satış hızı: son 28 gün (ürün daha yeniyse satışta olduğu gün sayısı, en az 7). */
export async function stockStats(t: Tx, f: Filter = {}, now = new Date()): Promise<StockStat[]> {
  const to = today(now), from = addDays(to, -27);
  return (await productStats(t, from, to, f)).filter((p) => p.status === 'active' && p.stock != null).map((p) => {
    const basis = Math.min(28, Math.max(7, p.age + 1)), perDay = p.qty / basis, daysLeft = p.orders >= 3 && perDay > 0 ? p.stock! / perDay : null;
    const need = perDay * TARGET_DAYS - p.stock!, step = p.unit === 'gram' || p.unit === 'ml' ? 100 : p.unit === 'kg' || p.unit === 'litre' ? 0.5 : 1;
    return { ...p, perDay, basis, daysLeft, state: p.stock! <= 0 ? 'tukendi' as const : p.low > 0 && p.stock! < p.low ? 'azaldi' as const : 'yeterli' as const, fast: daysLeft != null && daysLeft <= 7, idle: p.orders === 0 && p.age >= 28,
      suggest: daysLeft != null && daysLeft < TARGET_DAYS && need > 0 ? Math.ceil(need / step) * step : 0 };
  });
}

// ───────── Müşteri ─────────
/** Misafir siparişleri her seferinde yeni kayıt açtığı için müşteri, telefon numarasıyla tekilleştirilir. */
export async function customerStats(t: Tx, from: string, to: string, f: Filter = {}) {
  const base = `with o as (select contact_phone as k, min(id::text) as oid, count(*)::int as n, sum(total)::float8 as total, min(ist_day(created_at)) as first, max(ist_day(created_at)) as last,
    count(*) filter (where ist_day(created_at) between $1 and $2)::int as pn, coalesce(sum(total) filter (where ist_day(created_at) between $1 and $2),0)::float8 as pt from orders where status not in ('iptal','iade') and contact_phone<>'' and ${B(3)} group by 1)`;
  const a = [from, to, f.branchId ?? null];
  const s = (await t.one(`${base} select count(*)::int as total, count(*) filter (where pn>0)::int as active, count(*) filter (where first between $1 and $2)::int as fresh, count(*) filter (where pn>0 and n>1)::int as repeat, coalesce(sum(pn),0)::int as orders, coalesce(sum(pt),0)::float8 as revenue from o`, a))!;
  const top = await t.q(`${base} select o.k as phone, o.pn as n, o.pt as total, o.last, (select contact_name from orders x where x.contact_phone=o.k order by created_at desc limit 1) as name,
    (select i.name from order_items i join orders x on x.id=i.order_id where x.contact_phone=o.k and x.status not in ('iptal','iade') group by i.name order by count(*) desc, i.name limit 1) as favorite from o where pn>0 order by pn desc, pt desc limit 10`, a);
  return { ...s, basket: s.orders ? s.revenue / s.orders : 0, perCustomer: s.active ? s.orders / s.active : 0, repeatRate: s.active ? (s.repeat / s.active) * 100 : 0, top } as any;
}

// ───────── Birlikte alınanlar ─────────
export interface Pair { a: string; b: string; aid: string; bid: string; n: number; lift: number }
export const pairs = async (t: Tx, from: string, to: string, f: Filter = {}): Promise<Pair[]> => t.q<Pair>(`with l as (select distinct o.id as oid, i.product_id as pid from orders o join order_items i on i.tenant_id=o.tenant_id and i.order_id=o.id where o.status not in ('iptal','iade') and i.product_id is not null and o.created_at >= $1::date::timestamp at time zone 'Europe/Istanbul' and o.created_at < ($2::date+1)::timestamp at time zone 'Europe/Istanbul' and ($3::uuid is null or o.branch_id=$3::uuid)),
    tot as (select count(distinct oid)::float8 as n from l), c as (select pid, count(*)::float8 as n from l group by 1)
  select pa.name as a, pb.name as b, pa.id as aid, pb.id as bid, count(*)::int as n, (count(*) * (select n from tot) / (ca.n*cb.n))::float8 as lift from l x join l y on x.oid=y.oid and x.pid<y.pid join c ca on ca.pid=x.pid join c cb on cb.pid=y.pid join products pa on pa.id=x.pid join products pb on pb.id=y.pid
  where pa.status='active' and pb.status='active' group by 1,2,3,4,ca.n,cb.n having count(*) >= greatest(5, (select n from tot)*0.05) and count(*) * (select n from tot) / (ca.n*cb.n) >= 1.2 order by n desc, lift desc limit 5`, [from, to, f.branchId ?? null]);

// ───────── Tahmin ─────────
export interface Forecast { ok: boolean; reason: string; basisFrom: string; basisTo: string; basisDays: number; basisOrders: number; quality: 'sınırlı' | 'orta' | 'iyi'; next7: { total: number; low: number; high: number; days: Point[] }; next30: { total: number; low: number; high: number }; busiest: string[] }
export const MIN_DAYS = 28, MIN_ORDERS = 30;
/** Haftanın günü ortalamaları × sınırlı eğilim. Girdi: dünle biten günlük seri. Yarım kalan bugün hesaba girmez. */
export function forecast(all: Point[], now = new Date()): Forecast {
  const first = all.findIndex((p) => (p.orders ?? 0) > 0), used = first < 0 ? [] : all.slice(Math.max(first, all.length - 84));
  const orders = used.reduce((a, p) => a + (p.orders ?? 0), 0), zero = { total: 0, low: 0, high: 0 };
  const head = { basisFrom: used[0]?.key ?? '', basisTo: used.at(-1)?.key ?? '', basisDays: used.length, basisOrders: orders };
  if (used.length < MIN_DAYS || orders < MIN_ORDERS) return { ...head, ok: false, reason: `Tahmin için en az ${MIN_DAYS} günlük geçmiş ve ${MIN_ORDERS} sipariş gerekir. Şu an ${used.length} gün ve ${orders} sipariş var.`, quality: 'sınırlı', next7: { ...zero, days: [] }, next30: zero, busiest: [] };
  const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  const last28 = mean(used.slice(-28).map((p) => p.revenue)), prior = used.slice(-56, -28);
  // Eğilim tek bir iyi veya kötü haftadan abartılmasın diye ±%15 ile sınırlanır.
  const trend = prior.length === 28 && mean(prior.map((p) => p.revenue)) > 0 ? Math.min(1.15, Math.max(0.85, Math.sqrt(last28 / mean(prior.map((p) => p.revenue))))) : 1;
  const recent = used.slice(-56), overall = mean(recent.map((p) => p.revenue)) || 1, level = last28 * trend;
  const wd = WEEKDAYS.map((_, i) => { const v = recent.filter((p) => weekday(p.key) === i + 1).map((p) => p.revenue); return v.length ? mean(v) / overall : 1; });
  const t0 = today(now), at = (n: number) => { const d = addDays(t0, n); return { d, v: level * wd[weekday(d) - 1] }; };
  const days = Array.from({ length: 7 }, (_, i) => at(i + 1)), m30 = Array.from({ length: 30 }, (_, i) => at(i + 1)).reduce((a, x) => a + x.v, 0), sum7 = days.reduce((a, x) => a + x.v, 0);
  const weeks: number[] = []; for (let i = used.length; i >= 7; i -= 7) weeks.push(used.slice(i - 7, i).reduce((a, p) => a + p.revenue, 0));
  const wm = mean(weeks), cv = wm ? Math.sqrt(mean(weeks.map((w) => (w - wm) ** 2))) / wm : 1, r7 = Math.min(0.9, Math.max(0.1, cv * 1.3)), r30 = Math.min(0.9, Math.max(0.1, cv));
  return { ...head, ok: true, reason: '', quality: used.length >= 84 && orders >= 200 ? 'iyi' : used.length >= 56 && orders >= 80 ? 'orta' : 'sınırlı',
    next7: { total: sum7, low: sum7 * (1 - r7), high: sum7 * (1 + r7), days: days.map((x) => ({ key: x.d, label: fmtDay(x.d, { weekday: 'short', day: 'numeric' }), full: fmtDay(x.d), revenue: x.v, orders: null })) },
    next30: { total: m30, low: m30 * (1 - r30), high: m30 * (1 + r30) }, busiest: [...days].sort((a, b) => b.v - a.v).slice(0, 2).map((x) => fmtDay(x.d, { weekday: 'long', day: 'numeric', month: 'long' })) };
}
export const forecastFrom = async (t: Tx, f: Filter = {}, now = new Date()) => forecast(await dailySeries(t, addDays(today(now), -84), addDays(today(now), -1), f), now);

// ───────── Öneriler ─────────
export interface Tip { kind: 'artan' | 'azalan' | 'stok' | 'birlikte' | 'sepet' | 'saat' | 'durgun' | 'maliyet'; tone: 'iyi' | 'uyari' | 'bilgi'; title: string; text: string; basis: string; href: string; action: string }
const pct = (n: number) => `yüzde ${Math.abs(Math.round(n))}`;
/** Her öneri belirli bir eşiği geçen kayda dayanır ve dayandığı aralığı söyler. Veri yoksa öneri üretilmez. */
export async function tips(t: Tx, f: Filter = {}, now = new Date()): Promise<Tip[]> {
  const to = today(now), y = addDays(to, -1), out: Tip[] = [], range = (a: string, b: string) => `${fmtDay(a, { day: 'numeric', month: 'long' })} – ${fmtDay(b, { day: 'numeric', month: 'long' })} verileri`;
  const firstDay = (await t.one(`select min(day) as d from sales_hourly where ${B(1)}`, [f.branchId ?? null]))?.d as string | null;
  if (!firstDay) return out;
  const hist = daysBetween(firstDay, to), link = (id: string) => `/panel/urunler/${id}`;
  const stock = await stockStats(t, f, now);
  for (const p of stock.filter((s) => s.suggest > 0).sort((a, b) => a.daysLeft! - b.daysLeft!).slice(0, 3))
    out.push({ kind: 'stok', tone: 'uyari', title: `${p.name} ${p.stock! <= 0 ? 'tükendi' : `yaklaşık ${Math.max(1, Math.round(p.daysLeft!))} gün yeter`}`, text: `Günde ortalama ${fmtQty(r3(p.perDay), p.unit, p.unit_label)} satılıyor, stokta ${fmtQty(p.stock!, p.unit, p.unit_label)} var. ${TARGET_DAYS} günlük ihtiyaç için yaklaşık ${fmtQty(r3(p.suggest), p.unit, p.unit_label)} sipariş vermeyi düşünebilirsiniz.`, basis: `Son ${p.basis} günün satış hızı, yaklaşık hesap`, href: `/panel/depo/stok?q=${encodeURIComponent(p.name)}`, action: 'Stoğu aç' });
  if (hist >= 14) {
    const a = addDays(y, -6), w = await productStats(t, a, y, f);
    const up = w.filter((p) => p.status === 'active' && p.orders >= 5 && p.prevQty > 0 && p.pct! >= 20).sort((m, n) => n.revenue - n.prevRevenue - (m.revenue - m.prevRevenue))[0];
    if (up) out.push({ kind: 'artan', tone: 'iyi', title: `${up.name} satışı ${pct(up.pct!)} arttı`, text: `Son 7 günde ${fmtQty(r3(up.qty), up.unit, up.unit_label)} sattınız, önceki 7 günde ${fmtQty(r3(up.prevQty), up.unit, up.unit_label)} satmıştınız. ${up.stock != null ? `Stokta ${fmtQty(up.stock, up.unit, up.unit_label)} var, yeterli mi kontrol edin.` : 'Öne çıkan ürünlere ekleyebilirsiniz.'}`, basis: range(a, y), href: link(up.id), action: 'Ürünü aç' });
  }
  if (hist >= 60) {
    const a = addDays(y, -29), m = await productStats(t, a, y, f);
    const down = m.filter((p) => p.status === 'active' && p.prevRevenue > 0 && p.pct! <= -20 && p.prevQty > 0).sort((p, q) => p.revenue - p.prevRevenue - (q.revenue - q.prevRevenue))[0];
    if (down) out.push({ kind: 'azalan', tone: 'uyari', title: `${down.name} satışı ${pct(down.pct!)} azaldı`, text: `Son 30 günde ${down.qty > 0 ? `${fmtQty(r3(down.qty), down.unit, down.unit_label)} sattınız` : 'hiç satılmadı'}, önceki 30 günde ${fmtQty(r3(down.prevQty), down.unit, down.unit_label)} satmıştınız. ${down.stock === 0 ? 'Ürün stokta görünmüyor; düşüşün sebebi bu olabilir.' : 'Fiyatını, fotoğrafını ve açıklamasını gözden geçirin.'}`, basis: range(a, y), href: link(down.id), action: 'Ürünü aç' });
  }
  if (hist >= 30) {
    const a = addDays(y, -29), idle = (await productStats(t, a, y, f)).filter((p) => p.status === 'active' && p.qty === 0 && p.age >= 30 && p.prevQty === 0);
    if (idle.length) out.push({ kind: 'durgun', tone: 'bilgi', title: idle.length === 1 ? `${idle[0].name} 30 gündür satılmadı` : `${idle.length} ürün 30 gündür satılmadı`, text: `${idle.slice(0, 3).map((p) => p.name).join(', ')}${idle.length > 3 ? ' ve diğerleri' : ''}. Fiyat, stok, görünürlük ve fotoğrafı kontrol edin.`, basis: range(a, y), href: idle.length === 1 ? link(idle[0].id) : '/panel/istatistik/urunler?sirala=durgun', action: idle.length === 1 ? 'Ürünü aç' : 'Listeyi aç' });
    const ps = await pairs(t, addDays(y, -59), y, f);
    if (ps[0]) out.push({ kind: 'birlikte', tone: 'iyi', title: `${ps[0].a} ve ${ps[0].b} birlikte alınıyor`, text: `Bu iki ürün ${ps[0].n} siparişte yan yana. İkisini kapsayan bir kampanya veya hazır paket düşünebilirsiniz.`, basis: range(firstDay > addDays(y, -59) ? firstDay : addDays(y, -59), y), href: '/panel/kampanyalar', action: 'Kampanya oluştur' });
    const tot = await totals(t, a, y, f), zone = await t.one(`select min(free_over)::int as n from delivery_zones where active and free_over is not null and ${B(1)}`, [f.branchId ?? null]);
    if (tot.orders >= 20) {
      const top = (await categoryStats(t, a, y, f))[0];
      if (zone?.n && tot.basket < zone.n && tot.basket > zone.n * 0.4) out.push({ kind: 'sepet', tone: 'bilgi', title: `Ortalama sepet ${money(Math.round(tot.basket))}`, text: `Ücretsiz teslimat sınırınız ${money(zone.n)}. Aradaki ${money(Math.round(zone.n - tot.basket))} farkı kapatacak${top ? ` ve ${top.name.toLocaleLowerCase('tr')} ürünlerini bir araya getiren` : ''} bir paket sepeti büyütebilir.`, basis: range(a, y), href: top?.id ? `/panel/urunler?kategori=${top.id}` : '/panel/urunler', action: 'Ürünleri aç' });
      const h = await hourlySeries(t, a, y, f); let best = 0, bi = 0;
      for (let i = 0; i < 22; i++) { const s = h[i].orders! + h[i + 1].orders! + h[i + 2].orders!; if (s > best) { best = s; bi = i; } }
      if (best / tot.orders >= 0.3) out.push({ kind: 'saat', tone: 'bilgi', title: `Siparişler ${h[bi].label}.00–${String(bi + 3).padStart(2, '0')}.00 arasında yoğun`, text: `Son 30 günde siparişlerin ${pct((best / tot.orders) * 100)} kadarı bu üç saatte geldi. Ürün ve personel hazırlığını bu saatlerden önce tamamlayın.`, basis: range(a, y), href: '/panel/istatistik#yogunluk', action: 'Yoğunluğu gör' });
    }
  }
  const sold = (await productStats(t, addDays(to, -29), to, f)).filter((p) => p.revenue > 0), noCost = sold.filter((p) => p.unitCost == null && p.status === 'active').sort((a, b) => b.revenue - a.revenue);
  if (noCost.length) out.push({ kind: 'maliyet', tone: 'bilgi', title: `${noCost.length} ürünün alış fiyatı girilmemiş`, text: `${noCost[0].name} gibi ürünlerde brüt kâr hesaplanamıyor. Alış fiyatını girdiğinizde sonraki siparişlerden itibaren kârlılığı görürsünüz.`, basis: 'Son 30 günde satılan ürünler', href: link(noCost[0].id), action: 'Alış fiyatı gir' });
  return out;
}
const r3 = (n: number) => Math.round(n * 1000) / 1000;

// ───────── Yönetici özeti ve dönem raporu ─────────
export function greeting(now = new Date()) { const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Europe/Istanbul' }).format(now)); return h >= 5 && h < 12 ? 'Günaydın' : h >= 12 && h < 18 ? 'İyi günler' : 'İyi akşamlar'; }
export async function briefing(t: Tx, f: Filter = {}, now = new Date()): Promise<string[]> {
  const c = await comparison(t, 'bugun', now, f), low = (await stockStats(t, f, now)).filter((s) => s.state !== 'yeterli'), out: string[] = [];
  if (c.cur.orders) {
    out.push(`Bugün ${c.cur.orders} sipariş aldınız, satış tutarınız ${money(c.cur.revenue)}.`);
    if (c.pct != null) out.push(Math.round(c.pct) === 0 ? 'Dün aynı saatteki satışla aynı düzeydesiniz.' : `Dün aynı saate göre satışınız ${pct(c.pct)} ${c.pct > 0 ? 'arttı' : 'azaldı'}.`);
    const top = sortProducts(await productStats(t, c.from, c.to, f), 'ciro')[0];
    if (top?.revenue) out.push(`En çok gelir getiren ürününüz ${top.name}.`);
  } else out.push('Bugün henüz sipariş gelmedi.');
  if (low.length) out.push(low.length === 1 ? `${low[0].name} stoğu ${low[0].state === 'tukendi' ? 'tükendi' : 'azaldı'}.` : `${low.length} ürünün stoğu azaldı veya tükendi.`);
  return out;
}
export async function buildReport(t: Tx, kind: 'gunluk' | 'haftalik', end: string, f: Filter = {}, now = new Date()) {
  const len = kind === 'gunluk' ? 1 : 7, from = addDays(end, 1 - len), prevTo = addDays(from, -1), prevFrom = addDays(prevTo, 1 - len);
  const [cur, prev, ps, cats, stock] = [await totals(t, from, end, f), await totals(t, prevFrom, prevTo, f), await productStats(t, from, end, f), await categoryStats(t, from, end, f), await stockStats(t, f, now)];
  const row = (p: ProductStat) => ({ id: p.id, name: p.name, qty: fmtQty(r3(p.qty), p.unit, p.unit_label), revenue: Math.round(p.revenue), orders: p.orders, pct: p.pct });
  const events: string[] = [], peak = (await hourlySeries(t, from, end, f)).sort((a, b) => b.orders! - a.orders!)[0], p = change(cur.revenue, prev.revenue);
  if (p != null && Math.abs(p) >= 10) events.push(`Ciro ${kind === 'gunluk' ? 'önceki güne' : 'önceki haftaya'} göre ${pct(p)} ${p > 0 ? 'arttı' : 'azaldı'}.`);
  if (peak?.orders) events.push(`En yoğun saat ${peak.label}.00, ${peak.orders} sipariş.`);
  if (cur.cancelled) events.push(`${cur.cancelled} sipariş iptal edildi, tutarı ${money(cur.cancelled_total)}.`);
  if (cur.returned) events.push(`${cur.returned} sipariş iade edildi, tutarı ${money(cur.returned_total)}.`);
  const customers = (await t.one(`select count(distinct contact_phone)::int n from orders where status not in ('iptal','iade') and contact_phone<>'' and ist_day(created_at) between $1 and $2 and ${B(3)}`, [from, end, f.branchId ?? null]))!.n;
  const best = kind === 'haftalik' ? (await dailySeries(t, from, end, f)).filter((x) => x.revenue > 0).sort((a, b) => b.revenue - a.revenue)[0] : undefined;
  return { kind, from, to: end, prevFrom, prevTo, cur, prev, pct: p, events, customers, bestDay: best ? { day: best.key, revenue: Math.round(best.revenue) } : null, top: sortProducts(ps, 'ciro').filter((x) => x.revenue > 0).slice(0, 5).map(row), categories: cats.slice(0, 5).map((c) => ({ name: c.name, revenue: Math.round(c.revenue), pct: c.pct })),
    falling: kind === 'haftalik' ? sortProducts(ps, 'dusen').filter((x) => x.prevQty > 0).slice(0, 5).map(row) : [], stock: stock.filter((s) => s.state !== 'yeterli' || s.fast).slice(0, 10).map((s) => ({ id: s.id, name: s.name, stock: fmtQty(s.stock!, s.unit, s.unit_label), state: s.state, days: s.daysLeft })), tips: kind === 'haftalik' ? await tips(t, f, now) : [] };
}
export type Report = Awaited<ReturnType<typeof buildReport>>;
/** Bitmiş dönemin raporunu bir kez üretip saklar; aynı dönem ikinci kez oluşturulmaz. */
export async function storedReport(t: Tx, tenantId: string, kind: 'gunluk' | 'haftalik', end: string): Promise<{ report: Report; created: boolean }> {
  const from = kind === 'gunluk' ? end : addDays(end, -6), old = await t.one('select data from business_reports where kind=$1 and period_start=$2', [kind, from]);
  if (old) return { report: old.data, created: false };
  await refresh(t, tenantId);
  const report = await buildReport(t, kind, end), ins = await t.one('insert into business_reports(tenant_id,kind,period_start,period_end,data) values ($1,$2,$3,$4,$5) on conflict do nothing returning id', [tenantId, kind, from, end, JSON.stringify(report)]);
  return { report, created: !!ins };
}
