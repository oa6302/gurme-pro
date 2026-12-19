import type { Tx } from './db';

/** Sekmeler. Anahtarlar eski bağlantılarla aynıdır (?d=yeni, ?d=odeme ...). */
export const TABS: { key: string; label: string; group: 'ana' | 'odeme'; where: string; empty: [string, string] }[] = [
  { key: '', label: 'Açık siparişler', group: 'ana', where: `o.status in ('alindi','onaylandi','hazirlaniyor','yolda') and o.pay_due_at is null`, empty: ['Açık sipariş bulunmuyor.', 'Yeni siparişler geldiğinde burada görünür.'] },
  { key: 'yeni', label: 'Yeni', group: 'ana', where: `o.status='alindi' and o.pay_due_at is null`, empty: ['Yeni sipariş bulunmuyor.', 'Onay bekleyen siparişler burada görünür.'] },
  { key: 'hazirlik', label: 'Hazırlanıyor', group: 'ana', where: `o.status in ('onaylandi','hazirlaniyor')`, empty: ['Hazırlık aşamasında sipariş bulunmuyor.', 'Onayladığınız siparişler hazırlanırken burada görünür.'] },
  { key: 'yolda', label: 'Hazır / yolda', group: 'ana', where: `o.status='yolda'`, empty: ['Teslimatta veya teslim alınmayı bekleyen sipariş yok.', 'Kuryeye verilen, gel-al için hazır ve servise hazır siparişler burada görünür.'] },
  { key: 'tamam', label: 'Tamamlananlar', group: 'ana', where: `o.status='tamamlandi'`, empty: ['Tamamlanan sipariş bulunmuyor.', 'Teslim edilen siparişler burada listelenir.'] },
  { key: 'iptal', label: 'İptal ve iade', group: 'ana', where: `o.status in ('iptal','iade')`, empty: ['İptal veya iade edilen sipariş yok.', 'İptal edilen siparişler kayıtlarıyla birlikte burada saklanır.'] },
  { key: 'odeme', label: 'Ödeme bekleyenler', group: 'odeme', where: `o.pay_status in ('bekliyor','basarisiz','kismi') and o.status not in ('iptal','iade')`, empty: ['Bekleyen ödeme bulunmuyor.', 'Kapıda, gel-alda veya havaleyle ödenecek siparişler tahsil edilene kadar burada görünür.'] },
  { key: 'dekont', label: 'Dekont onayı', group: 'odeme', where: `exists (select 1 from payment_receipts r where r.order_id=o.id and r.status='bekliyor')`, empty: ['Onay bekleyen dekont bulunmuyor.', 'Müşteriler havale dekontu yüklediğinde burada onaylarsınız.'] },
  { key: 'paraiade', label: 'İade bekleyenler', group: 'odeme', where: `o.pay_status='iade_bekliyor'`, empty: ['Bekleyen iade talebi bulunmuyor.', 'Parası iade edilecek siparişler burada görünür.'] },
  { key: 'iadeler', label: 'İade geçmişi', group: 'odeme', where: `o.pay_status='iade' or o.status='iade'`, empty: ['İade geçmişi boş.', 'Tamamlanan para iadeleri burada listelenir.'] },
];
export const TYPES: Record<string, string> = { delivery: 'Paket servis', pickup: 'Gel-al', masa: 'Masada servis' };
export const PAYS: Record<string, string> = { bekliyor: 'Ödeme bekliyor', odendi: 'Ödendi', kismi: 'Kısmi ödendi', basarisiz: 'Başarısız', iade_bekliyor: 'İade bekliyor', iade: 'İade edildi' };

export type ListQuery = { tab?: string; q?: string; from?: string | null; to?: string | null; type?: string | null; pay?: string | null; courier?: 'yok' | null; min?: number | null; max?: number | null; page?: number; branchId: string | null; canSeePhone: boolean };
const D = /^\d{4}-\d{2}-\d{2}$/;
/** İstanbul gününe göre (oluşturma zamanı). */
const DAY = `(o.created_at at time zone 'Europe/Istanbul')::date`;

/** Süzgeç koşulları ve parametreleri. Arama, telefonu yalnızca müşteri bilgisini görme yetkisi olana açar. */
function filters(q: ListQuery, base: string) {
  const p: unknown[] = [], w: string[] = [base], add = (v: unknown) => (p.push(v), `$${p.length}`);
  w.push(`(${add(q.branchId)}::uuid is null or o.branch_id=$${p.length}::uuid)`);
  if (q.from && D.test(q.from)) w.push(`${DAY} >= ${add(q.from)}::date`);
  if (q.to && D.test(q.to)) w.push(`${DAY} <= ${add(q.to)}::date`);
  if (q.type && TYPES[q.type]) w.push(`o.method=${add(q.type)}`);
  if (q.pay && PAYS[q.pay]) w.push(`o.pay_status=${add(q.pay)}`);
  if (q.courier === 'yok') w.push(`o.method='delivery' and o.status in ('alindi','onaylandi','hazirlaniyor') and not exists (select 1 from courier_assignments a where a.order_id=o.id and a.status not in ('iptal','basarisiz'))`);
  if (q.min != null) w.push(`o.total >= ${add(q.min)}`); if (q.max != null) w.push(`o.total <= ${add(q.max)}`);
  const s = (q.q ?? '').trim().replace(/^#/, '');
  if (s) { const v = add(s); w.push(`(o.order_no::text=${v} or position(tr_fold(${v}) in tr_fold(o.contact_name))>0${q.canSeePhone ? ` or (length(regexp_replace(${v},'\\D','','g'))>=4 and position(regexp_replace(${v},'\\D','','g') in regexp_replace(o.contact_phone,'\\D','','g'))>0)` : ''} or exists (select 1 from order_items i where i.order_id=o.id and position(tr_fold(${v}) in tr_fold(i.name))>0) or exists (select 1 from table_orders x join dining_tables d on d.id=x.table_id where x.id=o.table_order_id and position(tr_fold(${v}) in tr_fold(d.name))>0))`); }
  return { where: w.join(' and '), p };
}

export async function listOrders(t: Tx, q: ListQuery) {
  const tab = TABS.find((x) => x.key === (q.tab ?? '')) ?? TABS[0], searching = !!(q.q ?? '').trim();
  const f = filters(q, searching ? 'true' : tab.where), page = Math.max(0, q.page ?? 0);
  const order = ['tamam', 'iptal', 'iadeler'].includes(tab.key) || searching ? 'o.created_at desc' : `o.status='alindi' desc, o.delivery_date, o.slot_start, o.order_no`;
  const rows = await t.q(`select o.*, b.name as branch, (select count(*)::int from order_items i where i.order_id=o.id) as items, d.name as table_name,
      (select c.name from courier_assignments a join couriers c on c.id=a.courier_id where a.order_id=o.id and a.status not in ('iptal','basarisiz') order by a.assigned_at desc limit 1) as courier
    from orders o join branches b on b.id=o.branch_id left join table_orders x on x.id=o.table_order_id left join dining_tables d on d.id=x.table_id
    where ${f.where} order by ${order} limit 51 offset ${page * 50}`, f.p);
  return { tab, rows: rows.slice(0, 50) as Record<string, any>[], more: rows.length > 50, page, searching };
}

/** Özet sayılar. Durum ve ödeme sayaçları ayrı hesaplanır: aynı sipariş hem "hazırlanıyor" hem "ödeme bekliyor" olabilir.
    Tarih seçilmemişse açık işler bütün zamanlardan, tamamlanan ve iptaller bugünden sayılır. */
export async function orderSummary(t: Tx, q: Pick<ListQuery, 'branchId' | 'from' | 'to'>) {
  const dated = !!(q.from || q.to), f = filters({ ...q, canSeePhone: false }, 'true'), done = dated ? 'true' : `${DAY} = (now() at time zone 'Europe/Istanbul')::date`;
  return (await t.one<Record<string, number>>(`select
      count(*) filter (where o.status in ('alindi','onaylandi','hazirlaniyor','yolda') and o.pay_due_at is null)::int as acik,
      count(*) filter (where o.status='alindi' and o.pay_due_at is null)::int as yeni,
      count(*) filter (where o.status in ('onaylandi','hazirlaniyor'))::int as hazirlik,
      count(*) filter (where o.status='yolda')::int as yolda,
      count(*) filter (where o.pay_status in ('bekliyor','basarisiz','kismi') and o.status not in ('iptal','iade'))::int as odeme,
      count(*) filter (where o.status='tamamlandi' and ${done})::int as tamam,
      count(*) filter (where o.status in ('iptal','iade') and ${done})::int as iptal,
      count(*) filter (where o.method='delivery' and o.status in ('alindi','onaylandi','hazirlaniyor') and not exists (select 1 from courier_assignments a where a.order_id=o.id and a.status not in ('iptal','basarisiz')))::int as kuryesiz
    from orders o where ${f.where}`, f.p))!;
}

/** Dışa aktarma için listedeki bütün siparişler (en çok 2000). Kişisel bilgi dosyaya hiç yazılmaz. */
export async function exportOrders(t: Tx, q: ListQuery) {
  const all: Record<string, any>[] = []; for (let page = 0; page < 40; page++) { const r = await listOrders(t, { ...q, page }); all.push(...r.rows); if (!r.more) break; }
  return all;
}
