// Tedarikçi, satın alma, mal kabul, fatura, cari hesap, ödeme planı, ödeme, QR ve işletme ayrımı (zorunlu senaryolar 1-17, 22).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, withPlatform, withTenant, type Tx } from '@/server/db';
import * as P from '@/server/procurement';
import * as Q from '@/server/qr';
import { advancePurchase } from '@/server/warehouse';
import { listProducts } from '@/server/catalog';
import { addDays, today } from '@/lib/domain';
import { me, notes, order, product, shop, stock, uid, type Shop } from './helpers';

let S: Shop, B: Shop;
const T = <R,>(fn: (t: Tx) => Promise<R>, s = S) => withTenant(s.id, fn);
const sup = (name: string, o: Partial<P.SupplierInput> = {}, s = S) => T((t) => P.saveSupplier(t, s.id, { name, kind: 'et_tavuk', contact: 'Ali Bey', phone: '0414 000 00 00', email: '', address: 'Şanlıurfa', taxOffice: 'Bozova', taxNo: '1234567890', bank: '', iban: '', groups: 'Tavuk, et', payMethod: 'banka', termsDays: 30, leadDays: 2, rating: 4, note: '', ...o }), s);
const idem = () => `odeme-${uid()}-anahtar`;
const bal = (id: string) => T((t) => P.balanceOf(t, id));
const po = (id: string) => T((t) => t.one('select * from purchase_orders where id=$1', [id]));
/** 50 kg tavuk + 200 adet lavaş siparişi, onaylanıp tedarikçiye iletilmiş. */
async function ordered(supplierId: string, tavuk: string, lavas: string) {
  const id = await T((t) => P.createPurchase(t, S.id, me, { supplierId, warehouseId: S.wh, expectedOn: addDays(today(), 2), lines: [{ productId: tavuk, qty: 50, unitPrice: 14000, taxRate: 1 }, { productId: lavas, qty: 200, unitPrice: 400 }] }));
  await T((t) => P.submitPurchase(t, S.id, me, id, true)); await T((t) => advancePurchase(t, me, id, 'siparis_verildi', true)); return id;
}
const items = (id: string) => T((t) => t.q('select i.id, i.product_id from purchase_order_items i where i.purchase_id=$1', [id]));
beforeAll(async () => { S = await shop('Tedarik'); B = await shop('Komsu'); });
afterAll(async () => { await closeDb(); });

describe('Tedarikçi rehberi', () => {
  it('tedarikçi oluşur, aynı ad ve hatalı IBAN reddedilir, birden çok ürün bağlanır, pasifleşince geçmiş kalır', async () => {
    const id = await sup('A Gıda Ltd'); await expect(sup('a gıda ltd')).rejects.toThrow(/zaten var/); await expect(sup('B Gıda', { iban: 'TR000000000000000000000000' })).rejects.toThrow(/IBAN/);
    const x = await product(S, { name: 'Kuşbaşı', stock: 0 }), y = await product(S, { name: 'Kıyma', stock: 0 }); await T((t) => P.linkProduct(t, S.id, id, x, { code: 'KB-1', price: 52000 })); await T((t) => P.linkProduct(t, S.id, id, y, { price: 48000 }));
    const f = (await T((t) => P.supplierFile(t, id)))!; expect(f.products.map((p) => p.name).sort()).toEqual(['Kuşbaşı', 'Kıyma']); expect(f.s.kind).toBe('et_tavuk');
    await T((t) => P.setSupplierActive(t, id, false)); expect((await T((t) => P.supplierFile(t, id)))!.products).toHaveLength(2); expect((await T((t) => P.suppliers(t))).some((s) => s.id === id)).toBe(false); expect((await T((t) => P.suppliers(t, 'ad', '', true))).some((s) => s.id === id)).toBe(true);
  });
});

describe('Satın alma, mal kabul ve üçlü kontrol', () => {
  it('onay sınırı: personel tutarın üstündeki alışı onaylayamaz; sipariş stok artırmaz', async () => {
    const s = await sup(`Onay ${uid()}`), p = await product(S, { stock: 0 });
    await T((t) => P.saveSettings(t, S.id, { approvalLimit: 100000, remindDays: 1, soonDays: 3 }));
    const big = await T((t) => P.createPurchase(t, S.id, me, { supplierId: s, warehouseId: S.wh, lines: [{ productId: p, qty: 10, unitPrice: 20000 }] }));
    expect(await T((t) => P.submitPurchase(t, S.id, me, big, false))).toBe('onay_bekliyor'); await expect(T((t) => advancePurchase(t, me, big, 'onaylandi', false))).rejects.toThrow(/yetkiniz yok/);
    await T((t) => advancePurchase(t, me, big, 'onaylandi', true)); await T((t) => advancePurchase(t, me, big, 'siparis_verildi', true)); expect((await po(big))!.status).toBe('siparis_verildi');
    const small = await T((t) => P.createPurchase(t, S.id, me, { supplierId: s, warehouseId: S.wh, lines: [{ productId: p, qty: 2, unitPrice: 20000, discount: 1000, taxRate: 10 }] }));
    expect(await T((t) => P.purchaseTotals(t, small))).toEqual({ net: 39000, tax: 3900, total: 42900 }); expect(await T((t) => P.submitPurchase(t, S.id, me, small, false))).toBe('onaylandi');
    expect((await stock(S, p)).on_hand).toBe(0); await T((t) => P.saveSettings(t, S.id, { approvalLimit: null, remindDays: 1, soonDays: 3 }));
  });
  it('eksik teslimat bulunur; stok yalnızca onaylanan mal kabulle ve bir kez artar; fatura stok değiştirmez; fark onaysız kabul edilmez', async () => {
    const s = await sup(`Tavukçu ${uid()}`), tavuk = await product(S, { name: `Tavuk ${uid()}`, stock: 0 }), lavas = await product(S, { name: `Lavaş ${uid()}`, unit: 'adet', stock: 0 }), id = await ordered(s, tavuk, lavas), [it1, it2] = await items(id);
    const lt = it1.product_id === tavuk ? it1 : it2, ll = it1.product_id === tavuk ? it2 : it1;
    const c = await T((t) => P.receive(t, S.id, me, id, { docNo: 'IRS-77', lines: [{ itemId: lt.id, received: 48, lot: 'L-12', expiresOn: addDays(today(), 6) }, { itemId: ll.id, received: 190, damaged: 10 }] }, { approveNow: false, canApprove: false }));
    expect(c.issues.join('; ')).toMatch(/2 kg eksik/); expect(c.issues.join('; ')).toMatch(/10 adet hasarlı/); expect((await stock(S, tavuk)).on_hand).toBe(0);
    expect((await notes(S.id, `type='tedarik_onay'`)).some((n) => n.title === 'Onay bekleyen mal kabul')).toBe(true);
    await T((t) => P.approveReceipt(t, S.id, me, c.id, true)); expect((await stock(S, tavuk)).on_hand).toBe(48); expect((await stock(S, lavas)).on_hand).toBe(190);
    await expect(T((t) => P.approveReceipt(t, S.id, me, c.id, true))).rejects.toThrow(/Onay bekleyen mal kabul bulunamadı/); expect((await stock(S, tavuk)).on_hand).toBe(48);
    expect((await po(id))!.status).toBe('kismi');
    const inv = await T((t) => P.saveInvoice(t, S.id, me, { supplierId: s, purchaseId: id, invoiceNo: 'ab-2026-001', invoiceDate: today(), dueDate: addDays(today(), 30), kind: 'alis', statedTotal: null, lines: [{ productId: tavuk, qty: 50, unitPrice: 14000, taxRate: 1 }, { productId: lavas, qty: 190, unitPrice: 400 }] }));
    const v = (await T((t) => t.one('select * from purchase_invoices where id=$1', [inv])))!; expect(v.match_status).toBe('fark_var'); expect(v.match_note).toMatch(/sipariş edilen 50 kg, teslim alınan 48 kg, faturalanan 50 kg/); expect(v.total).toBe(700000 + 7000 + 76000);
    expect(await bal(s)).toBe(0); expect((await stock(S, tavuk)).on_hand).toBe(48);
    await expect(T((t) => P.approveInvoice(t, S.id, me, inv))).rejects.toThrow(/fark var/); await expect(T((t) => P.approveInvoice(t, S.id, me, inv, { acceptDiff: true, diffNote: '' }))).rejects.toThrow(/açıklayın/);
    await T((t) => P.approveInvoice(t, S.id, me, inv, { acceptDiff: true, diffNote: 'Kalan 2 kg yarın gelecek, firma teyit etti' }));
    expect(await bal(s)).toBe(783000); expect((await stock(S, tavuk)).on_hand).toBe(48); expect((await notes(S.id, `type='tedarik' and title='Yeni fatura kaydı'`)).length).toBeGreaterThan(0);
    await expect(T((t) => P.saveInvoice(t, S.id, me, { supplierId: s, invoiceNo: 'AB-2026-001', invoiceDate: today(), kind: 'alis', lines: [{ description: 'Nakliye', qty: 1, unitPrice: 5000 }] }))).rejects.toThrow(/zaten kayıtlı/);
    const other = await sup(`Başka ${uid()}`); await T((t) => P.saveInvoice(t, S.id, me, { supplierId: other, invoiceNo: 'AB-2026-001', invoiceDate: today(), kind: 'alis', lines: [{ description: 'Nakliye', qty: 1, unitPrice: 5000 }] }));
    await expect(T((t) => t.q('update purchase_invoices set total=1 where id=$1', [inv]))).rejects.toThrow(/değiştirilemez/); await expect(T((t) => t.q('delete from purchase_invoice_items where invoice_id=$1', [inv]))).rejects.toThrow(/değiştirilemez/);
  });
  it('mal kabul onay yetkisi olan kişi tek adımda depoya alır; fazla gelen ayrıca gösterilir', async () => {
    const s = await sup(`Fazla ${uid()}`), a = await product(S, { stock: 0 }), b = await product(S, { unit: 'adet', stock: 0 }), id = await ordered(s, a, b), [x, y] = await items(id), ia = x.product_id === a ? x : y, ib = x.product_id === a ? y : x;
    const c = await T((t) => P.receive(t, S.id, me, id, { lines: [{ itemId: ia.id, received: 52 }, { itemId: ib.id, received: 200 }] }, { approveNow: true, canApprove: true }));
    expect(c.issues.join()).toMatch(/2 kg fazla/); expect((await stock(S, a)).on_hand).toBe(52); expect((await po(id))!.status).toBe('fatura_bekleniyor');
  });
});

describe('Cari hesap, ödeme planı ve ödemeler', () => {
  it('örnek cari: önceki borç 5.000, fatura 12.000, ödeme 7.000 → kalan 10.000; aynı ödeme iki kez girilmez', async () => {
    const s = await sup(`Örnek Gıda ${uid()}`);
    await T((t) => P.correction(t, S.id, me, { supplierId: s, amount: 500000, note: 'Defterden devreden borç', opening: true })); await expect(T((t) => P.correction(t, S.id, me, { supplierId: s, amount: 1000, note: 'İkinci açılış', opening: true }))).rejects.toThrow(/zaten girilmiş/);
    const v = await T((t) => P.saveInvoice(t, S.id, me, { supplierId: s, invoiceNo: `F-${uid()}`, invoiceDate: today(), kind: 'alis', lines: [{ description: 'Kuru gıda', qty: 1, unitPrice: 1200000 }] })); await T((t) => P.approveInvoice(t, S.id, me, v));
    const k = idem(); const r = await T((t) => P.recordPayment(t, S.id, me, { supplierId: s, amount: 700000, method: 'banka', methodNote: 'EFT', day: today(), idem: k }));
    expect(r.balance).toBe(1000000); await expect(T((t) => P.recordPayment(t, S.id, me, { supplierId: s, amount: 700000, method: 'banka', day: today(), idem: k }))).rejects.toThrow(/zaten kaydedildi/); expect(await bal(s)).toBe(1000000);
    await expect(T((t) => P.recordPayment(t, S.id, me, { supplierId: s, amount: 1000, method: 'nakit', day: addDays(today(), 1), idem: idem() }))).rejects.toThrow(/ileri olamaz/);
    const f = (await T((t) => P.supplierFile(t, s)))!; expect(f.moves.map((m) => m.kind)).toEqual(['acilis', 'fatura', 'odeme']); expect(f.totals.balance).toBe(1000000);
    expect((await T((t) => t.one(`select count(*)::int as n from finance_entries where supplier_id=$1 and kind='tedarikci'`, [s])))!.n).toBe(1);
    await expect(T((t) => t.q('delete from supplier_account_transactions where supplier_id=$1', [s]))).rejects.toThrow(/permission denied|izin/);
    await expect(T((t) => t.q('update supplier_account_transactions set amount=1 where supplier_id=$1', [s]))).rejects.toThrow(/permission denied|izin/);
  });
  it('üç taksitli plan; kısmi ödeme taksiti kısmi yapar; plan değişince eskisi saklanır; ödeme iptali borcu geri getirir', async () => {
    const s = await sup(`Plan ${uid()}`), v = await T((t) => P.saveInvoice(t, S.id, me, { supplierId: s, invoiceNo: `P-${uid()}`, invoiceDate: today(), kind: 'alis', lines: [{ description: 'Mal bedeli', qty: 1, unitPrice: 3000000 }] }));
    await expect(T((t) => P.setPlan(t, S.id, me, v, [{ dueOn: addDays(today(), 5), amount: 1000000 }], ''))).rejects.toThrow(/eşit olmalı/);
    await T((t) => P.setPlan(t, S.id, me, v, P.evenPlan(3000000, 3, addDays(today(), 5), 10), '')); await T((t) => P.approveInvoice(t, S.id, me, v));
    const inst = await T((t) => t.q('select * from invoice_payment_installments where invoice_id=$1 and not cancelled order by seq', [v])); expect(inst.map((i) => i.amount)).toEqual([1000000, 1000000, 1000000]); expect(inst.map((i) => i.due_on)).toEqual([addDays(today(), 5), addDays(today(), 15), addDays(today(), 25)]);
    const p = await T((t) => P.recordPayment(t, S.id, me, { supplierId: s, amount: 400000, method: 'nakit', day: today(), idem: idem(), installmentIds: [inst[1].id] }));
    const st = await T(async (t) => (await t.q('select * from invoice_payment_installments where invoice_id=$1 and not cancelled order by seq', [v])).map((i) => P.instStatus(i)));
    expect(st).toEqual(['bekliyor', 'kismi', 'bekliyor']); expect(await bal(s)).toBe(2600000);
    await T((t) => P.setPlan(t, S.id, me, v, [{ dueOn: addDays(today(), 20), amount: 1300000 }, { dueOn: addDays(today(), 40), amount: 1300000 }], 'Tedarikçiyle iki taksite anlaşıldı'));
    const h = await T((t) => P.planHistory(t, v)); expect(h.map((x) => [x.version, x.active])).toEqual([[2, true], [1, false]]); expect(h[1].rows).toHaveLength(3);
    await expect(T((t) => P.setPlan(t, S.id, me, v, [{ dueOn: addDays(today(), 20), amount: 2600000 }], ''))).rejects.toThrow(/nedenini/);
    await T((t) => P.voidPayment(t, S.id, me, p.id, 'Yanlış tutar girildi')); expect(await bal(s)).toBe(3000000);
    expect((await T((t) => t.q('select kind from supplier_account_transactions where supplier_id=$1 order by id', [s]))).map((x) => x.kind)).toEqual(['fatura', 'odeme', 'odeme_iptal']);
    expect((await T((t) => t.one(`select void_at from finance_entries where id=(select finance_entry_id from supplier_payments where id=$1)`, [p.id])))!.void_at).not.toBeNull();
  });
  it('vade hatırlatması bir kez gider; geciken ödeme uyarılır; nakit akışı planlı ödemeyi gösterir, banka bakiyesi uydurmaz', async () => {
    const s = await sup(`Vade ${uid()}`, { name: `A Gıda Vade ${uid()}` }), v = await T((t) => P.saveInvoice(t, S.id, me, { supplierId: s, invoiceNo: `V-${uid()}`, invoiceDate: addDays(today(), -10), kind: 'alis', lines: [{ description: 'Mal', qty: 1, unitPrice: 2250000 }] }));
    await T((t) => P.setPlan(t, S.id, me, v, [{ dueOn: addDays(today(), -2), amount: 1000000 }, { dueOn: addDays(today(), 1), amount: 1250000 }], '')); await T((t) => P.approveInvoice(t, S.id, me, v));
    await T((t) => P.scanPayments(t, S.id)); await T((t) => P.scanPayments(t, S.id));
    const ns = await notes(S.id, `type='tedarik_odeme'`); expect(ns.filter((n) => n.body.startsWith('Hatırlatma: Yarın') && n.body.includes('12.500,00'))).toHaveLength(1);
    const late = (await T((t) => P.overdue(t))).filter((x) => x.supplier_id === s); expect(late).toHaveLength(1);
    const f = await T((t) => P.cashFlow(t, null)); expect(f.windows[0].supplier).toBeGreaterThanOrEqual(1250000); expect(f.late).toBeGreaterThanOrEqual(1000000); expect(f.bank).toBeNull();
  });
  it('tedarikçiye iade stoktan ayrı hareketle çıkar ve borcu düşürür', async () => {
    const s = await sup(`İade ${uid()}`), p = await product(S, { stock: 10, cost: 10000 }); await T((t) => P.correction(t, S.id, me, { supplierId: s, amount: 100000, note: 'Devreden borç kaydı', opening: true }));
    await T((t) => P.supplierReturn(t, S.id, me, { supplierId: s, warehouseId: S.wh, productId: p, qty: 2, credit: 20000, note: 'Bozuk geldi' })); expect((await stock(S, p)).on_hand).toBe(8); expect(await bal(s)).toBe(80000);
    expect((await T((t) => t.one(`select reason from stock_movements where product_id=$1 and kind='cikis'`, [p])))!.reason).toBe('Tedarikçiye iade');
  });
});

describe('Fiyat karşılaştırma ve mağazaya yansıma', () => {
  it('aynı ürünün tedarikçi fiyatları karşılaştırılır; fiyat değişince bildirim gider ama satış fiyatı değişmez', async () => {
    const p = await product(S, { name: `Peynir ${uid()}`, stock: 0, price: 50000 }), a = await sup(`PA ${uid()}`), b = await sup(`PB ${uid()}`);
    await T((t) => P.linkProduct(t, S.id, a, p, { price: 14000 })); await T((t) => P.linkProduct(t, S.id, b, p, { price: 13700 }));
    const v = await T((t) => P.saveInvoice(t, S.id, me, { supplierId: a, invoiceNo: `C-${uid()}`, invoiceDate: today(), kind: 'alis', lines: [{ productId: p, qty: 10, unitPrice: 14500 }] })); await T((t) => P.approveInvoice(t, S.id, me, v));
    const c = (await T((t) => P.priceCompare(t, p)))[0]; expect(c.suppliers.map((x: any) => x.last).sort()).toEqual([13700, 14500]); expect(c.cheapest).toBe(b); expect(c.suppliers.find((x: any) => x.supplier_id === a).change).toBeCloseTo(500 / 14000);
    expect((await notes(S.id, `title='Tedarikçi fiyatı değişti'`)).some((n) => n.body.includes('140,00') && n.body.includes('145,00'))).toBe(true);
    expect((await T((t) => t.one('select price from products where id=$1', [p])))!.price).toBe(50000);
  });
  it('mal kabul onayı mağazadaki satılabilir stoğu artırır; sipariş rezerve eder, stoğu aşan sipariş verilemez', async () => {
    const s = await sup(`Mağaza ${uid()}`), p = await product(S, { name: `Kaşar ${uid()}`, stock: 0, price: 30000 }), q = await product(S, { unit: 'adet', stock: 0 }), id = await ordered(s, p, q), its = await items(id);
    const seen = async () => (await T((t) => listProducts(t, { branchId: S.branch }))).find((x) => x.id === p);
    expect((await seen())?.stock ?? 0).toBe(0);
    await T((t) => P.receive(t, S.id, me, id, { lines: its.map((i) => ({ itemId: i.id, received: i.product_id === p ? 3 : 200 })) }, { approveNow: true, canApprove: true }));
    expect((await seen())!.stock).toBe(3); const o = await order(S, [[p, 2]]); expect(o.orderId).toBeTruthy(); expect(await stock(S, p)).toMatchObject({ on_hand: 3, reserved: 2, sellable: 1 }); expect((await seen())!.stock).toBe(1);
    await expect(order(S, [[p, 2]])).rejects.toThrow();
  });
});

describe('QR, barkod ve işletme ayrımı', () => {
  it('ürün QR kodu doğru kaydı açar, alış fiyatını yetkisize göstermez; başka işletmede ve iptal sonrası çalışmaz', async () => {
    const p = await product(S, { name: `QR ürün ${uid()}`, stock: 5, cost: 12000 }), tok = await T((t) => Q.ensureQr(t, S.id, 'test', 'urun', p)); expect(tok).toMatch(/^[A-Za-z0-9_-]{24}$/); expect(tok).not.toContain(p.slice(0, 8));
    expect(await T((t) => Q.ensureQr(t, S.id, 'test', 'urun', p))).toBe(tok);
    const r = await T((t) => Q.lookup(t, `https://gurme-pro.vercel.app/q/${tok}`)); expect(r).toMatchObject({ found: true, kind: 'urun', id: p });
    const i = (await T((t) => Q.internalInfo(t, 'urun', p, me, false))) as any; expect(i.product.id).toBe(p); expect(i.product.cost).toBeNull(); expect(i.lots.every((l: any) => l.unit_cost == null)).toBe(true); expect(i.stock[0].on_hand).toBe(5);
    expect(((await T((t) => Q.internalInfo(t, 'urun', p, me, true))) as any).product.cost).toBe(12000);
    expect(await T((t) => Q.lookup(t, tok), B)).toMatchObject({ found: false }); expect((await Q.resolveToken(tok))!.tenant_id).toBe(S.id);
    await expect(T((t) => Q.ensureQr(t, B.id, 'test', 'urun', p), B)).rejects.toThrow(/bulunamadı/);
    const row = (await T((t) => t.one('select id from qr_codes where token=$1', [tok])))!; await T((t) => Q.revokeQr(t, row.id)); expect(await Q.resolveToken(tok)).toBeNull(); expect(await T((t) => Q.lookup(t, tok))).toMatchObject({ found: false, why: expect.stringMatching(/iptal/) });
    await T((t) => Q.addBarcode(t, S.id, p, '8690000123456')); expect(await T((t) => Q.lookup(t, '8690000123456'))).toMatchObject({ found: true, id: p }); await expect(T((t) => Q.addBarcode(t, S.id, p, '8690000123456'))).rejects.toThrow(/başka/);
  });
  it('işletmeler birbirinin tedarikçi, fatura, borç ve ödeme kaydını göremez', async () => {
    const s = await sup(`Gizli ${uid()}`); await T((t) => P.correction(t, S.id, me, { supplierId: s, amount: 99900, note: 'Devreden borç kaydı', opening: true }));
    const seen = await T((t) => t.one(`select (select count(*) from suppliers)::int as s, (select count(*) from supplier_account_transactions)::int as a, (select count(*) from purchase_invoices)::int as i, (select count(*) from supplier_payments)::int as p, (select count(*) from qr_codes)::int as q`), B);
    expect(seen).toEqual({ s: 0, a: 0, i: 0, p: 0, q: 0 }); expect(await T((t) => P.supplierFile(t, s), B)).toBeNull();
    await expect(T((t) => P.recordPayment(t, B.id, me, { supplierId: s, amount: 100, method: 'nakit', day: today(), idem: idem() }), B)).rejects.toThrow(/Tedarikçiyi seçin/);
    expect(await withPlatform((t) => t.one('select tenant_id from supplier_account_transactions where supplier_id=$1 limit 1', [s]))).toEqual({ tenant_id: S.id });
  });
});

describe('Yapay zekâ tedarik danışmanı', () => {
  it('sorular doğru araca gider, sayılar kayıtlardan gelir; paket yoksa bilgi vermez', async () => {
    const { pick } = await import('@/server/advisor'), perms = new Set(['cari', 'satinalma', 'maliyet', 'rapor', 'stok', '@tedarik_ai']);
    const s = await sup(`Danışman ${uid()}`); await T((t) => P.correction(t, S.id, me, { supplierId: s, amount: 4321000, note: 'Devreden borç kaydı', opening: true }));
    const env = (per: any = 'ay', p = perms) => ({ t: null as any, branchId: null, perms: p, now: new Date(), per });
    const q = (text: string) => pick(text, perms).tools[0]?.name;
    expect(q('Hangi firmaya ne kadar borcum var?')).toBe('tedarikci_borc'); expect(q('Bu hafta hangi ödemelerim var?')).toBe('tedarikci_odeme'); expect(q('Önümüzdeki 30 günlük nakit ihtiyacım ne kadar?')).toBe('nakit_ihtiyaci');
    expect(q('Son alış fiyatı en çok hangi üründe yükseldi?')).toBe('alis_fiyatlari'); expect(q('Bu ay hangi tedarikçiden ne kadar mal aldım?')).toBe('tedarikci_alis'); expect(q('Hangi ürünün stokunu tamamlamalıyım?')).toBe('satin_alma_onerisi');
    const tool = pick('Hangi firmaya ne kadar borcum var?', perms).tools[0], b = await T((t) => tool.run({ ...env(), t }));
    expect(b.table!.rows.some((r) => r[1] === '43.210,00 ₺' || r[1].includes('43.210,00'))).toBe(true);
    const locked = await T((t) => tool.run({ ...env('ay', new Set(['cari'])), t })); expect(locked.lines[0]).toMatch(/paketinizde yok/);
    expect(pick('Hangi firmaya ne kadar borcum var?', new Set(['rapor', '@tedarik_ai'])).denied).toBe(true);
  });
});
