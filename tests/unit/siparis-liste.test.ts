// Siparişlerim listesi: sekmeler, özet sayaçları, arama (ürün, ad, telefon yetkisi), süzgeçler, kurye atanmamış, şube ve işletme ayrımı, dışa aktarma.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, withTenant } from '@/server/db';
import { setStatus } from '@/server/orders';
import { exportOrders, listOrders, orderSummary, TABS } from '@/server/order-list';
import { today } from '@/lib/domain';
import { me, order, product, shop, type Shop } from './helpers';

let S: Shop, B: Shop, p1: string, o: Record<string, { orderId: string; orderNo: number }> = {};
const T = <X>(fn: (t: any) => Promise<X>, s = S) => withTenant(s.id, fn);
const base = { branchId: null, canSeePhone: true };
const nos = async (q: Parameters<typeof listOrders>[1], s = S) => (await T((t) => listOrders(t, q), s)).rows.map((r) => r.order_no as number).sort();

beforeAll(async () => {
  S = await shop('Sipariş listesi'); B = await shop('Başka işletme'); p1 = await product(S, { name: 'Kaşar Peyniri', stock: 50 }); const p2 = await product(S, { name: 'Siyah Zeytin', stock: 50 });
  o.yeni = await order(S, [[p1, 1]], { phone: '0532 999 88 77' }) as any;
  o.hazir = await order(S, [[p2, 1]]) as any; await T((t) => setStatus(t, S.id, o.hazir.orderId, 'onaylandi', me));
  o.gelal = await order(S, [[p2, 1]], { method: 'pickup' }) as any;
  o.bitti = await order(S, [[p2, 1]]) as any; for (const x of ['onaylandi', 'hazirlaniyor', 'yolda', 'tamamlandi']) await T((t) => setStatus(t, S.id, o.bitti.orderId, x, me, '', x === 'tamamlandi' ? 'kapida_nakit' : undefined));
  o.iptal = await order(S, [[p2, 1]]) as any; await T((t) => setStatus(t, S.id, o.iptal.orderId, 'iptal', me, 'Müşteri isteği'));
  await order(B, [[await product(B, { name: 'Kaşar Peyniri' }), 1]]);
});
afterAll(async () => { await closeDb(); });

describe('Siparişlerim listesi', () => {
  it('sekmeler doğru siparişleri gösterir; eski bağlantı anahtarları çalışır', async () => {
    expect(TABS.map((t) => t.key)).toEqual(expect.arrayContaining(['', 'yeni', 'hazirlik', 'yolda', 'tamam', 'iptal', 'odeme', 'dekont', 'paraiade']));
    expect(await nos({ ...base, tab: 'yeni' })).toEqual([o.yeni.orderNo, o.gelal.orderNo].sort());
    expect(await nos({ ...base, tab: 'hazirlik' })).toEqual([o.hazir.orderNo]);
    expect(await nos({ ...base, tab: '' })).toEqual([o.yeni.orderNo, o.hazir.orderNo, o.gelal.orderNo].sort());
    expect(await nos({ ...base, tab: 'tamam' })).toEqual([o.bitti.orderNo]); expect(await nos({ ...base, tab: 'iptal' })).toEqual([o.iptal.orderNo]);
    expect((await nos({ ...base, tab: 'odeme' }))).not.toContain(o.iptal.orderNo); expect(await nos({ ...base, tab: 'bilinmeyen' })).toEqual(await nos({ ...base, tab: '' }));
  });
  it('özet: açık, yeni, hazırlanan, ödeme bekleyen; tamamlanan ve iptal bugünden; kurye atanmamış', async () => {
    const s = await T((t) => orderSummary(t, { branchId: null }));
    expect(s).toMatchObject({ acik: 3, yeni: 2, hazirlik: 1, yolda: 0, tamam: 1, iptal: 1, kuryesiz: 2 }); expect(s.odeme).toBeGreaterThanOrEqual(3);
    const old = await T((t) => orderSummary(t, { branchId: null, from: '2020-01-01', to: '2020-01-31' })); expect(old.acik + old.tamam + old.iptal).toBe(0);
    expect(await nos({ ...base, courier: 'yok' })).toEqual([o.yeni.orderNo, o.hazir.orderNo].sort());
  });
  it('arama: ürün adı, sipariş no, müşteri adı; telefonla arama yalnızca müşteri bilgisi yetkisiyle; diğer işletmeye taşmaz', async () => {
    expect(await nos({ ...base, q: 'kaşar' })).toEqual([o.yeni.orderNo]); expect(await nos({ ...base, q: `#${o.bitti.orderNo}` })).toEqual([o.bitti.orderNo]);
    expect((await nos({ ...base, q: 'deneme müşteri' })).length).toBe(5);
    expect(await nos({ ...base, q: '999 88 77' })).toEqual([o.yeni.orderNo]); expect(await nos({ ...base, canSeePhone: false, q: '999 88 77' })).toEqual([]);
    expect(await nos({ ...base, q: 'kaşar' }, B)).toHaveLength(1);
  });
  it('süzgeçler: tür, ödeme durumu, tarih, tutar; sayfa sınırı', async () => {
    expect(await nos({ ...base, tab: '', type: 'pickup' })).toEqual([o.gelal.orderNo]); expect(await nos({ ...base, tab: '', type: 'gecersiz' })).toHaveLength(3);
    expect(await nos({ ...base, tab: 'tamam', pay: 'odendi' })).toEqual([o.bitti.orderNo]);
    expect(await nos({ ...base, tab: '', from: today(), to: today() })).toHaveLength(3); expect(await nos({ ...base, tab: '', to: '2020-01-01' })).toEqual([]);
    expect(await nos({ ...base, tab: '', min: 999999999 })).toEqual([]);
  });
  it('şube kısıtı: başka şubeye bağlı personel o şubenin siparişlerini görmez', async () => {
    expect(await nos({ ...base, branchId: '00000000-0000-0000-0000-000000000000' })).toEqual([]); expect(await nos({ ...base, branchId: S.branch })).toHaveLength(3);
  });
  it('dışa aktarma: süzgeci izler', async () => {
    const rows = await T((t) => exportOrders(t, { ...base, tab: 'iptal' })); expect(rows.map((r) => r.order_no)).toEqual([o.iptal.orderNo]);
  });
});
