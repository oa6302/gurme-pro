// ÖRNEK VERİ. Dürümcü örneğinin ürünleri, fiyatları ve reçete miktarları uydurmadır; yalnızca deneme ortamında ve sipariş almayan örnek mağazada kullanılır.
import type { Tx } from './db';
import { saveProduct } from './catalog';
import { saveAllergens, saveGroup, saveMenu, saveRecipe } from './food';
import { receiveGoods } from './warehouse';
import type { Ent } from './tenants';
import { addDays, today, type Unit } from '@/lib/domain';
export async function foodProducts(t: Tx, tid: string, ent: Ent, full: { warehouseId: string } | null) {
  const who = 'örnek', cat = async (n: string) => (await t.one('select id from categories where name=$1', [n]))?.id as string, opt = async (n: string) => (await t.one('select id from product_option_groups where name=$1', [n]))?.id as string;
  const P = async (name: string, price: number, unit: Unit, art: string, c: string | null, description = '', o: { kind?: 'urun' | 'menu' | 'malzeme'; sizes?: [string, number][]; stock?: number; cost?: number; featured?: boolean; prep?: number } = {}) => {
    const id = await saveProduct(t, tid, ent, who, { name, description, category_id: c && (await cat(c)), unit, price, sale_price: null, min_qty: unit === 'gram' ? 100 : unit === 'kg' ? 0.5 : 1, step: unit === 'gram' ? 50 : unit === 'kg' ? 0.25 : 1, attributes: [], perishable: true, track_stock: !!full && o.stock != null, status: o.kind === 'malzeme' ? 'hidden' : 'active', featured: !!o.featured, art, kind: o.kind, prep_minutes: o.prep ?? null, ...(full ? { cost: o.cost ?? null } : {}) });
    for (const [i, [n, p]] of (o.sizes ?? []).entries()) await t.q('insert into product_variants(tenant_id,product_id,name,price,position) values ($1,$2,$3,$4,$5)', [tid, id, n, p, i]);
    if (full && o.stock) await receiveGoods(t, tid, { name: who }, { warehouseId: full.warehouseId, lines: [{ productId: id, qty: o.stock, unitCost: o.cost, expiresOn: addDays(today(), 20) }] }); return id; };
  const ck = await P('Çiğ köfte dürüm', 9000, 'durum', 'durum', 'Çiğ köfte dürüm', 'İncecik lavaşta, yeşilliği bol.', { sizes: [['100 gram', 9000], ['150 gram', 11500], ['200 gram', 14000]], featured: true, prep: 5 }), por = await P('Porsiyon çiğ köfte', 15000, 'porsiyon', 'tabak', 'Porsiyon çiğ köfte', 'Marul, limon ve lavaşla gelir.', { featured: true, prep: 5 });
  await P('Kiloyla çiğ köfte', 42000, 'kg', 'tabak', 'Kilogramla çiğ köfte', 'Yarım kilodan başlar. Yeşilliği ve sosu yanında.', { stock: 12, cost: 21000 });
  const et = await P('Et döner dürüm', 22000, 'durum', 'durum', 'Et döner', 'Yaprak et döner, domates, yeşillik.', { sizes: [['100 gram', 22000], ['150 gram', 29000]], featured: true, prep: 8 }), tv = await P('Tavuk döner dürüm', 13000, 'durum', 'durum', 'Tavuk döner', 'Baharatlı tavuk döner, turşu, patates.', { sizes: [['100 gram', 13000], ['150 gram', 17000]], featured: true, prep: 8 });
  await P('İskender', 34000, 'porsiyon', 'et', 'İskender', 'Tereyağlı domates sosu ve yoğurtla.', { prep: 12 });
  const ay = await P('Ayran', 3000, 'adet', 'bardak', 'İçecekler', '300 ml', { stock: 60, cost: 1100 }), sa = await P('Şalgam', 3500, 'adet', 'bardak', 'İçecekler', 'Acılı veya acısız, 300 ml', { stock: 40, cost: 1300 }); await P('Künefe', 16000, 'porsiyon', 'tatli', 'Şerbetli tatlılar', 'Sıcak servis edilir.', { prep: 15 });
  const aci = await opt('Acı seviyesi'), ic = await opt('İçindekiler'), ek = await opt('Ekstralar'), ekd = await opt('Ekstralar (Döner)'), sos = await opt('Sos');
  const attach = async (g: string, ps: string[]) => { for (const p of ps) await t.q('insert into product_modifiers(tenant_id,product_id,group_id,position) values ($1,$2,$3,(select count(*) from product_modifiers where product_id=$2)) on conflict do nothing', [tid, p, g]); };
  await attach(aci, [ck, por]); await attach(ic, [ck, por]); await t.q(`update product_options set is_default=true where group_id=$1 and name in ('Marul','Maydanoz','Nar ekşisi')`, [ic]); await attach(sos, [et, tv]);
  let lv: string | null = null, hr: string | null = null, ed: string | null = null;
  if (full) {
    hr = await P('Çiğ köfte harcı', 0, 'gram', 'sepet', null, '', { kind: 'malzeme', stock: 15000, cost: 1800 }); lv = await P('Lavaş', 0, 'adet', 'sepet', null, '', { kind: 'malzeme', stock: 220, cost: 350 }); ed = await P('Pişmiş et döner', 0, 'gram', 'sepet', null, '', { kind: 'malzeme', stock: 9000, cost: 9500 }); const td = await P('Pişmiş tavuk döner', 0, 'gram', 'sepet', null, '', { kind: 'malzeme', stock: 1400, cost: 3600 }), ys = await P('Yeşillik', 0, 'gram', 'sepet', null, '', { kind: 'malzeme', stock: 4000, cost: 600 });
    await t.q('insert into warehouse_levels(tenant_id,warehouse_id,product_id,min_qty) values ($1,$2,$3,2000)', [tid, full.warehouseId, td]);
    const sizes = async (p: string) => new Map((await t.q('select id, name from product_variants where product_id=$1', [p])).map((v) => [v.name as string, v.id as string]));
    for (const [p, m] of [[ck, hr], [et, ed], [tv, td]] as const) { const v = await sizes(p); await saveRecipe(t, tid, who, { productId: p, yield: 1, lines: [{ ingredientId: lv, qty: 1 }, { ingredientId: ys, qty: 25 }, ...[...v].map(([n, id]) => ({ ingredientId: m, qty: parseInt(n), variantId: id }))] }); }
    await saveRecipe(t, tid, who, { productId: por, yield: 1, lines: [{ ingredientId: hr, qty: 250 }, { ingredientId: lv, qty: 2 }, { ingredientId: ys, qty: 40 }] });
  }
  const G = (id: string, name: string, min: number, max: number, options: [string, number, string | null, number | null, boolean?][], products: string[]) => saveGroup(t, tid, { id, name, min, max, options: options.map(([n, price, productId, qty, def]) => ({ name: n, price, productId: full ? productId : null, qty: full ? qty : null, def: !!def })), products });
  await G(ek, 'Ekstralar', 0, 3, [['Ekstra çiğ köfte (50 g)', 3000, hr, 50], ['Ekstra lavaş', 700, lv, 1], ['Ekstra sos', 0, null, null], ['İlave yeşillik', 0, null, null]], [ck, por]); await G(ekd, 'Döner ekstraları', 0, 3, [['Ekstra et (50 g)', 8000, ed, 50], ['Patates', 2500, null, null], ['Ekstra sos', 0, null, null]], [et, tv]);
  const drink = await saveGroup(t, tid, { name: 'İçecek seçimi', min: 1, max: 1, options: [{ name: 'Ayran', price: 0, def: true, productId: full ? ay : null, qty: full ? 1 : null }, { name: 'Şalgam', price: 500, def: false, productId: full ? sa : null, qty: full ? 1 : null }] });
  const size = async (p: string, n: string) => (await t.one('select id from product_variants where product_id=$1 and name=$2', [p, n]))!.id as string;
  const m1 = await P('Dürüm ve içecek menüsü', 11500, 'menu', 'durum', 'Menü ve paketler', 'Çiğ köfte dürüm ve seçtiğiniz içecek.', { kind: 'menu', featured: true }), m2 = await P('İki kişilik çiğ köfte menüsü', 29000, 'menu', 'tabak', 'Menü ve paketler', 'Paylaşmalık: iki dürüm, bir porsiyon.', { kind: 'menu', featured: true });
  await saveMenu(t, tid, m1, [{ productId: ck, variantId: await size(ck, '100 gram'), qty: 1 }]); await saveMenu(t, tid, m2, [{ productId: ck, variantId: await size(ck, '100 gram'), qty: 2 }, { productId: por, qty: 1 }]); await attach(drink, [m1, m2]); await attach(aci, [m1, m2]);
  await saveAllergens(t, tid, who, { productId: ck, ingredients: 'İnce bulgur, isot, domates ve biber salçası, baharat, lavaş, yeşillik', contains: ['gluten'], traces: ['susam', 'sert_kabuklu'], confirmed: true }); await saveAllergens(t, tid, who, { productId: ay, ingredients: 'Yoğurt, su, tuz', contains: ['sut'], traces: [], confirmed: true });
  return { ck, por, et, tv, ay, sa, m1, m2 };
}
