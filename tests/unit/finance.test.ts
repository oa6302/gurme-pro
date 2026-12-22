import { describe, expect, it } from 'vitest';
import { withTenant, type Tx } from '@/server/db';
import { addEntry, cash, countCash, debts, summary, voidEntry } from '@/server/finance';
import { markPaid, setStatus } from '@/server/orders';
import { profitSummary } from '@/server/analytics';
import { receiveGoods } from '@/server/warehouse';
import { addDays, today } from '@/lib/domain';
import { me, order, product, shop, type Shop } from './helpers';
const T = <X>(s: Shop, fn: (t: Tx) => Promise<X>) => withTenant(s.id, fn), d = today();
describe('Finans', () => {
  it('tahsilat siparişten, kasa sayımdan, borç alıştan gelir; kayıt silinmez', async () => {
    const S = await shop('Fin'), B = await shop('FinB'), p = await product(S, { stock: 20, price: 40000 }), o = await order(S, [[p, 1]]), total = (await T(S, (t) => t.one('select total from orders where id=$1', [o.orderId])))!.total;
    expect((await T(S, (t) => summary(t, d, d, null))).sales).toBe(0); // sipariş verilmiş, para alınmamış
    expect((await T(S, (t) => cash(t, null))).expected).toBeNull(); await T(S, (t) => countCash(t, S.id, null, 100000, '', 'x'));
    for (const st of ['onaylandi', 'hazirlaniyor', 'yolda', 'tamamlandi']) await T(S, (t) => setStatus(t, S.id, o.orderId, st, me));
    if (!(await T(S, (t) => t.one(`select 1 from orders where id=$1 and pay_status='odendi'`, [o.orderId])))) await T(S, (t) => markPaid(t, S.id, o.orderId, me));
    const id = await T(S, (t) => addEntry(t, S.id, { kind: 'gider', category: 'Yakıt', amount: 5000, method: 'nakit', day: d, note: '' }, 'x'));
    expect((await T(S, (t) => cash(t, null))).expected).toBe(100000 + total - 5000); let s = await T(S, (t) => summary(t, d, d, null)); expect([s.sales, s.out, s.net]).toEqual([total, 5000, total - 5000]);
    expect((await T(S, (t) => profitSummary(t, d, d))).expenses).toBe(5000);
    expect(await T(S, (t) => countCash(t, S.id, null, 100000 + total - 6000, 'bozuk para eksik', 'x'))).toBe(-1000); // 10 TL eksik çıktı
    await T(S, (t) => voidEntry(t, id, 'yanlış tutar', 'x')); s = await T(S, (t) => summary(t, d, d, null)); expect(s.out).toBe(0); await expect(T(S, (t) => voidEntry(t, id, 'yeniden', 'x'))).rejects.toThrow('zaten'); expect(await T(S, (t) => t.q('select 1 from finance_entries'))).toHaveLength(1);
    await expect(T(S, (t) => t.q('delete from finance_entries'))).rejects.toThrow(/permission/); await expect(T(S, (t) => t.q('update finance_entries set amount=1'))).rejects.toThrow(/permission/); expect(await T(B, (t) => t.q('select 1 from finance_entries'))).toHaveLength(0);
    const sup = (await T(S, (t) => t.one(`insert into suppliers(tenant_id,name) values ($1,'Mandıra') returning id`, [S.id])))!.id; await T(S, (t) => receiveGoods(t, S.id, me, { warehouseId: S.wh, supplierId: sup, lines: [{ productId: p, qty: 10, unitCost: 25000 }] })); await T(S, (t) => receiveGoods(t, S.id, me, { warehouseId: S.wh, supplierId: sup, lines: [{ productId: p, qty: 1, unitCost: null }] }));
    expect(await T(S, debts)).toEqual([]); // teslimat tek başına borç yazmaz; borç faturanın onayıyla oluşur
    const P = await import('@/server/procurement'), v = await T(S, (t) => P.saveInvoice(t, S.id, me, { supplierId: sup, invoiceNo: 'M-1', invoiceDate: d, kind: 'alis', lines: [{ productId: p, qty: 10, unitPrice: 25000 }] })); await T(S, (t) => P.approveInvoice(t, S.id, me, v));
    expect((await T(S, debts))[0]).toMatchObject({ debt: 250000 }); await T(S, (t) => P.recordPayment(t, S.id, me, { supplierId: sup, amount: 100000, method: 'banka', day: d, idem: 'finans-testi-odeme-1' })); expect((await T(S, debts))[0].debt).toBe(150000);
    expect((await T(S, (t) => profitSummary(t, d, d))).expenses).toBe(0); // tedarikçi ödemesi maliyette sayılır, giderde ikinci kez sayılmaz
    await expect(T(S, (t) => addEntry(t, S.id, { kind: 'gider', category: 'Kira', amount: 1, method: 'nakit', day: addDays(d, 1), note: '' }, 'x'))).rejects.toThrow('İleri');
  });
});
