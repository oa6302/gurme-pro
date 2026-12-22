import { AppError, isUuid, type Tx } from './db';
import { emitBusiness } from './notify';
import type { StoreProduct } from './catalog';
import { evaluate, inScope, safePercent, unitPrice, type Kind, type Line, type Result, type Rule } from '@/lib/campaign-engine';
import { addDays, fmtQty, money, today, UNITS, weekday, type Unit } from '@/lib/domain';

export const KINDS: Record<Kind, string> = { urun: 'Ürün veya kategori indirimi', sepet: 'Sepet indirimi', xaly: 'Adet kampanyası', birlikte: 'Paket veya birlikte alım', teslimat: 'Ücretsiz teslimat' };
export const GROUP_KINDS: Record<string, string> = { yeni: 'Henüz siparişi olmayanlar', duzenli: 'En az şu kadar siparişi olanlar', uyuyan: 'Uzun süredir almayanlar', harcama: 'Belirli tutarın üzerinde harcayanlar' };
export const DEFAULT_GROUPS = [['Yeni müşteriler', 'yeni', 0, 730], ['Düzenli müşteriler', 'duzenli', 3, 90], ['Uzun süredir almayanlar', 'uyuyan', 0, 60], ['5.000 TL üzeri alışveriş yapanlar', 'harcama', 500000, 365]] as const;

// ───────── Okuma ─────────
const SEL = `select c.*, c.stock_qty::float8 as stock_qty, c.stock_sold::float8 as stock_sold, g.name as group_name, g.kind as group_kind, g.param, g.days, k.id as coupon_id, k.code, k.max_uses, k.per_customer, k.used as coupon_used, k.active as coupon_active,
  coalesce((select json_agg(json_build_object('id',p.product_id,'qty',p.qty)) from campaign_products p where p.campaign_id=c.id),'[]') as products, coalesce((select json_agg(x.category_id) from campaign_categories x where x.campaign_id=c.id),'[]') as categories, coalesce((select json_agg(json_build_object('days',r.weekdays,'from',r.hour_from,'to',r.hour_to)) from campaign_rules r where r.campaign_id=c.id),'[]') as windows
  from campaigns c left join campaign_customer_groups g on g.id=c.group_id left join coupons k on k.campaign_id=c.id`;
const toRule = (c: any): Rule => ({ id: c.id, name: c.name, kind: c.kind, type: c.discount_type, value: c.value, minCart: c.min_cart, maxDiscount: c.max_discount, buy: c.buy_qty, get: c.get_qty, priority: c.priority, stackable: c.stackable, withCoupon: c.with_coupon, products: c.products.map((p: any) => ({ id: p.id, qty: Number(p.qty) })), categories: c.categories, stockLeft: c.stock_qty == null ? null : Math.max(0, c.stock_qty - c.stock_sold), endsAt: c.ends_at ? new Date(c.ends_at).toISOString() : null, couponId: c.coupon_id });
const hm = (now: Date) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' }).format(now);
export const inWindow = (w: { days: number[]; from: string; to: string }[], now: Date) => !w.length || w.some((x) => x.days.includes(weekday(today(now))) && hm(now) >= x.from && hm(now) < x.to);
const open = (c: any, now: Date) => c.status === 'aktif' && new Date(c.starts_at) <= now && (!c.ends_at || new Date(c.ends_at) > now) && inWindow(c.windows, now) && (c.total_limit == null || c.used < c.total_limit) && (c.stock_qty == null || c.stock_qty - c.stock_sold > 1e-9);

export interface Shopper { customerId?: string | null; phone?: string | null }
async function matches(t: Tx, c: any, phone: string | null): Promise<boolean> {
  // Gruba veya kişiye bağlı kampanya yalnızca giriş yapmış müşteride çalışır; misafirin kim olduğu bilinemez.
  if (!c.group_id && !c.customer_limit) return true;
  if (!phone) return false;
  if (c.customer_limit && (await t.one(`select count(distinct order_id)::int as n from campaign_usage_logs where campaign_id=$1 and customer_key=$2 and released_at is null`, [c.id, phone]))!.n >= c.customer_limit) return false;
  if (!c.group_id) return true;
  const s = (await t.one(`select count(*)::int as all, count(*) filter (where created_at > now() - make_interval(days=>$2::int))::int as n, coalesce(sum(total) filter (where created_at > now() - make_interval(days=>$2::int)),0)::float8 as spent from orders where contact_phone=$1 and status not in ('iptal','iade')`, [phone, c.days]))!;
  return c.group_kind === 'yeni' ? s.all === 0 : c.group_kind === 'duzenli' ? s.n >= Math.max(1, c.param) : c.group_kind === 'uyuyan' ? s.all > 0 && s.n === 0 : s.spent >= c.param;
}
const phoneOf = async (t: Tx, w: Shopper) => w.phone ?? (w.customerId ? (await t.one('select phone from customers where id=$1', [w.customerId]))?.phone ?? null : null);
/** Paket kampanya yönetimini içermiyorsa (ör. paket düşürüldü) kampanyalar silinmez ama mağazada uygulanmaz; ürünün kendi indirimli fiyatı her pakette geçerlidir. */
export async function promoOn(t: Tx) { const id = (await t.one<{ id: string }>('select current_tenant() as id'))?.id; if (!id) return false; const { entitlements } = await import('./tenants'); return !!(await entitlements(t, id)).kampanya; }
export async function liveRules(t: Tx, w: Shopper = {}, now = new Date(), lock = false): Promise<Rule[]> {
  if (!(await promoOn(t))) return [];
  const rows = (await t.q(`${SEL} where c.status='aktif' and not c.coupon_only and c.starts_at <= $1 and (c.ends_at is null or c.ends_at > $1) order by c.id ${lock ? 'for update of c' : ''}`, [now])).filter((c) => open(c, now)); if (!rows.length) return [];
  const phone = await phoneOf(t, w), out: Rule[] = []; for (const c of rows) if (await matches(t, c, phone)) out.push(toRule(c)); return out;
}
async function couponRule(t: Tx, code: string, w: Shopper & { atPlacement?: string }, now: Date, lock: boolean): Promise<{ rule: Rule | null; error: string }> {
  const no = (error: string) => ({ rule: null, error }); if (!(await promoOn(t))) return no('Bu kupon geçerli değil.');
  const c = await t.one(`${SEL} where k.code=$1 ${lock ? 'for update of c, k' : ''}`, [code]);
  if (!c || !c.coupon_active || c.status === 'silindi' || c.status === 'duraklatildi') return no('Bu kupon geçerli değil.');
  if (new Date(c.starts_at) > now) return no('Bu kupon henüz başlamadı.'); if ((c.ends_at && new Date(c.ends_at) <= now) || c.status === 'bitti') return no('Bu kuponun süresi doldu.');
  if (c.max_uses != null && c.coupon_used >= c.max_uses) return no('Bu kuponun kullanım hakkı doldu.'); if (!open(c, now)) return no('Bu kupon şu saatte geçerli değil.');
  const phone = w.atPlacement ?? (await phoneOf(t, w)); if (c.group_id && !(await matches(t, { ...c, customer_limit: null }, await phoneOf(t, w)))) return no('Bu kupon belirli üyelere özel. Giriş yaptığınız hesapta geçerli değil.');
  if (c.per_customer && phone && (await t.one('select count(*)::int as n from coupon_usages where coupon_id=$1 and customer_key=$2 and released_at is null', [c.coupon_id, phone]))!.n >= c.per_customer) return no('Bu kuponu daha önce kullandınız.');
  return { rule: toRule(c), error: '' };
}

// ───────── Sepet hesabı ─────────
export interface CartInput { key: string; product: StoreProduct; price: number; list: number; qty: number; extra?: number }
export async function priceCart(t: Tx, items: CartInput[], code: string, w: Shopper & { atPlacement?: string } = {}, now = new Date(), lock = false): Promise<Result & { couponCampaign: Rule | null }> {
  const rules = await liveRules(t, w, now, lock), k = code ? await couponRule(t, code, w, now, lock) : { rule: null, error: '' }, parents = new Map((await t.q('select id, parent_id from categories')).map((c) => [c.id, c.parent_id]));
  const lines: Line[] = items.map((i) => ({ key: i.key, productId: i.product.id, categories: cats(i.product.category_id, parents), unit: i.product.unit, qty: i.qty, list: i.list, price: i.price, extra: i.extra, name: i.product.name }));
  const r = evaluate(lines, rules, k.rule); return { ...r, couponError: k.error || r.couponError, couponCampaign: k.rule && !r.couponError ? k.rule : null };
}
const cats = (id: string | null, parents: Map<string, string | null>) => (id ? [id, parents.get(id)].filter(Boolean) as string[] : []);

/** Liste ve ürün sayfasındaki fiyat. Yalnızca herkese açık, sepet şartı olmayan ürün indirimleri fiyat etiketine yansır; diğerleri sepette uygulanır. */
export async function dressProducts(t: Tx, ps: StoreProduct[], w: Shopper = {}, now = new Date()): Promise<StoreProduct[]> {
  const rt = await (await import('./reviews')).ratings(t, ps.map((p) => p.id)); for (const p of ps) p.rating = rt.get(p.id);
  const rules = (await liveRules(t, w, now)).filter((r) => r.kind === 'urun' && !r.minCart); if (!rules.length) return ps;
  const parents = new Map((await t.q('select id, parent_id from categories')).map((c) => [c.id, c.parent_id])), starts = new Map((await t.q('select id, starts_at from campaigns where id=any($1::uuid[])', [rules.map((r) => r.id)])).map((c) => [c.id, c.starts_at]));
  for (const p of ps) {
    const one = (price: number, list: number) => evaluate([{ key: 'x', productId: p.id, categories: cats(p.category_id, parents), unit: p.unit, qty: p.min_qty, list, price, name: '' }], rules);
    const base = p.raw.override ?? p.raw.price, r = p.ok ? one(p.price, base) : null, a = r?.allocs[0]; if (!a) continue;
    const u = r!.allocs.reduce((x, y) => unitPrice(y.rule, x), a.rule.stackable ? p.price : base);
    p.variants = p.variants.map((v) => { const z = one(v.price, v.price); return { ...v, price: z.allocs.reduce((x, y) => unitPrice(y.rule, x), v.price) }; });
    // Üstü çizili fiyat: kampanya başlangıcından önceki 10 günün en düşüğü; çabuk bozulanda bir önceki fiyat (bkz. catalog.ts).
    const s = starts.get(a.rule.id), ref = p.raw.override != null ? null : (await t.one(p.perishable ? `select price as p from price_history where product_id=$1 and created_at < $2 order by created_at desc, id desc limit 1` : `select min(price)::int as p from (select price from price_history where product_id=$1 and created_at < $2 and created_at >= $2::timestamptz - interval '10 days' union all (select price from price_history where product_id=$1 and created_at < $2::timestamptz - interval '10 days' order by created_at desc, id desc limit 1)) x`, [p.id, s]))?.p ?? null;
    p.campaign = { id: a.rule.id, name: a.rule.name, endsAt: a.rule.endsAt ?? null, left: a.rule.stockLeft }; p.price = Math.min(u, p.price); p.was = ref != null && ref > p.price ? ref : null;
  }
  return ps;
}

// ───────── Siparişe yazma ─────────
export async function recordUsage(t: Tx, tenantId: string, o: { orderId: string; phone: string; code: string }, r: Result & { couponCampaign: Rule | null }, itemIds: Map<string, string>) {
  for (const a of r.allocs) await t.q('insert into campaign_usage_logs(tenant_id,campaign_id,campaign_name,coupon_code,order_id,order_item_id,customer_key,qty,amount,placed_amount,proportional) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10)', [tenantId, a.rule.id, a.rule.name, a.rule.couponId ? o.code : '', o.orderId, itemIds.get(a.line), o.phone, a.qty, a.amount, a.proportional]);
  const f = r.freeDelivery; if (f) await t.q('insert into campaign_usage_logs(tenant_id,campaign_id,campaign_name,coupon_code,order_id,customer_key) values ($1,$2,$3,$4,$5,$6)', [tenantId, f.id, f.name, f.couponId ? o.code : '', o.orderId, o.phone]);
  const ids = new Set([...r.allocs.map((a) => a.rule.id), ...(f ? [f.id] : [])]);
  for (const id of ids) {
    const q = r.allocs.filter((a) => a.rule.id === id).reduce((x, a) => x + a.qty, 0), rule = r.allocs.find((a) => a.rule.id === id)?.rule ?? f!, sold = rule.kind === 'birlikte' && rule.products[0] ? q / rule.products.reduce((x, p) => x + p.qty, 0) : q;
    const c = (await t.one(`update campaigns set used=used+1, stock_sold=stock_sold+(case when stock_qty is null then 0 else $2::numeric end) where id=$1 returning *, stock_qty::float8 as sq, stock_sold::float8 as ss`, [id, Math.round(sold * 1000) / 1000]))!;
    const out = c.sq != null && c.ss >= c.sq - 1e-9, lim = c.total_limit != null && c.used >= c.total_limit; if ((out || lim) && c.status === 'aktif') await closeCampaign(t, tenantId, c, out ? (c.on_stock_end === 'onay' ? 'onay_bekliyor' : 'bitti') : 'bitti', out ? 'Kampanyaya ayrılan stok tükendi' : 'Toplam kullanım sınırına ulaşıldı');
  }
  if (r.couponCampaign?.couponId) { await t.q('insert into coupon_usages(tenant_id,coupon_id,order_id,customer_key,amount) values ($1,$2,$3,$4,$5)', [tenantId, r.couponCampaign.couponId, o.orderId, o.phone, r.allocs.filter((a) => a.rule.couponId).reduce((x, a) => x + a.amount, 0)]); await t.q('update coupons set used=used+1 where id=$1', [r.couponCampaign.couponId]); }
}
export async function releaseUsage(t: Tx, orderId: string) {
  for (const c of await t.q(`update campaign_usage_logs set released_at=now() where order_id=$1 and released_at is null returning campaign_id, qty::float8 as qty`, [orderId]).then((r) => [...Map.groupBy(r, (x) => x.campaign_id as string)]))
    await t.q(`update campaigns c set used=greatest(0,used-1), stock_sold=greatest(0, stock_sold - (case when stock_qty is null then 0 else $2::numeric / (case when kind='birlikte' then greatest(0.001,(select sum(qty) from campaign_products where campaign_id=c.id)) else 1 end) end)) where id=$1`, [c[0], c[1].reduce((a, x) => a + x.qty, 0)]);
  for (const k of await t.q('update coupon_usages set released_at=now() where order_id=$1 and released_at is null returning coupon_id', [orderId])) await t.q('update coupons set used=greatest(0,used-1) where id=$1', [k.coupon_id]);
}
/** Tartımda oranlı indirimler yeni gramaja uyar; sabit tutarlı indirimler değişmez. Kampanyanın güncel hâline bakılmaz. */
export async function rescaleItem(t: Tx, itemId: string, ratio: number, max: number): Promise<number> {
  let sum = 0; for (const u of await t.q('select id, placed_amount, proportional from campaign_usage_logs where order_item_id=$1 and released_at is null order by id', [itemId])) { const a = Math.min(max - sum, u.proportional ? Math.round(u.placed_amount * ratio) : u.placed_amount); await t.q('update campaign_usage_logs set amount=$2 where id=$1', [u.id, a]); sum += a; }
  return sum;
}
async function closeCampaign(t: Tx, tenantId: string, c: any, status: string, why: string) {
  await t.q('update campaigns set status=$2, updated_at=now() where id=$1', [c.id, status]); await syncPrices(t, tenantId);
  const p = (await t.one(`select count(distinct order_id)::int as n, coalesce(sum(amount),0)::float8 as d from campaign_usage_logs where campaign_id=$1 and released_at is null`, [c.id]))!;
  await emitBusiness(t, tenantId, { type: 'kampanya', key: `kampanya:${c.id}:${status}:${c.ends_at ? new Date(c.ends_at).getTime() : c.used}`, title: `${c.name}: ${status === 'onay_bekliyor' ? 'kararınız bekleniyor' : 'sona erdi'}`, body: `${why}. Kampanya ${p.n} siparişte kullanıldı, ${money(p.d)} indirim verildi.${status === 'onay_bekliyor' ? ' Yeni stok ayırabilir veya kampanyayı bitirebilirsiniz.' : ''}`, link: `/panel/kampanyalar/${c.id}` });
}
/** Dakikalık iş: süresi dolanı kapatır; uygulanan fiyat değiştiyse fiyat geçmişine yazar (sonraki indirimlerin "önceki fiyat"ı doğru çıksın diye). */
export async function tickCampaigns(t: Tx, tenantId: string, now = new Date()) {
  for (const c of await t.q(`select * from campaigns where status in ('aktif','duraklatildi','onay_bekliyor') and ends_at <= $1 for update`, [now])) c.coupon_only ? await t.q(`update campaigns set status='bitti' where id=$1`, [c.id]) : await closeCampaign(t, tenantId, c, 'bitti', 'Kampanya süresi doldu');
  await syncPrices(t, tenantId, now);
}
export async function syncPrices(t: Tx, tenantId: string, now = new Date()) {
  const rules = (await liveRules(t, {}, now)).filter((r) => r.kind === 'urun' && !r.minCart);
  const rows = await t.q(`select p.id, p.category_id, c.parent_id, p.unit, p.min_qty::float8 as min_qty, p.price, coalesce(p.sale_price,p.price) as eff, (select h.price from price_history h where h.product_id=p.id order by h.created_at desc, h.id desc limit 1) as last from products p left join categories c on c.id=p.category_id where p.status='active' and p.price>0`);
  for (const p of rows) { const l: Line = { key: 'x', productId: p.id, categories: [p.category_id, p.parent_id].filter(Boolean), unit: p.unit, qty: p.min_qty, list: p.price, price: p.eff, name: '' }, a = rules.some((r) => inScope(r, l)) ? evaluate([l], rules).allocs : [], cur = a.length ? Math.min(p.eff, a.reduce((x, y) => unitPrice(y.rule, x), a[0].rule.stackable ? p.eff : p.price)) : p.eff; if (cur !== p.last) await t.q('insert into price_history(tenant_id,product_id,price,created_at) values ($1,$2,$3,$4)', [tenantId, p.id, cur, now]); }
}

// ───────── Yönetim ─────────
export interface CampaignInput { id?: string | null; name: string; description: string; kind: Kind; type: 'percent' | 'amount' | 'price'; value: number; buy: number; get: number; minCart: number; maxDiscount: number | null; groupId: string | null; startsAt: Date; endsAt: Date | null; priority: number; stackable: boolean; withCoupon: boolean; totalLimit: number | null; customerLimit: number | null; stockQty: number | null; onStockEnd: 'durdur' | 'onay'; products: { id: string; qty: number }[]; categories: string[]; window: { days: number[]; from: string; to: string } | null; acceptConflict?: boolean; couponOnly?: boolean }
export async function saveCampaign(t: Tx, tenantId: string, by: string, i: CampaignInput): Promise<string> {
  if (i.name.trim().length < 2) throw new AppError('Kampanya adını yazın.');
  if (i.endsAt && i.endsAt <= i.startsAt) throw new AppError('Bitiş, başlangıçtan sonra olmalı.');
  if (i.kind !== 'teslimat') { if (i.type === 'percent' && (i.value < 1 || i.value > (i.kind === 'xaly' ? 100 : 90))) throw new AppError('İndirim yüzdesi 1 ile 90 arasında olmalı.'); if (i.type !== 'percent' && i.value <= 0) throw new AppError('İndirim tutarını yazın.'); }
  if (i.kind === 'sepet' && i.type === 'price') throw new AppError('Sepet indiriminde yüzde veya tutar seçin.');
  if (i.kind === 'teslimat' && !i.couponOnly && i.minCart <= 0) throw new AppError('Ücretsiz teslimat için en düşük sepet tutarını yazın.');
  if (i.kind === 'xaly' && (i.buy < 1 || i.get < 1)) throw new AppError('Alınacak ve indirimli ürün sayısını yazın.');
  if (i.kind === 'birlikte' && i.products.length < 2) throw new AppError('Paket için en az iki ürün seçin.');
  if ((i.kind === 'urun' || i.kind === 'xaly') && !i.couponOnly && !i.products.length && !i.categories.length) throw new AppError('Kampanyaya dahil ürün veya kategori seçin.');
  const ids = i.products.map((p) => p.id), ps = ids.length ? await t.q(`select p.id, p.name, p.unit, p.price, p.status, p.track_stock, coalesce((select sum(sellable) from stock_status s where s.product_id=p.id and s.sells),0)::float8 as stock from products p where id=any($1::uuid[]) and status<>'archived'`, [ids]) : [];
  if (ps.length !== new Set(ids).size) throw new AppError('Seçilen ürünlerden biri bulunamadı.');
  const dead = ps.filter((p) => p.track_stock && p.stock <= 0); if (dead.length && !i.couponOnly) throw new AppError(`Stokta olmayan ürün kampanyaya eklenemez: ${dead.map((p) => p.name).join(', ')}`);
  if (i.kind === 'xaly' && ps.some((p) => UNITS[p.unit as Unit].weighed)) throw new AppError('Adet kampanyası tartılı ürünlerde kullanılamaz. Bu ürünler için yüzde indirim seçin.');
  if (i.kind === 'urun' && i.type !== 'percent') { const b = ps.find((p) => i.value >= p.price); if (b) throw new AppError(`${b.name} fiyatı ${money(b.price)}. İndirim bu fiyattan küçük olmalı.`); }
  const clash = i.couponOnly ? [] : await conflicts(t, { ...i, id: i.id ?? null }); if (clash.length && !i.acceptConflict) throw new AppError(`Aynı ürünlerde, aynı zamanda geçerli kampanya var: ${clash.map((c) => c.name).join(', ')}. Tarihi veya ürünleri değiştirin ya da çakışma onayını işaretleyin; o durumda önceliği yüksek olan geçerli olur.`);
  const v = [i.name.trim(), i.description.trim(), i.kind, i.kind === 'teslimat' ? 'percent' : i.type, i.kind === 'teslimat' ? 100 : i.value, i.kind === 'xaly' ? i.buy : 0, i.kind === 'xaly' ? i.get : 0, i.minCart, i.maxDiscount, i.groupId, i.startsAt, i.endsAt, i.priority, i.stackable, i.withCoupon, i.totalLimit, i.customerLimit, i.stockQty, i.onStockEnd, !!i.couponOnly];
  let id = i.id ?? null;
  if (id) { const o = await t.one(`update campaigns set name=$1,description=$2,kind=$3,discount_type=$4,value=$5,buy_qty=$6,get_qty=$7,min_cart=$8,max_discount=$9,group_id=$10,starts_at=$11,ends_at=$12,priority=$13,stackable=$14,with_coupon=$15,total_limit=$16,customer_limit=$17,stock_qty=$18,on_stock_end=$19,coupon_only=$20,updated_at=now(),status=case when status='bitti' then 'duraklatildi' else status end where id=$21 and status<>'silindi' returning id`, [...v, id]); if (!o) throw new AppError('Kampanya bulunamadı.'); for (const x of ['campaign_products', 'campaign_categories', 'campaign_rules']) await t.q(`delete from ${x} where campaign_id=$1`, [id]); }
  else id = (await t.one<{ id: string }>(`insert into campaigns(name,description,kind,discount_type,value,buy_qty,get_qty,min_cart,max_discount,group_id,starts_at,ends_at,priority,stackable,with_coupon,total_limit,customer_limit,stock_qty,on_stock_end,coupon_only,created_by,tenant_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) returning id`, [...v, by, tenantId]))!.id;
  for (const p of i.products) await t.q('insert into campaign_products(tenant_id,campaign_id,product_id,qty) values ($1,$2,$3,$4)', [tenantId, id, p.id, p.qty]);
  for (const k of i.categories) await t.q('insert into campaign_categories(tenant_id,campaign_id,category_id) values ($1,$2,$3)', [tenantId, id, k]);
  if (i.window) { if (i.window.to <= i.window.from) throw new AppError('Bitiş saati başlangıç saatinden sonra olmalı.'); await t.q('insert into campaign_rules(tenant_id,campaign_id,weekdays,hour_from,hour_to) values ($1,$2,$3,$4,$5)', [tenantId, id, i.window.days.length ? i.window.days : [1, 2, 3, 4, 5, 6, 7], i.window.from, i.window.to]); }
  await syncPrices(t, tenantId); return id!;
}
/** Aynı ürüne, kesişen zamanda dokunan ve birlikte uygulanamayan kampanyalar. */
export async function conflicts(t: Tx, i: Pick<CampaignInput, 'kind' | 'products' | 'categories' | 'startsAt' | 'endsAt' | 'stackable' | 'window'> & { id: string | null }) {
  if (i.kind === 'teslimat' || i.kind === 'sepet') return [];
  const mine = new Set((await t.q(`select p.id from products p left join categories c on c.id=p.category_id where p.id=any($1::uuid[]) or p.category_id=any($2::uuid[]) or c.parent_id=any($2::uuid[])`, [i.products.map((p) => p.id), i.categories])).map((r) => r.id));
  const others = await t.q(`${SEL} where c.status in ('aktif','duraklatildi') and not c.coupon_only and c.kind in ('urun','xaly','birlikte') and c.id is distinct from $1::uuid and (c.ends_at is null or c.ends_at > greatest($2::timestamptz, now())) and ($3::timestamptz is null or c.starts_at < $3)`, [i.id, i.startsAt, i.endsAt]), out: { id: string; name: string }[] = [];
  for (const o of others) {
    if (o.stackable && i.stackable) continue; const w = o.windows[0]; if (w && i.window && (!w.days.some((d: number) => (i.window!.days.length ? i.window!.days : [1, 2, 3, 4, 5, 6, 7]).includes(d)) || w.from >= i.window.to || i.window.from >= w.to)) continue;
    const hit = await t.one(`select 1 from products p left join categories c on c.id=p.category_id where p.id=any($1::uuid[]) and (p.id=any($2::uuid[]) or p.category_id=any($3::uuid[]) or c.parent_id=any($3::uuid[]))`, [[...mine], o.products.map((p: any) => p.id), o.categories]); if (hit) out.push({ id: o.id, name: o.name });
  }
  return out;
}
export async function saveCoupon(t: Tx, tenantId: string, by: string, i: { code: string; maxUses: number | null; perCustomer: number | null; campaign: Omit<CampaignInput, 'couponOnly'> }) {
  const code = i.code.trim().toLocaleUpperCase('tr-TR').replace(/İ/g, 'I'); if (!/^[A-Z0-9]{3,20}$/.test(code)) throw new AppError('Kupon kodu 3-20 karakter olmalı; yalnızca İngilizce harf ve rakam kullanın. Örnek: GURME10');
  if (await t.one('select 1 from coupons where code=$1', [code])) throw new AppError(`${code} kodu zaten var.`);
  const id = await saveCampaign(t, tenantId, by, { ...i.campaign, couponOnly: true }); await t.q('insert into coupons(tenant_id,campaign_id,code,name,max_uses,per_customer) values ($1,$2,$3,$4,$5,$6)', [tenantId, id, code, i.campaign.name, i.maxUses, i.perCustomer]); return id;
}
export async function setCampaignStatus(t: Tx, tenantId: string, id: string, act: 'duraklat' | 'baslat' | 'bitir' | 'sil', addStock?: number | null) {
  const c = isUuid(id) ? await t.one('select *, stock_qty::float8 as sq, stock_sold::float8 as ss from campaigns where id=$1 for update', [id]) : undefined; if (!c || c.status === 'silindi') throw new AppError('Kampanya bulunamadı.');
  if (act === 'baslat') { if (addStock) await t.q('update campaigns set stock_qty=coalesce(stock_qty,0)+$2::numeric where id=$1', [id, addStock]); else if (c.sq != null && c.ss >= c.sq) throw new AppError('Ayrılan stok bitti. Devam etmek için ek miktar yazın.'); if (c.ends_at && new Date(c.ends_at) <= new Date()) throw new AppError('Kampanyanın süresi dolmuş. Önce yeni bir bitiş tarihi girin.'); if (c.total_limit && c.used >= c.total_limit) throw new AppError('Toplam kullanım sınırı doldu. Önce sınırı artırın.'); }
  await t.q('update campaigns set status=$2, updated_at=now() where id=$1', [id, { duraklat: 'duraklatildi', baslat: 'aktif', bitir: 'bitti', sil: 'silindi' }[act]]); if (act === 'sil') await t.q('update coupons set active=false where campaign_id=$1', [id]); await syncPrices(t, tenantId);
}
export async function copyCampaign(t: Tx, tenantId: string, by: string, id: string) {
  const c = await t.one(`insert into campaigns(tenant_id,name,description,kind,discount_type,value,buy_qty,get_qty,min_cart,max_discount,group_id,starts_at,ends_at,priority,stackable,with_coupon,total_limit,customer_limit,stock_qty,on_stock_end,status,created_by) select tenant_id,left(name,70)||' (kopya)',description,kind,discount_type,value,buy_qty,get_qty,min_cart,max_discount,group_id,now(),null,priority,stackable,with_coupon,total_limit,customer_limit,stock_qty,on_stock_end,'duraklatildi',$2 from campaigns where id=$1 and not coupon_only and status<>'silindi' returning id`, [id, by]); if (!c) throw new AppError('Kampanya bulunamadı.');
  await t.q('insert into campaign_products select tenant_id,$2,product_id,qty from campaign_products where campaign_id=$1', [id, c.id]); await t.q('insert into campaign_categories select tenant_id,$2,category_id from campaign_categories where campaign_id=$1', [id, c.id]); await t.q('insert into campaign_rules(tenant_id,campaign_id,weekdays,hour_from,hour_to) select tenant_id,$2,weekdays,hour_from,hour_to from campaign_rules where campaign_id=$1', [id, c.id]); void tenantId; return c.id as string;
}
export const phase = (c: any, now = new Date()) => (c.status === 'aktif' ? (new Date(c.starts_at) > now ? 'yaklasan' : c.ends_at && new Date(c.ends_at) <= now ? 'bitti' : 'aktif') : c.status) as 'aktif' | 'yaklasan' | 'duraklatildi' | 'onay_bekliyor' | 'bitti';
export const listCampaigns = (t: Tx, coupons: boolean) => t.q(`${SEL} where c.status<>'silindi' and c.coupon_only=$1 order by c.created_at desc limit 500`, [coupons]);
export const getCampaign = (t: Tx, id: string) => (isUuid(id) ? t.one(`${SEL} where c.id=$1 and c.status<>'silindi'`, [id]) : Promise.resolve(undefined));

/** Performans: tamamı siparişlere yazılmış indirim kayıtlarından. İptal ve iade edilen siparişler girmez. */
export async function performance(t: Tx, id: string) {
  const r = (await t.one(`with u as (select distinct u.order_id, u.order_item_id from campaign_usage_logs u where campaign_id=$1 and released_at is null), i as (select i.*, coalesce(i.actual_qty,i.qty) as q, i.line_total-i.discount as net from order_items i where i.id in (select order_item_id from u))
    select (select count(distinct order_id)::int from u) as orders, (select coalesce(sum(o.total),0)::float8 from orders o where o.id in (select order_id from u)) as order_total, (select coalesce(sum(net),0)::float8 from i) as revenue, (select coalesce(sum(amount),0)::float8 from campaign_usage_logs where campaign_id=$1 and released_at is null) as discount,
    (select count(*) filter (where unit_cost is null)::int from i) as nocost, (select coalesce(sum(net - unit_cost*q/(case when unit in ('gram','ml') then 100 else 1 end)) filter (where unit_cost is not null),0)::float8 from i) as profit, (select coalesce(sum(views),0)::int from campaign_analytics where campaign_id=$1) as views, (select count(*)::int from coupon_usages x join coupons k on k.id=x.coupon_id where k.campaign_id=$1 and x.released_at is null) as coupon_uses`, [id]))!;
  const qty = await t.q(`select p.name, i.unit, i.unit_label, sum(case when i.actual_qty is not null then i.actual_qty else i.qty end)::float8 as qty, sum(i.line_total-i.discount)::float8 as total from order_items i join products p on p.id=i.product_id where i.id in (select order_item_id from campaign_usage_logs where campaign_id=$1 and released_at is null) group by 1,2,3 order by total desc`, [id]);
  const days = await t.q(`select to_char(ist_day(created_at),'YYYY-MM-DD') as d, count(distinct order_id)::int as n, sum(amount)::float8 as disc from campaign_usage_logs where campaign_id=$1 and released_at is null group by 1 order by 1`, [id]);
  return { ...r, profit: r.orders && !r.nocost && qty.length ? r.profit : null, qty, days } as any;
}
/** Kampanya ürünlerinin kampanyadaki satışı ile hemen önceki eşit süredeki satışı. */
export async function beforeAfter(t: Tx, c: any, now = new Date()) {
  const from = today(new Date(c.starts_at)), to = today(c.ends_at && new Date(c.ends_at) < now ? new Date(c.ends_at) : now); if (from > to) return null; const len = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1, pf = addDays(from, -len), pt = addDays(from, -1);
  const scope = c.products.length || c.categories.length ? `(s.product_id=any($3::uuid[]) or s.category_id=any($4::uuid[]) or s.category_id in (select id from categories where parent_id=any($4::uuid[])))` : '($3::uuid[] is not null and $4::uuid[] is not null)';
  const q = (a: string, b: string) => t.one(`select coalesce(sum(revenue),0)::float8 as r from sales_product_hourly s where day between $1 and $2 and ${scope}`, [a, b, c.products.map((p: any) => p.id), c.categories]), o = (a: string, b: string) => t.one(`select coalesce(sum(orders),0)::int as n from sales_hourly where day between $1 and $2`, [a, b]);
  return { from, to, pf, pt, now: (await q(from, to))!.r as number, before: (await q(pf, pt))!.r as number, orders: (await o(from, to))!.n as number, ordersBefore: (await o(pf, pt))!.n as number };
}
/** Kâr sınırının altına düşen ürünler. Engel değil uyarıdır; maliyeti bilinmeyen ürün ayrıca bildirilir. */
export async function marginCheck(t: Tx, c: any) {
  if (c.kind === 'teslimat') return { low: [], unknown: 0, min: 0 }; const min = (await t.one('select min_margin as m from tenant_settings'))!.m as number, r = toRule(c);
  const ps = await t.q(`select p.id, p.name, p.price, p.cost + coalesce(p.extra_cost,0) as cost from products p left join categories k on k.id=p.category_id where p.status='active' and (p.id=any($1::uuid[]) or p.category_id=any($2::uuid[]) or k.parent_id=any($2::uuid[]) or (cardinality($1::uuid[])=0 and cardinality($2::uuid[])=0))`, [c.products.map((p: any) => p.id), c.categories]);
  const eff = (price: number) => (c.kind === 'xaly' ? (price * c.buy_qty + unitPrice(r, price) * c.get_qty) / (c.buy_qty + c.get_qty) : c.kind === 'urun' || c.discount_type === 'percent' ? unitPrice(r, price) : price);
  return { min, unknown: ps.filter((p) => p.cost == null).length, low: ps.filter((p) => p.cost != null && p.price > 0).map((p) => { const x = eff(p.price); return { id: p.id, name: p.name, price: Math.round(x), cost: p.cost, margin: x > 0 ? ((x - p.cost) / x) * 100 : -100 }; }).filter((p) => p.margin < min) };
}

// ───────── Öneriler ─────────
export interface Idea { title: string; why: string; params: Record<string, string>; note: string }
/** Öneri yalnızca hazır doldurulmuş form açar; kampanyayı işletme sahibi kendisi onaylar. */
export async function campaignIdeas(t: Tx, branchId: string | null = null, now = new Date()): Promise<Idea[]> {
  const { stockStats, pairs, weekdaySeries, totals, TARGET_DAYS } = await import('./analytics'), min = (await t.one('select min_margin as m from tenant_settings'))!.m as number, d = today(now), out: Idea[] = [], busy = new Set((await t.q(`select product_id as id from campaign_products p join campaigns c on c.id=p.campaign_id where c.status='aktif' and (c.ends_at is null or c.ends_at > now())`)).map((r) => r.id)), st = (await stockStats(t, { branchId }, now)).filter((s) => !busy.has(s.id)), price = new Map((await t.q('select id, price from products')).map((p) => [p.id, p.price]));
  const pct = (id: string, cost: number | null, cap: number) => { const v = safePercent(price.get(id) ?? 0, cost, min, cap); return v == null ? { v: '', note: 'Alış fiyatı girilmediği için oran önerilmedi.' } : v <= 0 ? null : { v: String(v), note: `Yüzde ${v} indirimde en az yüzde ${min} brüt kâr marjınız korunur.` }; };
  for (const e of await t.q(`select p.id, p.name, p.unit, p.unit_label, p.cost + coalesce(p.extra_cost,0) as cost, sum(i.qty)::float8 as qty, min(b.expires_on) as e from warehouse_inventory i join stock_batches b on b.id=i.batch_id join products p on p.id=i.product_id join warehouses w on w.id=i.warehouse_id where i.qty>0 and w.sells and p.status='active' and b.expires_on between $1 and $2 and ($3::uuid is null or w.branch_id=$3::uuid) group by 1,2,3,4,5 order by 7 limit 8`, [d, addDays(d, 10), branchId])) {
    const s = st.find((x) => x.id === e.id), days = Math.max(1, Math.round((Date.parse(e.e) - Date.parse(d)) / 864e5)); if (!s || s.perDay * days >= e.qty) continue; const x = pct(e.id, e.cost, 30); if (!x) continue;
    out.push({ title: `${e.name}: ${fmtQty(e.qty, e.unit, e.unit_label)} için ${days} gün kaldı`, why: `Şu anki satış hızıyla bu sürede yaklaşık ${fmtQty(Math.round(s.perDay * days * 10) / 10, e.unit, e.unit_label)} satılır; kalan ürün fireye gidebilir.`, note: x.note, params: { tur: 'urun', urun: e.id, deger: x.v, ad: `${e.name} fırsatı`, stok: String(e.qty), bitis: e.e } }); if (out.length >= 3) break;
  }
  const idle = st.filter((s) => s.idle && s.stock! > 0).slice(0, 2); for (const s of idle) { const x = pct(s.id, s.unitCost, 20); if (x) out.push({ title: `${s.name} 28 gündür satılmadı`, why: `Stokta ${fmtQty(s.stock!, s.unit, s.unit_label)} duruyor.`, note: x.note, params: { tur: 'urun', urun: s.id, deger: x.v, ad: `${s.name} indirimi` } }); }
  const extra = st.filter((s) => s.daysLeft != null && s.daysLeft > TARGET_DAYS * 4).sort((a, b) => b.daysLeft! - a.daysLeft!)[0]; if (extra) { const x = pct(extra.id, extra.unitCost, 15); if (x) out.push({ title: `${extra.name} stoğu fazla`, why: `Son ${extra.basis} günün satış hızıyla stok yaklaşık ${Math.round(extra.daysLeft!)} gün yeter.`, note: x.note, params: { tur: 'urun', urun: extra.id, deger: x.v, ad: `${extra.name} kampanyası` } }); }
  const pr = (await pairs(t, addDays(d, -60), addDays(d, -1), { branchId }))[0]; if (pr) out.push({ title: `${pr.a} ve ${pr.b} için paket`, why: `Son 60 günde ${pr.n} siparişte birlikte alındı.`, note: 'İndirim oranını siz belirlersiniz.', params: { tur: 'birlikte', urun: `${pr.aid},${pr.bid}`, ad: 'Birlikte daha uygun' } });
  const a = addDays(d, -56), tot = await totals(t, a, addDays(d, -1), { branchId }); if (tot.orders >= 60) { const w = await weekdaySeries(t, a, addDays(d, -1), { branchId }), avg = w.reduce((x, y) => x + y.revenue, 0) / 7, low = [...w].sort((x, y) => x.revenue - y.revenue)[0]; if (low.revenue < avg * 0.8) out.push({ title: `${low.full} günleri satış düşük`, why: `Son 8 haftada ${low.full.toLocaleLowerCase('tr')} ortalaması ${money(Math.round(low.revenue))}, genel günlük ortalama ${money(Math.round(avg))}.`, note: 'Yalnızca bu güne özel sepet indirimi deneyebilirsiniz.', params: { tur: 'sepet', gun: low.key, ad: `${low.full} indirimi`, min: String(Math.ceil(tot.basket / 10000) * 100) } });
    const z = Math.ceil((tot.basket * 1.25) / 5000) * 50; out.push({ title: 'Sepeti büyütecek ücretsiz teslimat', why: `Ortalama sepetiniz ${money(Math.round(tot.basket))}. Sınırı biraz üstüne koymak müşteriyi bir ürün daha eklemeye yönlendirir.`, note: 'Teslimat maliyetinizi göz önünde bulundurun.', params: { tur: 'teslimat', min: String(z), ad: `${z} TL üzeri ücretsiz teslimat` } }); }
  return out;
}

/** İleti alabilecek üyeler: pazarlama izni olan ve (seçildiyse) gruba uyanlar. */
export async function groupCustomers(t: Tx, groupId: string | null): Promise<{ id: string }[]> {
  const all = await t.q<{ id: string; phone: string }>('select id, phone from customers where marketing_ok and anonymized_at is null and password_hash is not null'); if (!groupId) return all;
  const g = await t.one('select * from campaign_customer_groups where id=$1', [groupId]); if (!g) return []; const out = [];
  for (const c of all) if (await matches(t, { group_id: g.id, group_kind: g.kind, param: g.param, days: g.days }, c.phone)) out.push(c); return out;
}

export interface Offer { id: string; name: string; text: string; kind: Kind; endsAt: string | null; products: { id: string; name: string; slug: string; art: string; image: string | null; qty: number; unit: Unit; unit_label: string }[]; full: number; price: number; ready: boolean }
/** Ana sayfa ve kampanyalar sayfası: paketler, adet kampanyaları, sepet ve teslimat fırsatları. */
export async function storeOffers(t: Tx, branchId: string, w: Shopper = {}, now = new Date()): Promise<Offer[]> {
  const { listProducts } = await import('./catalog'), rules = (await liveRules(t, w, now)).filter((r) => r.kind !== 'urun' || r.minCart > 0), out: Offer[] = [];
  for (const r of rules) {
    const ps = r.products.length ? (await listProducts(t, { branchId, ids: r.products.map((p) => p.id) })).map((p) => ({ ...p, need: r.products.find((x) => x.id === p.id)!.qty })) : [], d = (await t.one('select description from campaigns where id=$1', [r.id]))!.description as string; let full = 0, price = 0, text = d;
    if (r.kind === 'birlikte') { const e = evaluate(ps.map((p) => ({ key: p.id, productId: p.id, categories: [], unit: p.unit, qty: p.need, list: p.price, price: p.price, name: p.name })), [r]); full = e.gross; price = e.net; if (ps.length < r.products.length) continue; }
    if (!text) text = r.kind === 'teslimat' ? `${money(r.minCart)} ve üzeri siparişte teslimat ücretsiz.` : r.kind === 'sepet' ? `${r.minCart ? `${money(r.minCart)} ve üzeri alışverişte ` : 'Sepetinizde '}${r.type === 'percent' ? `yüzde ${r.value}` : money(r.value)} indirim.` : r.kind === 'xaly' ? `${r.buy} ürün alana ${r.get} ürün ${r.value === 100 ? 'hediye' : `yüzde ${r.value} indirimli`}.` : r.kind === 'birlikte' ? ps.map((p) => `${p.name} ${fmtQty(p.need, p.unit, p.unit_label)}`).join(', ') : '';
    out.push({ id: r.id, name: r.name, text, kind: r.kind, endsAt: r.endsAt ?? null, full, price, ready: ps.every((p) => p.ok && (p.stock == null || p.stock >= p.need) && !p.variants.length), products: ps.map((p) => ({ id: p.id, name: p.name, slug: p.slug, art: p.art, image: p.image, qty: p.need, unit: p.unit, unit_label: p.unit_label })) });
  }
  return out;
}
