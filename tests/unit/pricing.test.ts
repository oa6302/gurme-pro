// Fiyatlandırma ekranının hesapları: ortanca, brüt kâr ve marj, birim dönüşümü, çoklu kategori, artırma/düşürme, tek ürün fiyatı, maliyet altı uyarısı, geri alma.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, withTenant, type Tx } from '@/server/db';
import * as P from '@/server/pricing';
import { order, product, shop, uid, type Shop } from './helpers';

let S: Shop, cA: string, cB: string, cC: string;
const T = <R,>(fn: (t: Tx) => Promise<R>) => withTenant(S.id, fn);
const price = (id: string) => T(async (t) => (await t.one('select price, sale_price from products where id=$1', [id]))!);
const cat = (n: string) => T(async (t) => (await t.one<{ id: string }>('insert into categories(tenant_id,name,slug) values ($1,$2,$3) returning id', [S.id, n, `${n}-${uid()}`.toLowerCase()]))!.id);
beforeAll(async () => { S = await shop('Fiyat ekranı'); cA = await cat('Peynir'); cB = await cat('Zeytin'); cC = await cat('Bal'); });
afterAll(async () => { await closeDb(); });

describe('Ürün fiyatlarım', () => {
  it('ortanca gerçek ortancadır; maliyeti olmayan ürün hesaba girmez', () => {
    expect(P.median([])).toBeNull(); expect(P.median([30, 10, 20])).toBe(20); expect(P.median([40, 10, 30, 20])).toBe(25); expect(P.median([5])).toBe(5);
  });
  it('brüt kâr ve kâr oranı; kilo alış fiyatı 100 gram satışa çevrilir; ek maliyet eklenir', async () => {
    const p = await product(S, { name: `Beyaz peynir ${uid()}`, price: 35000, category: cA, stock: 0 }), g = await product(S, { name: `Pastırma ${uid()}`, unit: 'gram', price: 5000, category: cA, stock: 0 });
    let r = (await T((t) => P.priceTable(t, { id: p })))[0]; expect(r.cost).toBeNull(); expect(r.margin).toBeNull();
    await T((t) => P.saveCosts(t, S.id, p, { buy: 25000, buyUnit: 'kg', supply: 0, freight: 0, packaging: 0, other: 0, vat: null, target: null, min: null }));
    r = (await T((t) => P.priceTable(t, { id: p })))[0]; expect(r.cost).toBe(25000); expect(r.margin).toBeCloseTo((10000 / 35000) * 100);
    await T((t) => P.saveCosts(t, S.id, g, { buy: 30000, buyUnit: 'kg', supply: 0, freight: 0, packaging: 0, other: 2000, vat: null, target: null, min: null }));
    r = (await T((t) => P.priceTable(t, { id: g })))[0]; expect(r.buy).toBe(3000); expect(r.extra).toBe(200); expect(r.cost).toBe(3200); expect(5000 - r.cost!).toBe(1800);
  });
  it('çoklu kategori ile filtre; yüzde artırma ve düşürme önizlemesi fiyatı değiştirmez, onayla değişir; geçmiş sipariş korunur', async () => {
    const a = await product(S, { name: `Kaşar ${uid()}`, price: 35000, category: cA }), b = await product(S, { name: `Siyah zeytin ${uid()}`, price: 18000, category: cB }), c = await product(S, { name: `Çiçek balı ${uid()}`, price: 26000, category: cC, stock: 0 });
    const rows = await T((t) => P.priceTable(t, { categoryIds: [cA, cB] })); expect(rows.some((r) => r.id === a)).toBe(true); expect(rows.some((r) => r.id === b)).toBe(true); expect(rows.some((r) => r.id === c)).toBe(false);
    const o = await order(S, [[a, 1]]);
    const up = await T((t) => P.previewPrices(t, S.id, 'Ayşe', { categoryId: null, categoryIds: [cA, cB], ids: [a, b], mode: 'yuzde', value: 10, round: 'yok' }));
    const lines = (await T((t) => t.one('select lines from pricing_recommendations where id=$1', [up.id])))!.lines as P.PLine[];
    expect(lines.map((l) => [l.old, l.next]).sort()).toEqual([[18000, 19800], [35000, 38500]]); expect((await price(a)).price).toBe(35000);
    await T((t) => P.applyPrices(t, S.id, up.id, 'Ayşe')); expect((await price(a)).price).toBe(38500); expect((await price(b)).price).toBe(19800); expect((await price(c)).price).toBe(26000);
    expect((await T((t) => t.one('select unit_price from order_items where order_id=$1', [o.orderId])))!.unit_price).toBe(35000);
    const down = await T((t) => P.previewPrices(t, S.id, 'Ayşe', { categoryId: null, ids: [b], mode: 'yuzde', value: -10, round: 'yok' })); await T((t) => P.applyPrices(t, S.id, down.id, 'Ayşe')); expect((await price(b)).price).toBe(17820);
    const rec = (await T((t) => t.one('select decided_by, decided_at from pricing_recommendations where id=$1', [down.id])))!; expect(rec.decided_by).toBe('Ayşe'); expect(rec.decided_at).not.toBeNull();
    const back = await T((t) => P.revertPrices(t, S.id, up.id, 'Ayşe')); expect(back.moved).toBe(1); await T((t) => P.applyPrices(t, S.id, back.id, 'Ayşe')); expect((await price(a)).price).toBe(35000); expect((await price(b)).price).toBe(17820);
  });
  it('maliyetin altına düşen fiyat önizlemede uyarılır; tek ürün fiyatı açık onay olmadan maliyetin altına inmez; indirimli fiyat ayrı kalır', async () => {
    const p = await product(S, { name: `Tulum ${uid()}`, price: 30000, category: cA, stock: 0 }); await T((t) => P.saveCosts(t, S.id, p, { buy: 25000, buyUnit: 'kg', supply: 0, freight: 0, packaging: 0, other: 0, vat: null, target: null, min: null }));
    const pv = await T((t) => P.previewPrices(t, S.id, 'x', { categoryId: null, ids: [p], mode: 'tutar', value: -6000, round: 'yok' })); const l = ((await T((t) => t.one('select lines from pricing_recommendations where id=$1', [pv.id])))!.lines as P.PLine[])[0];
    expect(l.next).toBe(24000); expect(l.note).toMatch(/Maliyetin .* altında, zarar eder/); expect(l.margin!).toBeLessThan(0);
    await expect(T((t) => P.setPrice(t, S.id, 'x', p, 24000, false))).rejects.toThrow(/maliyetin/); expect((await price(p)).price).toBe(30000);
    await T((t) => P.setPrice(t, S.id, 'x', p, 24000, true)); expect((await price(p)).price).toBe(24000);
    await T((t) => P.setPrice(t, S.id, 'x', p, 30000, false)); await T((t) => t.q('update products set sale_price=27000 where id=$1', [p])); const r = await T((t) => P.setPrice(t, S.id, 'x', p, 32000, false)); expect(r.price).toBe(32000); expect(r.sale_price).toBe(27000);
    const n = ((await T((t) => t.one(`select lines from pricing_recommendations where created_by='x' order by created_at desc limit 1`)))!.lines as P.PLine[])[0].note; expect(n).toMatch(/İndirimli fiyat .* aynen kalır/);
    await expect(T((t) => P.setPrice(t, S.id, 'x', p, 32000, false))).rejects.toThrow(/hiçbir fiyatı değiştirmiyor/);
  });
  it('kategori hedef marjı öneri üretir ama uygulamaz', async () => {
    const k = await cat('Şarküteri'), p = await product(S, { name: `Sucuk ${uid()}`, price: 40000, category: k, stock: 0 });
    await T((t) => P.saveCosts(t, S.id, p, { buy: 36000, buyUnit: 'kg', supply: 0, freight: 0, packaging: 0, other: 0, vat: null, target: null, min: null }));
    await T((t) => t.q('insert into pricing_rules(tenant_id,category_id,target_margin) values ($1,$2,25)', [S.id, k]));
    const r = (await T((t) => P.priceTable(t, { id: p })))[0]; expect(r.target).toBe(25); expect(r.suggest).toBe(48000); expect((await price(p)).price).toBe(40000);
    const pv = await T((t) => P.previewPrices(t, S.id, 'x', { categoryId: null, categoryIds: [k], mode: 'marj', value: 0, round: 'yok' })); expect(pv.n).toBe(1); expect((await price(p)).price).toBe(40000);
  });
});
