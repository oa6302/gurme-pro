// İstatistik: dönem seçenekleri, yeni sıralamalar (en düşük kâr, çok satan az kazandıran, az satan yüksek marjlı), raporda müşteri sayısı ve en iyi gün; başka işletmenin verisi karışmaz.
import { afterAll, describe, expect, it } from 'vitest';
import { closeDb, withTenant } from '@/server/db';
import { buildReport, refresh, sortProducts, type ProductStat } from '@/server/analytics';
import { range } from '@/app/panel/istatistik/nav';
import { addDays, today, weekday } from '@/lib/domain';
import { order, product, shop } from './helpers';
afterAll(async () => { await closeDb(); });
const P = (o: Partial<ProductStat>): ProductStat => ({ id: o.name!, name: o.name!, image: null, art: '', unit: 'adet', unit_label: '', category_id: null, category: '', status: 'active', qty: 0, orders: 0, revenue: 0, prevQty: 0, prevRevenue: 0, pct: null, cost: null, profit: null, margin: null, coverage: 1, unitCost: null, stock: null, low: 0, last: null, age: 10, ...o });

describe('İstatistik ekranı', () => {
  it('hazır dönemler doğru gün aralığını verir; özel aralık ileri tarihi kabul etmez', () => {
    const t = today(); expect(range({ d: 'bugun' })).toMatchObject({ from: t, to: t, preset: 'bugun' }); expect(range({ d: 'dun' })).toMatchObject({ from: addDays(t, -1), to: addDays(t, -1) });
    expect(range({ d: '7' })).toMatchObject({ from: addDays(t, -6), to: t }); expect(range({ d: 'hafta' }).from).toBe(addDays(t, 1 - weekday(t))); const gh = range({ d: 'gecenhafta' }); expect(addDays(gh.from, 6)).toBe(gh.to); expect(weekday(gh.from)).toBe(1);
    const gm = range({ d: 'gecenay' }); expect(gm.from.slice(8)).toBe('01'); expect(addDays(gm.to, 1)).toBe(t.slice(0, 8) + '01'); expect(range({ d: 'gecenyil' })).toMatchObject({ from: `${Number(t.slice(0, 4)) - 1}-01-01`, to: `${Number(t.slice(0, 4)) - 1}-12-31` });
    expect(range({ bas: '2026-01-01', son: '2099-01-01' }).to).toBe(t); expect(range({ bas: '2026-03-01', son: '2026-03-10' })).toMatchObject({ from: '2026-03-01', to: '2026-03-10', preset: 'ozel' });
  });
  it('yeni sıralamalar maliyeti eksik ürünü kâr sıralamasına koymaz; çok satan-az kazandıran ve az satan-yüksek marjlı ayrılır', () => {
    const l = [P({ name: 'Tavuk dürüm', orders: 90, revenue: 9000, profit: 900, margin: 10 }), P({ name: 'Et döner', orders: 60, revenue: 9000, profit: 4500, margin: 50 }), P({ name: 'Ayran', orders: 5, revenue: 500, profit: 300, margin: 60 }), P({ name: 'Turşu', orders: 4, revenue: 400, profit: 40, margin: 10 }), P({ name: 'Maliyetsiz', orders: 100, revenue: 9999 })];
    expect(sortProducts(l, 'karaz').map((p) => p.name)).toEqual(['Turşu', 'Ayran', 'Tavuk dürüm', 'Et döner']);
    expect(sortProducts(l, 'cokaz').map((p) => p.name)).toEqual(['Tavuk dürüm']); expect(sortProducts(l, 'azmarj').map((p) => p.name)).toEqual(['Ayran']);
    expect(sortProducts(l, 'kar').some((p) => p.name === 'Maliyetsiz')).toBe(false);
  });
  it('rapor müşteri sayısını ve haftanın en iyi gününü gerçek siparişlerden verir; başka işletmeninki karışmaz', async () => {
    const A = await shop('IstA'), B = await shop('IstB'), p = await product(A, { price: 30000 }), q = await product(B, { price: 30000 });
    await order(A, [[p, 1]], { phone: '0532 111 22 01' }); await order(A, [[p, 2]], { phone: '0532 111 22 02' }); await order(A, [[p, 1]], { phone: '0532 111 22 01' }); await order(B, [[q, 5]], { phone: '0532 999 99 99' });
    const rows = await withTenant(A.id, async (t) => (await t.q(`select ist_day(created_at) as d from orders`)) as any[]); const end = rows[0].d;
    const r = await withTenant(A.id, async (t) => { await refresh(t, A.id); return buildReport(t, 'gunluk', end); }); expect(r.customers).toBe(2); expect(r.cur.orders).toBe(3);
    const w = await withTenant(A.id, (t) => buildReport(t, 'haftalik', end)); expect(w.bestDay?.day).toBe(end); expect(w.bestDay?.revenue).toBe(Math.round(w.cur.revenue));
  });
});
