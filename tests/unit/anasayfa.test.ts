// Ana sayfa: iş sayaçları yetkiye göre, yapılacaklar yalnızca gerçek bekleyen işlerden, hiç satış yok ile bugün satış yok ayrımı, grafik aralıkları.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, withTenant } from '@/server/db';
import { setStatus } from '@/server/orders';
import { dayOps, everSold, rangeOf, todos } from '@/server/dashboard';
import { me, order, product, shop, type Shop } from './helpers';

let S: Shop, E: Shop;
const ALL = new Set(['siparis', 'tahsilat', 'talep', 'stok', 'kampanya', 'masa']);
beforeAll(async () => { S = await shop('Ana sayfa'); E = await shop('Boş işletme'); const p = await product(S); const a = await order(S, [[p, 1]]); await order(S, [[p, 1]]); await withTenant(S.id, (t) => setStatus(t, S.id, a.orderId, 'onaylandi', me)); });
afterAll(async () => { await closeDb(); });

describe('Ana sayfa', () => {
  it('sayaçlar gerçek siparişlerden; yetkisi olmayan sayaç hesaplanmaz', async () => {
    const x = await withTenant(S.id, (t) => dayOps(t, ALL, null)); expect(x.o).toMatchObject({ yeni: 1, hazirlik: 1, hazir: 0 }); expect(x.pay).toMatchObject({ dekont: 0, para_iade: 0 }); expect(x.masa).toBeNull();
    const k = await withTenant(S.id, (t) => dayOps(t, new Set(['stok']), null)); expect(k.o).toBeNull(); expect(k.pay).toBeNull(); expect(k.talep).toBeNull(); expect(k.stok).not.toBeNull();
    expect((await withTenant(S.id, (t) => dayOps(t, ALL, '00000000-0000-0000-0000-000000000000'))).o).toMatchObject({ yeni: 0, hazirlik: 0 });
  });
  it('yapılacaklar yalnızca bekleyen işlerden oluşur; boş işletmede liste boştur', async () => {
    const t1 = todos(await withTenant(S.id, (t) => dayOps(t, ALL, null))); expect(t1.map((x) => x.text)).toContain('Onay bekleyen siparişleri onaylayın'); expect(t1.find((x) => x.text.startsWith('Onay'))!.n).toBe(1);
    expect(t1.some((x) => x.text.includes('dekont'))).toBe(false); expect(todos(await withTenant(E.id, (t) => dayOps(t, ALL, null)))).toEqual([]);
  });
  it('hiç satış yapmamış işletme ayrı anlatılır', async () => {
    expect(await withTenant(S.id, (t) => everSold(t, null))).toBe(true); expect(await withTenant(E.id, (t) => everSold(t, null))).toBe(false);
  });
  it('grafik aralıkları İstanbul gününe göre', () => {
    expect(rangeOf('7', '2026-12-20')).toEqual(['2026-12-14', '2026-12-20']); expect(rangeOf('30', '2026-12-20')).toEqual(['2026-11-21', '2026-12-20']);
    expect(rangeOf('ay', '2026-12-20')).toEqual(['2026-12-01', '2026-12-20']); expect(rangeOf('gecen', '2026-12-20')).toEqual(['2026-11-01', '2026-11-30']); expect(rangeOf('gecen', '2027-01-05')).toEqual(['2026-12-01', '2026-12-31']);
    expect(rangeOf('yil', '2026-03-01')).toEqual(['2026-01-01', '2026-03-01']); expect(rangeOf('saçma', '2026-12-20')).toEqual(['2026-11-21', '2026-12-20']);
  });
});
