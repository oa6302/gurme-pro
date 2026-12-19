import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, withTenant } from '@/server/db';
import { adjustTo, advancePurchase, advanceTransfer, approveCount, dashboard, issueGoods, movements, processReturn, receiveGoods, receivePurchase, recordWaste, requestTransfer, saveCount, savePurchase, scanAlerts, startCount, stockTable, stockValue, supplierItems, supplierReport, toBase, userWarehouses, wasteReport } from '@/server/warehouse';
import { setStatus, weighItem } from '@/server/orders';
import { addDays, today } from '@/lib/domain';
import { me, notes, order, product, shop, staff, stock, type Shop } from './helpers';

let S: Shop, cold: string;
const T = <R,>(fn: (t: import('@/server/db').Tx) => Promise<R>) => withTenant(S.id, fn);
const batches = (p: string, wh = S.wh) => T((t) => t.q(`select b.expires_on as e, i.qty::float8 as q, b.id from warehouse_inventory i join stock_batches b on b.id=i.batch_id where i.product_id=$1 and i.warehouse_id=$2 and i.qty>0 order by b.expires_on nulls last`, [p, wh]));
beforeAll(async () => { S = await shop('Depo'); cold = (await T((t) => t.one(`insert into warehouses(tenant_id,branch_id,name,code,kind,sells,priority) values ($1,$2,'Soğuk depo','SGK','soguk',false,2) returning id`, [S.id, S.branch])))!.id; });
afterAll(async () => {
  // Son denetim: bütün testlerin ardından bakiye = hareketlerin toplamı.
  const bad = await T((t) => t.q(`select i.batch_id from warehouse_inventory i join (select warehouse_id, batch_id, sum(delta) as s from stock_movements group by 1,2) m on m.warehouse_id=i.warehouse_id and m.batch_id=i.batch_id where m.s<>i.qty`));
  expect(bad).toEqual([]); await closeDb();
});

describe('Giriş ve çıkış', () => {
  it('giriş artırır, çıkış azaltır, depolar birbirinden bağımsızdır', async () => {
    const p = await product(S, { stock: 50 });
    await T((t) => receiveGoods(t, S.id, me, { warehouseId: cold, lines: [{ productId: p, qty: 12 }] }));
    await T((t) => issueGoods(t, S.id, me, { warehouseId: S.wh, productId: p, qty: 8, reason: 'fiziksel_satis' }));
    expect((await stock(S, p)).on_hand).toBe(42); expect((await stock(S, p, cold)).on_hand).toBe(12);
    const m = await T((t) => movements(t, [S.wh, cold], { from: today(), to: today(), productId: p })); expect(m.map((x) => x.delta)).toEqual([-8, 12, 50]); expect(m[0].actor).toBe('test');
  });
  it('stokta olmayan miktar çıkmaz', async () => { const p = await product(S, { stock: 2 }); await expect(T((t) => issueGoods(t, S.id, me, { warehouseId: S.wh, productId: p, qty: 2.5, reason: 'diger' }))).rejects.toThrow(/kullanılabilir 2 kg/); });
  it('birim çevrimi: 1 kg = 1000 g; koli karşılığını işletme tanımlar', async () => {
    expect(toBase(500, 'gram', { unit: 'kg' }, [])).toBe(0.5); expect(toBase(1.5, 'kg', { unit: 'gram' }, [])).toBe(1500); expect(() => toBase(1, 'koli', { unit: 'adet' }, [])).toThrow();
    const p = await product(S, { unit: 'adet', stock: 0 }), k = (await T((t) => t.one(`insert into product_packs(tenant_id,product_id,name,factor) values ($1,$2,'Koli',12) returning id`, [S.id, p])))!.id;
    await T((t) => receiveGoods(t, S.id, me, { warehouseId: S.wh, lines: [{ productId: p, qty: 3, unit: k, unitCost: 500 }] }));
    expect((await stock(S, p)).on_hand).toBe(36); expect((await T((t) => t.one('select total from goods_receipts order by no desc limit 1')))!.total).toBe(18000);
  });
  it('elle düzeltme farkı deftere yazılır', async () => { const p = await product(S, { stock: 10 }); await T((t) => adjustTo(t, S.id, me, { warehouseId: S.wh, productId: p, qty: 7, reason: 'kontrol' })); expect((await stock(S, p)).on_hand).toBe(7); expect((await T((t) => t.one('select delta::float8 as d from stock_adjustments order by created_at desc limit 1')))!.d).toBe(-3); });
});

describe('Parti, son kullanma tarihi ve FEFO', () => {
  it('önce tarihi yakın parti düşer, tarihsiz parti sona kalır', async () => {
    const p = await product(S, { stock: 0 }), d = (n: number) => addDays(today(), n);
    for (const [q, e] of [[5, null], [5, d(40)], [5, d(10)]] as const) await T((t) => receiveGoods(t, S.id, me, { warehouseId: S.wh, lines: [{ productId: p, qty: q, expiresOn: e, lot: `L${e}` }] }));
    await T((t) => issueGoods(t, S.id, me, { warehouseId: S.wh, productId: p, qty: 7, reason: 'fiziksel_satis' }));
    expect((await batches(p)).map((b) => [b.e, b.q])).toEqual([[d(40), 3], [null, 5]]);
  });
  it('tarihi geçen ürün satışa kapanır, uyarı seviyeleri 30/15/7/geçti olarak ilerler', async () => {
    const p = await product(S, { stock: 4, expires: addDays(today(), 20) }), at = (n: number) => new Date(Date.now() + n * 864e5);
    const open = async () => (await T((t) => t.q(`select kind, level from stock_alerts where product_id=$1 and kind like 'skt%' and resolved_at is null`, [p]))).map((x) => [x.kind, x.level]);
    await T((t) => scanAlerts(t, S.id, at(0))); expect(await open()).toEqual([['skt_yakin', 30]]);
    await T((t) => scanAlerts(t, S.id, at(0))); expect(await notes(S.id, `event_key like 'skt:%' and title like (select name from products where id=$1) || '%'`, [p])).toHaveLength(1);
    await T((t) => scanAlerts(t, S.id, at(14))); expect(await open()).toEqual([['skt_yakin', 7]]);
    await T((t) => scanAlerts(t, S.id, at(21))); expect(await open()).toEqual([['skt_gecti', -1]]);
    const q = await product(S, { stock: 4 }); await T((t) => t.q(`update stock_batches set unit_cost=1 where product_id=$1`, [q]));
    await withTenant(S.id, (t) => t.q('select 1')); const { withPlatform } = await import('@/server/db'); await withPlatform((t) => t.q('update stock_batches set expires_on=$2 where product_id=$1', [q, addDays(today(), -1)]));
    expect(await stock(S, q)).toMatchObject({ on_hand: 4, expired: 4, sellable: 0 }); await expect(order(S, [[q, 1]])).rejects.toThrow(/tükendi/);
    const b = (await batches(q))[0]; await T((t) => recordWaste(t, S.id, me, { warehouseId: S.wh, productId: q, batchId: b.id, qty: 4, kind: 'skt' })); expect((await stock(S, q)).on_hand).toBe(0);
  });
});

describe('Transfer', () => {
  it('yoldayken iki depoda da görünmez, teslimde aynı partiyle girer, toplam değişmez', async () => {
    const e = addDays(today(), 60), p = await product(S, { stock: 50, expires: e });
    const id = await T((t) => requestTransfer(t, S.id, me, { fromId: S.wh, toId: cold, lines: [{ productId: p, qty: 20 }] }));
    expect((await stock(S, p)).on_hand).toBe(50); await expect(T((t) => advanceTransfer(t, S.id, me, id, 'teslim'))).rejects.toThrow();
    await T((t) => advanceTransfer(t, S.id, me, id, 'gonder')); expect([(await stock(S, p)).on_hand, (await stock(S, p, cold)).on_hand]).toEqual([30, 0]);
    const r = await Promise.allSettled([1, 2].map(() => T((t) => advanceTransfer(t, S.id, me, id, 'teslim')))); expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect([(await stock(S, p)).on_hand, (await stock(S, p, cold)).on_hand]).toEqual([30, 20]); expect((await batches(p, cold))[0].e).toBe(e);
  });
  it('yoldaki transfer iptal edilirse ürün kaynağa döner; teslim alınmayan transfer uyarı açar', async () => {
    const p = await product(S, { stock: 10 }), mk = () => T((t) => requestTransfer(t, S.id, me, { fromId: S.wh, toId: cold, lines: [{ productId: p, qty: 4 }] }));
    const a = await mk(); await T((t) => advanceTransfer(t, S.id, me, a, 'gonder')); await T((t) => advanceTransfer(t, S.id, me, a, 'iptal')); expect((await stock(S, p)).on_hand).toBe(10);
    const b = await mk(); await T((t) => advanceTransfer(t, S.id, me, b, 'gonder')); await T((t) => scanAlerts(t, S.id, new Date(Date.now() + 4 * 864e5)));
    expect(await T((t) => t.q(`select 1 from stock_alerts where kind='transfer_gecikti' and ref_id=$1 and resolved_at is null`, [b]))).toHaveLength(1);
  });
});

describe('Fire, sayım, satın alma', () => {
  it('fire maliyeti bilinen birim maliyetten hesaplanır, bilinmiyorsa boş kalır', async () => {
    const p = await product(S, { name: 'Fireli', stock: 10, cost: 30000 }), q = await product(S, { name: 'Maliyetsiz', stock: 10 });
    for (const x of [p, q]) await T((t) => recordWaste(t, S.id, me, { warehouseId: S.wh, productId: x, qty: 0.5, kind: 'bozulma' }));
    const r = await T((t) => wasteReport(t, [S.wh], today(), today())); expect(r.find((x) => x.name === 'Fireli')).toMatchObject({ cost: 15000, qty: 0.5 }); expect(r.find((x) => x.name === 'Maliyetsiz')).toMatchObject({ cost: null, missing: 1 });
  });
  it('sayım farkı onayla uygulanır; araya giren satış bozulmaz', async () => {
    const C = await shop('Sayim'), p = await product(C, { stock: 10 }), q = await product(C, { stock: 5 }), t2 = <R,>(f: any) => withTenant(C.id, f) as Promise<R>;
    const id = await t2<string>((t: any) => startCount(t, C.id, me, C.wh)), items = await t2<any[]>((t: any) => t.q('select * from inventory_count_items where count_id=$1', [id])), it = (x: string) => items.find((i) => i.product_id === x)!.id;
    await expect(t2((t: any) => saveCount(t, C.id, me, id, [{ itemId: it(p), counted: 8 }], true))).rejects.toThrow(/sayılmadı/);
    await t2((t: any) => saveCount(t, C.id, me, id, [{ itemId: it(p), counted: 8, note: 'eksik' }, { itemId: it(q), counted: 6 }], true)); expect((await stock(C, p)).on_hand).toBe(10);
    await t2((t: any) => issueGoods(t, C.id, me, { warehouseId: C.wh, productId: p, qty: 3, reason: 'fiziksel_satis' }));
    await t2((t: any) => approveCount(t, C.id, me, id, true)); expect((await stock(C, p)).on_hand).toBe(5); expect((await stock(C, q)).on_hand).toBe(6);
    await expect(t2((t: any) => approveCount(t, C.id, me, id, true))).rejects.toThrow(); expect(await t2<any[]>((t: any) => t.q('select 1 from stock_adjustments where count_id=$1', [id]))).toHaveLength(2);
  });
  it('satın alma: teslim alınmadan stokta görünmez, kısmi ve tam teslim izlenir', async () => {
    const p = await product(S, { stock: 0 }), sup = (await T((t) => t.one(`insert into suppliers(tenant_id,name) values ($1,'Mandıra') returning id`, [S.id])))!.id;
    const id = await T((t) => savePurchase(t, S.id, me, { supplierId: sup, warehouseId: S.wh, expectedOn: today(), lines: [{ productId: p, qty: 40, unitPrice: 25000 }] }));
    await T((t) => advancePurchase(t, me, id, 'onay_bekliyor', false)); await expect(T((t) => advancePurchase(t, me, id, 'siparis_verildi', false))).rejects.toThrow(/yetkiniz yok/); await T((t) => advancePurchase(t, me, id, 'siparis_verildi', true));
    expect((await stock(S, p)).on_hand).toBe(0); const line = (await T((t) => t.one('select id from purchase_order_items where purchase_id=$1', [id])))!.id, st = async () => (await T((t) => t.one('select status from purchase_orders where id=$1', [id])))!.status;
    await T((t) => scanAlerts(t, S.id, new Date(Date.now() + 2 * 864e5))); expect(await T((t) => t.q(`select 1 from stock_alerts where kind='satinalma_gecikti' and ref_id=$1 and resolved_at is null`, [id]))).toHaveLength(1);
    await T((t) => receivePurchase(t, S.id, me, id, { lines: [{ itemId: line, qty: 15 }] })); expect(await st()).toBe('kismi'); expect((await stock(S, p)).on_hand).toBe(15);
    await expect(T((t) => receivePurchase(t, S.id, me, id, { lines: [{ itemId: line, qty: 26 }] }))).rejects.toThrow(/en fazla 25/); await T((t) => receivePurchase(t, S.id, me, id, { lines: [{ itemId: line, qty: 25 }] })); expect(await st()).toBe('fatura_bekleniyor');
    expect((await T((t) => supplierItems(t, sup)))[0]).toMatchObject({ qty: 40, last_cost: 25000, n: 2 }); expect((await T((t) => supplierReport(t, today(), today()))).find((x) => x.id === sup)!.total).toBe(1000000);
  });
});

describe('Online siparişle bağlantı', () => {
  it('sipariş stoğu ayırır, onay düşer, iptal geri bırakır', async () => {
    const p = await product(S, { stock: 10 }), o = await order(S, [[p, 1.5]]);
    expect(await stock(S, p)).toMatchObject({ on_hand: 10, reserved: 1.5, sellable: 8.5 });
    await T((t) => setStatus(t, S.id, o.orderId, 'onaylandi', me)); expect(await stock(S, p)).toMatchObject({ on_hand: 8.5, reserved: 0, sellable: 8.5 });
    const it = (await T((t) => t.one('select id from order_items where order_id=$1', [o.orderId])))!.id;
    await T((t) => weighItem(t, S.id, o.orderId, it, 1.55, me)); expect((await stock(S, p)).on_hand).toBe(8.45); await T((t) => weighItem(t, S.id, o.orderId, it, 1.4, me)); expect((await stock(S, p)).on_hand).toBe(8.6);
    await T((t) => setStatus(t, S.id, o.orderId, 'iptal', me)); expect(await stock(S, p)).toMatchObject({ on_hand: 10, reserved: 0 });
    const o2 = await order(S, [[p, 2]]); await T((t) => setStatus(t, S.id, o2.orderId, 'iptal', me)); expect(await stock(S, p)).toMatchObject({ on_hand: 10, reserved: 0, sellable: 10 });
  });
  it('son stok aynı anda gelen siparişlerden yalnızca birine satılır', async () => {
    const p = await product(S, { stock: 2 }), r = await Promise.allSettled([1, 2, 3, 4].map(() => order(S, [[p, 1.5]])));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1); expect(await stock(S, p)).toMatchObject({ on_hand: 2, reserved: 1.5 });
    await expect(T((t) => issueGoods(t, S.id, me, { warehouseId: S.wh, productId: p, qty: 1, reason: 'diger' }))).rejects.toThrow(/0,5|500 g/); // ayrılmış ürün elden çıkmaz
  });
  it('satışa kapalı depo online stokta sayılmaz', async () => { const p = await product(S, { stock: 0 }); await T((t) => receiveGoods(t, S.id, me, { warehouseId: cold, lines: [{ productId: p, qty: 9 }] })); await expect(order(S, [[p, 1]])).rejects.toThrow(/tükendi/); });
  it('iade: sağlam ürün stoğa döner, hasarlı ürün fire olur, iki kez işlenmez', async () => {
    const p = await product(S, { stock: 10, cost: 20000 }), o = await order(S, [[p, 2]]); for (const s of ['onaylandi', 'hazirlaniyor', 'yolda', 'tamamlandi', 'iade']) await T((t) => setStatus(t, S.id, o.orderId, s, me));
    const it = (await T((t) => t.one('select id from order_items where order_id=$1', [o.orderId])))!.id; expect((await stock(S, p)).on_hand).toBe(8);
    await T((t) => processReturn(t, S.id, me, { orderId: o.orderId, itemId: it, qty: 1.5, damaged: false })); expect((await stock(S, p)).on_hand).toBe(9.5);
    await T((t) => processReturn(t, S.id, me, { orderId: o.orderId, itemId: it, qty: 0.5, damaged: true })); expect((await stock(S, p)).on_hand).toBe(9.5); expect((await T((t) => t.one('select cost from waste_records where product_id=$1', [p])))!.cost).toBe(10000);
    await expect(T((t) => processReturn(t, S.id, me, { orderId: o.orderId, itemId: it, qty: 1, damaged: false }))).rejects.toThrow(/daha önce/);
  });
});

describe('Uyarı, yetki, rapor', () => {
  it('en düşük seviyenin altına inince bir kez uyarır, stok gelince uyarı kapanır', async () => {
    const p = await product(S, { name: 'Kaşar uyarı', stock: 16, min: 15 }); for (const q of [5, 1]) await T((t) => issueGoods(t, S.id, me, { warehouseId: S.wh, productId: p, qty: q, reason: 'diger' }));
    const n = await notes(S.id, `title like 'Kaşar uyarı%'`); expect(n).toHaveLength(1); expect(n[0].body).toContain('11 kg'); expect(n[0].body).toContain('15 kg');
    await T((t) => receiveGoods(t, S.id, me, { warehouseId: S.wh, lines: [{ productId: p, qty: 20 }] })); expect(await T((t) => t.q(`select 1 from stock_alerts where product_id=$1 and resolved_at is null`, [p]))).toHaveLength(0);
  });
  it('personel yalnızca atandığı depoda işlem yapar', async () => {
    const u = await staff(S, 'depo_personeli'), p = await product(S, { stock: 5 }); await T((t) => t.q('insert into warehouse_users values ($1,$2,$3)', [S.id, cold, u]));
    expect((await T((t) => userWarehouses(t, { id: u, name: 'p' }))).map((w) => w.id)).toEqual([cold]);
    await expect(T((t) => issueGoods(t, S.id, { id: u, name: 'p' }, { warehouseId: S.wh, productId: p, qty: 1, reason: 'diger' }))).rejects.toThrow(/yetkiniz yok/);
    const can = await T((t) => t.one(`select member_can('depo_personeli','{}','stok') as a, member_can('depo_personeli','{}','maliyet') as b, member_can('depo_personeli','{}','abonelik') as c, member_can('depo_personeli','{"add":["maliyet"],"remove":["stok"]}','maliyet') as d, member_can('depo_personeli','{"remove":["stok"]}','stok') as e`)); expect(can).toEqual({ a: true, b: false, c: false, d: true, e: false });
  });
  it('depo kullanımdan kalkınca geçmişi durur; rapor toplamları hareketlerle eşleşir', async () => {
    const R = await shop('Rapor'), a = await product(R, { stock: 10, cost: 1000 }), b = await product(R, { stock: 4, unit: 'adet', cost: 250 }), tt = <X,>(f: any) => withTenant(R.id, f) as Promise<X>;
    await tt((t: any) => issueGoods(t, R.id, me, { warehouseId: R.wh, productId: a, qty: 3, reason: 'diger' }));
    expect(await tt((t: any) => stockValue(t, [R.wh]))).toMatchObject({ value: 7 * 1000 + 4 * 250, missing: 0 }); const d = await tt<any>((t: any) => dashboard(t, [R.wh])); expect(d).toMatchObject({ warehouses: 1, kinds: 2, ins: 2, outs: 1 });
    expect((await tt<any[]>((t: any) => stockTable(t, [R.wh]))).reduce((x, r) => x + r.on_hand, 0)).toBe(11);
    await tt((t: any) => t.q('update warehouses set active=false')); expect(await tt<any[]>((t: any) => movements(t, [R.wh], { from: today(), to: today() }))).toHaveLength(3); void b;
    await expect(tt((t: any) => t.q('delete from warehouses'))).rejects.toThrow();
  });
});
