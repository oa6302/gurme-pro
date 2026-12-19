// Depo işlemleri. Stok yalnızca stock_movements defterine satır eklenerek değişir (bkz. 005_warehouse.sql).
// Çıkış yapan her işlem önce depo satırını kilitler; böylece eşzamanlı sipariş, transfer ve çıkışlar aynı ürünü iki kez kullanamaz.
import { AppError, isUuid, type Tx } from './db';
import { emitBusiness, emitCustomer } from './notify';
import { refreshCosts } from './food';
import { addDays, fmtDay, fmtQty, today, UNITS, type Unit } from '@/lib/domain';

export interface Who { id?: string | null; name: string; branchId?: string | null; warehouses?: string[] | null }
export const WH_KINDS: Record<string, string> = { ana: 'Ana depo', soguk: 'Soğuk hava deposu', kuru: 'Kuru gıda deposu', sube: 'Şube deposu', magaza: 'Mağaza içi stok' };
export const OUT_REASONS: Record<string, string> = { fiziksel_satis: 'Fiziksel satış', subeye: 'Şubeye gönderim', magazaya: 'Mağazaya gönderim', tedarikci_iade: 'Tedarikçiye iade', personel: 'Personel kullanımı', degisim: 'Değişim gönderimi', diger: 'Diğer' };
export const WASTE: Record<string, string> = { bozulma: 'Bozulma', kirik: 'Kırılma veya hasar', skt: 'Son kullanma tarihi geçti', tartim: 'Tartım veya üretim firesi', eksik: 'Eksik stok', diger: 'Diğer zayiat' };
export const MOVES: Record<string, string> = { giris: 'Depo girişi', cikis: 'Depo çıkışı', siparis: 'Online sipariş', siparis_iade: 'Siparişten geri dönüş', transfer_cikis: 'Transfer çıkışı', transfer_giris: 'Transfer girişi', fire: 'Fire', sayim: 'Sayım farkı', duzeltme: 'Stok düzeltme' };
const r3 = (n: number) => Math.round(n * 1000) / 1000;

// ───────── Birimler ─────────
/** Ürünün satış birimine çevrim. Bilinen dönüşümler: kg↔g, litre↔ml. Koli ve paket gibi birimlerin karşılığını işletme tanımlar. */
export function toBase(qty: number, unit: string, product: { unit: Unit }, packs: Record<string, any>[]): number {
  if (!unit || unit === product.unit) return r3(qty);
  const known: Record<string, number> = { 'kg>gram': 1000, 'gram>kg': 0.001, 'litre>ml': 1000, 'ml>litre': 0.001 };
  const f = known[`${unit}>${product.unit}`] ?? packs.find((p) => p.id === unit)?.factor;
  if (!f) throw new AppError('Bu birim ürün için tanımlı değil.');
  return r3(qty * Number(f));
}
export const unitOptions = (u: Unit): Unit[] => (u === 'kg' ? ['kg', 'gram'] : u === 'gram' ? ['gram', 'kg'] : u === 'litre' ? ['litre', 'ml'] : u === 'ml' ? ['ml', 'litre'] : [u]);
/** Miktar × birim maliyet (kuruş). Gram ve ml ürünlerde maliyet, satış fiyatı gibi 100 birim içindir. */
export const costOf = (qty: number, unitCost: number, unit: Unit) => Math.round((qty * unitCost) / UNITS[unit].per);

// ───────── Depo yetkisi ve kilit ─────────
export async function userWarehouses(t: Tx, w: Who): Promise<any[]> {
  return t.q(`select w.*, b.name as branch from warehouses w join branches b on b.id=w.branch_id where ($1::uuid is null or w.branch_id=$1::uuid) and ($2::uuid is null or not exists (select 1 from warehouse_users x where x.user_id=$2::uuid) or exists (select 1 from warehouse_users x where x.user_id=$2::uuid and x.warehouse_id=w.id)) order by w.active desc, w.priority, w.name`, [w.branchId ?? null, w.id ?? null]);
}
async function lock(t: Tx, id: string, w: Who, needActive = true) {
  if (!isUuid(id)) throw new AppError('Depo seçin.');
  const x = (await userWarehouses(t, w)).find((y) => y.id === id);
  if (!x) throw new AppError('Bu depoda işlem yetkiniz yok.');
  if (needActive && !x.active) throw new AppError(`${x.name} kullanım dışı.`);
  await t.q('select 1 from warehouses where id=$1 for update', [id]);
  return x;
}
export const defaultWarehouse = async (t: Tx, branchId: string) => (await t.one('select id from warehouses where branch_id=$1 and active and sells order by priority, created_at limit 1', [branchId]))?.id as string | undefined;
export async function product(t: Tx, id: string, variantId?: string | null) {
  const p = isUuid(id) ? await t.one('select id, name, unit, unit_label, cost, extra_cost, track_stock from products where id=$1', [id]) : undefined;
  if (!p) throw new AppError('Ürün seçin.');
  const v = await t.q('select id, name from product_variants where product_id=$1 and active', [id]);
  if (v.length && !v.some((x) => x.id === variantId)) throw new AppError(`${p.name} için seçenek belirleyin.`);
  return { ...p, label: variantId ? `${p.name} (${v.find((x) => x.id === variantId)?.name})` : p.name, variantId: v.length ? variantId! : null } as any;
}
export const nextNo = async (t: Tx, tenantId: string, table: string) => { await t.q('select pg_advisory_xact_lock(hashtext($1))', [table + tenantId]); return (await t.one(`select coalesce(max(no),0)+1 as n from ${table}`))!.n as number; };

// ───────── Defter ─────────
interface Move { warehouseId: string; batchId: string; productId: string; variantId: string | null; delta: number; kind: string; reason?: string; unitCost?: number | null; refType?: string; refId?: string | null; day?: string; note?: string }
async function post(t: Tx, tenantId: string, w: Who, m: Move): Promise<number> {
  return (await t.one<{ id: number }>(`insert into stock_movements(tenant_id,warehouse_id,batch_id,product_id,variant_id,delta,kind,reason,unit_cost,ref_type,ref_id,day,user_id,actor,note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,coalesce($12::date,(now() at time zone 'Europe/Istanbul')::date),$13,$14,$15) returning id`,
    [tenantId, m.warehouseId, m.batchId, m.productId, m.variantId, m.delta, m.kind, m.reason ?? '', m.unitCost ?? null, m.refType ?? '', m.refId ?? null, m.day ?? null, w.id ?? null, w.name, m.note ?? '']))!.id;
}
/** FEFO: son kullanma tarihi en yakın partiden başlar; tarihsiz partiler sona kalır. Tarihi geçmiş parti otomatik seçilmez. */
async function takeFefo(t: Tx, tenantId: string, w: Who, m: Omit<Move, 'batchId' | 'delta'> & { qty: number; label: string; unit: Unit; keepReserved?: boolean }) {
  const s = await t.one(`select sellable::float8 as s, (on_hand-expired)::float8 as h from stock_status where warehouse_id=$1 and product_id=$2 and variant_id is not distinct from $3::uuid`, [m.warehouseId, m.productId, m.variantId]);
  const free = m.keepReserved === false ? s?.h ?? 0 : s?.s ?? 0;
  if (m.qty > free + 1e-9) throw new AppError(`${m.label}: bu depoda kullanılabilir ${fmtQty(r3(free), m.unit)} var.`);
  let left = m.qty; const used: { batchId: string; qty: number; id: number }[] = [];
  for (const b of await t.q(`select i.batch_id, i.qty::float8 as qty, b.unit_cost from warehouse_inventory i join stock_batches b on b.id=i.batch_id where i.warehouse_id=$1 and i.product_id=$2 and i.variant_id is not distinct from $3::uuid and i.qty>0 and (b.expires_on is null or b.expires_on >= $4) order by b.expires_on nulls last, b.created_at, b.id`, [m.warehouseId, m.productId, m.variantId, today()])) {
    if (left <= 1e-9) break;
    const q = r3(Math.min(left, b.qty));
    used.push({ batchId: b.batch_id, qty: q, id: await post(t, tenantId, w, { ...m, batchId: b.batch_id, delta: -q, unitCost: b.unit_cost }) }); left = r3(left - q);
  }
  if (left > 1e-9) throw new AppError(`${m.label}: stok yetersiz.`);
  return used;
}
async function batchFor(t: Tx, tenantId: string, p: { id: string; variantId: string | null }, b: { lot?: string; producedOn?: string | null; expiresOn?: string | null; producer?: string; supplierId?: string | null; unitCost?: number | null }) {
  const same = await t.one(`select id from stock_batches where product_id=$1 and variant_id is not distinct from $2::uuid and lot=$3 and expires_on is not distinct from $4::date and produced_on is not distinct from $5::date and supplier_id is not distinct from $6::uuid and unit_cost is not distinct from $7::int limit 1`, [p.id, p.variantId, b.lot ?? '', b.expiresOn ?? null, b.producedOn ?? null, b.supplierId ?? null, b.unitCost ?? null]);
  return same?.id ?? (await t.one(`insert into stock_batches(tenant_id,product_id,variant_id,lot,produced_on,expires_on,producer,supplier_id,unit_cost) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`, [tenantId, p.id, p.variantId, b.lot ?? '', b.producedOn ?? null, b.expiresOn ?? null, b.producer ?? '', b.supplierId ?? null, b.unitCost ?? null]))!.id;
}

// ───────── Giriş ─────────
export interface ReceiptLine { productId: string; variantId?: string | null; qty: number; unit?: string; unitCost?: number | null; lot?: string; producedOn?: string | null; expiresOn?: string | null; producer?: string; purchaseItemId?: string }
export interface Receipt { warehouseId: string; supplierId?: string | null; docNo?: string; day?: string; note?: string; mediaId?: string | null; purchaseId?: string | null; updateCost?: boolean; receiptId?: string; lines: ReceiptLine[] }
/** unitCost, ürünün fiyatlandığı birim içindir (kg, adet ya da 100 g). */
export async function receiveGoods(t: Tx, tenantId: string, w: Who, r: Receipt): Promise<string> {
  const wh = await lock(t, r.warehouseId, w);
  if (!r.lines.length) throw new AppError('En az bir ürün ekleyin.');
  if (r.supplierId && !(await t.one('select 1 from suppliers where id=$1', [r.supplierId]))) throw new AppError('Tedarikçi bulunamadı.');
  const day = r.day || today(); if (day > today()) throw new AppError('Giriş tarihi ileri bir gün olamaz.');
  // receiptId: sayımı daha önce kaydedilmiş, onay bekleyen mal kabulün stok girişi (aynı kayıt, yeni numara açılmaz).
  const rec = r.receiptId ? (await t.one(`update goods_receipts set total=$2 where id=$1 returning id, no`, [r.receiptId, await receiptTotal(t, r.lines)]))! : (await t.one(`insert into goods_receipts(tenant_id,no,warehouse_id,supplier_id,purchase_id,doc_no,day,media_id,note,actor,total) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id, no`, [tenantId, await nextNo(t, tenantId, 'goods_receipts'), wh.id, r.supplierId ?? null, r.purchaseId ?? null, r.docNo ?? '', day, r.mediaId ?? null, r.note ?? '', w.name, await receiptTotal(t, r.lines)]))!;
  for (const l of r.lines) {
    const p = await product(t, l.productId, l.variantId), packs = await t.q('select id, factor::float8 as factor from product_packs where product_id=$1', [p.id]);
    if (!(l.qty > 0)) throw new AppError(`${p.label}: miktarı yazın.`);
    if (l.expiresOn && l.producedOn && l.expiresOn < l.producedOn) throw new AppError(`${p.label}: son kullanma tarihi üretim tarihinden önce olamaz.`);
    if (l.expiresOn && l.expiresOn < today()) throw new AppError(`${p.label}: son kullanma tarihi geçmiş ürün depoya alınamaz.`);
    const qty = toBase(l.qty, l.unit ?? '', p, packs);
    const batchId = await batchFor(t, tenantId, p, { lot: l.lot, producedOn: l.producedOn || null, expiresOn: l.expiresOn || null, producer: l.producer, supplierId: r.supplierId ?? null, unitCost: l.unitCost ?? null });
    await post(t, tenantId, w, { warehouseId: wh.id, batchId, productId: p.id, variantId: p.variantId, delta: qty, kind: 'giris', reason: r.purchaseId ? 'satın alma' : 'alış', unitCost: l.unitCost, refType: 'giris', refId: rec.id, day, note: r.note });
    if (l.unitCost != null && r.updateCost !== false) { await t.q(p.variantId ? 'update product_variants set cost=$2 where id=$1' : 'update products set cost=$2 where id=$1', [p.variantId ?? p.id, l.unitCost]); await refreshCosts(t, [p.id]); }
    await afterChange(t, tenantId, p.id, p.variantId);
  }
  return rec.id;
}
async function receiptTotal(t: Tx, lines: ReceiptLine[]) {
  if (lines.some((l) => l.unitCost == null)) return null; // eksik fiyat varsa toplam uydurulmaz
  let sum = 0;
  for (const l of lines) { const p = await product(t, l.productId, l.variantId); sum += costOf(toBase(l.qty, l.unit ?? '', p, await t.q('select id, factor::float8 as factor from product_packs where product_id=$1', [p.id])), l.unitCost!, p.unit); }
  return sum;
}

// ───────── Çıkış ve fire ─────────
export async function issueGoods(t: Tx, tenantId: string, w: Who, i: { warehouseId: string; productId: string; variantId?: string | null; qty: number; unit?: string; reason: string; note?: string }) {
  if (!OUT_REASONS[i.reason]) throw new AppError('Çıkış nedenini seçin.');
  const wh = await lock(t, i.warehouseId, w), p = await product(t, i.productId, i.variantId);
  const qty = toBase(i.qty, i.unit ?? '', p, await t.q('select id, factor::float8 as factor from product_packs where product_id=$1', [p.id]));
  if (!(qty > 0)) throw new AppError('Miktarı yazın.');
  await takeFefo(t, tenantId, w, { warehouseId: wh.id, productId: p.id, variantId: p.variantId, qty, kind: 'cikis', reason: OUT_REASONS[i.reason], note: i.note, label: p.label, unit: p.unit });
  await afterChange(t, tenantId, p.id, p.variantId);
}
export async function recordWaste(t: Tx, tenantId: string, w: Who, i: { warehouseId: string; productId: string; variantId?: string | null; batchId?: string | null; qty: number; unit?: string; kind: string; note?: string }) {
  if (!WASTE[i.kind]) throw new AppError('Fire nedenini seçin.');
  const wh = await lock(t, i.warehouseId, w), p = await product(t, i.productId, i.variantId);
  const qty = toBase(i.qty, i.unit ?? '', p, await t.q('select id, factor::float8 as factor from product_packs where product_id=$1', [p.id]));
  if (!(qty > 0)) throw new AppError('Miktarı yazın.');
  let used: { batchId: string; qty: number }[];
  if (i.batchId) { // tarihi geçmiş parti yalnızca açıkça seçilerek çıkarılır
    const b = await t.one(`select i.qty::float8 as qty, b.unit_cost, b.expires_on from warehouse_inventory i join stock_batches b on b.id=i.batch_id where i.warehouse_id=$1 and i.batch_id=$2 and i.product_id=$3`, [wh.id, i.batchId, p.id]);
    if (!b || b.qty < qty) throw new AppError(`Bu partide ${fmtQty(b?.qty ?? 0, p.unit)} var.`);
    const s = await t.one(`select sellable::float8 as s from stock_status where warehouse_id=$1 and product_id=$2 and variant_id is not distinct from $3::uuid`, [wh.id, p.id, p.variantId]);
    if (!(b.expires_on && b.expires_on < today()) && qty > (s?.s ?? 0) + 1e-9) throw new AppError('Bu miktarın bir bölümü siparişlere ayrılmış. Önce ilgili siparişi düzenleyin.');
    await post(t, tenantId, w, { warehouseId: wh.id, batchId: i.batchId, productId: p.id, variantId: p.variantId, delta: -qty, kind: 'fire', reason: WASTE[i.kind], unitCost: b.unit_cost, note: i.note }); used = [{ batchId: i.batchId, qty }];
  } else used = await takeFefo(t, tenantId, w, { warehouseId: wh.id, productId: p.id, variantId: p.variantId, qty, kind: 'fire', reason: WASTE[i.kind], note: i.note, label: p.label, unit: p.unit });
  for (const u of used) await wasteRow(t, tenantId, w, { warehouseId: wh.id, p, batchId: u.batchId, qty: u.qty, kind: i.kind, note: i.note });
  await afterChange(t, tenantId, p.id, p.variantId);
}
async function wasteRow(t: Tx, tenantId: string, w: Who, i: { warehouseId: string; p: any; batchId: string; qty: number; kind: string; note?: string }) {
  const uc = (await t.one('select unit_cost from stock_batches where id=$1', [i.batchId]))?.unit_cost ?? i.p.cost;
  await t.q('insert into waste_records(tenant_id,warehouse_id,product_id,variant_id,batch_id,qty,kind,cost,note,actor) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [tenantId, i.warehouseId, i.p.id, i.p.variantId, i.batchId, i.qty, i.kind, uc == null ? null : costOf(i.qty, uc, i.p.unit), i.note ?? '', w.name]);
}
/** Basit düzeltme: hedef miktar ile mevcut arasındaki fark deftere "düzeltme" olarak yazılır. */
export async function adjustTo(t: Tx, tenantId: string, w: Who, i: { warehouseId: string; productId: string; variantId?: string | null; qty: number; reason: string }) {
  if (!(i.qty >= 0)) throw new AppError('Stok miktarı sıfır veya daha büyük olmalı.');
  const wh = await lock(t, i.warehouseId, w), p = await product(t, i.productId, i.variantId);
  const cur = (await t.one(`select (on_hand-expired)::float8 as h from stock_status where warehouse_id=$1 and product_id=$2 and variant_id is not distinct from $3::uuid`, [wh.id, p.id, p.variantId]))?.h ?? 0, d = r3(i.qty - cur);
  if (!d) return;
  const base = { warehouseId: wh.id, productId: p.id, variantId: p.variantId, kind: 'duzeltme', reason: i.reason || 'elle düzeltme' };
  const ids = d > 0 ? [await post(t, tenantId, w, { ...base, batchId: await batchFor(t, tenantId, p, { unitCost: p.cost }), delta: d })] : (await takeFefo(t, tenantId, w, { ...base, qty: -d, label: p.label, unit: p.unit })).map((x) => x.id);
  for (const id of ids) await t.q('insert into stock_adjustments(tenant_id,movement_id,delta,reason,approved_by) select $1, id, delta, $3, $4 from stock_movements where id=$2', [tenantId, id, base.reason, w.name]);
  await afterChange(t, tenantId, p.id, p.variantId);
}

// ───────── Online sipariş ─────────
/** Sipariş anında stok ayrılır: depodan çıkmaz ama başka müşteriye de satılamaz. Depolar öncelik sırasıyla kullanılır. */
export async function lockBranchStock(t: Tx, branchId: string) { await t.q('select 1 from warehouses where branch_id=$1 order by id for update', [branchId]); }
export async function reserve(t: Tx, tenantId: string, branchId: string, o: { orderId: string; itemId: string; productId: string; variantId: string | null; qty: number; name: string; made?: boolean }) {
  let left = r3(o.qty); if (left <= 0) return;
  for (const s of await t.q(`select s.warehouse_id, s.sellable::float8 as q from stock_status s join warehouses w on w.id=s.warehouse_id where s.branch_id=$1 and s.sells and s.product_id=$2 and s.variant_id is not distinct from $3::uuid and s.sellable>0 order by w.priority, w.created_at`, [branchId, o.productId, o.variantId])) {
    if (left <= 1e-9) break;
    const q = r3(Math.min(left, s.q)); left = r3(left - q);
    await t.q('insert into stock_reservations(tenant_id,order_id,order_item_id,warehouse_id,product_id,variant_id,qty,component) values ($1,$2,$3,$4,$5,$6,$7,$8)', [tenantId, o.orderId, o.itemId, s.warehouse_id, o.productId, o.variantId, q, !!o.made]);
  }
  if (left > 1e-9) throw new AppError(`${o.name}: stok yetersiz.`);
}
/** Rezervasyon gerçek çıkışa dönüşür (FEFO). Hazır ürün onayda, reçete malzemesi hazırlık başlayınca (made) çıkar. */
export async function consumeReservations(t: Tx, tenantId: string, orderId: string, w: Who, made = false) {
  const rs = await t.q(`select r.*, r.qty::float8 as qty, p.name, p.unit from stock_reservations r join products p on p.id=r.product_id where r.order_id=$1 and r.status='aktif' and r.component=$2 order by r.warehouse_id, r.id`, [orderId, made]);
  for (const id of new Set(rs.map((r) => r.warehouse_id))) await t.q('select 1 from warehouses where id=$1 for update', [id]);
  for (const r of rs) {
    await t.q(`update stock_reservations set status='kullanildi', closed_at=now() where id=$1`, [r.id]);
    await takeFefo(t, tenantId, w, { warehouseId: r.warehouse_id, productId: r.product_id, variantId: r.variant_id, qty: r.qty, kind: 'siparis', reason: made ? 'reçete' : 'online sipariş', refType: 'siparis', refId: orderId, note: r.order_item_id, label: r.name, unit: r.unit, keepReserved: false });
    await afterChange(t, tenantId, r.product_id, r.variant_id);
  }
}
export async function releaseOrderStock(t: Tx, tenantId: string, orderId: string, w: Who) {
  for (const r of await t.q(`update stock_reservations set status='birakildi', closed_at=now() where order_id=$1 and status='aktif' returning product_id, variant_id`, [orderId])) await afterChange(t, tenantId, r.product_id, r.variant_id);
  await returnToBatches(t, tenantId, w, orderId, null, Infinity, 'sipariş iptali');
  // Mutfakta kullanılmış malzeme stoğa geri gelmez; fire kaydı olarak görünür.
  for (const m of await t.q(`select m.warehouse_id, m.batch_id, m.product_id, m.variant_id, m.note, (-sum(m.delta))::float8 as out, min(m.unit_cost) as uc, p.unit, p.cost from stock_movements m join products p on p.id=m.product_id where m.ref_type='siparis' and m.ref_id=$1 and ${MADE} group by 1,2,3,4,5,p.unit,p.cost having sum(m.delta)<0`, [orderId])) {
    const b = { warehouseId: m.warehouse_id, batchId: m.batch_id, productId: m.product_id, variantId: m.variant_id, unitCost: m.uc }, q = r3(m.out);
    await post(t, tenantId, w, { ...b, delta: q, kind: 'siparis_iade', reason: 'fireye aktarım', refType: 'siparis', refId: orderId, note: m.note });
    await post(t, tenantId, w, { ...b, delta: -q, kind: 'fire', reason: 'iptal edilen sipariş', note: 'Hazırlığı başlamış siparişin malzemesi' });
    await wasteRow(t, tenantId, w, { warehouseId: m.warehouse_id, p: { id: m.product_id, variantId: m.variant_id, unit: m.unit, cost: m.cost }, batchId: m.batch_id, qty: q, kind: 'diger', note: 'Hazırlığı başlamış sipariş iptal edildi' });
  }
}
const MADE = `exists (select 1 from order_item_components c where c.order_item_id::text=m.note and c.product_id=m.product_id and c.made)`;
/** Siparişten çıkan miktarı, çıktığı partilere geri koyar. */
async function returnToBatches(t: Tx, tenantId: string, w: Who, orderId: string, itemId: string | null, max: number, reason: string, only?: { productId: string; variantId: string | null }) {
  let left = max;
  for (const m of await t.q(`select warehouse_id, batch_id, product_id, variant_id, note, (-sum(delta))::float8 as out, min(unit_cost) as uc from stock_movements m where ref_type='siparis' and ref_id=$1 and ($2::text is null or note=$2::text) and ($3::uuid is null or (product_id=$3::uuid and variant_id is not distinct from $4::uuid)) and ($3::uuid is not null or not ${MADE}) group by 1,2,3,4,5 having sum(delta)<0`, [orderId, itemId, only?.productId ?? null, only?.variantId ?? null])) {
    if (left <= 1e-9) break;
    const q = r3(Math.min(left, m.out)); left = r3(left - q);
    await post(t, tenantId, w, { warehouseId: m.warehouse_id, batchId: m.batch_id, productId: m.product_id, variantId: m.variant_id, delta: q, kind: 'siparis_iade', reason, unitCost: m.uc, refType: 'siparis', refId: orderId, note: m.note });
    await afterChange(t, tenantId, m.product_id, m.variant_id);
  }
  return max === Infinity ? 0 : r3(max - left);
}
/** Tartım farkı: rezervasyon aşamasındaysa rezervasyon, çıkış yapılmışsa hareket düzeltilir. */
export async function adjustOrderItem(t: Tx, tenantId: string, w: Who, o: { orderId: string; itemId: string; branchId: string; productId: string; variantId: string | null; from: number; to: number; name: string; unit: Unit; made?: boolean }) {
  const d = r3(o.to - o.from); if (!d) return;
  await lockBranchStock(t, o.branchId);
  const res = await t.q(`select id, qty::float8 as qty from stock_reservations where order_item_id=$1 and product_id=$2 and variant_id is not distinct from $3::uuid and status='aktif' order by qty desc`, [o.itemId, o.productId, o.variantId]);
  if (res.length) {
    if (d > 0) return reserve(t, tenantId, o.branchId, { orderId: o.orderId, itemId: o.itemId, productId: o.productId, variantId: o.variantId, qty: d, name: o.name, made: o.made });
    let left = -d; for (const r of res) { if (left <= 1e-9) break; const q = Math.min(left, r.qty); left = r3(left - q); if (r3(r.qty - q) <= 0) await t.q(`update stock_reservations set status='birakildi', closed_at=now() where id=$1`, [r.id]); else await t.q('update stock_reservations set qty=$2 where id=$1', [r.id, r3(r.qty - q)]); }
    return;
  }
  if (d < 0) { await returnToBatches(t, tenantId, w, o.orderId, o.itemId, -d, 'tartım farkı', { productId: o.productId, variantId: o.variantId }); return; }
  let left = d;
  for (const s of await t.q(`select warehouse_id, sellable::float8 as q from stock_status where branch_id=$1 and sells and product_id=$2 and variant_id is not distinct from $3::uuid and sellable>0`, [o.branchId, o.productId, o.variantId])) {
    if (left <= 1e-9) break; const q = r3(Math.min(left, s.q)); left = r3(left - q);
    await takeFefo(t, tenantId, w, { warehouseId: s.warehouse_id, productId: o.productId, variantId: o.variantId, qty: q, kind: 'siparis', reason: 'tartım farkı', refType: 'siparis', refId: o.orderId, note: o.itemId, label: o.name, unit: o.unit });
  }
  if (left > 1e-9) throw new AppError(`${o.name}: stok yetersiz.`);
  await afterChange(t, tenantId, o.productId, o.variantId);
}
/** İade edilen ürün kontrol edilir: sağlamsa çıktığı partiye döner, hasarlıysa stoğa girmeden fire yazılır. */
export async function processReturn(t: Tx, tenantId: string, w: Who, i: { orderId: string; itemId: string; qty: number; damaged: boolean; claim?: boolean }) {
  const it = isUuid(i.itemId) ? await t.one(`select i.*, coalesce(i.actual_qty,i.qty)::float8 as q, o.status, o.branch_id from order_items i join orders o on o.id=i.order_id where i.id=$1 and i.order_id=$2`, [i.itemId, i.orderId]) : undefined;
  if (!it || (it.status !== 'iade' && !(i.claim && it.status === 'tamamlandi')) || (w.branchId && it.branch_id !== w.branchId)) throw new AppError('İade edilmiş sipariş bulunamadı.');
  if (!(i.qty > 0) || i.qty > it.q) throw new AppError(`En fazla ${fmtQty(it.q, it.unit)} iade alınabilir.`);
  const done = await returnToBatches(t, tenantId, w, i.orderId, i.itemId, i.qty, 'iade');
  if (done < i.qty - 1e-9) throw new AppError('Bu kalemin iadesi daha önce işlenmiş.');
  if (i.damaged) {
    let left = i.qty; const p = await product(t, it.product_id, it.variant_id);
    for (const m of await t.q(`select warehouse_id, batch_id, delta::float8 as d, unit_cost from stock_movements where ref_type='siparis' and ref_id=$1 and note=$2 and kind='siparis_iade' and reason='iade' order by id desc`, [i.orderId, i.itemId])) {
      if (left <= 1e-9) break; const q = r3(Math.min(left, m.d)); left = r3(left - q);
      await post(t, tenantId, w, { warehouseId: m.warehouse_id, batchId: m.batch_id, productId: p.id, variantId: p.variantId, delta: -q, kind: 'fire', reason: 'hasarlı iade', unitCost: m.unit_cost });
      await wasteRow(t, tenantId, w, { warehouseId: m.warehouse_id, p, batchId: m.batch_id, qty: q, kind: 'kirik', note: 'Hasarlı müşteri iadesi' });
    }
    await afterChange(t, tenantId, p.id, p.variantId);
  }
}

// ───────── Transfer ─────────
export async function requestTransfer(t: Tx, tenantId: string, w: Who, i: { fromId: string; toId: string; expectedOn?: string | null; note?: string; lines: { productId: string; variantId?: string | null; qty: number; unit?: string }[] }) {
  if (i.fromId === i.toId) throw new AppError('Kaynak ve hedef depo farklı olmalı.');
  await lock(t, i.fromId, w);
  if (!isUuid(i.toId) || !(await t.one('select 1 from warehouses where id=$1 and active', [i.toId]))) throw new AppError('Hedef depoyu seçin.');
  if (!i.lines.length) throw new AppError('En az bir ürün ekleyin.');
  const tr = (await t.one('insert into stock_transfers(tenant_id,no,from_id,to_id,expected_on,note,requested_by) values ($1,$2,$3,$4,$5,$6,$7) returning id,no', [tenantId, await nextNo(t, tenantId, 'stock_transfers'), i.fromId, i.toId, i.expectedOn || null, i.note ?? '', w.name]))!;
  for (const l of i.lines) { const p = await product(t, l.productId, l.variantId), q = toBase(l.qty, l.unit ?? '', p, await t.q('select id, factor::float8 as factor from product_packs where product_id=$1', [p.id])); if (!(q > 0)) throw new AppError(`${p.label}: miktarı yazın.`); await t.q('insert into stock_transfer_items(tenant_id,transfer_id,product_id,variant_id,qty) values ($1,$2,$3,$4,$5)', [tenantId, tr.id, p.id, p.variantId, q]); }
  return tr.id as string;
}
/** gonder: kaynaktan çıkar (ürün artık yolda, hiçbir depoda görünmez). teslim: aynı partilerle hedefe girer. iptal: yoldaysa kaynağa döner. */
export async function advanceTransfer(t: Tx, tenantId: string, w: Who, id: string, act: 'gonder' | 'teslim' | 'iptal') {
  const tr = isUuid(id) ? await t.one('select * from stock_transfers where id=$1 for update', [id]) : undefined;
  if (!tr) throw new AppError('Transfer bulunamadı.');
  if (act === 'gonder') {
    if (tr.status !== 'hazirlaniyor') throw new AppError('Bu transfer zaten gönderilmiş veya kapatılmış.');
    await lock(t, tr.from_id, w);
    for (const i of await t.q('select i.*, i.qty::float8 as qty, p.name, p.unit from stock_transfer_items i join products p on p.id=i.product_id where transfer_id=$1 order by i.id', [id])) {
      await takeFefo(t, tenantId, w, { warehouseId: tr.from_id, productId: i.product_id, variantId: i.variant_id, qty: i.qty, kind: 'transfer_cikis', reason: `transfer #${tr.no}`, refType: 'transfer', refId: id, label: i.name, unit: i.unit });
      await afterChange(t, tenantId, i.product_id, i.variant_id);
    }
    await t.q(`update stock_transfers set status='yolda', approved_by=$2, shipped_at=now() where id=$1`, [id, w.name]); return;
  }
  if (act === 'teslim' && tr.status !== 'yolda') throw new AppError('Yalnızca yoldaki transfer teslim alınabilir.');
  if (act === 'iptal' && !['hazirlaniyor', 'yolda'].includes(tr.status)) throw new AppError('Bu transfer kapatılmış.');
  const target = act === 'teslim' ? tr.to_id : tr.from_id;
  await lock(t, target, w, false);
  if (tr.status === 'yolda') for (const m of await t.q(`select batch_id, product_id, variant_id, (-sum(delta))::float8 as q, min(unit_cost) as uc from stock_movements where ref_type='transfer' and ref_id=$1 group by 1,2,3 having sum(delta)<0`, [id])) {
    await post(t, tenantId, w, { warehouseId: target, batchId: m.batch_id, productId: m.product_id, variantId: m.variant_id, delta: m.q, kind: 'transfer_giris', reason: `transfer #${tr.no}${act === 'iptal' ? ' iptal' : ''}`, unitCost: m.uc, refType: 'transfer', refId: id });
    await afterChange(t, tenantId, m.product_id, m.variant_id);
  }
  await t.q(`update stock_transfers set status=$2, received_by=$3, closed_at=now() where id=$1`, [id, act, w.name]);
  await t.q(`update stock_alerts set resolved_at=now() where kind='transfer_gecikti' and ref_id=$1 and resolved_at is null`, [id]);
}

// ───────── Sayım ─────────
export async function startCount(t: Tx, tenantId: string, w: Who, warehouseId: string) {
  const wh = await lock(t, warehouseId, w);
  if (await t.one(`select 1 from inventory_counts where warehouse_id=$1 and status in ('sayiliyor','onay_bekliyor')`, [wh.id])) throw new AppError('Bu depoda açık bir sayım var. Önce onu tamamlayın.');
  const c = (await t.one('insert into inventory_counts(tenant_id,no,warehouse_id,created_by) values ($1,$2,$3,$4) returning id', [tenantId, await nextNo(t, tenantId, 'inventory_counts'), wh.id, w.name]))!;
  await t.q(`insert into inventory_count_items(tenant_id,count_id,product_id,variant_id,batch_id,system_qty) select tenant_id,$1,product_id,variant_id,batch_id,qty from warehouse_inventory where warehouse_id=$2 and qty>0`, [c.id, wh.id]);
  return c.id as string;
}
export async function saveCount(t: Tx, tenantId: string, w: Who, id: string, rows: { itemId: string; counted: number | null; note?: string }[], finish: boolean) {
  const c = isUuid(id) ? await t.one('select * from inventory_counts where id=$1 for update', [id]) : undefined;
  if (!c || c.status !== 'sayiliyor') throw new AppError('Bu sayım düzenlenemez.');
  await lock(t, c.warehouse_id, w);
  for (const r of rows) if (isUuid(r.itemId)) await t.q('update inventory_count_items set counted_qty=$3, note=$4 where id=$1 and count_id=$2', [r.itemId, id, r.counted, (r.note ?? '').slice(0, 200)]);
  if (!finish) return;
  const open = (await t.one('select count(*)::int as n from inventory_count_items where count_id=$1 and counted_qty is null', [id]))!.n;
  if (open) throw new AppError(`${open} satır sayılmadı. Üründen hiç yoksa 0 yazın.`);
  await t.q(`update inventory_counts set status='onay_bekliyor' where id=$1`, [id]);
  const diff = (await t.one('select count(*)::int as n from inventory_count_items where count_id=$1 and counted_qty<>system_qty', [id]))!.n;
  if (diff) await emitBusiness(t, tenantId, { type: 'depo', key: `sayim:${id}`, title: `Sayım #${c.no}: ${diff} satırda fark var`, body: 'Stokların düzeltilmesi için sayımı inceleyip onaylayın.', link: `/panel/depo/sayim/${id}`, branchId: (await t.one('select branch_id from warehouses where id=$1', [c.warehouse_id]))!.branch_id });
}
/** Fark, sayım anındaki sisteme göre uygulanır; sayımla onay arasında yapılan satışlar bozulmaz. */
export async function approveCount(t: Tx, tenantId: string, w: Who, id: string, ok: boolean) {
  const c = isUuid(id) ? await t.one('select * from inventory_counts where id=$1 for update', [id]) : undefined;
  if (!c || !['onay_bekliyor', ...(ok ? [] : ['sayiliyor'])].includes(c.status)) throw new AppError('Onay bekleyen sayım bulunamadı.');
  await lock(t, c.warehouse_id, w);
  if (ok) for (const i of await t.q(`select i.*, (i.counted_qty-i.system_qty)::float8 as d, inv.qty::float8 as now, p.name, p.unit, b.unit_cost from inventory_count_items i join products p on p.id=i.product_id join stock_batches b on b.id=i.batch_id left join warehouse_inventory inv on inv.warehouse_id=$2 and inv.batch_id=i.batch_id where count_id=$1 and counted_qty<>system_qty`, [id, c.warehouse_id])) {
    if (i.d < 0 && (i.now ?? 0) + i.d < -1e-9) throw new AppError(`${i.name}: sayımdan sonra bu partiden çıkış yapılmış. Sayımı iptal edip yeniden sayın.`);
    const m = await post(t, tenantId, w, { warehouseId: c.warehouse_id, batchId: i.batch_id, productId: i.product_id, variantId: i.variant_id, delta: i.d, kind: 'sayim', reason: `sayım #${c.no}`, unitCost: i.unit_cost, refType: 'sayim', refId: id, note: i.note });
    await t.q('insert into stock_adjustments(tenant_id,count_id,movement_id,delta,reason,approved_by) values ($1,$2,$3,$4,$5,$6)', [tenantId, id, m, i.d, i.note || `sayım #${c.no}`, w.name]);
    await afterChange(t, tenantId, i.product_id, i.variant_id);
  }
  await t.q('update inventory_counts set status=$2, approved_by=$3, closed_at=now() where id=$1', [id, ok ? 'onaylandi' : 'iptal', w.name]);
}

// ───────── Satın alma ─────────
export async function savePurchase(t: Tx, tenantId: string, w: Who, i: { supplierId: string; warehouseId: string; expectedOn?: string | null; note?: string; lines: { productId: string; variantId?: string | null; qty: number; unit?: string; unitPrice: number }[] }) {
  if (!isUuid(i.supplierId) || !(await t.one('select 1 from suppliers where id=$1 and active', [i.supplierId]))) throw new AppError('Tedarikçi seçin.');
  if (!isUuid(i.warehouseId) || !(await userWarehouses(t, w)).some((x) => x.id === i.warehouseId && x.active)) throw new AppError('Teslim alınacak depoyu seçin.');
  if (!i.lines.length) throw new AppError('En az bir ürün ekleyin.');
  const po = (await t.one('insert into purchase_orders(tenant_id,no,supplier_id,warehouse_id,expected_on,note,created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id', [tenantId, await nextNo(t, tenantId, 'purchase_orders'), i.supplierId, i.warehouseId, i.expectedOn || null, i.note ?? '', w.name]))!;
  for (const l of i.lines) { const p = await product(t, l.productId, l.variantId), q = toBase(l.qty, l.unit ?? '', p, await t.q('select id, factor::float8 as factor from product_packs where product_id=$1', [p.id])); if (!(q > 0)) throw new AppError(`${p.label}: miktarı yazın.`); await t.q('insert into purchase_order_items(tenant_id,purchase_id,product_id,variant_id,qty,unit_price) values ($1,$2,$3,$4,$5,$6)', [tenantId, po.id, p.id, p.variantId, q, l.unitPrice]); }
  return po.id as string;
}
export const PO_STATUS: Record<string, string> = { taslak: 'Taslak', onay_bekliyor: 'Onay bekliyor', onaylandi: 'Onaylandı', siparis_verildi: 'Tedarikçiye iletildi', hazirlaniyor: 'Hazırlanıyor', kismi: 'Kısmi teslim alındı', teslim_alindi: 'Tam teslim alındı', fatura_bekleniyor: 'Fatura bekleniyor', tamamlandi: 'Tamamlandı', iptal: 'İptal edildi' };
export const PO_FLOW = ['taslak', 'onay_bekliyor', 'onaylandi', 'siparis_verildi', 'hazirlaniyor', 'kismi', 'teslim_alindi', 'fatura_bekleniyor', 'tamamlandi'];
export async function advancePurchase(t: Tx, w: Who, id: string, to: 'onay_bekliyor' | 'onaylandi' | 'siparis_verildi' | 'hazirlaniyor' | 'taslak' | 'iptal', canApprove: boolean, note = '') {
  const p = isUuid(id) ? await t.one('select * from purchase_orders where id=$1 for update', [id]) : undefined;
  const ok: Record<string, string[]> = { taslak: ['onay_bekliyor', 'onaylandi', 'iptal'], onay_bekliyor: ['onaylandi', 'siparis_verildi', 'taslak', 'iptal'], onaylandi: ['siparis_verildi', 'iptal'], siparis_verildi: ['hazirlaniyor', 'iptal'], hazirlaniyor: ['iptal'], kismi: ['iptal'] };
  if (!p || !ok[p.status]?.includes(to)) throw new AppError('Bu satın almanın durumu değiştirilemez.');
  // Onay verilmemiş satın alma tedarikçiye iletilemez; onay yetkisi olmayan kişi onaylayamaz.
  if ((to === 'onaylandi' || (to === 'siparis_verildi' && p.status === 'onay_bekliyor')) && !canApprove) throw new AppError('Satın alma onayı için yetkiniz yok.');
  if (to === 'siparis_verildi' && p.status === 'taslak') throw new AppError('Önce satın almayı onaylayın.');
  if (to === 'iptal' && p.status !== 'taslak' && note.trim().length < 3) throw new AppError('İptal nedenini yazın.');
  await t.q(`update purchase_orders set status=$2, approved_by=case when $2 in ('onaylandi','siparis_verildi') and approved_by='' then $3 else approved_by end, sent_at=case when $2='siparis_verildi' then now() else sent_at end, cancel_note=case when $2='iptal' then $4 else cancel_note end, closed_at=case when $2='iptal' then now() end where id=$1`, [id, to, w.name, note.trim().slice(0, 300)]);
  if (to === 'iptal') await t.q(`update stock_alerts set resolved_at=now() where kind='satinalma_gecikti' and ref_id=$1 and resolved_at is null`, [id]);
}
/** Teslim alma gerçek depo girişidir; sipariş edilip henüz gelmeyen ürün stokta görünmez. */
export async function receivePurchase(t: Tx, tenantId: string, w: Who, id: string, r: { docNo?: string; note?: string; mediaId?: string | null; lines: { itemId: string; qty: number; lot?: string; expiresOn?: string | null; producedOn?: string | null; unitCost?: number | null }[] }) {
  const p = isUuid(id) ? await t.one('select * from purchase_orders where id=$1 for update', [id]) : undefined;
  if (!p || !['siparis_verildi', 'hazirlaniyor', 'kismi'].includes(p.status)) throw new AppError('Teslim alınacak satın alma bulunamadı.');
  const items = new Map((await t.q('select *, qty::float8 as qty, received::float8 as received from purchase_order_items where purchase_id=$1 for update', [id])).map((x) => [x.id, x]));
  const lines: ReceiptLine[] = [];
  for (const l of r.lines.filter((x) => x.qty > 0)) {
    const i = items.get(l.itemId); if (!i) throw new AppError('Ürün satırı bulunamadı.');
    if (l.qty > i.qty - i.received + 1e-9) throw new AppError(`Bu satırda en fazla ${r3(i.qty - i.received)} daha teslim alınabilir. Fazla gelen ürünü ayrı depo girişi olarak kaydedin.`);
    await t.q('update purchase_order_items set received=received+$2::numeric where id=$1', [l.itemId, l.qty]);
    lines.push({ productId: i.product_id, variantId: i.variant_id, qty: l.qty, unitCost: l.unitCost ?? (i.unit_price || null), lot: l.lot, expiresOn: l.expiresOn, producedOn: l.producedOn });
  }
  if (!lines.length) throw new AppError('Teslim alınan miktarları yazın.');
  await receiveGoods(t, tenantId, w, { warehouseId: p.warehouse_id, supplierId: p.supplier_id, purchaseId: id, docNo: r.docNo, note: r.note, mediaId: r.mediaId, lines });
  await purchaseProgress(t, id);
}
/** Teslim sonrası durum: eksik varsa kısmi; tamamsa onaylı faturası olan satın alma tamamlanır, yoksa fatura beklenir. */
export async function purchaseProgress(t: Tx, id: string) {
  const left = (await t.one('select count(*)::int as n from purchase_order_items where purchase_id=$1 and received<qty', [id]))!.n;
  const inv = await t.one(`select bool_and(match_status<>'fark_var' or diff_ok_by is not null) as ok from purchase_invoices where purchase_id=$1 and status='onaylandi' and kind<>'iade' having count(*)>0`, [id]);
  const st = left ? 'kismi' : !inv ? 'fatura_bekleniyor' : inv.ok ? 'tamamlandi' : 'teslim_alindi';
  await t.q(`update purchase_orders set status=$2, closed_at=$3 where id=$1 and status<>'iptal'`, [id, st, st === 'tamamlandi' ? new Date() : null]);
  if (!left) await t.q(`update stock_alerts set resolved_at=now() where kind='satinalma_gecikti' and ref_id=$1 and resolved_at is null`, [id]);
  return st;
}
export interface CountLine { itemId?: string; productId?: string; variantId?: string | null; received: number; damaged?: number; unitCost?: number | null; lot?: string; producedOn?: string | null; expiresOn?: string | null; note?: string }
/** Mal kabul sayımı: gelen, hasarlı, eksik ve fazla miktar kaydedilir. Stok henüz değişmez; yetkili onaylayınca girer. */
export async function countPurchase(t: Tx, tenantId: string, w: Who, id: string, r: { docNo?: string; note?: string; mediaId?: string | null; day?: string; lines: CountLine[] }) {
  const p = isUuid(id) ? await t.one('select * from purchase_orders where id=$1 for update', [id]) : undefined;
  if (!p || !['siparis_verildi', 'hazirlaniyor', 'kismi'].includes(p.status)) throw new AppError('Teslim alınacak satın alma bulunamadı. Satın alma onaylanıp tedarikçiye iletilmiş olmalı.');
  await lock(t, p.warehouse_id, w); const day = r.day || today(); if (day > today()) throw new AppError('Teslim tarihi ileri bir gün olamaz.');
  const items = await t.q(`select i.*, i.qty::float8 as qty, i.received::float8 as received, coalesce((select sum(g.received) from goods_receipt_items g join goods_receipts x on x.id=g.receipt_id where g.purchase_item_id=i.id and x.status='bekliyor'),0)::float8 as pending, p.name, p.unit, p.unit_label from purchase_order_items i join products p on p.id=i.product_id where i.purchase_id=$1 order by p.name`, [id]);
  const lines = r.lines.filter((l) => l.received > 0 || (l.damaged ?? 0) > 0), issues: string[] = [];
  if (!lines.length) throw new AppError('Gelen miktarları yazın.');
  const rec = (await t.one(`insert into goods_receipts(tenant_id,no,warehouse_id,supplier_id,purchase_id,doc_no,day,media_id,note,actor,status) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'bekliyor') returning id, no`, [tenantId, await nextNo(t, tenantId, 'goods_receipts'), p.warehouse_id, p.supplier_id, id, r.docNo ?? '', day, r.mediaId ?? null, r.note ?? '', w.name]))!;
  for (const l of lines) {
    if (l.received < 0 || (l.damaged ?? 0) < 0) throw new AppError('Miktar eksi olamaz.');
    if (l.expiresOn && l.expiresOn < today() && l.received > 0) throw new AppError('Son kullanma tarihi geçmiş ürün depoya alınamaz; hasarlı olarak yazın.');
    const i = l.itemId ? items.find((x) => x.id === l.itemId) : null; if (l.itemId && !i) throw new AppError('Ürün satırı bulunamadı.');
    const pr = i ? { id: i.product_id, variantId: i.variant_id, label: i.name, unit: i.unit } : await product(t, l.productId ?? '', l.variantId);
    const open = i ? Math.max(0, i.qty - i.received - i.pending) : 0, got = l.received + (l.damaged ?? 0);
    if (!i) issues.push(`${pr.label}: siparişte yok, ${fmtQty(l.received, pr.unit)} geldi`);
    else { if (got < open - 1e-9) issues.push(`${pr.label}: ${fmtQty(r3(open - got), pr.unit, i.unit_label)} eksik`); if (got > open + 1e-9) issues.push(`${pr.label}: ${fmtQty(r3(got - open), pr.unit, i.unit_label)} fazla`); }
    if ((l.damaged ?? 0) > 0) issues.push(`${pr.label}: ${fmtQty(l.damaged!, pr.unit, i?.unit_label ?? '')} hasarlı`);
    await t.q(`insert into goods_receipt_items(tenant_id,receipt_id,purchase_item_id,product_id,variant_id,ordered,received,damaged,unit_cost,lot,produced_on,expires_on,note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [tenantId, rec.id, i?.id ?? null, pr.id, pr.variantId ?? null, i ? r3(open) : null, l.received, l.damaged ?? 0, l.unitCost ?? (i?.unit_price || null), (l.lot ?? '').slice(0, 60), l.producedOn || null, l.expiresOn || null, (l.note ?? '').slice(0, 200)]);
  }
  for (const i of items.filter((x) => !lines.some((l) => l.itemId === x.id) && x.qty - x.received - x.pending > 1e-9)) issues.push(`${i.name}: gelmedi`);
  await t.q('update goods_receipts set issues=$2 where id=$1', [rec.id, issues.join('; ')]);
  return { id: rec.id as string, no: rec.no as number, issues };
}
/** Onay, sayılan sağlam miktarı depoya işler. Kayıt kilitlenip durumu değiştiği için ikinci onay stok girişi yapmaz. */
export async function approveReceipt(t: Tx, tenantId: string, w: Who, id: string, ok: boolean, note = '') {
  const r = isUuid(id) ? await t.one(`select * from goods_receipts where id=$1 for update`, [id]) : undefined;
  if (!r || r.status !== 'bekliyor') throw new AppError('Onay bekleyen mal kabul bulunamadı. Daha önce işlenmiş olabilir.');
  if (!ok) { if (note.trim().length < 3) throw new AppError('Reddetme nedenini yazın.'); await t.q(`update goods_receipts set status='reddedildi', approved_by=$2, approved_at=now(), note=trim(note || ' Ret: ' || $3) where id=$1`, [id, w.name, note.trim().slice(0, 200)]); return null; }
  const ls = await t.q(`select *, received::float8 as received from goods_receipt_items where receipt_id=$1`, [id]);
  const lines: ReceiptLine[] = ls.filter((l) => l.received > 0).map((l) => ({ productId: l.product_id, variantId: l.variant_id, qty: l.received, unitCost: l.unit_cost, lot: l.lot, producedOn: l.produced_on, expiresOn: l.expires_on }));
  if (lines.length) await receiveGoods(t, tenantId, w, { warehouseId: r.warehouse_id, supplierId: r.supplier_id, purchaseId: r.purchase_id, receiptId: id, lines });
  for (const l of ls.filter((x) => x.purchase_item_id && x.received > 0)) await t.q('update purchase_order_items set received=received+$2::numeric where id=$1', [l.purchase_item_id, l.received]);
  await t.q(`update goods_receipts set status='onaylandi', approved_by=$2, approved_at=now() where id=$1`, [id, w.name]);
  return r.purchase_id ? purchaseProgress(t, r.purchase_id) : null;
}

// ───────── Uyarılar ─────────
async function openAlert(t: Tx, tenantId: string, a: { kind: string; warehouseId?: string | null; productId?: string | null; variantId?: string | null; refId?: string | null; level?: number; text: string }) {
  return t.one(`insert into stock_alerts(tenant_id,kind,warehouse_id,product_id,variant_id,ref_id,level,text) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing returning id`, [tenantId, a.kind, a.warehouseId ?? null, a.productId ?? null, a.variantId ?? null, a.refId ?? null, a.level ?? 0, a.text]);
}
/** Stok değişen ürünün kritik/tükendi uyarısını açar veya kapatır; stoğa dönen ürünü bekleyen müşterilere haber verir. */
export async function afterChange(t: Tx, tenantId: string, productId: string, variantId: string | null) {
  const rows = await t.q(`select w.id, w.name, w.branch_id, l.min_qty::float8 as min, (coalesce(s.on_hand,0)-coalesce(s.expired,0))::float8 as have, p.name as product, p.unit, p.unit_label, v.name as variant, (select exists(select 1 from stock_movements m where m.warehouse_id=w.id and m.product_id=$1 and m.variant_id is not distinct from $2::uuid)) as used
    from warehouses w join products p on p.id=$1 left join product_variants v on v.id=$2::uuid left join warehouse_levels l on l.warehouse_id=w.id and l.product_id=$1 and l.variant_id is not distinct from $2::uuid left join stock_status s on s.warehouse_id=w.id and s.product_id=$1 and s.variant_id is not distinct from $2::uuid where w.active`, [productId, variantId]);
  for (const r of rows) {
    const label = r.variant ? `${r.product} (${r.variant})` : r.product, q = fmtQty(r3(r.have), r.unit, r.unit_label), state = !r.used ? null : r.have <= 0 ? 'tukendi' : r.min > 0 && r.have < r.min ? 'kritik' : null;
    await t.q(`update stock_alerts set resolved_at=now() where kind in ('tukendi','kritik') and kind is distinct from $4 and warehouse_id=$1 and product_id=$2 and variant_id is not distinct from $3::uuid and resolved_at is null`, [r.id, productId, variantId, state]);
    if (!state) continue;
    const text = state === 'tukendi' ? `${label}, ${r.name} stoğunda tükendi.` : `${label} ${r.name} stoğu ${q} seviyesine düştü. En düşük stok miktarı ${fmtQty(r.min, r.unit, r.unit_label)}. Yeni ürün alımı planlamanız önerilir.`;
    const a = await openAlert(t, tenantId, { kind: state, warehouseId: r.id, productId, variantId, text });
    if (a) await emitBusiness(t, tenantId, { type: 'stok', key: `stok:${a.id}`, title: state === 'tukendi' ? `${label} tükendi` : `${label} stoğu azaldı`, body: text, link: `/panel/depo/stok?q=${encodeURIComponent(r.product)}`, branchId: r.branch_id });
  }
  const want = await t.q(`select b.customer_id, p.name, p.slug from back_in_stock_requests b join products p on p.id=b.product_id where b.product_id=$1 and p.status='active' and (select coalesce(sum(sellable),0) from stock_status s where s.product_id=$1 and s.sells) >= p.min_qty`, [productId]);
  for (const c of want) await emitCustomer(t, tenantId, c.customer_id, { kind: 'stok_geldi', key: `stok-geldi:${productId}:${today()}`, title: `${c.name} yeniden stokta`, body: 'Haber vermemizi istediğiniz ürün yeniden satışta.', link: `/urun/${c.slug}` });
  if (want.length) await t.q('delete from back_in_stock_requests where product_id=$1', [productId]);
}
/** Günlük tarama: son kullanma tarihleri, teslim alınmayan transferler, geciken satın almalar. */
export async function scanAlerts(t: Tx, tenantId: string, now = new Date()) {
  const day = today(now), days = ((await t.one('select expiry_days as d from tenant_settings'))!.d as number[]).slice().sort((a, b) => a - b); let n = 0;
  await t.q(`update stock_alerts a set resolved_at=now() where kind in ('skt_yakin','skt_gecti') and resolved_at is null and not exists (select 1 from warehouse_inventory i where i.warehouse_id=a.warehouse_id and i.batch_id=a.ref_id and i.qty>0)`);
  for (const b of await t.q(`select i.warehouse_id, i.batch_id, i.product_id, i.variant_id, i.qty::float8 as qty, b.lot, b.expires_on, p.name, p.unit, p.unit_label, w.name as wh, w.branch_id from warehouse_inventory i join stock_batches b on b.id=i.batch_id join products p on p.id=i.product_id join warehouses w on w.id=i.warehouse_id where i.qty>0 and b.expires_on <= $1`, [addDays(day, days.at(-1) ?? 0)])) {
    const left = Math.round((Date.parse(b.expires_on) - Date.parse(day)) / 864e5), over = left < 0, level = over ? -1 : days.find((d) => left <= d)!;
    const what = `${b.name}${b.lot ? ` (parti ${b.lot})` : ''}, ${b.wh}: ${fmtQty(b.qty, b.unit, b.unit_label)}`, text = over ? `${what}. Son kullanma tarihi ${fmtDay(b.expires_on, { day: 'numeric', month: 'long' })} günü geçti; satışa kapatıldı.` : `${what}. Son kullanma tarihine ${left} gün kaldı.`;
    await t.q(`update stock_alerts set resolved_at=now() where ref_id=$1 and warehouse_id=$2 and kind in ('skt_yakin','skt_gecti') and level<>$3 and resolved_at is null`, [b.batch_id, b.warehouse_id, level]);
    const a = await openAlert(t, tenantId, { kind: over ? 'skt_gecti' : 'skt_yakin', warehouseId: b.warehouse_id, productId: b.product_id, variantId: b.variant_id, refId: b.batch_id, level, text });
    if (a) { n++; await emitBusiness(t, tenantId, { type: 'depo', key: `skt:${a.id}`, title: over ? `${b.name}: tarihi geçti` : `${b.name}: ${left} gün kaldı`, body: text, link: '/panel/depo/skt', branchId: b.branch_id }); }
  }
  for (const x of await t.q(`select s.id, s.no, w.name as wh, w.branch_id from stock_transfers s join warehouses w on w.id=s.to_id where s.status='yolda' and coalesce(s.expected_on::timestamptz, s.shipped_at + interval '2 days') < $1::date`, [day])) {
    const text = `Transfer #${x.no} hâlâ ${x.wh} tarafından teslim alınmadı.`, a = await openAlert(t, tenantId, { kind: 'transfer_gecikti', refId: x.id, text });
    if (a) { n++; await emitBusiness(t, tenantId, { type: 'depo', key: `transfer:${a.id}`, title: 'Transfer teslim alınmadı', body: text, link: '/panel/depo/transfer', branchId: x.branch_id }); }
  }
  for (const x of await t.q(`select p.id, p.no, s.name from purchase_orders p join suppliers s on s.id=p.supplier_id where p.status in ('siparis_verildi','kismi') and p.expected_on < $1`, [day])) {
    const text = `${x.name} firmasından beklenen #${x.no} numaralı satın alma gecikti.`, a = await openAlert(t, tenantId, { kind: 'satinalma_gecikti', refId: x.id, text });
    if (a) { n++; await emitBusiness(t, tenantId, { type: 'satinalma', key: `satinalma:${a.id}`, title: 'Satın alma gecikti', body: text, link: `/panel/depo/satinalma/${x.id}` }); }
  }
  return n;
}

// ───────── Görünüm sorguları ─────────
const SCOPE = (n: number) => `w.id = any($${n}::uuid[])`;
export async function dashboard(t: Tx, ids: string[]) {
  const d = today();
  const r = (await t.one(`select (select count(*)::int from warehouses w where w.active and ${SCOPE(1)}) as warehouses,
    (select count(distinct i.product_id)::int from warehouse_inventory i join warehouses w on w.id=i.warehouse_id where i.qty>0 and ${SCOPE(1)}) as kinds,
    (select count(*)::int from stock_movements m join warehouses w on w.id=m.warehouse_id where m.delta>0 and m.day=$2 and ${SCOPE(1)}) as ins, (select count(*)::int from stock_movements m join warehouses w on w.id=m.warehouse_id where m.delta<0 and m.day=$2 and ${SCOPE(1)}) as outs`, [ids, d]))!;
  const al = Object.fromEntries((await t.q(`select kind, count(*)::int as n from stock_alerts a where resolved_at is null and (warehouse_id is null or warehouse_id = any($1::uuid[])) group by 1`, [ids])).map((x) => [x.kind, x.n]));
  const units = await t.q(`select p.unit, p.unit_label, sum(i.qty)::float8 as qty from warehouse_inventory i join products p on p.id=i.product_id where i.warehouse_id = any($1::uuid[]) group by 1,2`, [ids]);
  return { ...r, alerts: al, units, value: await stockValue(t, ids) } as any;
}
/** Maliyeti bilinmeyen partiler değere katılmaz; kaç satırın eksik olduğu ayrıca bildirilir. */
export async function stockValue(t: Tx, ids: string[]) {
  return (await t.one(`select coalesce(sum(i.qty * b.unit_cost / (case when p.unit in ('gram','ml') then 100 else 1 end)),0)::float8 as value, count(*) filter (where b.unit_cost is null)::int as missing, count(*)::int as n from warehouse_inventory i join stock_batches b on b.id=i.batch_id join products p on p.id=i.product_id where i.qty>0 and i.warehouse_id = any($1::uuid[])`, [ids]))!;
}
export const stockTable = (t: Tx, ids: string[], o: { q?: string; warehouseId?: string; only?: string; kind?: string } = {}) => t.q(`select p.id, p.name, p.kind, p.art, p.unit, p.unit_label, p.barcode, p.track_stock, c.name as category, v.id as variant_id, v.name as variant, w.id as warehouse_id, w.name as warehouse, coalesce(s.on_hand,0)::float8 as on_hand, coalesce(s.expired,0)::float8 as expired, coalesce(s.reserved,0)::float8 as reserved, coalesce(s.sellable,0)::float8 as sellable,
    l.min_qty::float8 as min, l.max_qty::float8 as max, loc.code as location, (select media_id from product_images m where m.product_id=p.id order by position, id limit 1) as image
  from products p cross join warehouses w left join categories c on c.id=p.category_id left join product_variants v on v.product_id=p.id and v.active left join stock_status s on s.warehouse_id=w.id and s.product_id=p.id and s.variant_id is not distinct from v.id left join warehouse_levels l on l.warehouse_id=w.id and l.product_id=p.id and l.variant_id is not distinct from v.id left join warehouse_locations loc on loc.id=l.location_id
  where p.status<>'archived' and p.track_stock and ($5='' or p.kind=$5) and w.active and ${SCOPE(1)} and ($2::uuid is null or w.id=$2::uuid) and ($3='' or position(tr_fold($3) in tr_fold(p.name))>0 or p.barcode=$3)
    and (coalesce(s.on_hand,0)>0 or l.min_qty is not null or w.sells) and ($4='' or ($4='kritik' and l.min_qty>0 and coalesce(s.on_hand,0)-coalesce(s.expired,0) < l.min_qty) or ($4='tukendi' and coalesce(s.on_hand,0)-coalesce(s.expired,0)<=0))
  order by p.name, v.name, w.priority limit 500`, [ids, o.warehouseId || null, o.q ?? '', o.only ?? '', o.kind ?? '']);
export const movements = (t: Tx, ids: string[], o: { from: string; to: string; warehouseId?: string | null; kind?: string; productId?: string | null; limit?: number }) => t.q(`select m.*, m.delta::float8 as delta, p.name, p.unit, p.unit_label, v.name as variant, w.name as warehouse, b.lot, b.expires_on from stock_movements m join warehouses w on w.id=m.warehouse_id join products p on p.id=m.product_id left join product_variants v on v.id=m.variant_id join stock_batches b on b.id=m.batch_id
  where ${SCOPE(1)} and m.day between $2 and $3 and ($4::uuid is null or m.warehouse_id=$4::uuid) and ($5='' or m.kind=$5) and ($6::uuid is null or m.product_id=$6::uuid) order by m.id desc limit ${o.limit ?? 300}`, [ids, o.from, o.to, o.warehouseId || null, o.kind ?? '', o.productId || null]);
export const expiring = (t: Tx, ids: string[], days: number) => t.q(`select i.warehouse_id, i.batch_id, i.product_id, i.variant_id, i.qty::float8 as qty, b.lot, b.expires_on, (b.expires_on - $3::date)::int as left, p.name, p.unit, p.unit_label, v.name as variant, w.name as warehouse from warehouse_inventory i join stock_batches b on b.id=i.batch_id join products p on p.id=i.product_id left join product_variants v on v.id=i.variant_id join warehouses w on w.id=i.warehouse_id where i.qty>0 and ${SCOPE(1)} and b.expires_on <= $3::date + $2::int order by b.expires_on, p.name`, [ids, days, today()]);
export const flowSeries = (t: Tx, ids: string[], from: string, to: string, unit: 'day' | 'week' | 'month' = 'day') => t.q(`select g.d::date as d, count(m.id) filter (where m.delta>0)::int as ins, count(m.id) filter (where m.delta<0)::int as outs from generate_series(date_trunc('${unit}',$2::date),$3::date,interval '1 ${unit}') g(d) left join stock_movements m on date_trunc('${unit}',m.day)=g.d and m.day between $2 and $3 and m.warehouse_id = any($1::uuid[]) group by 1 order by 1`, [ids, from, to]);
export const wasteReport = (t: Tx, ids: string[], from: string, to: string) => t.q(`select p.name, p.unit, p.unit_label, r.kind, sum(r.qty)::float8 as qty, sum(r.cost)::float8 as cost, count(*) filter (where r.cost is null)::int as missing, count(*)::int as n from waste_records r join products p on p.id=r.product_id where r.warehouse_id = any($1::uuid[]) and r.day between $2 and $3 group by 1,2,3,4 order by cost desc nulls last, qty desc`, [ids, from, to]);
export const supplierReport = (t: Tx, from: string, to: string) => t.q(`select s.id, s.name, count(*)::int as n, coalesce(sum(g.total),0)::float8 as total, count(*) filter (where g.total is null)::int as missing, max(g.day) as last from goods_receipts g join suppliers s on s.id=g.supplier_id where g.day between $1 and $2 group by 1,2 order by total desc`, [from, to]);
export const supplierItems = (t: Tx, id: string) => t.q(`select p.id, p.name, p.unit, p.unit_label, sum(m.delta)::float8 as qty, max(m.day) as last, count(distinct g.id)::int as n, (array_agg(m.unit_cost order by m.day desc, m.id desc))[1] as last_cost from goods_receipts g join stock_movements m on m.ref_type='giris' and m.ref_id=g.id join products p on p.id=m.product_id where g.supplier_id=$1 group by 1,2,3,4 order by last desc`, [id]);
