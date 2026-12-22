import { AppError, isUuid, type Tx } from './db';
import { needLimit, type Ent } from './tenants';
import { attachFood, hasRecipe, refreshCosts, type AllergenInfo, type MenuItem, type OptionGroup } from './food';
import { slugify, UNITS, type Unit } from '@/lib/domain';

export interface Variant { id: string; name: string; price: number; stock: number | null; ok: boolean; rawPrice: number | null; cost: number | null }
export interface StoreProduct {
  id: string; name: string; slug: string; description: string; unit: Unit; unit_label: string; category_id: string | null; category_name: string | null;
  price: number; was: number | null; min_qty: number; step: number; stock: number | null; ok: boolean; image: string | null; images: string[]; art: string;
  featured: boolean; status: string; attributes: { k: string; v: string }[]; variants: Variant[]; perishable: boolean;
  kind: 'urun' | 'menu' | 'malzeme'; prep_minutes: number | null; ingredients: string; prep_note: string;
  /** Müşteriye sorulacak seçenek grupları */ options: OptionGroup[]; /** Menünün içindekiler */ menu: MenuItem[]; /** Stoğu kendi değil, malzemeleri veya içindekiler belirler */ composed: boolean;
  allergens: AllergenInfo;
  rating?: { avg: number; n: number };
  campaign?: { id: string; name: string; endsAt: string | null; left: number | null };
  raw: { price: number; sale_price: number | null; override: number | null; track_stock: boolean; barcode: string; stock: number; supplier_id: string | null; cost: number | null; extra_cost: number | null };
}

/*  İndirim öncesi (üstü çizili) fiyat – Ticari Reklam ve Haksız Ticari Uygulamalar Yönetmeliği m.14, 1 Ağustos 2026'dan itibaren:
    indirimin başladığı tarihten önceki 10 gün içinde uygulanan en düşük fiyat; çabuk bozulan mallarda bir önceki fiyat. */
const REF = `case when p.sale_price is null then null
  when p.perishable then (select h.price from price_history h where h.tenant_id=p.tenant_id and h.product_id=p.id and h.created_at < p.sale_started_at order by h.created_at desc, h.id desc limit 1)
  else (select min(x.price) from (
      (select h.price from price_history h where h.tenant_id=p.tenant_id and h.product_id=p.id and h.created_at < p.sale_started_at and h.created_at >= p.sale_started_at - interval '10 days')
      union all
      (select h.price from price_history h where h.tenant_id=p.tenant_id and h.product_id=p.id and h.created_at < p.sale_started_at - interval '10 days' order by h.created_at desc, h.id desc limit 1)) x) end`;

export async function listProducts(t: Tx, o: { branchId: string; ids?: string[]; slug?: string; categoryId?: string; q?: string; featured?: boolean; onSale?: boolean; admin?: boolean; limit?: number; offset?: number; sort?: string; kind?: 'urun' | 'menu' | 'malzeme'; food?: boolean }): Promise<StoreProduct[]> {
  const w: string[] = [o.admin ? `p.status <> 'archived'` : `p.status = 'active' and (p.category_id is null or c.active)`], a: unknown[] = [o.branchId];
  const add = (sql: string, v: unknown) => { a.push(v); w.push(sql.replaceAll('?', `$${a.length}`)); };
  if (o.ids) add('p.id = any(?::uuid[])', o.ids);
  if (o.slug) add('p.slug = ?', o.slug);
  if (o.categoryId) add('(p.category_id = ?::uuid or c.parent_id = ?::uuid)', o.categoryId);
  if (o.q) add(`(position(tr_fold(?) in tr_fold(p.name || ' ' || p.description || ' ' || coalesce(c.name,''))) > 0 or p.barcode = ?)`, o.q.slice(0, 80));
  if (o.featured) w.push('p.featured');
  if (o.kind) add('p.kind = ?', o.kind); else if (o.admin && !o.ids) w.push(`p.kind <> 'malzeme'`); // hammadde, satış ürünleriyle aynı listede görünmez
  if (o.onSale) w.push('p.sale_price is not null');
  const order = { ucuz: 'coalesce(p.sale_price,p.price), p.name', pahali: 'coalesce(p.sale_price,p.price) desc, p.name', yeni: 'p.created_at desc' }[o.sort ?? ''] ?? 'p.featured desc, c.position, p.name, p.id';
  const rows = await t.q(`select p.*, p.min_qty::float8 as min_qty, p.step::float8 as step, c.name as category_name, (select sum(s.sellable) from stock_status s where s.tenant_id=p.tenant_id and s.branch_id=$1 and s.sells and s.product_id=p.id and s.variant_id is null)::float8 as inv_qty, bp.price as price_override, (${REF})::int as ref_price,
      (select json_agg(i.media_id order by i.position, i.id) from product_images i where i.tenant_id=p.tenant_id and i.product_id=p.id) as images,
      (select json_agg(json_build_object('id',v.id,'name',v.name,'price',v.price,'cost',v.cost,'override',vp.price,'qty',coalesce((select sum(s.sellable) from stock_status s where s.tenant_id=v.tenant_id and s.branch_id=$1 and s.sells and s.product_id=v.product_id and s.variant_id=v.id),0)) order by v.position, v.name)
         from product_variants v left join branch_prices vp on vp.tenant_id=v.tenant_id and vp.branch_id=$1 and vp.variant_id=v.id where v.tenant_id=p.tenant_id and v.product_id=p.id and v.active) as variants
    from products p left join categories c on c.tenant_id=p.tenant_id and c.id=p.category_id
    left join branch_prices bp on bp.tenant_id=p.tenant_id and bp.branch_id=$1 and bp.product_id=p.id and bp.variant_id is null
    where ${w.join(' and ')} order by ${order} limit ${Math.min(o.limit ?? 200, 2000)} offset ${Math.max(0, Math.floor(o.offset ?? 0))}`, a);
  const out = rows.map((r): StoreProduct => {
    const base = r.price_override ?? r.price;
    const sale = r.sale_price != null && r.sale_price < base ? r.sale_price : null;
    const price = sale ?? base;
    const was = sale != null && r.price_override == null && r.ref_price != null && r.ref_price > sale ? r.ref_price : null;
    const enough = (q: number) => !r.track_stock || q >= r.min_qty;
    const variants: Variant[] = (r.variants ?? []).map((v: any) => ({ id: v.id, name: v.name, rawPrice: v.price, cost: v.cost, price: v.override ?? v.price ?? price, stock: r.track_stock ? Number(v.qty) : null, ok: enough(Number(v.qty)) }));
    const stock = r.track_stock ? Number(r.inv_qty ?? 0) : null;
    return {
      id: r.id, name: r.name, slug: r.slug, description: r.description, unit: r.unit, unit_label: r.unit_label, category_id: r.category_id, category_name: r.category_name, price, was,
      min_qty: r.min_qty, step: r.step, stock, ok: variants.length ? variants.some((v) => v.ok) : enough(stock ?? 0), image: r.images?.[0] ?? null, images: r.images ?? [], art: r.art, featured: r.featured, status: r.status,
      attributes: r.attributes ?? [], variants, perishable: r.perishable, kind: r.kind, prep_minutes: r.prep_minutes, ingredients: r.ingredients, prep_note: r.prep_note, options: [], menu: [], composed: false, allergens: { state: r.allergen_state, contains: [], traces: [] },
      raw: { price: r.price, sale_price: r.sale_price, override: r.price_override, track_stock: r.track_stock, barcode: r.barcode, supplier_id: r.supplier_id, stock: Number(r.inv_qty ?? 0), cost: r.cost, extra_cost: r.extra_cost },
    };
  });
  await attachFood(t, o.branchId, out); return out;
}

export async function uniqueSlug(t: Tx, table: 'products' | 'categories', name: string, selfId?: string) {
  const root = slugify(name) || 'urun';
  for (let n = 1; n < 500; n++) {
    const s = n === 1 ? root : `${root}-${n}`;
    const hit = await t.one(`select id from ${table} where slug=$1`, [s]);
    if (!hit || hit.id === selfId) return s;
  }
  throw new AppError('Bu ad çok fazla kez kullanılmış.');
}

export interface ProductInput {
  id?: string; name: string; description: string; category_id: string | null; unit: Unit; unit_label?: string; price: number; sale_price: number | null; min_qty: number; step: number; barcode?: string;
  attributes: { k: string; v: string }[]; perishable: boolean; track_stock: boolean; status: 'active' | 'hidden'; featured: boolean; art: string; template_id?: string | null; cost?: number | null; extra_cost?: number | null; supplier_id?: string | null;
  kind?: 'urun' | 'menu' | 'malzeme'; prep_minutes?: number | null; ingredients?: string; prep_note?: string;
}
export async function saveProduct(t: Tx, tenantId: string, ent: Ent, actor: string, p: ProductInput): Promise<string> {
  if (p.name.trim().length < 2) throw new AppError('Ürün adını yazın.');
  if (!(p.unit in UNITS)) throw new AppError('Satış birimini seçin.');
  if (!Number.isInteger(p.price) || p.price < 0) throw new AppError('Satış fiyatını rakamla yazın. Örnek: 249,90');
  if (p.kind === 'malzeme') p = { ...p, status: 'hidden', track_stock: p.track_stock };
  if (p.status === 'active' && p.price === 0) throw new AppError('Satıştaki ürünün fiyatı sıfır olamaz. Fiyat girin veya ürünü satışa kapatın.');
  if (p.sale_price != null && p.sale_price >= p.price) throw new AppError('İndirimli fiyat, satış fiyatından düşük olmalı.');
  if (p.min_qty <= 0 || p.step <= 0) throw new AppError('En az miktar ve artış sıfırdan büyük olmalı.');
  if (p.category_id && !(isUuid(p.category_id) && (await t.one('select 1 from categories where id=$1', [p.category_id])))) throw new AppError('Seçilen kategori bulunamadı.');
  const old = p.id ? await t.one('select * from products where id=$1 for update', [p.id]) : undefined;
  if (p.id && !old) throw new AppError('Ürün bulunamadı.');
  if (old?.kind === 'malzeme') p = { ...p, status: 'hidden' };
  // Reçeteli ürün ve menünün kendi stoğu olmaz; satılabilir adet malzemelerinden hesaplanır.
  if ((old?.kind ?? p.kind) === 'menu' || (old && (await hasRecipe(t, old.id)))) p = { ...p, track_stock: false };
  const slug = await uniqueSlug(t, 'products', p.name, p.id);
  const startedAt = p.sale_price == null ? null : old?.sale_price != null ? old.sale_started_at : (await t.one<{ n: Date }>('select now() as n'))!.n;
  const vals = [p.name.trim(), slug, p.description.trim(), p.category_id, p.unit, p.unit_label ?? '', p.price, p.sale_price, startedAt, p.min_qty, p.step, p.barcode ?? '', JSON.stringify(p.attributes), p.perishable, p.track_stock, p.status, p.featured, p.art];
  let id = p.id!;
  if (old) {
    await t.q(`update products set name=$1,slug=$2,description=$3,category_id=$4,unit=$5,unit_label=$6,price=$7,sale_price=$8,sale_started_at=$9,min_qty=$10,step=$11,barcode=$12,attributes=$13,perishable=$14,track_stock=$15,status=$16,featured=$17,art=$18,updated_at=now() where id=$19`, [...vals, id]);
  } else {
    // Aynı anda eklenen ürünlerin limiti aşmaması için işletme satırı kilitlenir.
    await t.q('select pg_advisory_xact_lock(hashtext($1))', ['urun:' + tenantId]);
    needLimit(ent, 'urun', (await t.one(`select count(*)::int as n from products where status<>'archived' and kind<>'malzeme'`))!.n, 'ürün', p.kind === 'malzeme' ? 0 : 1);
    id = (await t.one<{ id: string }>(`insert into products(name,slug,description,category_id,unit,unit_label,price,sale_price,sale_started_at,min_qty,step,barcode,attributes,perishable,track_stock,status,featured,art,template_id,tenant_id,kind)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) returning id`, [...vals, p.template_id ?? null, tenantId, p.kind ?? 'urun']))!.id;
  }
  if (p.cost !== undefined) { await t.q('update products set cost=$2, extra_cost=$3 where id=$1', [id, p.cost, p.extra_cost ?? null]); await refreshCosts(t, [id]); }
  if (p.prep_minutes !== undefined || p.ingredients !== undefined || p.prep_note !== undefined) await t.q('update products set prep_minutes=$2, ingredients=$3, prep_note=$4 where id=$1', [id, p.prep_minutes ?? null, p.ingredients ?? old?.ingredients ?? '', p.prep_note ?? old?.prep_note ?? '']);
  const eff = p.sale_price ?? p.price, oldEff = old ? old.sale_price ?? old.price : null;
  // Yeni ürün doğrudan indirimle açılırsa hiç uygulanmamış bir "eski fiyat" gösterilmez.
  if (eff !== oldEff) await t.q('insert into price_history(tenant_id,product_id,price) values ($1,$2,$3)', [tenantId, id, eff]);
  if (p.supplier_id !== undefined) await t.q('update products set supplier_id=$2 where id=$1', [id, p.supplier_id]);
  return id;
}

/** Şubeye özel fiyat; null verilirse genel fiyata döner. */
export async function setBranchPrice(t: Tx, tenantId: string, branchId: string, productId: string, variantId: string | null, price: number | null) {
  if (!(await t.one('select 1 from branches where id=$1', [branchId])) || !(await t.one('select 1 from products where id=$1', [productId]))) throw new AppError('Ürün veya şube bulunamadı.');
  await t.q('delete from branch_prices where branch_id=$1 and product_id=$2 and variant_id is not distinct from $3::uuid', [branchId, productId, variantId]);
  if (price != null) await t.q('insert into branch_prices(tenant_id,branch_id,product_id,variant_id,price) values ($1,$2,$3,$4,$5)', [tenantId, branchId, productId, variantId, price]);
}

/** Ortak kütüphaneden kopya oluşturur. Ürün fiyatsız ve satışa kapalı gelir; işletme kendi bilgilerini girer. */
export async function importTemplates(t: Tx, tenantId: string, ent: Ent, actor: string, ids: string[]) {
  const rows = await t.q('select * from product_templates where id = any($1::uuid[]) and approved', [ids.filter(isUuid)]);
  let added = 0;
  for (const r of rows) {
    if (await t.one(`select 1 from products where template_id=$1 and status<>'archived'`, [r.id])) continue;
    let cat = await t.one<{ id: string }>('select id from categories where tr_fold(name)=tr_fold($1) and parent_id is null', [r.category_name]);
    cat ??= await t.one<{ id: string }>('insert into categories(tenant_id,name,slug,art,position) values ($1,$2,$3,$4,(select count(*) from categories)) returning id', [tenantId, r.category_name, await uniqueSlug(t, 'categories', r.category_name), r.art]);
    const unit = r.unit as Unit;
    await saveProduct(t, tenantId, ent, actor, { name: r.name, description: r.description, category_id: cat!.id, unit, price: 0, sale_price: null, min_qty: defaultMin(unit), step: UNITS[unit].step, attributes: [], perishable: r.perishable, track_stock: true, status: 'hidden', featured: false, art: r.art, template_id: r.id });
    added++;
  }
  return added;
}
export const defaultMin = (u: Unit) => ({ kg: 0.25, gram: 100, ml: 100, litre: 1 } as Record<string, number>)[u] ?? 1;

export async function deleteProduct(t: Tx, id: string) {
  // Geçmiş siparişler ürün adını ve fiyatını kendi satırlarında tutar; ürün arşivlenir, sepetlerden çıkar.
  const used = await t.one(`select p.name from (select product_id from recipe_ingredients where ingredient_id=$1 union select menu_id from menu_item_products where product_id=$1 union select m.product_id from product_options o join product_modifiers m on m.group_id=o.group_id where o.product_id=$1 and o.active) x join products p on p.id=x.product_id and p.status<>'archived' limit 1`, [id]);
  if (used) throw new AppError(`Bu kayıt "${used.name}" ürününün reçetesinde, menüsünde veya seçeneklerinde kullanılıyor. Önce oradan çıkarın.`);
  const r = await t.one(`update products set status='archived', slug=left(slug,30)||'-'||left(id::text,8), updated_at=now() where id=$1 returning id`, [id]);
  if (!r) throw new AppError('Ürün bulunamadı.');
  await t.q('delete from cart_items where product_id=$1', [id]);
}
/** Ürün indirimi: her pakette açıktır. İndirimli fiyat normal fiyattan düşük olmalı; geçmiş siparişler kendi fiyatıyla kalır, fiyat geçmişine yazılır. */
export async function setSale(t: Tx, tenantId: string, productId: string, sale: number | null) {
  const p = isUuid(productId) ? await t.one('select id, name, price, sale_price, sale_started_at from products where id=$1 for update', [productId]) : null; if (!p) throw new AppError('Ürün bulunamadı.');
  if (sale != null) { if (!Number.isInteger(sale) || sale <= 0) throw new AppError('İndirimli fiyatı yazın.'); if (sale >= p.price) throw new AppError(`İndirimli fiyat normal fiyattan (${(p.price / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL) düşük olmalı.`); }
  if ((sale ?? null) === (p.sale_price ?? null)) return { changed: false, name: p.name as string, price: p.price as number };
  await t.q(`update products set sale_price=$2, sale_started_at = case when $2::int is null then null when sale_price is null then now() else sale_started_at end where id=$1`, [productId, sale]);
  await t.q('insert into price_history(tenant_id,product_id,price) values ($1,$2,$3)', [tenantId, productId, sale ?? p.price]);
  return { changed: true, name: p.name as string, price: p.price as number };
}
