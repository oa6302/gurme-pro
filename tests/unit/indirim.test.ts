// Ürün indirimi her pakette; gelişmiş kampanya paketin yetkisine bağlı: paket düşerse kampanya silinmez ama mağazada uygulanmaz, kupon geçmez. Geçmiş sipariş fiyatı değişmez.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, withPlatform, withTenant } from '@/server/db';
import * as K from '@/server/campaigns';
import { listProducts, setSale } from '@/server/catalog';
import { quote, readCart } from '@/server/orders';
import { camp, cartWith, order, product, shop, type Shop } from './helpers';
let A: Shop, S: Shop; const T = (s: Shop, fn: (t: any) => Promise<any>): Promise<any> => withTenant(s.id, fn);
const Q = (s: Shop, lines: [string, number][], code = '') => cartWith(s, lines).then((k) => T(s, async (t) => { const c = await readCart(t, k, s.branch); return quote(t, { ...c, couponCode: code }, 'delivery', s.zone, {}); }));
const plan = (s: Shop, p: string) => withPlatform((t) => t.q('update subscriptions set plan_id=(select id from subscription_plans where key=$2) where tenant_id=$1', [s.id, p]));
beforeAll(async () => { A = await shop('IndA', 'baslangic'); S = await shop('IndS', 'profesyonel'); });
afterAll(async () => { await closeDb(); });

describe('İndirim ve kampanya paketi', () => {
  it('başlangıç paketinde ürün indirimi verilir, mağazada indirimli görünür, kaldırılınca normale döner; normalin altında olmalı', async () => {
    const p = await product(A, { price: 25000 });
    await expect(T(A, (t) => setSale(t, A.id, p, 25000))).rejects.toThrow(/düşük olmalı/); await expect(T(A, (t) => setSale(t, A.id, p, 0))).rejects.toThrow(/İndirimli fiyatı/);
    expect((await T(A, (t) => setSale(t, A.id, p, 20000))).changed).toBe(true); expect((await T(A, (t) => setSale(t, A.id, p, 20000))).changed).toBe(false);
    const sp = (await T(A, (t) => listProducts(t, { branchId: A.branch, limit: 50 }))).find((x: any) => x.id === p);     expect(sp.price).toBe(20000);
    const o = await order(A, [[p, 1]]); const line = (await T(A, (t) => t.one('select unit_price from order_items where order_id=$1', [o.orderId]))).unit_price; expect(line).toBe(20000);
    await T(A, (t) => setSale(t, A.id, p, null)); expect((await T(A, (t) => listProducts(t, { branchId: A.branch, limit: 50 }))).find((x: any) => x.id === p).price).toBe(25000);
    expect((await T(A, (t) => t.one('select unit_price from order_items where order_id=$1', [o.orderId]))).unit_price).toBe(20000);
    expect((await T(A, (t) => t.q('select price from price_history where product_id=$1 order by id', [p]))).map((r: any) => r.price)).toEqual([25000, 20000, 25000]);
  });
  it('paket kampanyayı içermiyorsa kampanya ve kupon mağazada uygulanmaz; paket yükselince yeniden uygulanır, kayıt silinmez', async () => {
    const p = await product(S, { price: 40000 }), p2 = await product(S, { price: 50000 });
    await T(S, (t) => K.saveCampaign(t, S.id, 'x', camp({ name: 'Yüzde 10', value: 10, products: [{ id: p, qty: 1 }] })));
    await T(S, (t) => K.saveCoupon(t, S.id, 'x', { code: 'IND20', maxUses: null, perCustomer: null, campaign: camp({ name: 'Kupon', kind: 'sepet', value: 20 }) }));
    expect((await Q(S, [[p, 1]])).discount).toBe(4000); expect((await Q(S, [[p2, 1]], 'IND20')).discount).toBe(10000);
    await plan(S, 'baslangic'); expect(await T(S, (t) => K.promoOn(t))).toBe(false);
    expect((await Q(S, [[p, 1]])).discount).toBe(0); const q = await Q(S, [[p2, 1]], 'IND20'); expect(q.discount).toBe(0); expect(JSON.stringify(q)).toMatch(/geçerli değil/);
    expect(await T(S, (t) => K.storeOffers(t, S.branch))).toEqual([]); expect((await T(S, (t) => K.listCampaigns(t, false))).length).toBe(1);
    await plan(S, 'profesyonel'); expect((await Q(S, [[p, 1]])).discount).toBe(4000);
  });
});
