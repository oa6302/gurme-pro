// Mutfak ekranı, masalar, adisyon ve rezervasyon.
import { AppError, isUuid, type Tx } from './db';
import { newToken } from './crypto';
import { emitBusiness } from './notify';
import type { Actor, CartLine } from './orders';
import { fmtDay, PAY_IN, today } from '@/lib/domain';

// ───────── Mutfak fişi ─────────
/** Siparişin mutfakta yapılacak satırları. Menü, içindekilere ayrılır; her satır kategorisinin istasyonuna düşer. */
export async function fireKitchen(t: Tx, tenantId: string, orderId: string, items: { itemId: string; line: CartLine }[]) {
  const st = new Map((await t.q('select c.id, coalesce(c.station_id, k.station_id) as s from categories c left join categories k on k.id=c.parent_id')).map((c) => [c.id, c.s])); let pos = 0;
  const put = (x: { itemId: string; cat: string | null; name: string; detail: string; note: string; prep: string; qty: number; unit: string; label: string }) => t.q('insert into kitchen_order_items(tenant_id,order_id,order_item_id,station_id,name,detail,note,prep_note,qty,unit,unit_label,position) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', [tenantId, orderId, x.itemId, (x.cat && st.get(x.cat)) || null, x.name, x.detail, x.note, x.prep, x.qty, x.unit, x.label, pos++]);
  for (const { itemId, line: l } of items) {
    const p = l.product, name = p.name + (l.variantName ? `, ${l.variantName}` : '');
    if (p.kind !== 'menu') { await put({ itemId, cat: p.category_id, name, detail: l.optionsText, note: l.note, prep: p.prep_note, qty: l.qty, unit: p.unit, label: p.unit_label }); continue; }
    const notes = new Map((await t.q('select id, prep_note from products where id=any($1::uuid[])', [p.menu.map((m) => m.productId)])).map((r) => [r.id, r.prep_note]));
    for (const m of p.menu) await put({ itemId, cat: m.categoryId, name: m.name, detail: [p.name, l.optionsText].filter(Boolean).join('. '), note: l.note, prep: notes.get(m.productId) ?? '', qty: Math.round(m.qty * l.qty * 1000) / 1000, unit: m.unit, label: m.unitLabel });
    // Menüde seçilen ürün (ör. içecek seçimi: ayran) kendi istasyonuna ayrı satır olarak gider.
    for (const o of l.options.filter((x) => x.productId)) { const r = await t.one('select name, unit, unit_label, category_id, kind from products where id=$1', [o.productId]); if (r?.kind === 'urun') await put({ itemId, cat: r.category_id, name: r.name, detail: p.name, note: '', prep: '', qty: Math.round(o.qty! * l.qty * 1000) / 1000, unit: r.unit, label: r.unit_label }); }
  }
}
export interface Ticket { id: string; order_no: number; status: string; method: string; asap: boolean; slot_label: string; slot_start: string; delivery_date: string; created_at: Date; ready_at: Date | null; note: string; allergy_note: string; packaging: string[]; contact_name: string; table: string | null; total: number; items: { id: string; name: string; detail: string; note: string; prep_note: string; qty: number; unit: any; unit_label: string; status: string; station: string | null }[]; courier: string | null }
/** station verilirse yalnızca o istasyonun satırları ve o satırları olan siparişler döner. Ertesi günün siparişleri mutfak ekranına düşmez. */
export async function tickets(t: Tx, o: { branchId: string | null; station: string | null; now?: Date }): Promise<Ticket[]> {
  return t.q<Ticket>(`select o.id, o.order_no, o.status, o.method, o.asap, o.slot_label, o.slot_start, o.delivery_date, o.created_at, o.ready_at, o.note, o.allergy_note, o.packaging, o.contact_name, o.total, d.name as table,
      (select c.name from courier_assignments a join couriers c on c.id=a.courier_id where a.order_id=o.id order by a.assigned_at desc limit 1) as courier,
      (select json_agg(json_build_object('id',k.id,'name',k.name,'detail',k.detail,'note',k.note,'prep_note',k.prep_note,'qty',k.qty::float8,'unit',k.unit,'unit_label',k.unit_label,'status',k.status,'station',s.name) order by k.position) from kitchen_order_items k left join preparation_stations s on s.id=k.station_id where k.order_id=o.id and ($2::uuid is null or k.station_id=$2::uuid)) as items
    from orders o left join table_orders b on b.id=o.table_order_id left join dining_tables d on d.id=b.table_id
    where o.status in ('alindi','onaylandi','hazirlaniyor','yolda') and o.delivery_date<=$3 and (o.status<>'yolda' or o.method<>'delivery') and ($1::uuid is null or o.branch_id=$1::uuid) and exists (select 1 from kitchen_order_items k where k.order_id=o.id and ($2::uuid is null or k.station_id=$2::uuid))
    order by o.delivery_date, case when o.method='masa' or o.asap then to_char(o.created_at at time zone 'Europe/Istanbul','HH24:MI') else o.slot_start end, o.order_no limit 200`, [o.branchId, o.station, today(o.now)]);
}
async function ticketOrder(t: Tx, id: string, a: Actor, station: string | null) {
  const o = isUuid(id) ? await t.one('select * from orders where id=$1 for update', [id]) : undefined;
  if (!o || (a.branchId && o.branch_id !== a.branchId) || (station && !(await t.one('select 1 from kitchen_order_items where order_id=$1 and station_id=$2', [id, station])))) throw new AppError('Sipariş bulunamadı.');
  return o;
}
/** basla: yeni siparişi onaylar ve hazırlığa alır (malzeme bu anda stoktan düşer). hazir: istasyonun satırlarını bitirir; son satır bitince sipariş hazır olur. */
export async function kitchenStep(t: Tx, tenantId: string, orderId: string, act: 'onayla' | 'basla' | 'hazir' | 'teslim', a: Actor, station: string | null = null) {
  const { setStatus } = await import('./orders'), o = await ticketOrder(t, orderId, a, station);
  if (act === 'onayla') { await setStatus(t, tenantId, orderId, 'onaylandi', a); return; }
  if (act === 'basla') { if (o.status === 'alindi') await setStatus(t, tenantId, orderId, 'onaylandi', a); await setStatus(t, tenantId, orderId, 'hazirlaniyor', a); return; }
  if (act === 'teslim') { if (o.method !== 'pickup' || o.status !== 'yolda') throw new AppError('Yalnızca teslim alınmayı bekleyen gel-al siparişi teslim edilebilir.'); await setStatus(t, tenantId, orderId, 'tamamlandi', a); return; }
  if (o.status !== 'hazirlaniyor') throw new AppError('Önce hazırlığı başlatın.');
  await t.q(`update kitchen_order_items set status='hazir', done_at=now(), done_by=$3 where order_id=$1 and status<>'hazir' and ($2::uuid is null or station_id=$2::uuid)`, [orderId, station, a.name]);
  await finish(t, tenantId, o, a);
}
export async function kitchenItem(t: Tx, tenantId: string, itemId: string, done: boolean, a: Actor, station: string | null = null) {
  const k = isUuid(itemId) ? await t.one('select order_id, station_id from kitchen_order_items where id=$1', [itemId]) : undefined; if (!k || (station && k.station_id !== station)) throw new AppError('Satır bulunamadı.');
  const o = await ticketOrder(t, k.order_id, a, station); if (o.status !== 'hazirlaniyor') throw new AppError(o.status === 'yolda' ? 'Bu sipariş hazır olarak bildirildi.' : 'Önce hazırlığı başlatın.');
  await t.q(`update kitchen_order_items set status=case when $2 then 'hazir' else 'bekliyor' end, done_at=case when $2 then now() end, done_by=$3 where id=$1`, [itemId, done, a.name]);
  if (done) await finish(t, tenantId, o, a); else await t.q('update orders set ready_at=null where id=$1', [o.id]);
}
/** Bütün istasyonlar bitince: gel-al ve masa siparişi "hazır" durumuna geçer, teslimat siparişi kurye bekler. */
async function finish(t: Tx, tenantId: string, o: any, a: Actor) {
  if (await t.one(`select 1 from kitchen_order_items where order_id=$1 and status<>'hazir'`, [o.id]) || o.ready_at) return;
  await t.q('update orders set ready_at=now() where id=$1', [o.id]);
  if (o.method !== 'delivery') await (await import('./orders')).setStatus(t, tenantId, o.id, 'yolda', a);
  else await emitBusiness(t, tenantId, { type: 'yeni_siparis', key: `siparis:${o.id}:hazir`, title: `#${o.order_no} hazır`, body: 'Mutfak bitirdi, kurye bekliyor.', link: `/panel/siparisler/${o.id}`, branchId: o.branch_id, orderId: o.id });
}
export const stageName = (o: { status: string; method: string; ready_at: Date | null }) => o.status === 'alindi' ? 'Yeni sipariş' : o.status === 'onaylandi' ? 'Onaylandı' : o.status === 'hazirlaniyor' ? (o.ready_at ? 'Kurye bekliyor' : 'Hazırlanıyor') : o.method === 'masa' ? 'Servise hazır' : 'Teslim alınmayı bekliyor';

// ───────── Masa ve adisyon ─────────
export async function saveTable(t: Tx, tenantId: string, i: { id?: string | null; branchId: string; name: string; area: string; seats: number; active: boolean }) {
  if (!i.name.trim()) throw new AppError('Masa adını veya numarasını yazın.'); if (!(await t.one('select 1 from branches where id=$1', [i.branchId]))) throw new AppError('Şube bulunamadı.');
  if (i.id) { if (!i.active && (await t.one(`select 1 from table_orders where table_id=$1 and status='acik'`, [i.id]))) throw new AppError('Masada açık adisyon var. Önce hesabı kapatın.'); await t.q('update dining_tables set name=$2,area=$3,seats=$4,active=$5 where id=$1', [i.id, i.name.trim(), i.area, i.seats, i.active]); return i.id; }
  return (await t.one('insert into dining_tables(tenant_id,branch_id,name,area,seats,token,position) values ($1,$2,$3,$4,$5,$6,(select count(*) from dining_tables)) returning id', [tenantId, i.branchId, i.name.trim(), i.area, i.seats, newToken().slice(0, 22)]))!.id as string;
}
export const tableByToken = (t: Tx, token: string) => t.one(`select d.* from dining_tables d join branches b on b.id=d.branch_id where d.token=$1 and d.active and b.active and b.dine_in`, [token]);
export async function openTab(t: Tx, tenantId: string, i: { tableId: string; branchId?: string; people?: number | null; by: string }) {
  const d = isUuid(i.tableId) ? await t.one('select d.*, b.dine_in from dining_tables d join branches b on b.id=d.branch_id where d.id=$1 and d.active for update of d', [i.tableId]) : undefined;
  if (!d || !d.dine_in || (i.branchId && d.branch_id !== i.branchId)) throw new AppError('Masa bulunamadı. Masadaki karekodu yeniden okutun.');
  const people = i.people && Number.isInteger(i.people) && i.people > 0 && i.people <= 200 ? i.people : null, cur = await t.one(`select * from table_orders where table_id=$1 and status='acik'`, [d.id]);
  if (cur) { if (people && !cur.people) await t.q('update table_orders set people=$2 where id=$1', [cur.id, people]); return { id: cur.id as string, table: d.name as string }; }
  await t.q('select pg_advisory_xact_lock(hashtext($1))', ['adisyon' + tenantId]);
  const r = (await t.one('insert into table_orders(tenant_id,no,branch_id,table_id,people,opened_by) values ($1,(select coalesce(max(no),0)+1 from table_orders),$2,$3,$4,$5) returning id', [tenantId, d.branch_id, d.id, people, i.by]))!;
  return { id: r.id as string, table: d.name as string };
}
/** Hesap kapatma: bütün siparişler servis edilmiş olmalı; ödeme siparişlerin her birine yazılır, toplam değişmez. */
export async function closeTab(t: Tx, tenantId: string, id: string, pay: string, a: Actor) {
  const b = isUuid(id) ? await t.one('select b.*, d.name as table from table_orders b join dining_tables d on d.id=b.table_id where b.id=$1 for update of b', [id]) : undefined; if (!b || (a.branchId && b.branch_id !== a.branchId)) throw new AppError('Adisyon bulunamadı.'); if (b.status !== 'acik') throw new AppError('Bu hesap zaten kapatılmış.');
  if (!PAY_IN[pay] || pay === 'masada') throw new AppError('Ödemenin nasıl alındığını seçin.');
  const os = await t.q(`select id, order_no, status, total, pay_status from orders where table_order_id=$1 and status not in ('iptal','iade') order by order_no for update`, [id]), open = os.filter((o) => !['yolda', 'tamamlandi'].includes(o.status));
  if (open.length) throw new AppError(`${open.map((o) => `#${o.order_no}`).join(', ')} henüz servise hazır değil. Önce siparişi bitirin veya iptal edin.`);
  const { setStatus } = await import('./orders'); let sum = 0;
  for (const o of os) { sum += o.total; if (o.pay_status !== 'odendi') { await t.q(`update orders set pay_method=$2, pay_status='odendi' where id=$1`, [o.id, pay]); await t.q(`update payments set method=$2, status='odendi', amount=$3 where order_id=$1`, [o.id, pay, o.total]); await t.q(`insert into order_events(tenant_id,order_id,kind,actor) values ($1,$2,'odendi',$3)`, [tenantId, o.id, a.name]); } if (o.status === 'yolda') await setStatus(t, tenantId, o.id, 'tamamlandi', a); }
  await t.q(`update table_orders set status='kapali', pay_method=$2, closed_by=$3, closed_at=now() where id=$1`, [id, os.length ? pay : null, a.name]); return sum;
}
export async function moveTab(t: Tx, id: string, tableId: string, a: Actor) {
  const b = isUuid(id) ? await t.one(`select * from table_orders where id=$1 and status='acik' for update`, [id]) : undefined, d = isUuid(tableId) ? await t.one('select * from dining_tables where id=$1 and active for update', [tableId]) : undefined; if (!b || !d || d.branch_id !== b.branch_id || (a.branchId && b.branch_id !== a.branchId)) throw new AppError('Masa bulunamadı.');
  if (await t.one(`select 1 from table_orders where table_id=$1 and status='acik'`, [tableId])) throw new AppError(`${d.name} dolu.`); await t.q('update table_orders set table_id=$2 where id=$1', [id, tableId]); await t.q(`update orders set slot_label=$2 where table_order_id=$1`, [id, d.name]);
}
export const floor = (t: Tx, branchId: string | null) => t.q(`select d.*, s.name as branch, b.id as tab, b.no, b.people, b.opened_at, coalesce(x.n,0)::int as orders, coalesce(x.total,0)::int as total, coalesce(x.wait,0)::int as wait, coalesce(x.ready,0)::int as ready from dining_tables d join branches s on s.id=d.branch_id left join table_orders b on b.table_id=d.id and b.status='acik'
  left join lateral (select count(*) as n, sum(total) as total, count(*) filter (where status='alindi') as wait, count(*) filter (where status='yolda') as ready from orders o where o.table_order_id=b.id and o.status not in ('iptal','iade')) x on true where d.active and ($1::uuid is null or d.branch_id=$1::uuid) order by s.is_main desc, d.area, d.position, d.name`, [branchId]);

// ───────── Rezervasyon ─────────
export const RES: Record<string, { name: string; tone: string }> = { bekliyor: { name: 'Yanıt bekliyor', tone: 'red' }, onaylandi: { name: 'Onaylandı', tone: 'green' }, reddedildi: { name: 'Reddedildi', tone: 'gray' }, geldi: { name: 'Geldi', tone: 'navy' }, iptal: { name: 'İptal edildi', tone: 'gray' } };
export async function book(t: Tx, tenantId: string, i: { branchId: string; name: string; phone: string; day: string; time: string; people: number; note: string }, now = new Date()) {
  const s = await t.one('select reservations, max_days from tenant_settings'), { normPhone } = await import('./orders'), phone = normPhone(i.phone); if (!s?.reservations) throw new AppError('Bu işletme rezervasyon almıyor.');
  if (i.name.trim().length < 3) throw new AppError('Adınızı ve soyadınızı yazın.'); if (!phone) throw new AppError('Telefon numarasını kontrol edin. Örnek: 0532 123 45 67'); if (!/^\d{4}-\d\d-\d\d$/.test(i.day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(i.time)) throw new AppError('Gün ve saati seçin.');
  if (new Date(`${i.day}T${i.time}:00+03:00`).getTime() <= now.getTime()) throw new AppError('Geçmiş bir saat seçtiniz.'); if (!Number.isInteger(i.people) || i.people < 1 || i.people > 200) throw new AppError('Kişi sayısını yazın.');
  const b = await t.one('select id from branches where id=$1 and active and dine_in', [i.branchId]); if (!b) throw new AppError('Şube bulunamadı.');
  const r = (await t.one('insert into table_reservations(tenant_id,branch_id,name,phone,day,time,people,note,token) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id, token', [tenantId, b.id, i.name.trim(), phone, i.day, i.time, i.people, i.note.slice(0, 300), newToken()]))!;
  await emitBusiness(t, tenantId, { type: 'yeni_siparis', key: `rezervasyon:${r.id}`, title: `Rezervasyon isteği: ${fmtDay(i.day, { day: 'numeric', month: 'long' })} ${i.time}`, body: `${i.name.trim()}, ${i.people} kişi.`, safe: `${i.people} kişi için rezervasyon isteği.`, link: '/panel/masalar/rezervasyon', branchId: b.id }); return r.token as string;
}
export async function decideBooking(t: Tx, id: string, to: string, tableId: string | null, a: Actor) {
  const r = isUuid(id) ? await t.one('select * from table_reservations where id=$1 for update', [id]) : undefined; if (!r || (a.branchId && r.branch_id !== a.branchId)) throw new AppError('Rezervasyon bulunamadı.');
  const ok: Record<string, string[]> = { bekliyor: ['onaylandi', 'reddedildi', 'iptal'], onaylandi: ['geldi', 'iptal'] }; if (!ok[r.status]?.includes(to)) throw new AppError('Bu rezervasyonun durumu değiştirilemez.');
  if (tableId) { const d = await t.one('select name, seats from dining_tables where id=$1 and branch_id=$2 and active', [tableId, r.branch_id]); if (!d) throw new AppError('Masa bulunamadı.'); if (to === 'onaylandi' && (await t.one(`select 1 from table_reservations where table_id=$1 and day=$2 and status='onaylandi' and id<>$3 and abs(extract(epoch from (time::time-$4::time)))<5400`, [tableId, r.day, id, r.time]))) throw new AppError(`${d.name} için aynı saatlerde onaylı rezervasyon var.`); }
  await t.q('update table_reservations set status=$2, table_id=coalesce($3::uuid,table_id), decided_by=$4 where id=$1', [id, to, tableId, a.name]);
}
