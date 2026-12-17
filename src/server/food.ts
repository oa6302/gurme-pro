// Yiyecek içecek işletmeleri: müşteri seçenekleri, menü içeriği, reçete, malzeme maliyeti ve alerjen.
// Hammadde de depoda bir üründür (kind='malzeme'); stok tek defterden yürür.
import { AppError, isUuid, type Tx } from './db';
import type { StoreProduct } from './catalog';
import { UNITS, type Unit } from '@/lib/domain';

export interface Option { id: string; name: string; price: number; def: boolean; ok: boolean; productId: string | null; variantId: string | null; qty: number | null }
export interface OptionGroup { id: string; name: string; min: number; max: number; options: Option[] }
export interface MenuItem { productId: string; variantId: string | null; name: string; qty: number; unit: Unit; unitLabel: string; price: number; categoryId: string | null }
export interface AllergenInfo { state: 'bilinmiyor' | 'bildirildi'; contains: string[]; traces: string[] }
/** Bir birim satışın depodan götürdüğü. made: mutfakta işlenir, iptalde stoğa geri konmaz. */
export interface Part { productId: string; variantId: string | null; per: number; made: boolean }
const K = (p: string, v: string | null) => `${p}:${v ?? ''}`, r3 = (n: number) => Math.round(n * 1000) / 1000, r6 = (n: number) => Math.round(n * 1e6) / 1e6;
export const partKey = K;
export const hasRecipe = async (t: Tx, id: string) => !!(await t.one('select 1 from recipe_ingredients where product_id=$1 limit 1', [id]));

/** Ürünleri depodaki karşılıklarına açar: menü → içindekiler, reçeteli ürün → malzemeler, diğerleri → kendisi. Stoğu izlenmeyen satır hesaba girmez. */
export async function explode(t: Tx, roots: { productId: string; variantId: string | null }[]): Promise<(productId: string, variantId: string | null) => Part[]> {
  const ids = [...new Set(roots.map((r) => r.productId))]; if (!ids.length) return () => [];
  const menu = await t.q('select menu_id, product_id, variant_id, qty::float8 as qty from menu_item_products where menu_id=any($1::uuid[])', [ids]), all = [...new Set([...ids, ...menu.map((m) => m.product_id)])];
  const ps = new Map((await t.q('select id, kind, track_stock from products where id=any($1::uuid[])', [all])).map((p) => [p.id, p]));
  const rec = await t.q('select i.product_id, i.variant_id, i.ingredient_id, (i.qty/r.yield)::float8 as per, p.track_stock from recipe_ingredients i join recipes r on r.product_id=i.product_id join products p on p.id=i.ingredient_id where i.product_id=any($1::uuid[])', [all]);
  const one = (p: string, v: string | null, depth = 0): Part[] => {
    const x = ps.get(p); if (!x || depth > 2) return [];
    if (x.kind === 'menu') return menu.filter((m) => m.menu_id === p).flatMap((m) => one(m.product_id, m.variant_id, depth + 1).map((c) => ({ ...c, per: c.per * m.qty })));
    const r = rec.filter((i) => i.product_id === p); if (r.length) return r.filter((i) => (i.variant_id == null || i.variant_id === v) && i.track_stock).map((i) => ({ productId: i.ingredient_id, variantId: null, per: i.per, made: true }));
    return x.track_stock ? [{ productId: p, variantId: v, per: 1, made: x.kind === 'malzeme' }] : [];
  };
  return (p, v) => merge(one(p, v));
}
export function merge(parts: Part[]): Part[] {
  const m = new Map<string, Part>(); for (const p of parts) { const k = K(p.productId, p.variantId) + p.made, o = m.get(k); if (o) o.per = r6(o.per + p.per); else m.set(k, { ...p, per: r6(p.per) }); }
  return [...m.values()].filter((p) => p.per > 0);
}
/** Şubede satılabilir miktar. Aynı malzeme birden çok üründe kullanılıyorsa hepsi bu tek sayıyı paylaşır. */
export async function sellable(t: Tx, branchId: string, ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  return new Map((await t.q('select product_id, variant_id, sum(sellable)::float8 as q from stock_status where branch_id=$1 and sells and product_id=any($2::uuid[]) group by 1,2', [branchId, [...new Set(ids)]])).map((r) => [K(r.product_id, r.variant_id), r.q]));
}
export const makeable = (parts: Part[], have: Map<string, number>) => (parts.length ? Math.max(0, Math.floor(Math.min(...parts.map((c) => ((have.get(K(c.productId, c.variantId)) ?? 0) + 1e-9) / c.per)))) : null);

/** Liste sorgusuna seçenek, menü içeriği, alerjen ve hazırlanabilir adet bilgisini ekler. */
export async function attachFood(t: Tx, branchId: string, ps: StoreProduct[]) {
  if (!ps.length) return; const ids = ps.map((p) => p.id), by = new Map(ps.map((p) => [p.id, p]));
  const og = await t.q(`select m.product_id as pid, g.id, g.name, g.min_select, g.max_select, o.id as oid, o.name as oname, o.price, o.is_default, o.product_id, o.variant_id, o.qty::float8 as qty, x.status as pstatus
    from product_modifiers m join product_option_groups g on g.id=m.group_id join product_options o on o.group_id=g.id and o.active left join products x on x.id=o.product_id where m.product_id=any($1::uuid[]) order by m.position, g.position, g.name, o.position, o.name`, [ids]);
  const mi = await t.q(`select m.menu_id, m.product_id, m.variant_id, m.qty::float8 as qty, p.name || coalesce(' ' || v.name, '') as name, p.unit, p.unit_label, coalesce(v.price, p.sale_price, p.price) as price, p.status, p.category_id from menu_item_products m join products p on p.id=m.product_id left join product_variants v on v.id=m.variant_id where m.menu_id=any($1::uuid[]) order by m.position, p.name`, [ids]);
  for (const m of mi) by.get(m.menu_id)!.menu.push({ productId: m.product_id, variantId: m.variant_id, name: m.name, qty: m.qty, unit: m.unit, unitLabel: m.unit_label, price: m.price, categoryId: m.category_id });
  const rec = new Set((await t.q('select distinct product_id from recipe_ingredients where product_id=any($1::uuid[])', [ids])).map((r) => r.product_id as string));
  const comp = ps.filter((p) => p.kind === 'menu' || rec.has(p.id)), roots = [...comp.flatMap((p) => [{ productId: p.id, variantId: null }, ...p.variants.map((v) => ({ productId: p.id, variantId: v.id }))]), ...og.filter((o) => o.product_id).map((o) => ({ productId: o.product_id as string, variantId: o.variant_id as string | null }))];
  const parts = await explode(t, roots), have = roots.length ? await sellable(t, branchId, roots.flatMap((r) => parts(r.productId, r.variantId).map((c) => c.productId))) : new Map<string, number>();
  for (const p of comp) {
    p.composed = true; const fit = (n: number | null) => n == null || n >= p.min_qty;
    if (p.variants.length) { for (const v of p.variants) { v.stock = makeable(parts(p.id, v.id), have); v.ok = fit(v.stock); } p.stock = null; p.ok = p.variants.some((v) => v.ok); }
    else { p.stock = makeable(parts(p.id, null), have); p.ok = fit(p.stock) && (p.kind !== 'menu' || p.menu.length > 0); }
  }
  for (const r of og) {
    const p = by.get(r.pid)!; let g = p.options.find((x) => x.id === r.id); if (!g) p.options.push((g = { id: r.id, name: r.name, min: r.min_select, max: r.max_select, options: [] }));
    const n = r.product_id ? makeable(parts(r.product_id, r.variant_id).map((c) => ({ ...c, per: c.per * r.qty })), have) : null;
    g.options.push({ id: r.oid, name: r.oname, price: r.price, def: r.is_default, ok: r.pstatus !== 'archived' && (n == null || n >= 1), productId: r.product_id, variantId: r.variant_id, qty: r.qty });
  }
  // Zorunlu grubun bütün seçenekleri tükendiyse ürün de satılamaz.
  for (const p of ps) if (p.options.some((g) => g.options.filter((o) => o.ok).length < g.min)) p.ok = false;
  await attachAllergens(t, ps);
}
/** Menünün alerjenleri içindekilerin toplamıdır; içindekilerden biri bile bilinmiyorsa menü "bilinmiyor" kalır. Bilinmeyen hiçbir zaman "yok" diye gösterilmez. */
async function attachAllergens(t: Tx, ps: StoreProduct[]) {
  const ids = [...new Set([...ps.map((p) => p.id), ...ps.flatMap((p) => p.menu.map((m) => m.productId))])], rows = await t.q('select a.product_id, a.level, n.name from product_allergens a join allergens n on n.key=a.allergen_key where a.product_id=any($1::uuid[]) order by n.position', [ids]);
  const inner = ps.some((p) => p.menu.length) ? new Map((await t.q('select id, allergen_state from products where id=any($1::uuid[])', [ids])).map((r) => [r.id, r.allergen_state])) : new Map();
  for (const p of ps) {
    const own = [p.id, ...p.menu.map((m) => m.productId)], of = (l: string) => [...new Set(rows.filter((r) => own.includes(r.product_id) && r.level === l).map((r) => r.name as string))], contains = of('icerir');
    p.allergens = { state: p.kind === 'menu' ? (p.menu.length && p.menu.every((m) => inner.get(m.productId) === 'bildirildi') ? 'bildirildi' : 'bilinmiyor') : p.allergens.state, contains, traces: of('eser').filter((x) => !contains.includes(x)) };
  }
}

// ───────── Müşterinin seçimi ─────────
export interface Chosen { id: string; group: string; name: string; price: number; productId: string | null; variantId: string | null; qty: number | null }
/** Seçimi ürünün bugünkü gruplarına göre doğrular. ids verilmezse işletmenin ön seçimleri kullanılır. */
export function choose(p: StoreProduct, ids?: string[] | null): { chosen: Chosen[]; price: number; problem: string } {
  const all = p.options.flatMap((g) => g.options.map((o) => ({ g, o }))), want = ids ?? all.filter((x) => x.o.def && x.o.ok).map((x) => x.o.id), chosen: Chosen[] = []; let problem = '';
  for (const id of new Set(want)) { const x = all.find((y) => y.o.id === id); if (!x) { problem ||= 'Seçtiğiniz seçeneklerden biri artık yok. Ürünü çıkarıp yeniden ekleyin.'; continue; } if (!x.o.ok) problem ||= `${x.o.name} tükendi. Ürünü başka bir seçimle ekleyin.`; chosen.push({ id, group: x.g.name, name: x.o.name, price: x.o.price, productId: x.o.productId, variantId: x.o.variantId, qty: x.o.qty }); }
  for (const g of p.options) { const n = g.options.filter((o) => chosen.some((c) => c.id === o.id)).length; if (n < g.min) problem ||= g.min === 1 ? `${g.name} için seçim yapın.` : `${g.name} için en az ${g.min} seçim yapın.`; if (n > g.max) problem ||= `${g.name} için en fazla ${g.max} seçim yapılabilir.`; }
  chosen.sort((a, b) => all.findIndex((x) => x.o.id === a.id) - all.findIndex((x) => x.o.id === b.id));
  return { chosen, price: chosen.reduce((a, c) => a + c.price, 0), problem };
}
/** "Acı seviyesi: Az acılı. Ekstralar: Ekstra sos, Patates" */
export function optionText(c: { group: string; name: string }[]) { const m = new Map<string, string[]>(); for (const x of c) m.set(x.group, [...(m.get(x.group) ?? []), x.name]); return [...m].map(([g, n]) => `${g}: ${n.join(', ')}`).join('. '); }

export interface GroupInput { id?: string | null; name: string; min: number; max: number; options: { id?: string | null; name: string; price: number; def: boolean; productId?: string | null; variantId?: string | null; qty?: number | null }[]; products?: string[] }
export async function saveGroup(t: Tx, tenantId: string, g: GroupInput): Promise<string> {
  const name = g.name.trim(), ops = g.options.map((o) => ({ ...o, name: o.name.trim() })).filter((o) => o.name);
  if (!name) throw new AppError('Seçenek grubunun adını yazın.'); if (!ops.length) throw new AppError('En az bir seçenek ekleyin.');
  if (new Set(ops.map((o) => o.name.toLocaleLowerCase('tr'))).size !== ops.length) throw new AppError('Aynı seçenek iki kez yazılmış.');
  if (!Number.isInteger(g.min) || !Number.isInteger(g.max) || g.min < 0 || g.max < 1 || g.max > 30 || g.min > g.max) throw new AppError('En az ve en çok seçim sayısını kontrol edin.');
  if (g.min > ops.length) throw new AppError(`En az ${g.min} seçim zorunlu ama yalnızca ${ops.length} seçenek var.`);
  if (ops.filter((o) => o.def).length > g.max) throw new AppError(`Ön seçili seçenek sayısı en çok ${g.max} olabilir.`);
  for (const o of ops) { if (!Number.isInteger(o.price) || o.price < 0) throw new AppError(`${o.name}: fiyat farkını kontrol edin.`); if (o.productId) { if (!isUuid(o.productId) || !(await t.one(`select 1 from products where id=$1 and status<>'archived' and kind<>'menu'`, [o.productId]))) throw new AppError(`${o.name}: bağlı malzeme bulunamadı.`); if (!((o.qty ?? 0) > 0)) throw new AppError(`${o.name}: stoktan düşecek miktarı yazın.`); if (!o.variantId && (await t.one('select 1 from product_variants where product_id=$1 and active', [o.productId]))) throw new AppError(`${o.name}: çeşitli ürün yerine çeşidi olmayan bir ürün veya malzeme bağlayın.`); } }
  let id = g.id ?? null; if (id && !(await t.one('select 1 from product_option_groups where id=$1 for update', [id]))) throw new AppError('Seçenek grubu bulunamadı.');
  if (id) await t.q('update product_option_groups set name=$2,min_select=$3,max_select=$4 where id=$1', [id, name, g.min, g.max]);
  else id = (await t.one('insert into product_option_groups(tenant_id,name,min_select,max_select,position) values ($1,$2,$3,$4,(select count(*) from product_option_groups)) returning id', [tenantId, name, g.min, g.max]))!.id as string;
  const keep = ops.map((o) => o.id).filter(isUuid); await t.q('delete from product_options where group_id=$1 and not (id = any($2::uuid[]))', [id, keep]);
  for (const [i, o] of ops.entries()) { const v = [o.name, o.price, o.def, i, o.productId || null, o.productId ? o.variantId || null : null, o.productId ? o.qty : null]; if (isUuid(o.id)) await t.q('update product_options set name=$3,price=$4,is_default=$5,position=$6,product_id=$7,variant_id=$8,qty=$9 where id=$1 and group_id=$2', [o.id, id, ...v]); else await t.q('insert into product_options(tenant_id,group_id,name,price,is_default,position,product_id,variant_id,qty) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [tenantId, id, ...v]); }
  if (g.products) { const ps = g.products.filter(isUuid); await t.q('delete from product_modifiers where group_id=$1 and not (product_id = any($2::uuid[]))', [id, ps]); for (const p of ps) await t.q('insert into product_modifiers(tenant_id,product_id,group_id,position) values ($1,$2,$3,(select count(*) from product_modifiers where product_id=$2)) on conflict do nothing', [tenantId, p, id]); }
  await checkPaid(t, 'g.id=$1', id); return id!;
}
/** Tartıyla veya hacimle satılan üründe birim fiyat kilogramadır; ücretli ekstra eklemek yanlış tutar üretir. */
async function checkPaid(t: Tx, where: string, id: string) { const b = await t.one(`select p.name, g.name as grup from product_modifiers m join product_option_groups g on g.id=m.group_id join product_options o on o.group_id=g.id and (o.price>0 or o.product_id is not null) join products p on p.id=m.product_id where ${where} and p.unit in ('kg','gram','litre','ml') and p.status<>'archived' limit 1`, [id]); if (b) throw new AppError(`"${b.name}" tartıyla veya litreyle satılıyor. "${b.grup}" grubunda ücretli veya stoktan düşen seçenek olduğu için bu ürüne bağlanamaz. Ürünü porsiyon ya da adetle satışa açın.`); }
export async function setModifiers(t: Tx, tenantId: string, productId: string, groups: string[]) { const g = groups.filter(isUuid); await t.q('delete from product_modifiers where product_id=$1 and not (group_id = any($2::uuid[]))', [productId, g]); for (const [i, x] of g.entries()) await t.q('insert into product_modifiers(tenant_id,product_id,group_id,position) values ($1,$2,$3,$4) on conflict (tenant_id,product_id,group_id) do update set position=excluded.position', [tenantId, productId, x, i]); await checkPaid(t, 'p.id=$1', productId); }

// ───────── Menü ─────────
export async function saveMenu(t: Tx, tenantId: string, menuId: string, items: { productId: string; variantId?: string | null; qty: number }[]) {
  const m = isUuid(menuId) ? await t.one('select id, kind from products where id=$1 for update', [menuId]) : undefined; if (m?.kind !== 'menu') throw new AppError('Menü bulunamadı.');
  if (!items.length) throw new AppError('Menüye en az bir ürün ekleyin.'); if (new Set(items.map((i) => K(i.productId, i.variantId ?? null))).size !== items.length) throw new AppError('Aynı ürün iki kez eklenmiş. Miktarını artırın.');
  await t.q('delete from menu_item_products where menu_id=$1', [menuId]);
  for (const [i, x] of items.entries()) {
    const p = isUuid(x.productId) ? await t.one(`select name, kind, status from products where id=$1 and status<>'archived'`, [x.productId]) : undefined; if (!p || p.kind !== 'urun') throw new AppError('Menüye yalnızca satış ürünü eklenebilir.');
    if (!(x.qty > 0)) throw new AppError(`${p.name}: miktarı yazın.`); const vs = await t.q('select id from product_variants where product_id=$1 and active', [x.productId]); if (vs.length && !vs.some((v) => v.id === x.variantId)) throw new AppError(`${p.name} için boy veya gramaj seçin.`);
    await t.q('insert into menu_item_products(tenant_id,menu_id,product_id,variant_id,qty,position) values ($1,$2,$3,$4,$5,$6)', [tenantId, menuId, x.productId, vs.length ? x.variantId : null, x.qty, i]);
  }
  await refreshCosts(t, [menuId]);
}
// ───────── Reçete ve maliyet ─────────
export async function saveRecipe(t: Tx, tenantId: string, who: string, r: { productId: string; yield: number; note?: string; lines: { ingredientId: string; variantId?: string | null; qty: number }[] }) {
  const p = isUuid(r.productId) ? await t.one('select id, kind, name from products where id=$1 for update', [r.productId]) : undefined; if (!p || p.kind !== 'urun') throw new AppError('Reçete yalnızca satış ürününe yazılır.');
  if (!(r.yield > 0)) throw new AppError('Reçetenin kaç porsiyon çıkardığını yazın.');
  await t.q('delete from recipes where product_id=$1', [p.id]);
  if (r.lines.length) {
    if (await t.one('select 1 from recipe_ingredients where ingredient_id=$1', [p.id])) throw new AppError('Bu ürün başka bir reçetede malzeme olarak kullanılıyor.');
    await t.q('insert into recipes(tenant_id,product_id,yield,note,updated_by) values ($1,$2,$3,$4,$5)', [tenantId, p.id, r.yield, (r.note ?? '').slice(0, 1000), who]);
    for (const [i, l] of r.lines.entries()) {
      const g = isUuid(l.ingredientId) ? await t.one(`select name, kind, (select count(*)::int from product_variants v where v.product_id=x.id and v.active) as vs, exists (select 1 from recipe_ingredients y where y.product_id=x.id) as rec from products x where id=$1 and status<>'archived'`, [l.ingredientId]) : undefined;
      if (!g || g.kind === 'menu' || l.ingredientId === p.id) throw new AppError('Malzeme bulunamadı.'); if (g.vs) throw new AppError(`${g.name} çeşitli bir ürün. Reçetede çeşidi olmayan bir malzeme kullanın.`); if (g.rec) throw new AppError(`${g.name} ürününün kendi reçetesi var. Onun malzemelerini yazın.`);
      if (!(l.qty > 0)) throw new AppError(`${g.name}: miktarı yazın.`); if (l.variantId && !(await t.one('select 1 from product_variants where id=$1 and product_id=$2', [l.variantId, p.id]))) throw new AppError('Seçilen boy bulunamadı.');
      await t.q('insert into recipe_ingredients(tenant_id,product_id,variant_id,ingredient_id,qty,position) values ($1,$2,$3,$4,$5,$6)', [tenantId, p.id, l.variantId || null, l.ingredientId, r3(l.qty), i]).catch((e: any) => { if (e?.code === '23505') throw new AppError(`${g.name} iki kez yazılmış.`); throw e; });
    }
    await t.q('update products set track_stock=false where id=$1', [p.id]); await refreshCosts(t, [p.id]);
  }
}
/** Malzeme fiyatı değişince ona bağlı reçete ve menülerin maliyeti yenilenir. Bir malzemenin bile fiyatı yoksa maliyet boş kalır; eksik bilgiyle kâr gösterilmez. */
export async function refreshCosts(t: Tx, changed: string[]) {
  if (!changed.length) return; const rs = (await t.q('select distinct product_id as id from recipe_ingredients where ingredient_id=any($1::uuid[]) or product_id=any($1::uuid[])', [changed])).map((r) => r.id as string);
  for (const id of rs) {
    const ls = await t.q('select i.variant_id, (i.qty/r.yield)::float8 as per, p.cost, coalesce(p.extra_cost,0) as extra, p.unit from recipe_ingredients i join recipes r on r.product_id=i.product_id join products p on p.id=i.ingredient_id where i.product_id=$1', [id]);
    const sum = (v: string | null) => { const x = ls.filter((l) => l.variant_id == null || l.variant_id === v); return !x.length || x.some((l) => l.cost == null) ? null : Math.round(x.reduce((a, l) => a + (l.per * (l.cost + l.extra)) / UNITS[l.unit as Unit].per, 0)); };
    await t.q('update products set cost=$2 where id=$1 and cost is distinct from $2::int', [id, sum(null)]); for (const v of await t.q('select id from product_variants where product_id=$1', [id])) await t.q('update product_variants set cost=$2 where id=$1', [v.id, sum(v.id)]);
  }
  for (const m of await t.q('select distinct menu_id as id from menu_item_products where menu_id=any($1::uuid[]) or product_id=any($1::uuid[])', [[...changed, ...rs]])) {
    const ls = await t.q('select m.qty::float8 as qty, case when m.variant_id is null then p.cost else v.cost end as cost, coalesce(p.extra_cost,0) as extra, p.unit from menu_item_products m join products p on p.id=m.product_id left join product_variants v on v.id=m.variant_id where m.menu_id=$1', [m.id]);
    await t.q('update products set cost=$2 where id=$1 and cost is distinct from $2::int', [m.id, ls.some((l) => l.cost == null) ? null : Math.round(ls.reduce((a, l) => a + (l.qty * (l.cost + l.extra)) / UNITS[l.unit as Unit].per, 0))]);
  }
}
/** Ücretli veya ücretsiz, malzemeye bağlı seçeneklerin maliyeti. Malzemenin alış fiyatı yoksa null. */
export async function optionCosts(t: Tx, c: Chosen[]): Promise<number | null> { const l = c.filter((x) => x.productId); if (!l.length) return 0; const m = new Map((await t.q('select id, cost, coalesce(extra_cost,0) as extra, unit from products where id=any($1::uuid[])', [l.map((x) => x.productId)])).map((p) => [p.id, p])); let s = 0; for (const x of l) { const p = m.get(x.productId!); if (!p || p.cost == null) return null; s += (x.qty! * (p.cost + p.extra)) / UNITS[p.unit as Unit].per; } return Math.round(s); }

export async function saveAllergens(t: Tx, tenantId: string, who: string, i: { productId: string; ingredients: string; contains: string[]; traces: string[]; confirmed: boolean }) {
  if (!(await t.one('select 1 from products where id=$1', [i.productId]))) throw new AppError('Ürün bulunamadı.');
  await t.q('delete from product_allergens where product_id=$1', [i.productId]);
  for (const k of new Set(i.contains)) await t.q(`insert into product_allergens(tenant_id,product_id,allergen_key,level) select $1,$2,key,'icerir' from allergens where key=$3`, [tenantId, i.productId, k]);
  for (const k of new Set(i.traces)) await t.q(`insert into product_allergens(tenant_id,product_id,allergen_key,level) select $1,$2,key,'eser' from allergens where key=$3 on conflict do nothing`, [tenantId, i.productId, k]);
  await t.q(`update products set ingredients=$2, allergen_state=$3, allergen_by=$4, allergen_at=case when $3='bildirildi' then now() end where id=$1`, [i.productId, i.ingredients.slice(0, 2000), i.confirmed ? 'bildirildi' : 'bilinmiyor', i.confirmed ? who : null]);
}
