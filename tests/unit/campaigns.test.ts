import { beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Tx } from '@/server/db';
import * as K from '@/server/campaigns';
import { evaluate, spread, type Line, type Rule } from '@/lib/campaign-engine';
import { listProducts } from '@/server/catalog';
import { placeOrder, quote, readCart, setStatus, weighItem } from '@/server/orders';
import { refresh } from '@/server/analytics';
import { registerCustomer, customerByToken } from '@/server/customers';
import { runTick } from '@/server/jobs';
import { camp, cartWith, me, notes, order, prep, product, shop, uid, type Shop } from './helpers';
let A: Shop, B: Shop; const T = <X,>(s: Shop, fn: (t: Tx) => Promise<X>) => withTenant(s.id, fn);
const rule = (o: Partial<Rule>): Rule => ({ id: uid(), name: 'K', kind: 'urun', type: 'percent', value: 10, minCart: 0, maxDiscount: null, buy: 0, get: 0, priority: 5, stackable: false, withCoupon: false, products: [], categories: [], stockLeft: null, ...o });
const line = (id: string, price: number, qty: number, o: Partial<Line> = {}): Line => ({ key: id, productId: id, categories: [], unit: 'adet', qty, list: price, price, name: id, ...o });
const Q = (s: Shop, lines: [string, number][], code = '', who = {}) => cartWith(s, lines).then((k) => T(s, async (t) => { const c = await readCart(t, k, s.branch); return quote(t, { ...c, couponCode: code }, 'delivery', s.zone, who); }));
beforeAll(async () => { A = await shop('KampA'); B = await shop('KampB'); });
describe('hesap çekirdeği', () => {
  it('kuruş dağıtımı toplamı korur', () => { for (const [t, w] of [[100, [1, 1, 1]], [999, [333, 10, 7000]], [5, [100, 0, 3]]] as const) { const s = spread(t, [...w]); expect(s.reduce((a, b) => a + b)).toBe(Math.min(t, w.reduce((a, b) => a + b, 0 as number))); s.forEach((x, i) => expect(x).toBeLessThanOrEqual(w[i])); } });
  it('rastgele 3000 sepette indirim tutarı aşmaz, kapsam dışına taşmaz, birleşmez', () => {
    let seed = 5; const R = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 3000; i++) {
      const ls = Array.from({ length: 1 + R(5) }, (_, k) => line(`p${k}`, 100 + R(90000), 1 + R(6), R(3) === 0 ? { unit: 'kg', qty: (1 + R(20)) / 4 } : {})), rs = Array.from({ length: R(5) }, () => { const kind = (['urun', 'sepet', 'xaly', 'birlikte', 'teslimat'] as const)[R(5)]; return rule({ kind, type: kind === 'xaly' || R(2) ? 'percent' : 'amount', value: 1 + R(90), buy: 1 + R(3), get: 1 + R(2), minCart: R(3) ? 0 : R(90000), maxDiscount: R(3) ? null : 1 + R(5000), priority: 1 + R(9), products: kind === 'birlikte' ? [{ id: 'p0', qty: 1 }, { id: 'p1', qty: 1 }] : kind === 'sepet' ? [] : [{ id: `p${R(5)}`, qty: 1 }] }); });
      const r = evaluate(ls, rs); expect(r.net).toBe(r.gross - r.discount); expect(r.net).toBeGreaterThanOrEqual(0); expect(Object.values(r.perLine).reduce((a, b) => a + b, 0)).toBe(r.discount);
      for (const l of ls) { const on = r.allocs.filter((a) => a.line === l.key); expect(new Set(on.map((a) => a.rule.id)).size).toBeLessThanOrEqual(1); for (const a of on) if (a.rule.products.length) expect(a.rule.products.some((p) => p.id === l.productId)).toBe(true); }
      for (const x of r.applied) { const m = rs.find((q) => q.id === x.id)!.maxDiscount; if (m) expect(x.amount).toBeLessThanOrEqual(m); }
    }
  });
  it('3 al 1 hediye en ucuzu verir; ikinci ürüne yüzde 50', () => {
    expect(evaluate([line('a', 1000, 3), line('b', 700, 1)], [rule({ kind: 'xaly', value: 100, buy: 3, get: 1, products: [{ id: 'a', qty: 1 }, { id: 'b', qty: 1 }] })]).discount).toBe(700);
    expect(evaluate([line('a', 1000, 5)], [rule({ kind: 'xaly', value: 50, buy: 1, get: 1, products: [{ id: 'a', qty: 1 }] })]).discount).toBe(1000);
  });
  it('paket sabit fiyatı ve iki paket', () => { const r = rule({ kind: 'birlikte', type: 'price', value: 1500, products: [{ id: 'a', qty: 1 }, { id: 'b', qty: 2 }] }); expect(evaluate([line('a', 1000, 2), line('b', 400, 5)], [r]).net).toBe(2 * 1500 + 400); });
  it('öncelik belirler, eşitse müşteri lehine; birleştirme iki tarafın izniyle', () => {
    const a = rule({ value: 10, priority: 9 }), b = rule({ value: 30, priority: 5 }); expect(evaluate([line('x', 1000, 1)], [a, b]).discount).toBe(100); expect(evaluate([line('x', 1000, 1)], [{ ...a, priority: 5 }, b]).discount).toBe(300);
    expect(evaluate([line('x', 1000, 1)], [{ ...a, stackable: true }, b]).discount).toBe(100); expect(evaluate([line('x', 1000, 1)], [{ ...a, stackable: true }, { ...b, stackable: true }]).discount).toBe(370);
  });
  it('ürünün kendi indirimi üstüne eklenmez, düşük olan geçerli olur', () => { const s = line('x', 800, 1, { list: 1000 }); expect(evaluate([s], [rule({ value: 10 })]).net).toBe(800); expect(evaluate([s], [rule({ value: 30 })]).net).toBe(700); });
  it('450 TL peynir 390 TL olunca yüzde 13,33', () => { expect(evaluate([line('k', 45000, 1, { unit: 'kg' })], [rule({ type: 'price', value: 39000 })]).net).toBe(39000); expect(Math.round(((45000 - 39000) / 45000) * 10000) / 100).toBe(13.33); });
});
describe('kampanya yaşam döngüsü', () => {
  it('zamanında başlar, biter; fiyat normale döner; işletmeye haber verilir', async () => {
    const p = await product(A, { price: 40000 }), now = Date.now(), id = await T(A, (t) => K.saveCampaign(t, A.id, 'test', camp({ name: 'Zamanlı', value: 25, products: [{ id: p, qty: 1 }], startsAt: new Date(now + 36e5), endsAt: new Date(now + 72e5) })));
    const at = (ms: number) => T(A, async (t) => (await K.dressProducts(t, await listProducts(t, { branchId: A.branch, ids: [p] }), {}, new Date(now + ms)))[0]);
    expect((await at(0)).price).toBe(40000); expect((await at(0)).campaign).toBeUndefined(); expect((await at(40e5)).price).toBe(30000); expect((await at(40e5)).campaign!.name).toBe('Zamanlı'); expect((await at(73e5)).price).toBe(40000);
    await T(A, (t) => K.tickCampaigns(t, A.id, new Date(now + 73e5))); expect((await T(A, (t) => K.getCampaign(t, id)))!.status).toBe('bitti'); expect((await notes(A.id, `type='kampanya' and title like 'Zamanlı%'`)).length).toBeGreaterThan(0);
  });
  it('gün ve saat kuralı', () => { const w = [{ days: [5], from: '12:00', to: '15:00' }]; expect(K.inWindow(w, new Date('2026-12-18T13:00:00+03:00'))).toBe(true); expect(K.inWindow(w, new Date('2026-12-18T15:00:00+03:00'))).toBe(false); expect(K.inWindow(w, new Date('2026-12-17T13:00:00+03:00'))).toBe(false); });
  it('duraklatma ve düzenleme geçmiş siparişi değiştirmez', async () => {
    const p = await product(A, { price: 40000 }), id = await T(A, (t) => K.saveCampaign(t, A.id, 'test', camp({ name: 'Düzen', value: 20, products: [{ id: p, qty: 1 }] }))), o = await order(A, [[p, 1]]);
    const get = () => T(A, (t) => t.one('select subtotal, discount, total from orders where id=$1', [o.orderId])); const was = await get(); expect(was!.discount).toBe(8000);
    await T(A, (t) => K.saveCampaign(t, A.id, 'test', camp({ id, name: 'Düzen', value: 50, products: [{ id: p, qty: 1 }] }))); expect((await Q(A, [[p, 1]])).discount).toBe(20000); await T(A, (t) => K.setCampaignStatus(t, A.id, id, 'duraklat')); expect((await Q(A, [[p, 1]])).discount).toBe(0); expect(await get()).toEqual(was);
  });
  it('kategori kapsamı dışındaki ürüne uygulanmaz', async () => {
    const c = (await T(A, (t) => t.one(`insert into categories(tenant_id,name,slug) values ($1,'Kat','kat-${uid()}') returning id`, [A.id])))!.id, a = await product(A, { price: 40000, category: c }), b = await product(A, { price: 40000 }); const id = await T(A, (t) => K.saveCampaign(t, A.id, 'test', camp({ categories: [c] })));
    const q = await Q(A, [[a, 1], [b, 1]]); expect(q.discount).toBe(4000); expect(Object.values(q.pricing.perLine).sort((x, y) => x - y)).toEqual([0, 4000]); await T(A, (t) => K.setCampaignStatus(t, A.id, id, 'bitir'));
  });
  it('sepet indirimi ve ücretsiz teslimat eşiği, ipucu metni', async () => {
    const S = await shop('Sepet'), p = await product(S, { price: 20000, unit: 'adet' }); await T(S, (t) => K.saveCampaign(t, S.id, 'x', camp({ name: 'Sepet', kind: 'sepet', type: 'amount', value: 5000, minCart: 50000 }))); await T(S, (t) => K.saveCampaign(t, S.id, 'x', camp({ name: 'Kargo', kind: 'teslimat', minCart: 40000 })));
    const a = await Q(S, [[p, 1]]); expect(a.discount).toBe(0); expect(a.fee).toBe(3500); expect(a.pricing.hints.some((h) => h.text.includes('₺200') && h.text.includes('Ücretsiz teslimat'))).toBe(true); const b = await Q(S, [[p, 3]]); expect([b.discount, b.fee, b.total]).toEqual([5000, 0, 55000]);
  });
  it('çakışan kampanya onaysız kaydedilmez; stoksuz ürün alınmaz', async () => {
    const p = await product(A), z = await product(A, { stock: 0 }); await T(A, (t) => K.saveCampaign(t, A.id, 'x', camp({ name: 'Birinci', products: [{ id: p, qty: 1 }] }))); await expect(T(A, (t) => K.saveCampaign(t, A.id, 'x', camp({ name: 'İkinci', products: [{ id: p, qty: 1 }] })))).rejects.toThrow(/Birinci/);
    await T(A, (t) => K.saveCampaign(t, A.id, 'x', camp({ name: 'İkinci', value: 20, products: [{ id: p, qty: 1 }], acceptConflict: true }))); expect((await Q(A, [[p, 1]])).discount).toBe(8000); await expect(T(A, (t) => K.saveCampaign(t, A.id, 'x', camp({ products: [{ id: z, qty: 1 }] })))).rejects.toThrow(/Stokta olmayan/);
  });
  it('ayrılan stok bitince durur veya onay bekler', async () => {
    const p = await product(A, { unit: 'adet', price: 20000, stock: 20 }), id = await T(A, (t) => K.saveCampaign(t, A.id, 'x', camp({ name: 'Stoklu', value: 50, products: [{ id: p, qty: 1 }], stockQty: 5, onStockEnd: 'onay' })));
    expect((await Q(A, [[p, 8]])).discount).toBe(50000); await order(A, [[p, 8]]); expect((await T(A, (t) => K.getCampaign(t, id)))!.status).toBe('onay_bekliyor'); expect((await Q(A, [[p, 1]])).discount).toBe(0); await expect(T(A, (t) => K.setCampaignStatus(t, A.id, id, 'baslat'))).rejects.toThrow(/ek miktar/); await T(A, (t) => K.setCampaignStatus(t, A.id, id, 'baslat', 3)); expect((await Q(A, [[p, 4]])).discount).toBe(30000);
  });
  it('tartımda yüzde indirim yeni gramaja uyar', async () => {
    const p = await product(A, { price: 40000 }); await T(A, (t) => K.saveCampaign(t, A.id, 'x', camp({ products: [{ id: p, qty: 1 }] }))); const o = await order(A, [[p, 1]]); await T(A, async (t) => { await setStatus(t, A.id, o.orderId, 'onaylandi', me); await setStatus(t, A.id, o.orderId, 'hazirlaniyor', me); const i = (await t.one('select id from order_items where order_id=$1', [o.orderId]))!; await weighItem(t, A.id, o.orderId, i.id, 0.9, me); });
    const r = (await T(A, (t) => t.one('select subtotal, discount, delivery_fee, total from orders where id=$1', [o.orderId])))!; expect([r.subtotal, r.discount, r.total]).toEqual([36000, 3600, 32400 + r.delivery_fee]);
  });
});
describe('kupon, grup, rapor, izolasyon', () => {
  const buy = async (s: Shop, p: string, code: string, phone: string) => { const k = await cartWith(s, [[p, 1]]); await T(s, (t) => t.q(`update carts set coupon_code=$1 where id=(select id from carts order by updated_at desc limit 1)`, [code])); const r = await prep(s, k); return placeOrder(s.id, { cartToken: k, idempotencyKey: `k-${uid()}-0123456789012`, expectedTotal: r.q.total, method: 'delivery', zoneId: s.zone, day: r.day, slotId: r.slotId, name: 'Deneme Kişi', phone, address: 'Çarşı Mahallesi No 5', payMethod: 'kapida_nakit', consent: true }); };
  it('kupon: en düşük tutar, süre, kişi başı sınır, iptalde iade', async () => {
    const p = await product(B, { price: 40000 }); const C = (code: string, o: object, x: object = {}) => T(B, (t) => K.saveCoupon(t, B.id, 'x', { code, maxUses: null, perCustomer: null, ...x, campaign: camp({ kind: 'sepet', value: 10, ...o }) }));
    await C('GURME10', { maxDiscount: 3000 }, { perCustomer: 1 }); await C('ESKI', { startsAt: new Date(Date.now() - 9e7), endsAt: new Date(Date.now() - 8e7) }); await C('ERKEN', { startsAt: new Date(Date.now() + 9e7) }); await C('BUYUK', { minCart: 900000 }); await C('KARGO', { kind: 'teslimat' });
    expect((await Q(B, [[p, 1]], 'GURME10')).discount).toBe(3000); expect((await Q(B, [[p, 1]], 'ESKI')).couponError).toMatch(/süresi/); expect((await Q(B, [[p, 1]], 'ERKEN')).couponError).toMatch(/başlamadı/); expect((await Q(B, [[p, 1]], 'BUYUK')).couponError).toMatch(/üzeri/); expect((await Q(B, [[p, 1]], 'YOK')).couponError).toMatch(/geçerli değil/); expect((await Q(B, [[p, 1]], 'KARGO')).fee).toBe(0);
    const o = await buy(B, p, 'GURME10', '05321112201'); await expect(buy(B, p, 'GURME10', '05321112201')).rejects.toThrow(/daha önce/); await buy(B, p, 'GURME10', '05321112202'); await T(B, (t) => setStatus(t, B.id, o.orderId, 'iptal', me)); await buy(B, p, 'GURME10', '05321112201');
    await expect(C('gurme10', {})).rejects.toThrow(/zaten var/); expect((await Q(A, [[await product(A), 1]], 'GURME10')).couponError).toMatch(/geçerli değil/);
  });
  it('kampanyalı üründe kupon varsayılan olarak birleşmez', async () => { const p = await product(B, { price: 40000 }), id = await T(B, (t) => K.saveCampaign(t, B.id, 'x', camp({ products: [{ id: p, qty: 1 }] }))); expect((await Q(B, [[p, 1]], 'GURME10')).couponError).toMatch(/birlikte/); await T(B, (t) => K.saveCampaign(t, B.id, 'x', camp({ id, withCoupon: true, products: [{ id: p, qty: 1 }] }))); expect((await Q(B, [[p, 1]], 'GURME10')).discount).toBe(7000); await T(B, (t) => K.setCampaignStatus(t, B.id, id, 'bitir')); });
  it('yeni müşteri grubu: ilk siparişte var, sonra yok; misafire uygulanmaz; ileti doğru kişilere', async () => {
    const p = await product(B, { price: 40000 }), g = (await T(B, (t) => t.one(`select id from campaign_customer_groups where kind='yeni'`)))!.id; const id = await T(B, (t) => K.saveCampaign(t, B.id, 'x', camp({ name: 'İlk sipariş', groupId: g, products: [{ id: p, qty: 1 }] })));
    const reg = async (phone: string, marketing: boolean) => T(B, async (t) => (await customerByToken(t, await registerCustomer(t, B.id, { name: 'Üye Kişi', email: `${uid()}@x.local`, phone, password: 'uzun-bir-sifre-1', marketing })))!.id as string), c = await reg('05334445566', true), c2 = await reg('05334445567', false), c3 = await reg('05334445568', true);
    expect((await Q(B, [[p, 1]])).discount).toBe(0); expect((await Q(B, [[p, 1]], '', { customerId: c })).discount).toBe(4000); const before = await T(B, (t) => K.groupCustomers(t, g)); expect(before.map((x) => x.id).sort()).toEqual([c, c3].sort()); void c2;
    const k = await cartWith(B, [[p, 1]]), d = await prep(B, k), q = await T(B, async (t) => quote(t, await readCart(t, k, B.branch), 'delivery', B.zone, { customerId: c })); await placeOrder(B.id, { cartToken: k, idempotencyKey: `g-${uid()}-0123456789012`, expectedTotal: q.total, method: 'delivery', zoneId: B.zone, day: d.day, slotId: d.slotId, name: 'Üye Kişi', phone: '05334445566', address: 'Çarşı Mahallesi No 5', payMethod: 'kapida_nakit', consent: true, customerId: c });
    expect((await Q(B, [[p, 1]], '', { customerId: c })).discount).toBe(0); await T(B, (t) => t.q(`insert into broadcasts(tenant_id,kind,title,body,created_by,group_id) values ($1,'kampanya','Yeni üyelere','Deneme metni','x',$2)`, [B.id, g])); await runTick(); const got = await notes(B.id, `title like '%Yeni üyelere%'`); expect(got.map((x) => x.customer_id)).toEqual([c3]); expect((await notes(A.id, `title like '%Yeni üyelere%'`)).length).toBe(0); await T(B, (t) => K.setCampaignStatus(t, B.id, id, 'bitir'));
  });
  it('performans raporu elle hesapla aynıdır; maliyetsiz kâr gösterilmez', async () => {
    const S = await shop('Rapor'), p = await product(S, { price: 40000, cost: 25000 }), u = await product(S, { price: 10000 }); const id = await T(S, (t) => K.saveCampaign(t, S.id, 'x', camp({ products: [{ id: p, qty: 1 }, { id: u, qty: 1 }] }))); await order(S, [[p, 2]]); const c = await order(S, [[p, 1]]); await T(S, (t) => setStatus(t, S.id, c.orderId, 'iptal', me)); await T(S, (t) => refresh(t, S.id));
    const r = await T(S, (t) => K.performance(t, id)); expect([r.orders, r.revenue, r.discount, r.profit]).toEqual([1, 72000, 8000, 72000 - 50000]); expect(r.qty[0].qty).toBe(2); const b = await T(S, async (t) => K.beforeAfter(t, await K.getCampaign(t, id))); expect([b!.now, b!.before]).toEqual([72000, 0]); await order(S, [[u, 2]]); expect((await T(S, (t) => K.performance(t, id))).profit).toBeNull();
    const m = await T(S, async (t) => { await t.q('update tenant_settings set min_margin=40'); return K.marginCheck(t, await K.getCampaign(t, id)); }); expect(m.low.map((x) => x.id)).toEqual([p]); expect(m.unknown).toBe(1);
  });
  it('bir işletmenin kampanyası öbüründe görünmez', async () => { const mine = (await T(A, (t) => K.listCampaigns(t, false))).map((c) => c.id); expect(mine.length).toBeGreaterThan(3); const other = await T(B, (t) => K.listCampaigns(t, false)); expect(other.some((c) => mine.includes(c.id))).toBe(false); await expect(T(B, (t) => K.setCampaignStatus(t, B.id, mine[0], 'duraklat'))).rejects.toThrow(/bulunamadı/); });
});
