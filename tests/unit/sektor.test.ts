import { afterAll, describe, expect, it } from 'vitest';
import { closeDb, withPlatform, withTenant } from '@/server/db';
import { listProducts, saveProduct, deleteProduct } from '@/server/catalog';
import { createTenant, entitlements } from '@/server/tenants';
import { parseTemplates, saveSector, saveSectors, sectors, mySectors } from '@/server/sectors';
import { saveAllergens, saveGroup, saveMenu, saveRecipe, setModifiers } from '@/server/food';
import { addToCart, ensureCart, placeOrder, quote, readCart, reorder, setStatus, weighItem } from '@/server/orders';
import { book, closeTab, decideBooking, floor, kitchenItem, kitchenStep, moveTab, openTab, saveTable, stageName, tableByToken, tickets } from '@/server/kitchen';
import { receiveGoods } from '@/server/warehouse';
import { asapSlot, availableDays } from '@/server/delivery';
import { me, prep, product, shop, stock, uid, type Shop } from './helpers';
import { evaluate } from '@/lib/campaign-engine';
import { addDays, today, type Unit } from '@/lib/domain';
afterAll(closeDb);
const food = async (s: Shop, o: { name: string; price?: number; unit?: Unit; kind?: 'urun' | 'menu' | 'malzeme'; stock?: number; cost?: number | null; track?: boolean; category?: string | null }) => withTenant(s.id, async (t) => {
  const unit = o.unit ?? 'adet', id = await saveProduct(t, s.id, await entitlements(t, s.id), 'test', { name: o.name, description: '', category_id: o.category ?? null, unit, price: o.price ?? 0, sale_price: null, min_qty: unit === 'gram' ? 100 : 1, step: unit === 'gram' ? 50 : 1, attributes: [], perishable: true, track_stock: o.track ?? o.stock != null, status: o.kind === 'malzeme' ? 'hidden' : 'active', featured: false, art: 'sepet', cost: o.cost ?? null, kind: o.kind ?? 'urun' });
  if (o.stock) await receiveGoods(t, s.id, me, { warehouseId: s.wh, lines: [{ productId: id, qty: o.stock, unitCost: o.cost ?? null }] }); return id; });
const get = (s: Shop, id: string) => withTenant(s.id, async (t) => (await listProducts(t, { branchId: s.branch, ids: [id], admin: true }))[0]);
const opt = async (s: Shop, pid: string, name: string) => (await get(s, pid)).options.flatMap((g) => g.options).find((o) => o.name === name)!.id;
type L = { id: string; qty?: number; variant?: string; options?: string[]; note?: string };
async function fill(s: Shop, ls: L[], token = `sepet-${uid()}-anahtar`) { await withTenant(s.id, async (t) => { const c = await ensureCart(t, s.id, token, s.branch); for (const l of ls) await addToCart(t, s.id, c, { productId: l.id, qty: l.qty ?? 1, variantId: l.variant, options: l.options, note: l.note }); }); return token; }
async function buy(s: Shop, ls: L[], o: { tableId?: string; allergyNote?: string; note?: string; method?: 'delivery' | 'pickup' } = {}) {
  const token = await fill(s, ls), base = { cartToken: token, idempotencyKey: `anahtar-${uid()}-0123456789`, name: 'Deneme Müşteri', consent: true, note: o.note, allergyNote: o.allergyNote };
  if (o.tableId) { const q = await withTenant(s.id, async (t) => quote(t, await readCart(t, token, s.branch), 'masa')); return placeOrder(s.id, { ...base, phone: '', expectedTotal: q.total, method: 'masa', tableId: o.tableId, day: '', slotId: '', payMethod: '' }); }
  const p = await prep(s, token, { method: o.method }); return placeOrder(s.id, { ...base, phone: '0532 111 22 33', expectedTotal: p.q.total, method: o.method ?? 'delivery', zoneId: s.zone, day: p.day, slotId: p.slotId, address: 'Çarşı Mahallesi 1. Sokak No 5', payMethod: 'kapida_nakit' });
}
const act = (s: Shop, id: string, ...st: string[]) => withTenant(s.id, async (t) => { for (const x of st) await setStatus(t, s.id, id, x, me, 'deneme'); });
const ord = (s: Shop, id: string) => withTenant(s.id, async (t) => ({ o: (await t.one('select * from orders where id=$1', [id]))!, items: await t.q('select *, qty::float8 as qty from order_items where order_id=$1 order by name', [id]) }));

describe('Sektör seçimi', () => {
  it('birden çok sektörle kayıt: kategoriler ve seçenekler açılır, ortak kategori tekrarlanmaz, yemek işletmesi hemen sipariş alır', async () => {
    const c = await createTenant({ name: 'Çiğ Köfteci Dönerci', slug: `cd-${uid()}`, approve: true, publish: true, planKey: 'kurumsal', sectors: [{ key: 'cig-kofte', subs: ['Çiğ köfte dürüm', 'uydurma'] }, { key: 'doner', subs: [] }, { key: 'icecek', subs: [] }, { key: 'pastane-tatli', subs: [] }], owner: { name: 'A B', email: `${uid()}@t.local`, password: 'uzun-bir-sifre-1' } });
    await withTenant(c.tenantId, async (t) => {
      expect((await mySectors(t, c.tenantId)).map((x) => x.type_key)).toEqual(['cig-kofte', 'doner', 'pastane-tatli', 'icecek']); expect((await mySectors(t, c.tenantId))[0].subs).toEqual(['Çiğ köfte dürüm']);
      const cats = (await t.q('select name from categories order by position')).map((x) => x.name); for (const x of ['Çiğ köfte dürüm', 'Porsiyon çiğ köfte', 'Kilogramla çiğ köfte', 'Et döner', 'Tavuk döner', 'Pilav üstü', 'İskender', 'Menü ve paketler', 'Şerbetli tatlılar']) expect(cats).toContain(x);
      expect(cats.filter((x) => x === 'İçecekler')).toHaveLength(1); expect(cats.filter((x) => x === 'Menü ve paketler')).toHaveLength(1);
      const g = await t.q('select g.name, count(o.id)::int as n, sum(o.price)::int as p from product_option_groups g join product_options o on o.group_id=g.id group by 1'); expect(g.find((x) => x.name === 'Acı seviyesi')).toMatchObject({ n: 4, p: 0 }); expect((await t.one('select asap, lead_hours from tenant_settings'))).toMatchObject({ asap: true, lead_hours: 1 }); expect((await t.one('select count(distinct weekday)::int as n from delivery_slots'))!.n).toBe(7);
    });
  });
  it('sonradan sektör eklenir ve çıkarılır; ürün, kategori ve siparişler kalır', async () => {
    const s = await shop('Degisen'); await withTenant(s.id, (t) => saveSectors(t, s.id, [{ key: 'cig-kofte', subs: [] }])); const p = await food(s, { name: 'Dürüm', price: 20000, unit: 'durum' }), o = await buy(s, [{ id: p }]);
    const n = await withTenant(s.id, (t) => t.one('select (select count(*)::int from categories) as c, (select count(*)::int from product_option_groups) as g'));
    await withTenant(s.id, async (t) => { expect((await saveSectors(t, s.id, [{ key: 'cig-kofte', subs: [] }, { key: 'burger-sandvic', subs: [] }])).categories).toBeGreaterThan(3); await saveSectors(t, s.id, [{ key: 'burger-sandvic', subs: [] }]); await saveSectors(t, s.id, [{ key: 'cig-kofte', subs: [] }]);
      const after = (await t.one('select (select count(*)::int from categories) as c, (select count(*)::int from product_option_groups) as g'))!; expect(after.c).toBeGreaterThan(n!.c); expect((await t.one('select count(*)::int as n from product_option_groups where type_key=$1', ['cig-kofte']))!.n).toBe(n!.g); });
    expect((await get(s, p)).name).toBe('Dürüm'); expect((await ord(s, o.orderId)).items).toHaveLength(1); await expect(withTenant(s.id, (t) => saveSectors(t, s.id, []))).rejects.toThrow('Ne sattığınızı'); await expect(withTenant(s.id, (t) => saveSectors(t, s.id, [{ key: 'diger', subs: [] }]))).rejects.toThrow('Diğer');
  });
  it('platform yöneticisi yeni iş kolu ekler, işletme seçer; işletme sektör listesini değiştiremez', async () => {
    const s = await shop('Yeni'), key = await withPlatform((t) => saveSector(t, { name: `Waffle ${uid()}`, description: '', icon: '🧇', profile: 'hizli', unit: 'adet', position: 5, active: true, subs: ['Klasik waffle'], cats: ['Waffle'], templates: parseTemplates('Sos (1-2): Çikolata, Karamel\nMeyve: Muz, Çilek') }));
    await withTenant(s.id, async (t) => { await saveSectors(t, s.id, [{ key, subs: ['Klasik waffle'] }, { key: 'diger', subs: [], custom: 'kumpir, mısır' }]); expect((await t.q('select name from categories')).map((x) => x.name)).toEqual(expect.arrayContaining(['Waffle', 'Kumpir', 'Mısır'])); expect((await t.one(`select min_select, max_select from product_option_groups where name='Sos'`))).toEqual({ min_select: 1, max_select: 2 }); });
    await expect(withTenant(s.id, (t) => t.q(`update business_types set name='x' where key=$1`, [key]))).rejects.toThrow(/permission/); expect(() => parseTemplates('bozuk satır')).toThrow('anlaşılamadı'); expect((await withPlatform((t) => sectors(t))).length).toBeGreaterThanOrEqual(20);
  });
});

describe('Seçenek ve ekstralar', () => {
  it('ücretli ve ücretsiz seçenek, zorunlu seçim, en çok seçim ve gramaj fiyatı doğru hesaplanır', async () => {
    const s = await shop('Doner'), et = await food(s, { name: 'Et', unit: 'gram', kind: 'malzeme', stock: 1000, cost: 6000 }), p = await food(s, { name: 'Döner dürüm', price: 15000, unit: 'durum' });
    await withTenant(s.id, async (t) => {
      for (const [n, pr] of [['100 gram', 15000], ['150 gram', 20000], ['200 gram', 25000]] as const) await t.q('insert into product_variants(tenant_id,product_id,name,price) values ($1,$2,$3,$4)', [s.id, p, n, pr]);
      await saveGroup(t, s.id, { name: 'Acı seviyesi', min: 1, max: 1, options: [{ name: 'Acısız', price: 0, def: false }, { name: 'Çok acılı', price: 0, def: false }], products: [p] });
      await saveGroup(t, s.id, { name: 'Ekstralar', min: 0, max: 2, options: [{ name: 'Ekstra et', price: 6000, def: false, productId: et, qty: 50 }, { name: 'Ekstra sos', price: 0, def: false }, { name: 'Patates', price: 3000, def: false }], products: [p] });
    });
    const x = await get(s, p), v = x.variants.find((q) => q.name === '150 gram')!.id, aci = await opt(s, p, 'Çok acılı'), e = await opt(s, p, 'Ekstra et'), so = await opt(s, p, 'Ekstra sos'), pt = await opt(s, p, 'Patates');
    await expect(fill(s, [{ id: p, variant: v }])).rejects.toThrow('Acı seviyesi için seçim yapın'); await expect(fill(s, [{ id: p, variant: v, options: [aci, await opt(s, p, 'Acısız')] }])).rejects.toThrow('en fazla 1'); await expect(fill(s, [{ id: p, variant: v, options: [aci, e, so, pt] }])).rejects.toThrow('en fazla 2');
    const tk = await fill(s, [{ id: p, variant: v, qty: 2, options: [aci, e, so] }, { id: p, variant: v, options: [aci] }, { id: p, variant: v, options: [aci] }]), c = await withTenant(s.id, (t) => readCart(t, tk, s.branch));
    expect(c.lines).toHaveLength(2); const L0 = c.lines.find((l) => l.options.length === 3)!, L1 = c.lines.find((l) => l.options.length === 1)!; expect(L0.unitPrice).toBe(26000); expect(L0.total).toBe(52000); expect(L0.optionsText).toBe('Acı seviyesi: Çok acılı. Ekstralar: Ekstra et, Ekstra sos'); expect(L1).toMatchObject({ qty: 2, total: 40000 });
    const o = await buy(s, [{ id: p, variant: v, qty: 2, options: [e, aci], note: 'ortadan kesin' }]), d = await ord(s, o.orderId); expect(d.o.subtotal).toBe(52000); expect(d.items[0].options.map((q: any) => [q.name, q.price])).toEqual([['Çok acılı', 0], ['Ekstra et', 6000]]);
    expect((await stock(s, et)).reserved).toBe(100); await act(s, o.orderId, 'onaylandi'); expect((await stock(s, et)).on_hand).toBe(1000); await act(s, o.orderId, 'hazirlaniyor'); expect((await stock(s, et)).on_hand).toBe(900);
    // sipariş sonrası fiyat değişimi eski siparişi değiştirmez; yeniden sipariş seçimleri taşır
    await withTenant(s.id, (t) => t.q('update product_options set price=9000 where id=$1', [e])); expect((await ord(s, o.orderId)).o.total).toBe(d.o.total);
    const again = `sepet-${uid()}-anahtar`; await withTenant(s.id, async (t) => { const cart = await ensureCart(t, s.id, again, s.branch); expect(await reorder(t, s.id, cart, o.orderId, d.o.customer_id)).toBe(0); expect((await readCart(t, again, s.branch)).lines[0].unitPrice).toBe(29000); });
  });
  it('tartılı ürüne ücretli seçenek bağlanamaz, ücretsiz bağlanır; sabit fiyatlı kampanya ekstrayı bedava yapmaz', async () => {
    const s = await shop('Kilo'), p = await product(s, { unit: 'kg' }), mk = (price: number) => withTenant(s.id, (t) => saveGroup(t, s.id, { name: `G${uid()}`, min: 0, max: 1, options: [{ name: 'A', price, def: false }], products: [p] }));
    await expect(mk(500)).rejects.toThrow('tartıyla'); await mk(0);
    const r = evaluate([{ key: 'a', productId: 'p', categories: [], unit: 'adet', qty: 1, list: 13000, price: 13000, extra: 3000, name: '' }], [{ id: 'k', name: 'k', kind: 'urun', type: 'price', value: 8000, minCart: 0, maxDiscount: null, buy: 0, get: 0, priority: 1, stackable: false, withCoupon: false, products: [], categories: [], stockLeft: null }]); expect(r.net).toBe(11000);
  });
});

describe('Menü, reçete ve hammadde', () => {
  async function kofteci() {
    const s = await shop('Kofteci'), kofte = await food(s, { name: 'Çiğ köfte harcı', unit: 'gram', kind: 'malzeme', stock: 1000, cost: 2000 }), lavas = await food(s, { name: 'Lavaş', kind: 'malzeme', stock: 5, cost: 300 }), ayran = await food(s, { name: 'Ayran', price: 3000, stock: 10, cost: 1000 }), durum = await food(s, { name: 'Çiğ köfte dürüm', price: 12000, unit: 'durum' });
    await withTenant(s.id, (t) => saveRecipe(t, s.id, 'test', { productId: durum, yield: 1, lines: [{ ingredientId: kofte, qty: 120 }, { ingredientId: lavas, qty: 1 }] })); const menu = await food(s, { name: 'Dürüm menü', price: 13500, unit: 'menu', kind: 'menu' }); await withTenant(s.id, (t) => saveMenu(t, s.id, menu, [{ productId: durum, qty: 2 }, { productId: ayran, qty: 1 }])); return { s, kofte, lavas, ayran, durum, menu };
  }
  it('reçete maliyeti ve hazırlanabilir adet hesaplanır; eksik alış fiyatında maliyet uydurulmaz', async () => {
    const { s, kofte, lavas, durum, menu } = await kofteci(), d = await get(s, durum), m = await get(s, menu); expect(d.raw.cost).toBe(2700); expect(d.stock).toBe(5); expect(m.stock).toBe(2); expect(m.raw.cost).toBe(6400); expect(m.menu.map((x) => x.name)).toEqual(['Çiğ köfte dürüm', 'Ayran']);
    await withTenant(s.id, (t) => receiveGoods(t, s.id, me, { warehouseId: s.wh, lines: [{ productId: kofte, qty: 1, unit: 'kg', unitCost: 3000 }] })); expect((await get(s, durum)).raw.cost).toBe(3900); expect((await get(s, menu)).raw.cost).toBe(8800); await withTenant(s.id, async (t) => { await t.q('update products set cost=null where id=$1', [lavas]); await (await import('@/server/food')).refreshCosts(t, [lavas]); }); expect((await get(s, durum)).raw.cost).toBeNull(); expect((await get(s, menu)).raw.cost).toBeNull();
    expect(await withTenant(s.id, async (t) => (await listProducts(t, { branchId: s.branch })).map((p) => p.name))).not.toContain('Lavaş'); await expect(withTenant(s.id, (t) => t.q(`update products set status='active' where id=$1`, [lavas]))).rejects.toThrow('malzeme_satilmaz'); await expect(withTenant(s.id, (t) => deleteProduct(t, lavas))).rejects.toThrow('reçetesinde');
  });
  it('menü satışı içindekileri ve malzemelerini düşer; ortak malzeme sepetin tamamı için sayılır', async () => {
    const { s, kofte, lavas, ayran, durum, menu } = await kofteci(); await expect(fill(s, [{ id: menu, qty: 2 }, { id: durum, qty: 2 }])).rejects.toThrow(/Stokta|hazırlanamıyor/); await expect(fill(s, [{ id: menu, qty: 3 }])).rejects.toThrow(/Stokta 2 menü/);
    const o = await buy(s, [{ id: menu, qty: 1 }, { id: durum, qty: 1 }]); expect(await stock(s, lavas)).toMatchObject({ on_hand: 5, reserved: 3 }); expect((await get(s, durum)).stock).toBe(2);
    await act(s, o.orderId, 'onaylandi'); expect((await stock(s, ayran)).on_hand).toBe(9); expect((await stock(s, lavas)).on_hand).toBe(5); await act(s, o.orderId, 'hazirlaniyor'); expect((await stock(s, lavas)).on_hand).toBe(2); expect((await stock(s, kofte)).on_hand).toBe(640); await act(s, o.orderId, 'yolda', 'tamamlandi'); expect((await stock(s, kofte))).toMatchObject({ on_hand: 640, reserved: 0 });
  });
  it('hazırlık başlamadan iptal malzemeyi serbest bırakır; başladıktan sonra iptal malzemeyi geri koymaz, fire yazar, kapalı ürünü iade eder', async () => {
    const { s, kofte, lavas, ayran, menu } = await kofteci(); const a = await buy(s, [{ id: menu }]); await act(s, a.orderId, 'onaylandi', 'iptal'); expect(await stock(s, lavas)).toMatchObject({ on_hand: 5, reserved: 0 }); expect((await stock(s, ayran)).on_hand).toBe(10);
    const b = await buy(s, [{ id: menu }]); await act(s, b.orderId, 'onaylandi', 'hazirlaniyor', 'iptal'); expect((await stock(s, lavas)).on_hand).toBe(3); expect((await stock(s, kofte)).on_hand).toBe(760); expect((await stock(s, ayran)).on_hand).toBe(10);
    expect((await withTenant(s.id, (t) => t.q('select p.name, w.qty::float8 as q, w.cost from waste_records w join products p on p.id=w.product_id order by 1')))).toEqual(expect.arrayContaining([{ name: 'Çiğ köfte harcı', q: 240, cost: 4800 }, { name: 'Lavaş', q: 2, cost: 600 }]));
  });
  it('boya göre reçete ve toplu reçete (verim) doğru düşer; kg ile tartılan reçeteli üründe tartım farkı malzemeye yansır', async () => {
    const s = await shop('Boy'), et = await food(s, { name: 'Tavuk', unit: 'gram', kind: 'malzeme', stock: 2000, cost: 1500 }), sos = await food(s, { name: 'Sos', unit: 'ml', kind: 'malzeme', stock: 1000, cost: 500 }), p = await food(s, { name: 'Tavuk döner', price: 10000, unit: 'porsiyon' });
    const [v1, v2] = await withTenant(s.id, async (t) => { const f = async (n: string) => (await t.one('insert into product_variants(tenant_id,product_id,name,price) values ($1,$2,$3,10000) returning id', [s.id, p, n]))!.id as string, a = await f('100 g'), b = await f('200 g'); await saveRecipe(t, s.id, 'test', { productId: p, yield: 10, lines: [{ ingredientId: sos, qty: 150 }, { ingredientId: et, qty: 1000, variantId: a }, { ingredientId: et, qty: 2000, variantId: b }] }); return [a, b]; });
    const x = await get(s, p); expect(x.variants.map((v) => [v.name, v.stock, v.cost])).toEqual([['100 g', 20, 1575], ['200 g', 10, 3075]]); const o = await buy(s, [{ id: p, variant: v2 }, { id: p, variant: v1, qty: 3 }]); await act(s, o.orderId, 'onaylandi', 'hazirlaniyor'); expect((await stock(s, et)).on_hand).toBe(1500); expect((await stock(s, sos)).on_hand).toBe(940);
    const kg = await food(s, { name: 'Kiloyla döner', price: 80000, unit: 'kg' }); await withTenant(s.id, async (t) => { await t.q('update products set min_qty=0.25, step=0.25 where id=$1', [kg]); await saveRecipe(t, s.id, 'test', { productId: kg, yield: 1, lines: [{ ingredientId: et, qty: 1000 }] }); }); const k = await buy(s, [{ id: kg, qty: 1 }]), it = (await ord(s, k.orderId)).items[0]; await withTenant(s.id, (t) => weighItem(t, s.id, k.orderId, it.id, 0.9, me)); expect((await stock(s, et)).reserved).toBe(900); await act(s, k.orderId, 'onaylandi', 'hazirlaniyor'); expect((await stock(s, et)).on_hand).toBe(600);
  });
  it('son malzeme için yarışan iki siparişten yalnız biri geçer, stok eksiye düşmez', async () => {
    const { s, lavas, durum } = await kofteci(); const r = await Promise.allSettled([buy(s, [{ id: durum, qty: 3 }]), buy(s, [{ id: durum, qty: 3 }])]); expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1); expect(await stock(s, lavas)).toMatchObject({ on_hand: 5, reserved: 3 });
  });
  it('menüde içecek seçimi: seçilen ürün stoktan düşer, tükenen seçenek seçilemez', async () => {
    const { s, ayran, menu } = await kofteci(), kola = await food(s, { name: 'Kola', price: 4000, stock: 1 }); await withTenant(s.id, (t) => saveGroup(t, s.id, { name: 'İçecek', min: 1, max: 1, options: [{ name: 'Ayran', price: 0, def: true, productId: ayran, qty: 1 }, { name: 'Kola', price: 1000, def: false, productId: kola, qty: 1 }], products: [menu] }));
    const o = await buy(s, [{ id: menu, options: [await opt(s, menu, 'Kola')] }]); expect((await ord(s, o.orderId)).o.subtotal).toBe(14500); expect((await stock(s, kola)).reserved).toBe(1); await expect(fill(s, [{ id: menu, options: [await opt(s, menu, 'Kola')] }])).rejects.toThrow('Kola tükendi'); const tk = await fill(s, [{ id: menu }]); expect((await withTenant(s.id, (t) => readCart(t, tk, s.branch))).lines[0].optionsText).toBe('İçecek: Ayran');
  });
});

describe('Mutfak, masa ve sipariş türleri', () => {
  it('notlar, seçenekler ve alerji notu mutfakta görünür; istasyon yalnız kendi satırlarını görür ve son satır bitince sipariş hazır olur', async () => {
    const s = await shop('Mutfak'), { c1, c2, s1, s2 } = await withTenant(s.id, async (t) => { const st = async (n: string) => (await t.one('insert into preparation_stations(tenant_id,name) values ($1,$2) returning id', [s.id, n]))!.id as string, s1 = await st('Ocak'), s2 = await st('Bar'), ca = async (n: string, x: string) => (await t.one('insert into categories(tenant_id,name,slug,station_id) values ($1,$2,$3,$4) returning id', [s.id, n, n.toLowerCase(), x]))!.id as string; return { c1: await ca('Burger', s1), c2: await ca('Icecek', s2), s1, s2 }; });
    const burger = await food(s, { name: 'Burger', price: 20000, category: c1 }), cola = await food(s, { name: 'Kola', price: 4000, category: c2 }), menu = await food(s, { name: 'Burger menü', price: 22000, unit: 'menu', kind: 'menu' }); await withTenant(s.id, async (t) => { await saveMenu(t, s.id, menu, [{ productId: burger, qty: 1 }, { productId: cola, qty: 1 }]); await saveGroup(t, s.id, { name: 'Çıkarılacaklar', min: 0, max: 2, options: [{ name: 'Soğansız', price: 0, def: false }], products: [menu] }); });
    const o = await buy(s, [{ id: menu, qty: 2, options: [await opt(s, menu, 'Soğansız')], note: 'iyi pişsin' }], { method: 'pickup', allergyNote: 'Susam alerjim var', note: 'Zili çalmayın' }), day = (await ord(s, o.orderId)).o.delivery_date, now = new Date(`${day}T09:00:00+03:00`), list = (x: string | null) => withTenant(s.id, (t) => tickets(t, { branchId: null, station: x, now }));
    const a = (await list(null))[0]; expect(a).toMatchObject({ note: 'Zili çalmayın', allergy_note: 'Susam alerjim var', order_no: o.orderNo }); expect(a.items.map((i) => [i.name, i.qty, i.note, i.detail, i.station])).toEqual([['Burger', 2, 'iyi pişsin', 'Burger menü. Çıkarılacaklar: Soğansız', 'Ocak'], ['Kola', 2, 'iyi pişsin', 'Burger menü. Çıkarılacaklar: Soğansız', 'Bar']]); expect((await list(s2))[0].items.map((i) => i.name)).toEqual(['Kola']);
    await expect(withTenant(s.id, (t) => kitchenItem(t, s.id, a.items[0].id, true, me, s2))).rejects.toThrow('bulunamadı'); await withTenant(s.id, (t) => kitchenStep(t, s.id, o.orderId, 'basla', me)); await withTenant(s.id, (t) => kitchenStep(t, s.id, o.orderId, 'hazir', me, s1)); expect((await ord(s, o.orderId)).o.status).toBe('hazirlaniyor'); await withTenant(s.id, (t) => kitchenItem(t, s.id, a.items[1].id, true, me, s2)); expect((await ord(s, o.orderId)).o.status).toBe('yolda'); expect(stageName((await list(null))[0])).toBe('Teslim alınmayı bekliyor');
    const d = await buy(s, [{ id: burger }]); await withTenant(s.id, (t) => kitchenStep(t, s.id, d.orderId, 'basla', me)); await withTenant(s.id, (t) => kitchenStep(t, s.id, d.orderId, 'hazir', me)); const z = (await ord(s, d.orderId)).o; expect(z.status).toBe('hazirlaniyor'); expect(stageName(z as any)).toBe('Kurye bekliyor');
  });
  it('masa siparişi adisyonda toplanır; servis bitmeden hesap kapanmaz, kapanınca ödeme yazılır', async () => {
    const s = await shop('Masa'), p = await food(s, { name: 'Çorba', price: 9000, stock: 10 }), T = await withTenant(s.id, async (t) => { await t.q('update branches set dine_in=true'); return { a: await saveTable(t, s.id, { branchId: s.branch, name: 'Masa 1', area: 'Salon', seats: 4, active: true }), b: await saveTable(t, s.id, { branchId: s.branch, name: 'Masa 2', area: 'Salon', seats: 2, active: true }) }; });
    const [x, y] = await Promise.all([buy(s, [{ id: p, qty: 2 }], { tableId: T.a }), buy(s, [{ id: p }], { tableId: T.a })]), o1 = (await ord(s, x.orderId)).o, o2 = (await ord(s, y.orderId)).o; expect(o1.table_order_id).toBe(o2.table_order_id); expect(o1).toMatchObject({ method: 'masa', slot_label: 'Masa 1', delivery_fee: 0, pay_method: 'masada', contact_phone: '' });
    const tab = o1.table_order_id, f = (await withTenant(s.id, (t) => floor(t, null)))[0]; expect(f).toMatchObject({ name: 'Masa 1', orders: 2, total: 27000, wait: 2 }); await expect(withTenant(s.id, (t) => closeTab(t, s.id, tab, 'masada_nakit', me))).rejects.toThrow('servise hazır değil');
    await withTenant(s.id, (t) => moveTab(t, tab, T.b, me)); for (const i of [x, y]) { await withTenant(s.id, (t) => kitchenStep(t, s.id, i.orderId, 'basla', me)); await withTenant(s.id, (t) => kitchenStep(t, s.id, i.orderId, 'hazir', me)); } expect(await withTenant(s.id, (t) => closeTab(t, s.id, tab, 'masada_kart', me))).toBe(27000);
    const z = (await ord(s, x.orderId)).o; expect(z).toMatchObject({ status: 'tamamlandi', pay_status: 'odendi', pay_method: 'masada_kart', slot_label: 'Masa 2' }); expect((await stock(s, p)).on_hand).toBe(7); expect((await withTenant(s.id, (t) => floor(t, null))).every((q) => !q.tab)).toBe(true);
    await withTenant(s.id, (t) => t.q('update branches set dine_in=false')); await expect(withTenant(s.id, (t) => openTab(t, s.id, { tableId: T.a, by: 'x' }))).rejects.toThrow('Masa bulunamadı');
  });
  it('hemen sipariş yalnız servis saatinde ve açıkken alınır; süre en uzun hazırlığa göre hesaplanır', async () => {
    const s = await shop('Hemen'), mon = (() => { let d = today(); while (new Date(d + 'T12:00:00Z').getUTCDay() !== 1) d = addDays(d, 1); return d; })(), at = (h: string, m: 'delivery' | 'pickup' = 'delivery') => withTenant(s.id, (t) => asapSlot(t, s.branch, m, [35, 10], new Date(`${mon}T${h}:00+03:00`)));
    expect(await at('11:00')).toBeNull(); await withTenant(s.id, (t) => t.q('update tenant_settings set asap=true')); expect(await at('11:00')).toMatchObject({ eta: '12:00', minutes: 60 }); expect(await at('11:00', 'pickup')).toMatchObject({ eta: '11:35' }); expect(await at('13:30')).toBeNull(); await withTenant(s.id, (t) => t.q('insert into delivery_closures(tenant_id,branch_id,day) values ($1,$2,$3)', [s.id, s.branch, mon])); expect(await at('11:00')).toBeNull(); void availableDays;
  });
  it('rezervasyon: istek, onay, aynı masaya çakışan saat reddi', async () => {
    const s = await shop('Rez'), T = await withTenant(s.id, async (t) => { await t.q('update branches set dine_in=true'); return saveTable(t, s.id, { branchId: s.branch, name: 'M1', area: '', seats: 4, active: true }); }), b = (time: string) => withTenant(s.id, (t) => book(t, s.id, { branchId: s.branch, name: 'Ali Veli', phone: '05321112233', day: addDays(today(), 2), time, people: 4, note: '' })); await expect(b('19:00')).rejects.toThrow('rezervasyon almıyor'); await withTenant(s.id, (t) => t.q('update tenant_settings set reservations=true')); await b('19:00'); await b('20:00'); await b('21:00');
    const r = await withTenant(s.id, (t) => t.q('select id from table_reservations order by time')); await withTenant(s.id, async (t) => { await decideBooking(t, r[0].id, 'onaylandi', T, me); await decideBooking(t, r[2].id, 'onaylandi', T, me); }); await expect(withTenant(s.id, (t) => decideBooking(t, r[1].id, 'onaylandi', T, me))).rejects.toThrow('aynı saatlerde');
  });
});

describe('Alerjen ve işletme ayrımı', () => {
  it('bilinmeyen alerjen hiçbir zaman güvenli sayılmaz; menü içindekilerden birleşir', async () => {
    const s = await shop('Alerjen'), a = await food(s, { name: 'Simit', price: 1500 }), b = await food(s, { name: 'Peynir', price: 5000 }), m = await food(s, { name: 'Kahvaltı', price: 6000, unit: 'menu', kind: 'menu' }); await withTenant(s.id, async (t) => { await saveMenu(t, s.id, m, [{ productId: a, qty: 1 }, { productId: b, qty: 1 }]); await saveAllergens(t, s.id, 'Ayşe', { productId: a, ingredients: 'Un, susam', contains: ['gluten', 'susam'], traces: ['yumurta', 'susam'], confirmed: true }); });
    expect((await get(s, a)).allergens).toEqual({ state: 'bildirildi', contains: ['Gluten içeren tahıllar', 'Susam'], traces: ['Yumurta'] }); expect((await get(s, b)).allergens.state).toBe('bilinmiyor'); expect((await get(s, m)).allergens).toMatchObject({ state: 'bilinmiyor', contains: ['Gluten içeren tahıllar', 'Susam'] });
  });
  it('seçenek, menü, reçete, masa, mutfak ve sektör kayıtları işletmeler arasında karışmaz', async () => {
    const A = await shop('IzoA'), B = await shop('IzoB'), ing = await food(A, { name: 'Un', kind: 'malzeme', unit: 'gram', stock: 500 }), p = await food(A, { name: 'Pide', price: 9000 }), bp = await food(B, { name: 'Pide', price: 9000 }), tok = await withTenant(A.id, async (t) => { await t.q('update branches set dine_in=true'); const id = await saveTable(t, A.id, { branchId: A.branch, name: '1', area: '', seats: 2, active: true }); await saveRecipe(t, A.id, 'x', { productId: p, yield: 1, lines: [{ ingredientId: ing, qty: 100 }] }); await saveGroup(t, A.id, { name: 'Boyut', min: 0, max: 1, options: [{ name: 'Büyük', price: 100, def: false }], products: [p] }); await saveSectors(t, A.id, [{ key: 'pide-lahmacun', subs: [] }]); return (await t.one('select token, id from dining_tables where id=$1', [id]))!; }); await buy(A, [{ id: p }], { tableId: tok.id });
    await withTenant(B.id, async (t) => { for (const x of ['business_type_selections', 'product_option_groups', 'product_options', 'product_modifiers', 'recipes', 'recipe_ingredients', 'dining_tables', 'table_orders', 'kitchen_order_items', 'order_item_components']) expect((await t.one(`select count(*)::int as n from ${x}`))!.n, x).toBe(0); expect(await tableByToken(t, tok.token)).toBeFalsy(); });
    await expect(withTenant(B.id, (t) => saveRecipe(t, B.id, 'x', { productId: bp, yield: 1, lines: [{ ingredientId: ing, qty: 1 }] }))).rejects.toThrow('Malzeme bulunamadı'); await expect(withTenant(B.id, (t) => t.q('insert into recipes(tenant_id,product_id) values ($1,$2)', [A.id, p]))).rejects.toThrow(/row-level security/); const g = await withTenant(A.id, (t) => t.one('select id from product_option_groups where name=$1', ['Boyut'])); await expect(withTenant(B.id, (t) => setModifiers(t, B.id, bp, [g!.id]))).rejects.toThrow();
  });
});

describe('Danışman sektör soruları', () => {
  it('belgedeki sorular doğru hesap aracına gider', async () => {
    const Ad = await import('@/server/advisor'), all = new Set(Ad.TOOLS.map((x) => x.perm)), Q: [string, string][] = [['Hangi gramaj daha çok satıyor?', 'boy_secenek_menu'], ['Hangi menü daha çok tercih ediliyor?', 'boy_secenek_menu'], ['Çiğ köfte hammaddesi ne kadar kaldı?', 'hammadde'], ['Gelecek hafta kaç dürüm hazırlamalıyım?', 'uretim_plani'], ['Et ve tavuk döner satışları nasıl?', 'boy_secenek_menu'], ['Hangi porsiyon daha çok satılıyor?', 'boy_secenek_menu'], ['Günlük hammadde ihtiyacım ne kadar?', 'hammadde'], ['Döner firesi ne kadar?', 'fire_analizi'], ['Hangi menünün brüt kârı daha yüksek?', 'menu_kari'], ['En çok hangi burger satılıyor?', 'boy_secenek_menu'], ['Hangi ekstra ürün daha çok tercih ediliyor?', 'boy_secenek_menu'], ['Menü satışlarının oranı nedir?', 'boy_secenek_menu'], ['Köfte stoğumu ne kadar artırmalıyım?', 'hammadde'], ['En çok hangi yemek satılıyor?', 'boy_secenek_menu'], ['Hangi yemekler fazla hazırlanıyor?', 'fire_analizi'], ['Günlük kaç porsiyon üretmeliyim?', 'uretim_plani'], ['Hangi ürünlerde fire oluşuyor?', 'fire_analizi']];
    for (const [q, t] of Q) expect([q, Ad.pick(q, all).tools[0]?.name]).toEqual([q, t]);
  });
});
