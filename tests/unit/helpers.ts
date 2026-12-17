import { createTenant, entitlements } from '@/server/tenants';
import { saveProduct } from '@/server/catalog';
import { withPlatform, withTenant, type Tx } from '@/server/db';
import { addToCart, ensureCart, placeOrder, quote, readCart } from '@/server/orders';
import { availableDays, type Method } from '@/server/delivery';
import { receiveGoods } from '@/server/warehouse';
import { addDays, today, type Unit } from '@/lib/domain';

let n = 0;
export const uid = () => `${Date.now().toString(36)}${(n++).toString(36)}`;
export const me = { name: 'test' };
export interface Shop { id: string; branch: string; wh: string; owner: string; email: string; slug: string; zone: string }
export async function shop(name: string, plan = 'kurumsal'): Promise<Shop> {
  const k = uid(), email = `${k}@test.local`, c = await createTenant({ name, slug: `${name.toLowerCase()}-${k}`, planKey: plan, approve: true, publish: true, owner: { name: `${name} Sahibi`, email, password: 'uzun-bir-sifre-1' } });
  return withTenant(c.tenantId, async (t) => ({ id: c.tenantId, branch: c.branchId, owner: c.userId, email, slug: c.slug, wh: (await t.one('select id from warehouses'))!.id,
    zone: (await t.one(`insert into delivery_zones(tenant_id,branch_id,name,fee,min_order,free_over) values ($1,$2,'Merkez',3500,10000,100000) returning id`, [c.tenantId, c.branchId]))!.id }));
}
export const product = (s: Shop, o: Partial<{ name: string; unit: Unit; price: number; stock: number; cost: number | null; expires: string | null; category: string; perishable: boolean; min: number }> = {}) => withTenant(s.id, async (t) => {
  const id = await saveProduct(t, s.id, await entitlements(t, s.id), 'test', { name: o.name ?? `Ürün ${uid()}`, description: '', category_id: o.category ?? null, unit: o.unit ?? 'kg', price: o.price ?? 40000, sale_price: null, min_qty: o.unit === 'adet' ? 1 : 0.25, step: o.unit === 'adet' ? 1 : 0.05, attributes: [], perishable: o.perishable ?? true, track_stock: true, status: 'active', featured: false, art: 'peynir', cost: o.cost ?? null });
  if (o.stock !== 0) await receiveGoods(t, s.id, me, { warehouseId: s.wh, lines: [{ productId: id, qty: o.stock ?? 10, unitCost: o.cost ?? null, expiresOn: o.expires ?? null }] });
  if (o.min) await t.q('insert into warehouse_levels(tenant_id,warehouse_id,product_id,min_qty) values ($1,$2,$3,$4)', [s.id, s.wh, id, o.min]);
  return id;
});
export async function cartWith(s: Shop, lines: [string, number][], token = `sepet-${uid()}-anahtar`) {
  await withTenant(s.id, async (t) => { const c = await ensureCart(t, s.id, token, s.branch); for (const [productId, qty] of lines) await addToCart(t, s.id, c, { productId, qty }); });
  return token;
}
export async function prep(s: Shop, token: string, o: { method?: Method; dayIndex?: number; now?: Date } = {}) {
  return withTenant(s.id, async (t) => { const m = o.method ?? 'delivery', days = await availableDays(t, s.branch, m, o.now), d = days[o.dayIndex ?? 1], q = await quote(t, await readCart(t, token, s.branch), m, s.zone); return { day: d.day, slotId: d.slots[0].id, q }; });
}
export async function order(s: Shop, lines: [string, number][], o: { method?: Method; dayIndex?: number; email?: string; phone?: string; customerId?: string; payMethod?: string } = {}) {
  const token = await cartWith(s, lines), p = await prep(s, token, o);
  return placeOrder(s.id, { cartToken: token, idempotencyKey: `anahtar-${uid()}-0123456789`, expectedTotal: p.q.total, method: o.method ?? 'delivery', zoneId: s.zone, day: p.day, slotId: p.slotId, name: 'Deneme Müşteri', phone: o.phone ?? '0532 111 22 33', email: o.email, address: 'Çarşı Mahallesi 1. Sokak No 5', payMethod: o.payMethod ?? 'kapida_nakit', consent: true, customerId: o.customerId });
}
export const stock = (s: Shop, productId: string, wh = s.wh) => withTenant(s.id, async (t) => { const r = await t.one(`select on_hand::float8 as on_hand, reserved::float8 as reserved, sellable::float8 as sellable, expired::float8 as expired from stock_status where warehouse_id=$1 and product_id=$2`, [wh, productId]); return (r ?? { on_hand: 0, reserved: 0, sellable: 0, expired: 0 }) as { on_hand: number; reserved: number; sellable: number; expired: number }; });
export const staff = (s: Shop, role: string, branchId: string | null = null) => withPlatform(async (t: Tx) => { const id = (await t.one(`insert into users(email,name,password_hash) values ($1,$2,'x') returning id`, [`${uid()}@test.local`, role]))!.id as string; await t.q('insert into tenant_memberships(tenant_id,user_id,role_key,branch_id) values ($1,$2,$3,$4)', [s.id, id, role, branchId]); return id; });
export const notes = (tenantId: string, where = 'true', a: unknown[] = []) => withTenant(tenantId, (t) => t.q(`select * from notifications where ${where} order by created_at`, a));
export const tomorrow = () => addDays(today(), 1);

import type { CampaignInput } from '@/server/campaigns';
export const camp = (o: Partial<CampaignInput>): CampaignInput => ({ name: 'Deneme kampanyası', description: '', kind: 'urun', type: 'percent', value: 10, buy: 0, get: 0, minCart: 0, maxDiscount: null, groupId: null, startsAt: new Date(Date.now() - 6e4), endsAt: null, priority: 5, stackable: false, withCoupon: false, totalLimit: null, customerLimit: null, stockQty: null, onStockEnd: 'durdur', products: [], categories: [], window: null, ...o });
