import { AppError, isUuid, withTenant, type Tx } from './db';
import { newToken, sha } from './crypto';
import { listProducts, type StoreProduct } from './catalog';
import { availableDays, type Method } from './delivery';
import { emitBusiness, emitOrder, emitWeighed } from './notify';
import { priceCart, recordUsage, releaseUsage, rescaleItem, type Shopper } from './campaigns';
import type { Result as Pricing, Rule } from '@/lib/campaign-engine';
import { autoAssign, syncAssignment } from './couriers';
import { valid, type Pt } from '@/lib/route';
import { adjustOrderItem, consumeReservations, lockBranchStock, releaseOrderStock, reserve } from './warehouse';
import { fmtDay, fmtQty, lineTotal, money, qtyValid, slotInstant, STATUS, statusName, today, UNITS, type Unit } from '@/lib/domain';

// ───────── Sepet ─────────
export interface CartLine { id: string; product: StoreProduct; variantId: string | null; variantName: string; qty: number; note: string; unitPrice: number; listPrice: number; total: number; problem: string }
export interface Cart { id: string; branchId: string; couponCode: string; lines: CartLine[]; subtotal: number; ok: boolean }
const EMPTY = (branchId: string): Cart => ({ id: '', branchId, couponCode: '', lines: [], subtotal: 0, ok: false });

export async function readCart(t: Tx, token: string | undefined, fallbackBranch: string): Promise<Cart> {
  const c = token ? await t.one('select c.* from carts c join branches b on b.tenant_id=c.tenant_id and b.id=c.branch_id and b.active where token_hash=$1', [sha(token)]) : undefined;
  return c ? loadCart(t, c) : EMPTY(fallbackBranch);
}
async function loadCart(t: Tx, c: any): Promise<Cart> {
  const items = await t.q('select id, product_id, variant_id, qty::float8 as qty, note from cart_items where cart_id=$1 order by created_at, id', [c.id]);
  const map = new Map((items.length ? await listProducts(t, { branchId: c.branch_id, ids: items.map((i) => i.product_id), limit: 500 }) : []).map((p) => [p.id, p]));
  const lines: CartLine[] = [];
  for (const i of items) {
    const p = map.get(i.product_id);
    if (!p) { await t.q('delete from cart_items where id=$1', [i.id]); continue; } // satıştan kalkmış ürün
    const v = i.variant_id ? p.variants.find((x) => x.id === i.variant_id) : undefined;
    const unitPrice = v ? v.price : p.price, stock = v ? v.stock : p.stock;
    let problem = '';
    if ((i.variant_id && !v) || (!i.variant_id && p.variants.length)) problem = 'Bu seçenek artık yok. Ürünü çıkarıp yeniden ekleyin.';
    else if (!qtyValid(i.qty, p.min_qty, p.step)) problem = `En az ${fmtQty(p.min_qty, p.unit, p.unit_label)} alınabilir. Miktarı yeniden seçin.`;
    else if (stock != null && i.qty > stock) problem = stock >= p.min_qty ? `Stokta ${fmtQty(stock, p.unit, p.unit_label)} kaldı. Miktarı azaltın.` : 'Bu ürün tükendi. Devam etmek için sepetten çıkarın.';
    lines.push({ id: i.id, product: p, variantId: i.variant_id, variantName: v?.name ?? '', qty: i.qty, note: i.note, unitPrice, listPrice: v ? v.price : p.raw.override ?? p.raw.price, total: lineTotal(unitPrice, i.qty, p.unit), problem });
  }
  return { id: c.id, branchId: c.branch_id, couponCode: c.coupon_code, lines, subtotal: lines.reduce((a, l) => a + l.total, 0), ok: lines.length > 0 && lines.every((l) => !l.problem) };
}
/** Sepet, mağazaya özel bir çerezle bulunur; başka mağazanın sepetiyle karışması mümkün değildir. */
export async function ensureCart(t: Tx, tenantId: string, token: string, branchId: string) {
  const b = await t.one('select id from branches where id=$1 and active', [branchId]);
  if (!b) throw new AppError('Şube bulunamadı.');
  return (await t.one(`insert into carts(tenant_id,token_hash,branch_id) values ($1,$2,$3) on conflict (tenant_id,token_hash) do update set updated_at=now() returning *`, [tenantId, sha(token), branchId]))!;
}
export async function addToCart(t: Tx, tenantId: string, cart: any, i: { productId: string; variantId?: string | null; qty: number }) {
  if (!isUuid(i.productId) || (i.variantId && !isUuid(i.variantId))) throw new AppError('Ürün bulunamadı.');
  const [p] = await listProducts(t, { branchId: cart.branch_id, ids: [i.productId] });
  if (!p) throw new AppError('Bu ürün artık satışta değil.');
  const v = i.variantId ? p.variants.find((x) => x.id === i.variantId) : undefined;
  if (p.variants.length && !v) throw new AppError('Bir seçenek belirleyin.');
  if (!qtyValid(i.qty, p.min_qty, p.step)) throw new AppError(`En az ${fmtQty(p.min_qty, p.unit, p.unit_label)} alınabilir.`);
  const cur = await t.one(`select id, qty::float8 as qty from cart_items where cart_id=$1 and product_id=$2 and variant_id is not distinct from $3::uuid`, [cart.id, p.id, v?.id ?? null]);
  let next = Math.round(((cur?.qty ?? 0) + i.qty) * 1000) / 1000;
  if (!qtyValid(next, p.min_qty, p.step)) { const s = p.step; next = Math.round((p.min_qty + Math.ceil((next - p.min_qty) / s - 1e-9) * s) * 1000) / 1000; }
  const stock = v ? v.stock : p.stock;
  if (stock != null && next > stock) throw new AppError(stock >= p.min_qty ? `Stokta ${fmtQty(stock, p.unit, p.unit_label)} var.` : 'Bu ürün tükendi.');
  await t.q(`insert into cart_items(tenant_id,cart_id,product_id,variant_id,qty) values ($1,$2,$3,$4,$5) on conflict (tenant_id,cart_id,product_id,variant_id) do update set qty=excluded.qty`, [tenantId, cart.id, p.id, v?.id ?? null, next]);
}

// ───────── Tutar hesabı ─────────
export interface Quote { subtotal: number; discount: number; fee: number; baseFee: number; total: number; zone: any | null; couponError: string; minOrder: number; toFree: number; pricing: Pricing & { couponCampaign: Rule | null } }
export async function quote(t: Tx, cart: Cart, method: Method, zoneId?: string | null, who: Shopper & { atPlacement?: string } = {}, now = new Date(), lock = false): Promise<Quote> {
  const pricing = await priceCart(t, cart.lines.map((l) => ({ key: l.id, product: l.product, price: l.unitPrice, list: l.listPrice, qty: l.qty })), cart.couponCode, who, now, lock);
  const zone = method === 'delivery' && isUuid(zoneId) ? (await t.one('select * from delivery_zones where id=$1 and branch_id=$2 and active', [zoneId, cart.branchId])) ?? null : null;
  const net = pricing.net, baseFee = zone ? (zone.free_over != null && net >= zone.free_over ? 0 : zone.fee) : 0, fee = pricing.freeDelivery ? 0 : baseFee;
  return { subtotal: pricing.gross, discount: pricing.discount, fee, baseFee, total: net + fee, zone, couponError: pricing.couponError, minOrder: zone?.min_order ?? 0, toFree: !pricing.freeDelivery && zone?.free_over != null && zone.fee > 0 ? Math.max(0, zone.free_over - net) : 0, pricing };
}

// ───────── Sipariş oluşturma ─────────
export interface PlaceInput {
  cartToken: string; idempotencyKey: string; expectedTotal: number; method: Method; zoneId?: string | null; day: string; slotId: string; name: string; phone: string; email?: string;
  address?: string; addressNote?: string; note?: string; payMethod: string; customerId?: string | null; consent: boolean; whatsapp?: boolean; point?: Partial<Pt> | null; source?: 'tekrar'; link?: string;
}
export const normPhone = (v: string) => { let d = v.replace(/\D/g, ''); if (d.startsWith('90') && d.length === 12) d = d.slice(2); if (d.startsWith('0')) d = d.slice(1); return /^[2-5]\d{9}$/.test(d) ? '0' + d : null; };

/** Fiyat, stok, kapasite, bölge ve kupon burada, tek işlemde ve satır kilitleri altında yeniden doğrulanır. Tarayıcıdan gelen tutara güvenilmez. */
export async function placeOrder(tenantId: string, i: PlaceInput, now = new Date()): Promise<{ token: string; orderNo: number; orderId: string }> {
  const phone = normPhone(i.phone);
  if (i.name.trim().length < 3) throw new AppError('Adınızı ve soyadınızı yazın.');
  if (!phone) throw new AppError('Telefon numarasını kontrol edin. Örnek: 0532 123 45 67');
  if (i.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(i.email)) throw new AppError('E-posta adresini kontrol edin.');
  if (!i.consent) throw new AppError('Devam etmek için ön bilgilendirme formunu ve satış sözleşmesini onaylayın.');
  if (!/^[\w-]{16,80}$/.test(i.idempotencyKey)) throw new AppError('Sayfayı yenileyip yeniden deneyin.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.day) || !isUuid(i.slotId)) throw new AppError('Teslimat günü ve saatini seçin.');
  if (i.method !== 'delivery' && i.method !== 'pickup') throw new AppError('Teslimat yöntemini seçin.');
  return withTenant(tenantId, async (t) => {
    // Çift tıklama ve yeniden denemeler aynı siparişi döndürür.
    await t.q('select pg_advisory_xact_lock(hashtext($1))', [tenantId + i.idempotencyKey]);
    const dup = await t.one('select id, order_no, track_token from orders where idempotency_key=$1', [i.idempotencyKey]);
    if (dup) return { token: dup.track_token, orderNo: dup.order_no, orderId: dup.id };
    const ten = (await t.one('select t.name, t.slug, t.status, s.status as sub from tenants t join subscriptions s on s.tenant_id=t.id'))!;
    if (ten.status !== 'active' || ten.sub === 'suspended') throw new AppError('Mağaza şu anda sipariş almıyor.');
    const set = (await t.one('select * from tenant_settings'))!;
    if (!i.customerId && !set.guest_checkout) throw new AppError('Sipariş vermek için giriş yapın.');
    if (!(set.pay_methods as string[]).includes(i.payMethod)) throw new AppError('Ödeme yöntemini seçin.');

    const row = await t.one('select * from carts where token_hash=$1 for update', [sha(i.cartToken)]);
    if (!row) throw new AppError('Sepetiniz boş.');
    // Şube satırı kilidi günlük kapasiteyi, depo satırı kilitleri aynı ürünün iki kez satılmasını önler.
    await t.q('select 1 from branches where id=$1 for update', [row.branch_id]);
    await lockBranchStock(t, row.branch_id);
    const cart = await loadCart(t, row);
    if (!cart.lines.length) throw new AppError('Sepetiniz boş.');
    const bad = cart.lines.find((l) => l.problem);
    if (bad) throw new AppError(`${bad.product.name}: ${bad.problem}`);

    const slot = (await availableDays(t, cart.branchId, i.method, now)).find((d) => d.day === i.day)?.slots.find((s) => s.id === i.slotId);
    if (!slot) throw new AppError('Seçtiğiniz saat doldu veya kapandı. Başka bir saat seçin.');
    const q = await quote(t, cart, i.method, i.zoneId, { customerId: i.customerId, atPlacement: phone }, now, true);
    if (i.method === 'delivery') {
      if (!q.zone) throw new AppError('Teslimat bölgenizi seçin.');
      if ((i.address ?? '').trim().length < 10) throw new AppError('Açık adresinizi yazın: mahalle, sokak, kapı ve daire numarası.');
      if (q.subtotal - q.discount < q.minOrder) throw new AppError(`${q.zone.name} için en düşük sipariş tutarı ${money(q.minOrder)}.`);
    }
    if (q.couponError) throw new AppError(q.couponError);
    if (q.total !== i.expectedTotal) throw new AppError('Sepetinizdeki fiyatlar güncellendi. Yeni toplamı kontrol edip yeniden onaylayın.');

    let customerId = i.customerId ?? null;
    if (customerId) { if (!(await t.one('select 1 from customers where id=$1 and anonymized_at is null', [customerId]))) throw new AppError('Oturumunuz kapanmış. Yeniden giriş yapın.'); }
    else customerId = (await t.one<{ id: string }>('insert into customers(tenant_id,name,phone,email) values ($1,$2,$3,$4) returning id', [tenantId, i.name.trim(), phone, (i.email ?? '').toLowerCase()]))!.id;

    const orderNo = (await t.one<{ n: number }>('update tenants set order_seq=order_seq+1 where id=$1 returning order_seq as n', [tenantId]))!.n;
    const token = newToken();
    const o = (await t.one(`insert into orders(tenant_id,branch_id,order_no,customer_id,method,delivery_date,slot_id,slot_label,slot_start,zone_id,zone_name,address,address_note,contact_name,contact_phone,contact_email,
        subtotal,discount,coupon_code,delivery_fee,total,placed_total,pay_method,note,idempotency_key,track_token,consent,source,wa_ok,lat,lng)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30) returning *`,
      [tenantId, cart.branchId, orderNo, customerId, i.method, i.day, slot.id, `${slot.start}–${slot.end}`, slot.start, q.zone?.id ?? null, q.zone?.name ?? '', i.method === 'delivery' ? i.address!.trim() : '', (i.addressNote ?? '').trim().slice(0, 300),
        i.name.trim(), phone, (i.email ?? '').toLowerCase(), q.subtotal, q.discount, q.pricing.couponCampaign ? cart.couponCode : '', q.fee, q.total,
        i.payMethod, (i.note ?? '').trim().slice(0, 500), i.idempotencyKey, token, JSON.stringify({ sozlesme: new Date().toISOString() }), i.source ?? (row.source === 'whatsapp' ? 'whatsapp' : 'magaza'), !!i.whatsapp, valid(i.point) ? i.point.lat : null, valid(i.point) ? i.point.lng : null]))!;
    if (i.whatsapp) await t.q(`insert into communication_consents(tenant_id,channel,purpose,address,customer_id,granted,source) values ($1,'whatsapp','islem',$2,$3,true,'ödeme sayfası')`, [tenantId, phone, customerId]);
    const itemIds = new Map<string, string>();
    for (const l of cart.lines) {
      const item = (await t.one<{ id: string }>(`insert into order_items(tenant_id,order_id,product_id,variant_id,name,variant_name,unit,unit_label,qty,unit_price,line_total,stock_tracked,note,unit_cost,category_id,category_name,discount,list_price) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) returning id`,
        [tenantId, o.id, l.product.id, l.variantId, l.product.name, l.variantName, l.product.unit, l.product.unit_label, l.qty, l.unitPrice, l.total, l.product.raw.track_stock, l.note, unitCost(l), l.product.category_id, l.product.category_name ?? '', q.pricing.perLine[l.id] ?? 0, l.listPrice]))!;
      itemIds.set(l.id, item.id);
      if (l.product.raw.track_stock) await reserve(t, tenantId, cart.branchId, { orderId: o.id, itemId: item.id, productId: l.product.id, variantId: l.variantId, qty: l.qty, name: l.product.name });
    }
    if (i.link) await t.q(`insert into social_click_events(tenant_id,link_id,kind,order_id) select $1,id,'siparis',$3 from social_campaign_links where code=$2 on conflict do nothing`, [tenantId, i.link, o.id]);
    await recordUsage(t, tenantId, { orderId: o.id, phone, code: cart.couponCode }, q.pricing, itemIds);
    await t.q(`insert into payments(tenant_id,order_id,method,amount) values ($1,$2,$3,$4)`, [tenantId, o.id, i.payMethod, q.total]);
    await t.q(`insert into order_events(tenant_id,order_id,kind,actor) values ($1,$2,'alindi','müşteri')`, [tenantId, o.id]);
    await t.q('delete from cart_items where cart_id=$1', [cart.id]);
    await t.q(`update carts set coupon_code='', source='magaza' where id=$1`, [cart.id]);
    await emitOrder(t, tenantId, o.id, 'alindi', `siparis:${o.id}:alindi`);
    const when = `${fmtDay(i.day, { day: 'numeric', month: 'long' })}, ${slot.start}–${slot.end}`;
    await emitBusiness(t, tenantId, { type: 'yeni_siparis', key: `siparis:${o.id}:alindi`, title: `Yeni sipariş #${orderNo}`, body: `${i.name.trim()}, ${cart.lines.length} ürün, ${money(q.total)}. Teslimat: ${when}.${i.note?.trim() ? ' Müşteri notu var.' : ''}`,
      safe: `${cart.lines.length} ürün, ${money(q.total)}. Teslimat: ${when}.`, link: `/panel/siparisler/${o.id}`, branchId: cart.branchId, orderId: o.id });
    return { token, orderNo, orderId: o.id };
  });
}

/** Sipariş anındaki birim maliyet (alış + diğer). Girilmemişse null kalır; kâr hesabına uydurma değer girmez. */
function unitCost(l: CartLine): number | null {
  const base = (l.variantId ? l.product.variants.find((v) => v.id === l.variantId)?.cost : null) ?? (l.variantId && l.product.variants.some((v) => v.rawPrice != null) ? null : l.product.raw.cost);
  return base == null ? null : base + (l.product.raw.extra_cost ?? 0);
}

// ───────── Sipariş yönetimi ─────────
export interface Actor { id?: string | null; name: string; branchId?: string | null }
async function lockOrder(t: Tx, id: string, a: Actor) {
  const o = isUuid(id) ? await t.one('select * from orders where id=$1 for update', [id]) : undefined;
  if (!o || (a.branchId && o.branch_id !== a.branchId)) throw new AppError('Sipariş bulunamadı.');
  return o;
}
export async function setStatus(t: Tx, tenantId: string, id: string, status: string, a: Actor, reason = '') {
  const o = await lockOrder(t, id, a);
  if (!STATUS[o.status].next.includes(status)) throw new AppError(`"${statusName(o.status, o.method)}" durumundaki sipariş "${statusName(status, o.method)}" yapılamaz.`);
  if (status === 'iptal') await releaseOrder(t, tenantId, o, a);
  if (status === 'iade') await releaseUsage(t, id);
  if (status === 'onaylandi') await consumeReservations(t, tenantId, id, a);
  const paid = status === 'tamamlandi' && o.pay_status === 'bekliyor' && o.pay_method.startsWith('kapida');
  const refund = (status === 'iptal' || status === 'iade') && o.pay_status === 'odendi';
  await syncAssignment(t, tenantId, id, status, a.name);
  const n = (await t.one(`update orders set status=$2, cancel_reason=$3, pay_status=$4, updated_at=now(), completed_at=case when $2='tamamlandi' then now() else completed_at end, cancelled_at=case when $2='iptal' then now() end, returned_at=case when $2='iade' then now() end where id=$1 returning *`, [id, status, ['iptal', 'iade'].includes(status) ? reason.slice(0, 300) : '', paid ? 'odendi' : refund ? 'iade' : o.pay_status]))!;
  if (paid) await t.q(`insert into order_events(tenant_id,order_id,kind,actor) values ($1,$2,'odendi',$3)`, [tenantId, id, a.name]);
  if (paid || refund) await t.q('update payments set status=$2, amount=$3 where order_id=$1', [id, n.pay_status, o.total]);
  await t.q('insert into order_events(tenant_id,order_id,kind,actor,note) values ($1,$2,$3,$4,$5)', [tenantId, id, status, a.name, reason.slice(0, 300)]);
  await emitOrder(t, tenantId, id, status, `siparis:${id}:${status}${o.attempts ? `:${o.attempts}` : ''}`);
  if (status === 'onaylandi' && o.method === 'delivery' && (await t.one('select auto_assign from tenant_settings'))!.auto_assign) await autoAssign(t, tenantId, o.delivery_date, { name: 'otomatik dağıtım' }, id);
  if (status === 'tamamlandi') await emitBusiness(t, tenantId, { type: 'siparis_teslim', key: `siparis:${id}:teslim`, title: `#${o.order_no} teslim edildi`, body: `${o.contact_name}, ${money(o.total)}.`, safe: `Sipariş #${o.order_no} tamamlandı.`, link: `/panel/siparisler/${id}`, branchId: o.branch_id, orderId: id });
  return n;
}
async function releaseOrder(t: Tx, tenantId: string, o: any, a: Actor) {
  await lockBranchStock(t, o.branch_id);
  await releaseOrderStock(t, tenantId, o.id, a);
  await releaseUsage(t, o.id);
}
export async function markPaid(t: Tx, tenantId: string, id: string, a: Actor) {
  const o = await lockOrder(t, id, a);
  if (o.pay_status !== 'bekliyor' || o.status === 'iptal') throw new AppError('Bu siparişin ödemesi işaretlenemez.');
  await t.q(`update orders set pay_status='odendi' where id=$1`, [id]);
  await t.q(`update payments set status='odendi', amount=$2 where order_id=$1`, [id, o.total]);
  await t.q(`insert into order_events(tenant_id,order_id,kind,actor) values ($1,$2,'odendi',$3)`, [tenantId, id, a.name]);
  await emitBusiness(t, tenantId, { type: 'odeme', key: `siparis:${id}:odendi`, title: `#${o.order_no} ödemesi alındı`, body: `${money(o.total)}, ${a.name} işaretledi.`, link: `/panel/siparisler/${id}`, branchId: o.branch_id, orderId: id });
}

/** Tartılı üründe gerçek gramaj girilir; tutar yeniden hesaplanır. Müşterinin onayladığı miktar, tolerans oranından fazla aşılamaz. */
export async function weighItem(t: Tx, tenantId: string, orderId: string, itemId: string, actual: number, a: Actor) {
  const o = await lockOrder(t, orderId, a);
  if (!['alindi', 'onaylandi', 'hazirlaniyor'].includes(o.status)) throw new AppError('Teslimata çıkan siparişte tartım değiştirilemez.');
  if (o.pay_status === 'odendi') throw new AppError('Ödemesi alınmış siparişte tartım değiştirilemez.');
  const it = isUuid(itemId) ? await t.one('select *, qty::float8 as qty, coalesce(actual_qty,qty)::float8 as cur from order_items where id=$1 and order_id=$2', [itemId, orderId]) : undefined;
  if (!it || !UNITS[it.unit as Unit].weighed) throw new AppError('Bu ürün tartılı satılmıyor.');
  const tol = (await t.one('select weigh_tolerance as n from tenant_settings'))!.n, max = Math.floor(it.qty * (100 + tol) * 10 + 1e-6) / 1000;
  if (!(actual > 0) || actual > max) throw new AppError(`Müşteri ${fmtQty(it.qty, it.unit)} onayladı. En fazla ${fmtQty(max, it.unit)} girebilirsiniz (yüzde ${tol} tartı payı).`);
  const lt = lineTotal(it.unit_price, actual, it.unit);
  await t.q('update order_items set actual_qty=$2, line_total=$3, discount=$4 where id=$1', [itemId, actual, lt, await rescaleItem(t, itemId, actual / it.qty, lt)]);
  if (it.stock_tracked && it.product_id && actual !== it.cur) await adjustOrderItem(t, tenantId, a, { orderId, itemId, branchId: o.branch_id, productId: it.product_id, variantId: it.variant_id, from: it.cur, to: actual, name: it.name, unit: it.unit });
  const { n: sub, d: discount } = (await t.one('select sum(line_total)::int as n, sum(discount)::int as d from order_items where order_id=$1', [orderId]))!, total = sub - discount + o.delivery_fee;
  await t.q('update orders set subtotal=$2, discount=$3, total=$4, updated_at=now() where id=$1', [orderId, sub, discount, total]);
  await t.q('update payments set amount=$2 where order_id=$1', [orderId, total]);
  await t.q(`insert into order_events(tenant_id,order_id,kind,actor,note) values ($1,$2,'tartildi',$3,$4)`, [tenantId, orderId, a.name, `${it.name}: ${fmtQty(it.qty, it.unit)} yerine ${fmtQty(actual, it.unit)}`]);
  if (total !== o.total) await emitWeighed(t, tenantId, orderId);
}

const hoursLeft = (o: any, now: Date) => (slotInstant(o.delivery_date, o.slot_start).getTime() - now.getTime()) / 3600e3;
export function customerRights(o: any, set: any, now = new Date()) {
  const early = ['alindi', 'onaylandi'].includes(o.status), h = hoursLeft(o, now);
  return { cancel: early && h >= set.cancel_hours, change: early && h >= set.change_hours };
}
export async function customerCancel(t: Tx, tenantId: string, token: string, now = new Date()) {
  const o = await t.one('select * from orders where track_token=$1', [token]);
  if (!o) throw new AppError('Sipariş bulunamadı.');
  if (!customerRights(o, await t.one('select * from tenant_settings'), now).cancel) throw new AppError('İptal süresi doldu. Mağazayı arayın.');
  await setStatus(t, tenantId, o.id, 'iptal', { name: 'müşteri' }, 'Müşteri iptal etti');
  await emitBusiness(t, tenantId, { type: 'siparis_iptal', key: `siparis:${o.id}:iptal`, title: `Sipariş #${o.order_no} iptal edildi`, body: `${o.contact_name} siparişini iptal etti. Tutar: ${money(o.total)}.`, safe: 'Müşteri siparişini iptal etti.', link: `/panel/siparisler/${o.id}`, branchId: o.branch_id, orderId: o.id });
}
async function moveSlot(t: Tx, tenantId: string, o: any, day: string, slotId: string, actor: string, now: Date) {
  await t.q('select 1 from branches where id=$1 for update', [o.branch_id]);
  const s = (await availableDays(t, o.branch_id, o.method, now, o.id)).find((d) => d.day === day)?.slots.find((x) => x.id === slotId);
  if (!s) throw new AppError('Bu saat doldu. Başka bir saat seçin.');
  if (o.delivery_date === day && o.slot_id === s.id) throw new AppError('Sipariş zaten bu gün ve saatte.');
  await t.q('update orders set delivery_date=$2, slot_id=$3, slot_label=$4, slot_start=$5, updated_at=now() where id=$1', [o.id, day, s.id, `${s.start}–${s.end}`, s.start]);
  const ev = (await t.one(`insert into order_events(tenant_id,order_id,kind,actor,note) values ($1,$2,'tarih',$3,$4) returning id`, [tenantId, o.id, actor, `${fmtDay(day)} ${s.start}–${s.end}`]))!;
  await emitOrder(t, tenantId, o.id, 'tarih', `siparis:${o.id}:tarih:${ev.id}`);
  return { ev: ev.id, when: `${fmtDay(day, { day: 'numeric', month: 'long' })}, ${s.start}–${s.end}` };
}
export async function reschedule(t: Tx, tenantId: string, token: string, day: string, slotId: string, now = new Date()) {
  const o = await t.one('select * from orders where track_token=$1 for update', [token]);
  if (!o) throw new AppError('Sipariş bulunamadı.');
  if (!customerRights(o, await t.one('select * from tenant_settings'), now).change) throw new AppError('Değişiklik süresi doldu. Mağazayı arayın.');
  const r = await moveSlot(t, tenantId, o, day, slotId, 'müşteri', now);
  await emitBusiness(t, tenantId, { type: 'siparis_degisti', key: `siparis:${o.id}:tarih:${r.ev}`, title: `Sipariş #${o.order_no} günü değişti`, body: `${o.contact_name} teslimatı ${r.when} olarak değiştirdi.`, safe: `Yeni teslimat: ${r.when}.`, link: `/panel/siparisler/${o.id}`, branchId: o.branch_id, orderId: o.id });
}
export async function staffReschedule(t: Tx, tenantId: string, id: string, day: string, slotId: string, a: Actor, now = new Date()) {
  const o = await lockOrder(t, id, a);
  if (!['alindi', 'onaylandi', 'hazirlaniyor'].includes(o.status)) throw new AppError('Bu siparişin teslimat zamanı değiştirilemez.');
  await moveSlot(t, tenantId, o, day, slotId, a.name, now);
}
/** Eski siparişi sepete ekler; artık satılmayan veya stokta olmayan ürünleri atlar. */
export async function reorder(t: Tx, tenantId: string, cart: any, orderId: string, customerId: string) {
  let skipped = 0;
  if (!isUuid(orderId) || !(await t.one('select 1 from orders where id=$1 and customer_id=$2', [orderId, customerId]))) throw new AppError('Sipariş bulunamadı.');
  for (const it of await t.q('select product_id, variant_id, qty::float8 as qty from order_items where order_id=$1', [orderId]))
    try { if (!it.product_id) throw new AppError(''); await addToCart(t, tenantId, cart, { productId: it.product_id, variantId: it.variant_id, qty: it.qty }); } catch (e) { if (!(e instanceof AppError)) throw e; skipped++; }
  return skipped;
}
