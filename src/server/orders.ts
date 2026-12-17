import { AppError, isUuid, withTenant, type Tx } from './db';
import { newToken, sha } from './crypto';
import { listProducts, type StoreProduct } from './catalog';
import { asapSlot, availableDays, hhmm, type Method, type OrderMethod } from './delivery';
import { choose, explode, makeable, merge, optionCosts, optionText, partKey, sellable, type Chosen, type Part } from './food';
import { fireKitchen, openTab } from './kitchen';
import { entitlements } from './tenants';
import { emitBusiness, emitOrder, emitWeighed } from './notify';
import { priceCart, recordUsage, releaseUsage, rescaleItem, type Shopper } from './campaigns';
import type { Result as Pricing, Rule } from '@/lib/campaign-engine';
import { autoAssign, syncAssignment } from './couriers';
import { valid, type Pt } from '@/lib/route';
import { collect, onlineReady, PAY_WINDOW, settle, uncollected } from './payments';
import { adjustOrderItem, consumeReservations, lockBranchStock, releaseOrderStock, reserve } from './warehouse';
import { counted, fmtDay, fmtQty, lineTotal, money, onHand, payFits, payFor, qtyValid, slotInstant, vatIn, STATUS, statusName, today, UNITS, type Unit } from '@/lib/domain';

// ───────── Sepet ─────────
export interface CartLine { id: string; product: StoreProduct; variantId: string | null; variantName: string; qty: number; note: string; unitPrice: number; listPrice: number; total: number; problem: string; options: Chosen[]; optionsText: string; extra: number; parts: Part[] }
export interface Cart { id: string; branchId: string; couponCode: string; lines: CartLine[]; subtotal: number; ok: boolean }
const EMPTY = (branchId: string): Cart => ({ id: '', branchId, couponCode: '', lines: [], subtotal: 0, ok: false });

export async function readCart(t: Tx, token: string | undefined, fallbackBranch: string): Promise<Cart> {
  const c = token ? await t.one('select c.* from carts c join branches b on b.tenant_id=c.tenant_id and b.id=c.branch_id and b.active where token_hash=$1', [sha(token)]) : undefined;
  return c ? loadCart(t, c) : EMPTY(fallbackBranch);
}
async function loadCart(t: Tx, c: any): Promise<Cart> {
  const items = await t.q('select id, product_id, variant_id, qty::float8 as qty, note, options from cart_items where cart_id=$1 order by created_at, id', [c.id]);
  const map = new Map((items.length ? await listProducts(t, { branchId: c.branch_id, ids: items.map((i) => i.product_id), limit: 500 }) : []).map((p) => [p.id, p]));
  const lines: CartLine[] = [], picked = new Map(items.filter((i) => map.has(i.product_id)).map((i) => [i.id, choose(map.get(i.product_id)!, i.options)]));
  const parts = await explode(t, items.flatMap((i) => [{ productId: i.product_id, variantId: i.variant_id }, ...(picked.get(i.id)?.chosen ?? []).filter((c) => c.productId).map((c) => ({ productId: c.productId!, variantId: c.variantId }))]));
  // Stok sepetteki bütün satırlar için ortaktır: aynı lavaşı kullanan iki dürüm birlikte sayılır.
  const need = (i: any) => merge([...parts(i.product_id, i.variant_id), ...(picked.get(i.id)?.chosen ?? []).filter((c) => c.productId).flatMap((c) => parts(c.productId!, c.variantId).map((x) => ({ ...x, per: x.per * c.qty! })))]), have = await sellable(t, c.branch_id, items.flatMap((i) => need(i).map((x) => x.productId)));
  for (const i of items) {
    const p = map.get(i.product_id);
    if (!p) { await t.q('delete from cart_items where id=$1', [i.id]); continue; } // satıştan kalkmış ürün
    const v = i.variant_id ? p.variants.find((x) => x.id === i.variant_id) : undefined;
    const ch = picked.get(i.id)!, extra = counted(p.unit) ? ch.price : 0, unitPrice = (v ? v.price : p.price) + extra, np = need(i), stock = makeable2(np, have, p.unit);
    let problem = '';
    if ((i.variant_id && !v) || (!i.variant_id && p.variants.length)) problem = 'Bu seçenek artık yok. Ürünü çıkarıp yeniden ekleyin.';
    else if (!qtyValid(i.qty, p.min_qty, p.step)) problem = `En az ${fmtQty(p.min_qty, p.unit, p.unit_label)} alınabilir. Miktarı yeniden seçin.`;
    else if (ch.problem) problem = ch.problem;
    else if (stock != null && i.qty > stock) problem = stock >= p.min_qty ? `Stokta ${fmtQty(stock, p.unit, p.unit_label)} kaldı. Miktarı azaltın.` : 'Bu ürün tükendi. Devam etmek için sepetten çıkarın.';
    for (const x of np) { const k = partKey(x.productId, x.variantId); have.set(k, Math.max(0, (have.get(k) ?? 0) - x.per * i.qty)); }
    lines.push({ id: i.id, product: p, variantId: i.variant_id, variantName: v?.name ?? '', qty: i.qty, note: i.note, unitPrice, listPrice: (v ? v.price : p.raw.override ?? p.raw.price) + extra, total: lineTotal(unitPrice, i.qty, p.unit), problem, options: ch.chosen, optionsText: optionText(ch.chosen), extra, parts: np });
  }
  return { id: c.id, branchId: c.branch_id, couponCode: c.coupon_code, lines, subtotal: lines.reduce((a, l) => a + l.total, 0), ok: lines.length > 0 && lines.every((l) => !l.problem) };
}
/** Sayılan üründe tam adet, tartılı üründe kalan miktar. Stoğu izlenmeyen ürün için sınır yok (null). */
const makeable2 = (p: Part[], have: Map<string, number>, unit: Unit) => (!p.length ? null : counted(unit) ? makeable(p, have) : Math.round(Math.min(...p.map((x) => (have.get(partKey(x.productId, x.variantId)) ?? 0) / x.per)) * 1000) / 1000);
/** Sepet, mağazaya özel bir çerezle bulunur; başka mağazanın sepetiyle karışması mümkün değildir. */
export async function ensureCart(t: Tx, tenantId: string, token: string, branchId: string) {
  const b = await t.one('select id from branches where id=$1 and active', [branchId]);
  if (!b) throw new AppError('Şube bulunamadı.');
  return (await t.one(`insert into carts(tenant_id,token_hash,branch_id) values ($1,$2,$3) on conflict (tenant_id,token_hash) do update set updated_at=now() returning *`, [tenantId, sha(token), branchId]))!;
}
/** Satırın kendisi ya da aynı stoğu paylaştığı başka bir satır karşılanamıyorsa nedenini söyler. */
export function stockClash(lines: CartLine[], id: string): string {
  const me = lines.find((l) => l.id === id); if (!me) return ''; if (me.problem) return me.problem.replace(' Devam etmek için sepetten çıkarın.', '');
  const other = lines.find((l) => l.problem && l.parts.some((a) => me.parts.some((b) => partKey(a.productId, a.variantId) === partKey(b.productId, b.variantId))));
  return other ? `Sepetinizdeki ${other.product.name} ile birlikte bu kadar hazırlanamıyor. Miktarı azaltın.` : '';
}
export async function addToCart(t: Tx, tenantId: string, cart: any, i: { productId: string; variantId?: string | null; qty: number; options?: string[] | null; note?: string }) {
  if (!isUuid(i.productId) || (i.variantId && !isUuid(i.variantId))) throw new AppError('Ürün bulunamadı.');
  const [p] = await listProducts(t, { branchId: cart.branch_id, ids: [i.productId] });
  if (!p) throw new AppError('Bu ürün artık satışta değil.');
  const v = i.variantId ? p.variants.find((x) => x.id === i.variantId) : undefined;
  if (p.variants.length && !v) throw new AppError('Bir seçenek belirleyin.');
  if (!qtyValid(i.qty, p.min_qty, p.step)) throw new AppError(`En az ${fmtQty(p.min_qty, p.unit, p.unit_label)} alınabilir.`);
  const ch = choose(p, i.options); if (ch.problem) throw new AppError(ch.problem); const ids = ch.chosen.map((c) => c.id), key = [...ids].sort().join(',');
  const cur = await t.one(`select id, qty::float8 as qty from cart_items where cart_id=$1 and product_id=$2 and variant_id is not distinct from $3::uuid and opt_key=$4`, [cart.id, p.id, v?.id ?? null, key]);
  let next = Math.round(((cur?.qty ?? 0) + i.qty) * 1000) / 1000;
  if (!qtyValid(next, p.min_qty, p.step)) { const s = p.step; next = Math.round((p.min_qty + Math.ceil((next - p.min_qty) / s - 1e-9) * s) * 1000) / 1000; }
  const stock = v ? v.stock : p.stock;
  if (stock != null && !p.composed && next > stock) throw new AppError(stock >= p.min_qty ? `Stokta ${fmtQty(stock, p.unit, p.unit_label)} var.` : 'Bu ürün tükendi.');
  const row = (await t.one(`insert into cart_items(tenant_id,cart_id,product_id,variant_id,qty,options,opt_key,note) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (tenant_id,cart_id,product_id,variant_id,opt_key) do update set qty=excluded.qty, note=case when excluded.note<>'' then excluded.note else cart_items.note end returning id`, [tenantId, cart.id, p.id, v?.id ?? null, next, JSON.stringify(ids), key, (i.note ?? '').trim().slice(0, 200)]))!;
  // Ortak malzeme sepetin tamamına yetmeli; yetmiyorsa ekleme geri alınır.
  const clash = stockClash((await loadCart(t, { ...cart, coupon_code: cart.coupon_code ?? '' })).lines, row.id); if (clash) throw new AppError(clash);
}

// ───────── Tutar hesabı ─────────
export interface Quote { subtotal: number; discount: number; fee: number; baseFee: number; total: number; zone: any | null; couponError: string; minOrder: number; toFree: number; pricing: Pricing & { couponCampaign: Rule | null }; /** Ürün tutarının içindeki KDV. Bir ürünün bile oranı bilinmiyorsa null kalır, uydurulmaz. */ vat: number | null; rates: Map<string, number> }
export async function quote(t: Tx, cart: Cart, method: OrderMethod, zoneId?: string | null, who: Shopper & { atPlacement?: string } = {}, now = new Date(), lock = false): Promise<Quote> {
  const pricing = await priceCart(t, cart.lines.map((l) => ({ key: l.id, product: l.product, price: l.unitPrice, list: l.listPrice, extra: l.extra, qty: l.qty })), cart.couponCode, who, now, lock);
  const zone = method === 'delivery' && isUuid(zoneId) ? (await t.one('select * from delivery_zones where id=$1 and branch_id=$2 and active', [zoneId, cart.branchId])) ?? null : null;
  const net = pricing.net, baseFee = zone ? (zone.free_over != null && net >= zone.free_over ? 0 : zone.fee) : 0, fee = pricing.freeDelivery ? 0 : baseFee;
  const rates = new Map((await t.q(`select p.id, coalesce(k.vat_rate, s.vat_rate)::int as r from products p cross join tenant_settings s left join product_costs k on k.product_id=p.id where p.id=any($1::uuid[]) and coalesce(k.vat_rate, s.vat_rate) is not null`, [cart.lines.map((l) => l.product.id)])).map((r) => [r.id as string, r.r as number]));
  const vat = cart.lines.length && cart.lines.every((l) => rates.has(l.product.id)) ? cart.lines.reduce((a, l) => a + vatIn(l.total - (pricing.perLine[l.id] ?? 0), rates.get(l.product.id)!), 0) : null;
  return { vat, rates, subtotal: pricing.gross, discount: pricing.discount, fee, baseFee, total: net + fee, zone, couponError: pricing.couponError, minOrder: zone?.min_order ?? 0, toFree: !pricing.freeDelivery && zone?.free_over != null && zone.fee > 0 ? Math.max(0, zone.free_over - net) : 0, pricing };
}

// ───────── Sipariş oluşturma ─────────
export interface PlaceInput {
  cartToken: string; idempotencyKey: string; expectedTotal: number; method: OrderMethod; zoneId?: string | null; day: string; slotId: string; name: string; phone: string; email?: string;
  address?: string; addressNote?: string; note?: string; payMethod: string; customerId?: string | null; consent: boolean; whatsapp?: boolean; point?: Partial<Pt> | null; source?: 'tekrar'; link?: string;
  /** Hemen: gün ve saat sunucuda belirlenir */ asap?: boolean; tableId?: string | null; people?: number | null; allergyNote?: string; packaging?: string[]; staff?: string;
}
export const normPhone = (v: string) => { let d = v.replace(/\D/g, ''); if (d.startsWith('90') && d.length === 12) d = d.slice(2); if (d.startsWith('0')) d = d.slice(1); return /^[2-5]\d{9}$/.test(d) ? '0' + d : null; };

/** Fiyat, stok, kapasite, bölge ve kupon burada, tek işlemde ve satır kilitleri altında yeniden doğrulanır. Tarayıcıdan gelen tutara güvenilmez. */
export async function placeOrder(tenantId: string, i: PlaceInput, now = new Date()): Promise<{ token: string; orderNo: number; orderId: string }> {
  const masa = i.method === 'masa', phone = normPhone(i.phone) ?? (masa && !i.phone.trim() ? '' : null); if (masa && i.name.trim().length < 2) i = { ...i, name: 'Masa siparişi' };
  if (!masa && i.name.trim().length < 3) throw new AppError('Adınızı ve soyadınızı yazın.');
  if (phone == null) throw new AppError('Telefon numarasını kontrol edin. Örnek: 0532 123 45 67');
  if (i.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(i.email)) throw new AppError('E-posta adresini kontrol edin.');
  if (!masa && !i.consent) throw new AppError('Devam etmek için ön bilgilendirme formunu ve satış sözleşmesini onaylayın.');
  if (!/^[\w-]{16,80}$/.test(i.idempotencyKey)) throw new AppError('Sayfayı yenileyip yeniden deneyin.');
  if (!masa && !i.asap && (!/^\d{4}-\d{2}-\d{2}$/.test(i.day) || !isUuid(i.slotId))) throw new AppError('Teslimat günü ve saatini seçin.');
  if (!['delivery', 'pickup', 'masa'].includes(i.method)) throw new AppError('Teslimat yöntemini seçin.');
  return withTenant(tenantId, async (t) => {
    // Çift tıklama ve yeniden denemeler aynı siparişi döndürür.
    await t.q('select pg_advisory_xact_lock(hashtext($1))', [tenantId + i.idempotencyKey]);
    const dup = await t.one('select id, order_no, track_token from orders where idempotency_key=$1', [i.idempotencyKey]);
    if (dup) return { token: dup.track_token, orderNo: dup.order_no, orderId: dup.id };
    const ten = (await t.one('select t.name, t.slug, t.status, t.published_at, s.status as sub from tenants t join subscriptions s on s.tenant_id=t.id'))!;
    if (ten.status !== 'active' || !ten.published_at || ten.sub === 'suspended') throw new AppError('Mağaza şu anda sipariş almıyor.');
    const set = (await t.one('select * from tenant_settings'))!;
    if (!masa && !i.customerId && !set.guest_checkout) throw new AppError('Sipariş vermek için giriş yapın.');
    if (masa) i = { ...i, payMethod: 'masada' }; else { i = { ...i, payMethod: payFor(i.payMethod, i.method) }; if (!(set.pay_methods as string[]).includes(i.payMethod) || !payFits(i.payMethod, i.method)) throw new AppError('Ödeme yöntemini seçin.'); }
    const online = i.payMethod === 'online'; if (online) { if (!(await onlineReady(t, await entitlements(t, tenantId)))) throw new AppError('Kartla ödeme şu an kapalı. Başka bir ödeme yöntemi seçin.'); if (!i.email) throw new AppError('Kartla ödeme için e-posta adresinizi yazın.'); }

    const row = await t.one('select * from carts where token_hash=$1 for update', [sha(i.cartToken)]);
    if (!row) throw new AppError('Sepetiniz boş.');
    // Şube satırı kilidi günlük kapasiteyi, depo satırı kilitleri aynı ürünün iki kez satılmasını önler.
    await t.q('select 1 from branches where id=$1 for update', [row.branch_id]);
    await lockBranchStock(t, row.branch_id);
    const cart = await loadCart(t, row);
    if (!cart.lines.length) throw new AppError('Sepetiniz boş.');
    const bad = cart.lines.find((l) => l.problem);
    if (bad) throw new AppError(`${bad.product.name}: ${bad.problem}`);

    let slot: { id: string | null; start: string; label: string }, tab: any = null;
    if (masa) { tab = await openTab(t, tenantId, { tableId: i.tableId ?? '', branchId: cart.branchId, people: i.people, by: i.staff ?? 'müşteri' }); i = { ...i, day: today(now) }; slot = { id: null, start: hhmm(now), label: tab.table }; }
    else if (i.asap) { const a = await asapSlot(t, cart.branchId, i.method as Method, cart.lines.map((l) => l.product.prep_minutes ?? 0), now); if (!a) throw new AppError('Şu an hemen sipariş alınmıyor. İleri bir gün ve saat seçin.'); i = { ...i, day: a.day }; slot = { id: a.id, start: a.eta, label: `Hemen, yaklaşık ${a.eta}` }; }
    else { const x = (await availableDays(t, cart.branchId, i.method as Method, now)).find((d) => d.day === i.day)?.slots.find((s) => s.id === i.slotId); if (!x) throw new AppError('Seçtiğiniz saat doldu veya kapandı. Başka bir saat seçin.'); slot = { id: x.id, start: x.start, label: `${x.start}–${x.end}` }; }
    const packs = !masa && i.packaging?.length ? (await t.q('select name from packaging_options where active and id=any($1::uuid[]) order by position, name', [i.packaging.filter(isUuid)])).map((x) => x.name as string) : [];
    const q = await quote(t, cart, i.method, i.zoneId, { customerId: i.customerId, atPlacement: phone || undefined }, now, true);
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
        subtotal,discount,coupon_code,delivery_fee,total,placed_total,pay_method,note,idempotency_key,track_token,consent,source,wa_ok,lat,lng,asap,allergy_note,packaging,table_order_id,pay_due_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35) returning *`,
      [tenantId, cart.branchId, orderNo, customerId, i.method, i.day, slot.id, slot.label, slot.start, q.zone?.id ?? null, q.zone?.name ?? '', i.method === 'delivery' ? i.address!.trim() : '', (i.addressNote ?? '').trim().slice(0, 300),
        i.name.trim(), phone, (i.email ?? '').toLowerCase(), q.subtotal, q.discount, q.pricing.couponCampaign ? cart.couponCode : '', q.fee, q.total,
        i.payMethod, (i.note ?? '').trim().slice(0, 500), i.idempotencyKey, token, JSON.stringify(masa ? {} : { sozlesme: new Date().toISOString() }), i.source ?? (row.source === 'whatsapp' ? 'whatsapp' : 'magaza'), !!i.whatsapp, valid(i.point) ? i.point.lat : null, valid(i.point) ? i.point.lng : null, !!i.asap && !masa, (i.allergyNote ?? '').trim().slice(0, 300), JSON.stringify(packs), tab?.id ?? null, online && q.total > 0 ? new Date(now.getTime() + PAY_WINDOW * 6e4) : null]))!;
    if (i.whatsapp) await t.q(`insert into communication_consents(tenant_id,channel,purpose,address,customer_id,granted,source) values ($1,'whatsapp','islem',$2,$3,true,'ödeme sayfası')`, [tenantId, phone, customerId]);
    const itemIds = new Map<string, string>();
    for (const l of cart.lines) {
      const base = unitCost(l), oc = await optionCosts(t, l.options), cost = base == null || oc == null ? null : base + oc;
      const item = (await t.one<{ id: string }>(`insert into order_items(tenant_id,order_id,product_id,variant_id,name,variant_name,unit,unit_label,qty,unit_price,line_total,stock_tracked,note,unit_cost,category_id,category_name,discount,list_price,options,options_text,kind,vat_rate) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) returning id`,
        [tenantId, o.id, l.product.id, l.variantId, l.product.name, l.variantName, l.product.unit, l.product.unit_label, l.qty, l.unitPrice, l.total, l.product.raw.track_stock && !l.product.composed, l.note, cost, l.product.category_id, l.product.category_name ?? '', q.pricing.perLine[l.id] ?? 0, l.listPrice, JSON.stringify(l.options.map((x) => ({ id: x.id, group: x.group, name: x.name, price: x.price }))), l.optionsText, l.product.kind, q.rates.get(l.product.id) ?? null]))!;
      itemIds.set(l.id, item.id);
      for (const x of l.parts) {
        await t.q('insert into order_item_components(tenant_id,order_id,order_item_id,product_id,variant_id,per_unit,made) values ($1,$2,$3,$4,$5,$6,$7)', [tenantId, o.id, item.id, x.productId, x.variantId, x.per, x.made]);
        await reserve(t, tenantId, cart.branchId, { orderId: o.id, itemId: item.id, productId: x.productId, variantId: x.variantId, qty: x.per * l.qty, name: l.product.name, made: x.made });
      }
    }
    await fireKitchen(t, tenantId, o.id, cart.lines.map((l) => ({ itemId: itemIds.get(l.id)!, line: l })));
    if (i.link) await t.q(`insert into social_click_events(tenant_id,link_id,kind,order_id) select $1,id,'siparis',$3 from social_campaign_links where code=$2 on conflict do nothing`, [tenantId, i.link, o.id]);
    await recordUsage(t, tenantId, { orderId: o.id, phone, code: cart.couponCode }, q.pricing, itemIds);
    if (q.vat != null) await t.q('update orders set vat_total=$2 where id=$1', [o.id, q.vat]);
    // Kampanyayla sıfıra inen siparişte alınacak ödeme yoktur.
    if (q.total === 0) await t.q(`update orders set pay_status='odendi' where id=$1`, [o.id]);
    await t.q(`insert into order_events(tenant_id,order_id,kind,actor) values ($1,$2,'alindi','müşteri')`, [tenantId, o.id]);
    await t.q('delete from cart_items where cart_id=$1', [cart.id]);
    await t.q(`update carts set coupon_code='', source='magaza' where id=$1`, [cart.id]);
    if (!o.pay_due_at) await announce(t, tenantId, o);
    return { token, orderNo, orderId: o.id };
  });
}

/** Yeni siparişi müşteriye ve işletmeye duyurur. Kartla ödenecek siparişte ancak ödeme gelince çağrılır. */
export async function announce(t: Tx, tenantId: string, o: any) {
  const masa = o.method === 'masa', n = (await t.one('select count(*)::int as n from order_items where order_id=$1', [o.id]))!.n; if (!masa) await emitOrder(t, tenantId, o.id, 'alindi', `siparis:${o.id}:alindi`);
  const when = masa ? o.slot_label : `${fmtDay(o.delivery_date, { day: 'numeric', month: 'long' })}, ${o.slot_label}`, yer = masa ? 'Masa' : o.method === 'pickup' ? 'Gel-al' : 'Teslimat', uyari = o.allergy_note ? ' Alerji notu var.' : '';
  await emitBusiness(t, tenantId, { type: 'yeni_siparis', key: `siparis:${o.id}:alindi`, title: `Yeni sipariş #${o.order_no}`, body: `${o.contact_name}, ${n} ürün, ${money(o.total)}. ${yer}: ${when}.${o.note ? ' Müşteri notu var.' : ''}${uyari}`, safe: `${n} ürün, ${money(o.total)}. ${yer}: ${when}.${uyari}`, link: `/panel/siparisler/${o.id}`, branchId: o.branch_id, orderId: o.id });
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
export async function setStatus(t: Tx, tenantId: string, id: string, status: string, a: Actor, reason = '', pay?: string) {
  const o = await lockOrder(t, id, a);
  if (!STATUS[o.status].next.includes(status)) throw new AppError(`"${statusName(o.status, o.method)}" durumundaki sipariş "${statusName(status, o.method)}" yapılamaz.`);
  if (o.pay_due_at && status !== 'iptal') throw new AppError('Müşteri kart ödemesini henüz tamamlamadı. Ödeme gelince sipariş kendiliğinden açılır.');
  if (pay && pay !== 'alinmadi' && !onHand(pay)) throw new AppError('Ödemenin nasıl alındığını seçin.');
  if (status === 'iptal') await releaseOrder(t, tenantId, o, a);
  if (status === 'iade') await releaseUsage(t, id);
  if (status === 'onaylandi') await consumeReservations(t, tenantId, id, a);
  if (status === 'hazirlaniyor') await consumeReservations(t, tenantId, id, a, true);
  if (status === 'yolda') await t.q(`update orders set ready_at=coalesce(ready_at,now()) where id=$1`, [id]), await t.q(`update kitchen_order_items set status='hazir', done_at=now(), done_by=$2 where order_id=$1 and status<>'hazir'`, [id, a.name]);
  await syncAssignment(t, tenantId, id, status, a.name);
  const n = (await t.one(`update orders set status=$2, cancel_reason=$3, pay_due_at=case when $2='iptal' then null else pay_due_at end, updated_at=now(), completed_at=case when $2='tamamlandi' then now() else completed_at end, cancelled_at=case when $2='iptal' then now() end, returned_at=case when $2='iade' then now() end where id=$1 returning *`, [id, status, ['iptal', 'iade'].includes(status) ? reason.slice(0, 300) : '']))!;
  // Teslim, ödemenin alındığı anlamına gelmez: elden ödeme ancak teslim eden "aldım" derse yazılır.
  if (status === 'tamamlandi' && pay && o.total > o.paid_amount) { if (pay === 'alinmadi') await uncollected(t, tenantId, id, a); else await collect(t, tenantId, id, a, { method: pay, quiet: true }); }
  if (['iptal', 'iade'].includes(status) && o.paid_amount > 0) await settle(t, id);
  await t.q('insert into order_events(tenant_id,order_id,kind,actor,note) values ($1,$2,$3,$4,$5)', [tenantId, id, status, a.name, reason.slice(0, 300)]);
  if (o.method !== 'masa') await emitOrder(t, tenantId, id, status, `siparis:${id}:${status}${o.attempts ? `:${o.attempts}` : ''}`);
  if (status === 'onaylandi' && o.method === 'delivery' && (await t.one('select auto_assign from tenant_settings'))!.auto_assign) await autoAssign(t, tenantId, o.delivery_date, { name: 'otomatik dağıtım' }, id);
  if (status === 'tamamlandi' && o.method !== 'masa') await emitBusiness(t, tenantId, { type: 'siparis_teslim', key: `siparis:${id}:teslim`, title: `#${o.order_no} teslim edildi`, body: `${o.contact_name}, ${money(o.total)}.`, safe: `Sipariş #${o.order_no} tamamlandı.`, link: `/panel/siparisler/${id}`, branchId: o.branch_id, orderId: id });
  return n;
}
async function releaseOrder(t: Tx, tenantId: string, o: any, a: Actor) {
  await lockBranchStock(t, o.branch_id);
  await releaseOrderStock(t, tenantId, o.id, a);
  await releaseUsage(t, o.id);
}
export const markPaid = (t: Tx, tenantId: string, id: string, a: Actor, i: { amount?: number | null; method?: string | null; note?: string } = {}) => collect(t, tenantId, id, a, i);

/** Tartılı üründe gerçek gramaj girilir; tutar yeniden hesaplanır. Müşterinin onayladığı miktar, tolerans oranından fazla aşılamaz. */
export async function weighItem(t: Tx, tenantId: string, orderId: string, itemId: string, actual: number, a: Actor) {
  const o = await lockOrder(t, orderId, a);
  if (!['alindi', 'onaylandi', 'hazirlaniyor'].includes(o.status)) throw new AppError('Teslimata çıkan siparişte tartım değiştirilemez.');
  const it = isUuid(itemId) ? await t.one('select *, qty::float8 as qty, coalesce(actual_qty,qty)::float8 as cur from order_items where id=$1 and order_id=$2', [itemId, orderId]) : undefined;
  if (!it || !UNITS[it.unit as Unit].weighed) throw new AppError('Bu ürün tartılı satılmıyor.');
  const tol = (await t.one('select weigh_tolerance as n from tenant_settings'))!.n, max = Math.floor(it.qty * (100 + tol) * 10 + 1e-6) / 1000;
  if (!(actual > 0) || actual > max) throw new AppError(`Müşteri ${fmtQty(it.qty, it.unit)} onayladı. En fazla ${fmtQty(max, it.unit)} girebilirsiniz (yüzde ${tol} tartı payı).`);
  const lt = lineTotal(it.unit_price, actual, it.unit);
  await t.q('update order_items set actual_qty=$2, line_total=$3, discount=$4 where id=$1', [itemId, actual, lt, await rescaleItem(t, itemId, actual / it.qty, lt)]);
  if (it.stock_tracked && it.product_id && actual !== it.cur) await adjustOrderItem(t, tenantId, a, { orderId, itemId, branchId: o.branch_id, productId: it.product_id, variantId: it.variant_id, from: it.cur, to: actual, name: it.name, unit: it.unit });
  else if (!it.stock_tracked && actual !== it.cur) for (const c of await t.q('select c.*, c.per_unit::float8 as per, p.unit from order_item_components c join products p on p.id=c.product_id where c.order_item_id=$1', [itemId])) await adjustOrderItem(t, tenantId, a, { orderId, itemId, branchId: o.branch_id, productId: c.product_id, variantId: c.variant_id, from: Math.round(c.per * it.cur * 1000) / 1000, to: Math.round(c.per * actual * 1000) / 1000, name: it.name, unit: c.unit, made: c.made });
  const { n: sub, d: discount } = (await t.one('select sum(line_total)::int as n, sum(discount)::int as d from order_items where order_id=$1', [orderId]))!, total = sub - discount + o.delivery_fee;
  await t.q('update orders set subtotal=$2, discount=$3, total=$4, updated_at=now() where id=$1', [orderId, sub, discount, total]);
  if (o.vat_total != null) await t.q(`update orders set vat_total=(select sum(round((line_total-discount)*vat_rate::numeric/(100+vat_rate)))::int from order_items where order_id=$1) where id=$1`, [orderId]);
  // Önceden ödenmiş siparişte tutar artamaz; azalırsa fark müşteriye iade edilecek tutar olarak görünür.
  if (o.paid_amount > 0 && total > o.total) throw new AppError('Ödemesi alınmış siparişte onaylanan miktarın üzerine çıkılamaz.');
  if (o.paid_amount > 0) await settle(t, orderId);
  await t.q(`insert into order_events(tenant_id,order_id,kind,actor,note) values ($1,$2,'tartildi',$3,$4)`, [tenantId, orderId, a.name, `${it.name}: ${fmtQty(it.qty, it.unit)} yerine ${fmtQty(actual, it.unit)}`]);
  if (total !== o.total) await emitWeighed(t, tenantId, orderId);
}

const hoursLeft = (o: any, now: Date) => (slotInstant(o.delivery_date, o.slot_start).getTime() - now.getTime()) / 3600e3;
export function customerRights(o: any, set: any, now = new Date()) {
  const early = ['alindi', 'onaylandi'].includes(o.status), h = hoursLeft(o, now);
  return { cancel: (early && h >= set.cancel_hours) || !!o.pay_due_at, change: early && !o.pay_due_at && h >= set.change_hours };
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
  for (const it of await t.q('select product_id, variant_id, qty::float8 as qty, options from order_items where order_id=$1', [orderId]))
    try { if (!it.product_id) throw new AppError(''); await addToCart(t, tenantId, cart, { productId: it.product_id, variantId: it.variant_id, qty: it.qty, options: it.options.map((x: any) => x.id) }); } catch (e) { if (!(e instanceof AppError)) throw e; skipped++; }
  return skipped;
}
